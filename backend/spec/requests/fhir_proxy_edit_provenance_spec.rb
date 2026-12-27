require "rails_helper"

RSpec.describe "FhirProxy の登録・編集の来歴", type: :request do
  let(:upstream_base) { ENV.fetch("FHIR_SERVER_BASE_URL", "http://localhost:3000") }
  let(:fhir_json) { { "Content-Type" => "application/fhir+json" } }
  let(:note) { { "resourceType" => "Composition", "status" => "preliminary" } }
  let(:forwarded) { [] }

  around do |example|
    previous = ENV["ADMIN_TOKEN"]
    ENV["ADMIN_TOKEN"] = "s3cret-admin-passphrase"
    example.run
  ensure
    previous.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = previous
  end

  before do
    stub_request(:get, "#{upstream_base}/Practitioner/prac-1").to_return(
      status: 200, headers: fhir_json,
      body: { resourceType: "Practitioner", id: "prac-1", name: [{ family: "田中", given: ["一郎"] }] }.to_json
    )
  end

  def stub_transaction(status: 200, body: { resourceType: "Bundle", type: "transaction-response" })
    stub_request(:post, "#{upstream_base}/").to_return do |request|
      forwarded << JSON.parse(request.body)
      { status: status, headers: fhir_json, body: body.to_json }
    end
  end

  def login(login_id, password)
    post "/auth/session", params: { login_id: login_id, password: password }, as: :json
    fhir_json.merge("X-CSRF-Token" => response.parsed_body["csrf_token"])
  end

  def login_as_practitioner
    User.create!(login_id: "tanaka", password: "password123", practitioner_fhir_id: "prac-1")
    login("tanaka", "password123")
  end

  def provenances
    forwarded.last["entry"].filter_map { |e| e["resource"] if e.dig("resource", "resourceType") == "Provenance" }
  end

  def write_response(status, etag)
    { resourceType: "Bundle", type: "transaction-response",
      entry: [{ resource: note.merge("id" => "c1"),
                response: { status: status, etag: etag, location: "#{upstream_base}/Composition/c1/_history/1" } },
              { response: { status: "201 Created" } }] }
  end

  it "単体の更新を来歴付きの transaction で送り、単体の更新と同じ応答を返す" do
    stub_transaction(body: write_response("200 OK", 'W/"4"'))
    headers = login_as_practitioner

    put "/fhir/Composition/c1", params: note.to_json, headers: headers.merge("If-Match" => 'W/"3"')

    expect(response).to have_http_status(:ok)
    expect(response.headers["ETag"]).to eq('W/"4"')
    expect(JSON.parse(response.body)["id"]).to eq("c1")
    expect(forwarded.last["entry"][0]["request"]).to eq("method" => "PUT", "url" => "Composition/c1", "ifMatch" => 'W/"3"')
    provenance = provenances.sole
    expect(provenance["target"]).to eq([{ "reference" => "Composition/c1" }])
    expect(provenance.dig("activity", "coding", 0, "code")).to eq("UPDATE")
    expect(provenance.dig("agent", 0, "who")).to eq("reference" => "Practitioner/prac-1", "display" => "田中 一郎")
    expect(provenance["entity"]).to eq([{ "role" => "revision", "what" => { "reference" => "Composition/c1/_history/3" } }])
  end

  it "単体の登録は fullUrl で指す来歴を添え、201 を返す" do
    stub_transaction(body: write_response("201 Created", 'W/"1"'))
    headers = login_as_practitioner

    post "/fhir/Composition", params: note.to_json, headers: headers

    expect(response).to have_http_status(:created)
    expect(response.headers["Location"]).to end_with("/Composition/c1/_history/1")
    provenance = provenances.sole
    expect(provenance["target"]).to eq([{ "reference" => forwarded.last["entry"][0]["fullUrl"] }])
    expect(provenance.dig("activity", "coding", 0, "code")).to eq("CREATE")
    expect(provenance).not_to have_key("entity")
  end

  it "版違いなど上流の失敗はそのまま返す" do
    stub_transaction(status: 412, body: { resourceType: "OperationOutcome", issue: [] })
    headers = login_as_practitioner

    put "/fhir/Composition/c1", params: note.to_json, headers: headers.merge("If-Match" => 'W/"2"')

    expect(response).to have_http_status(:precondition_failed)
    expect(JSON.parse(response.body)["resourceType"]).to eq("OperationOutcome")
  end

  it "医療従事者に紐付かない管理者は、ログイン名を来歴の中に持たせる" do
    stub_transaction(body: write_response("200 OK", 'W/"4"'))
    headers = login("administrator", "s3cret-admin-passphrase")

    put "/fhir/Composition/c1", params: note.to_json, headers: headers

    provenance = provenances.sole
    expect(provenance.dig("agent", 0, "who")).to eq("reference" => "#operator", "display" => "administrator")
    expect(provenance.dig("contained", 0, "name")).to eq([{ "text" => "administrator" }])
    expect(provenance).not_to have_key("entity")
  end

  describe "transaction" do
    def transaction(*entries)
      { resourceType: "Bundle", type: "transaction", entry: entries }.to_json
    end

    def client_provenance(practitioner)
      { fullUrl: "urn:uuid:p", request: { method: "POST", url: "Provenance" },
        resource: { resourceType: "Provenance", target: [{ reference: "Composition/c1" }],
                    agent: [{ type: { coding: [{ code: "enterer" }] }, who: { reference: practitioner } }] } }
    end

    let(:edit) { { resource: note, request: { method: "PUT", url: "Composition/c1", ifMatch: 'W/"3"' } } }

    it "診療記録の書き込みに来歴を末尾へ足す" do
      stub_transaction
      headers = login_as_practitioner

      post "/fhir", params: transaction(edit, { request: { method: "DELETE", url: "Observation/o1" } }), headers: headers

      entries = forwarded.last["entry"]
      expect(entries.first(2).map { |e| e["request"]["url"] }).to eq(["Composition/c1", "Observation/o1"])
      expect(provenances.map { |p| p.dig("activity", "coding", 0, "code") }).to eq(%w[DELETE UPDATE])
    end

    it "画面が本人の来歴を入れていれば足さず、別人を名乗る来歴なら足す" do
      stub_transaction
      headers = login_as_practitioner

      post "/fhir", params: transaction(edit, client_provenance("Practitioner/prac-1")), headers: headers
      expect(provenances.size).to eq(1)

      post "/fhir", params: transaction(edit, client_provenance("Practitioner/other")), headers: headers
      expect(provenances.size).to eq(2)
      expect(provenances.last.dig("agent", 0, "who", "reference")).to eq("Practitioner/prac-1")
    end
  end
end
