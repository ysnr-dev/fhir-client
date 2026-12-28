require "rails_helper"

# 上流アクセスは「オーダー検索 1 本(+ 新規の管があれば Specimen 作成の batch 1 本)」で
# あること、検体・採取管ごとのグルーピング、台帳としての Specimen の扱い(再発行は
# 既存の番号、新規は conditional create)、失敗時の例外マッピングを検証する
# (PDF 描画は LabLabelRenderer が担うのでモックする)。
RSpec.describe LabLabelReport do
  let(:base_url) { "http://fhir.example" }
  let(:gateway) do
    FhirGateway.new(
      base_url: base_url, host_header: nil,
      token_provider: FhirTokenProvider.new(base_url: base_url, client_id: nil, client_secret: nil, host_header: nil)
    )
  end

  let(:order) do
    {
      "resourceType" => "ServiceRequest",
      "id" => "o1",
      "category" => [
        { "coding" => [{ "system" => described_class::ORDER_TYPE_SYSTEM, "code" => "lab" }] }
      ],
      "subject" => { "reference" => "Patient/p1" },
      "authoredOn" => "2026-08-08T16:40:00+09:00",
      "occurrenceDateTime" => "2026-08-09"
    }
  end
  let(:patient) { { "resourceType" => "Patient", "id" => "p1" } }

  def item(id, number:, name:, abbreviation: nil, specimen: nil)
    codings = [{ "system" => described_class::ORDER_ITEM_SYSTEM, "code" => id, "display" => name }]
    if abbreviation
      codings << { "system" => described_class::ABBREVIATION_SYSTEM,
                   "code" => abbreviation, "display" => abbreviation }
    end
    resource = {
      "resourceType" => "ServiceRequest",
      "id" => id,
      "identifier" => [{ "system" => described_class::ITEM_NUMBER_SYSTEM, "value" => number.to_s }],
      "code" => { "coding" => codings },
      "basedOn" => [{ "reference" => "ServiceRequest/o1" }]
    }
    if specimen
      resource["contained"] = [
        {
          "resourceType" => "Specimen",
          "id" => "specimen",
          "type" => {
            "coding" => [{ "system" => described_class::JLAC11_SPECIMEN_SYSTEM,
                           "code" => specimen[:code], "display" => specimen[:name] }]
          },
          "container" => [
            { "type" => { "coding" => [{ "system" => described_class::CONTAINER_SYSTEM,
                                         "code" => specimen[:container],
                                         "display" => specimen[:container_name] }] } }
          ]
        }
      ]
      resource["specimen"] = [{ "reference" => "#specimen" }]
    end
    resource
  end

  # 発行済みの管(台帳としての Specimen)。
  def label_specimen(id, number:, specimen_code:, order_id: "o1", received: nil)
    {
      "resourceType" => "Specimen",
      "id" => id,
      "accessionIdentifier" => { "system" => described_class::LABEL_NUMBER_SYSTEM, "value" => number },
      "type" => { "coding" => [{ "system" => described_class::JLAC11_SPECIMEN_SYSTEM,
                                 "code" => specimen_code }] },
      "request" => [{ "reference" => "ServiceRequest/#{order_id}" }]
    }.merge(received ? { "receivedTime" => received } : {})
  end

  let(:search_path) do
    "#{base_url}/ServiceRequest?_id=o1&_count=100&_include=ServiceRequest%3Asubject" \
      "&_revinclude%3Aiterate=ServiceRequest%3Abased-on&_revinclude=Specimen%3Arequest"
  end

  # 管の鍵を条件にした conditional create。
  def key_condition(*parts)
    "identifier=#{CGI.escape("#{described_class::TUBE_KEY_SYSTEM}|#{parts.join('/')}")}"
  end

  def searchset(resources)
    { "resourceType" => "Bundle", "type" => "searchset",
      "entry" => resources.map { |r| { "resource" => r } } }
  end

  # オーダー検索の応答。患者は _include、明細と発行済み Specimen は _revinclude で混ざって返る。
  def stub_search(items = [], specimens: [], order_body: order, include_patient: true, status: 200)
    resources = [order_body].compact + (include_patient ? [patient] : []) + items + specimens
    stub_request(:get, search_path).to_return(status: status, body: searchset(resources).to_json)
  end

  # Specimen 作成の batch。上流の採番(Fhir::AccessionAssigner)を模して、値なしの
  # accessionIdentifier に 11 桁の番号を埋めて返す。
  def stub_specimen_batch
    counter = 0
    stub_request(:post, "#{base_url}/")
      .to_return do |request|
        entries = JSON.parse(request.body)["entry"].map do |entry|
          resource = entry["resource"]
          counter += 1
          resource["accessionIdentifier"]["value"] ||= format("%011d", counter)
          { "response" => { "status" => "201 Created" }, "resource" => resource }
        end
        { status: 200, body: { "resourceType" => "Bundle", "type" => "batch-response",
                               "entry" => entries }.to_json }
      end
  end

  it "groups items by specimen and creates one label Specimen per new tube" do
    search = stub_search([
      item("i1", number: 1, name: "末梢血液一般検査", abbreviation: "CBC",
           specimen: { code: "212", name: "全血", container: "T03", container_name: "EDTA管" }),
      item("i3", number: 3, name: "AST(GOT)", abbreviation: "AST",
           specimen: { code: "250", name: "血清", container: "T01", container_name: "分離剤管" }),
      item("i2", number: 2, name: "総蛋白(TP)", abbreviation: "TP",
           specimen: { code: "250", name: "血清", container: "T01", container_name: "分離剤管" })
    ])
    create = stub_specimen_batch

    captured = nil
    renderer = instance_double(Reports::LabLabelRenderer, render: "%PDF")
    expect(Reports::LabLabelRenderer).to receive(:new) do |args|
      captured = args
      renderer
    end

    expect(described_class.new("o1", gateway: gateway).generate).to eq("%PDF")

    labels = captured[:labels]
    expect(labels.map { |l| l[:group].specimen_code }).to eq(%w[212 250])
    # 明細番号順に項目が並ぶ(略称優先)。
    expect(labels[0][:group].item_labels).to eq(["CBC"])
    expect(labels[1][:group].item_labels).to eq(%w[TP AST])
    expect(labels.map { |l| l[:number] }).to all(match(/\A\d{11}\z/))
    expect(labels.map { |l| l[:number] }.uniq.length).to eq(2)

    expect(search).to have_been_requested.once
    # 管 1 本 = Specimen 1 件。新規の管はまとめて 1 つの batch で、二重発行対策の
    # conditional create として作られる。
    expect(create).to have_been_requested.once
    expect(
      a_request(:post, "#{base_url}/").with { |req|
        bundle = JSON.parse(req.body)
        requests = bundle["entry"].map { |e| e["request"] }
        bodies = bundle["entry"].map { |e| e["resource"] }
        bundle["type"] == "batch" &&
          requests == [
            { "method" => "POST", "url" => "Specimen", "ifNoneExist" => key_condition("o1", "212", "T03", "") },
            { "method" => "POST", "url" => "Specimen", "ifNoneExist" => key_condition("o1", "250", "T01", "") }
          ] &&
          bodies.all? do |body|
            # 番号は送らない(上流が作成時に採番する)。
            body.dig("accessionIdentifier", "system") == described_class::LABEL_NUMBER_SYSTEM &&
              body.dig("accessionIdentifier", "value").nil? &&
              body["request"] == [{ "reference" => "ServiceRequest/o1" }] &&
              body.dig("subject", "reference") == "Patient/p1" &&
              body["status"].nil?
          end
      }
    ).to have_been_made.once
  end

  it "creates only the missing tubes and keeps the label order" do
    stub_search(
      [item("i1", number: 1, name: "末梢血液一般検査",
            specimen: { code: "212", name: "全血", container: "T03", container_name: "EDTA管" }),
       item("i2", number: 2, name: "総蛋白(TP)",
            specimen: { code: "250", name: "血清", container: "T01", container_name: "分離剤管" })],
      specimens: [label_specimen("sp2", number: "00000000789", specimen_code: "250")]
    )
    stub_specimen_batch

    captured = nil
    allow(Reports::LabLabelRenderer).to receive(:new) do |args|
      captured = args
      instance_double(Reports::LabLabelRenderer, render: "%PDF")
    end

    described_class.new("o1", gateway: gateway).generate

    expect(captured[:labels].map { |l| l[:group].specimen_code }).to eq(%w[212 250])
    expect(captured[:labels].map { |l| l[:number] }).to eq(%w[00000000001 00000000789])
    expect(
      a_request(:post, "#{base_url}/").with { |req|
        JSON.parse(req.body)["entry"].map { |e| e.dig("request", "ifNoneExist") } ==
          [key_condition("o1", "212", "T03", "")]
      }
    ).to have_been_made.once
  end

  describe "外注に出す管" do
    let(:serum) { { code: "250", name: "血清", container: "T01", container_name: "分離剤管" } }
    let(:lab) { { "reference" => "Organization/lab1", "display" => "検査センター" } }

    def capture_labels
      captured = nil
      allow(Reports::LabLabelRenderer).to receive(:new) do |args|
        captured = args
        instance_double(Reports::LabLabelRenderer, render: "%PDF")
      end
      yield
      captured[:labels]
    end

    it "splits the same specimen into an in-house tube and an outsourced tube" do
      stub_search([
        item("i1", number: 1, name: "AST", specimen: serum).merge("performer" => [lab]),
        item("i2", number: 2, name: "TP", specimen: serum),
        item("i3", number: 3, name: "ALT", specimen: serum).merge("performer" => [lab])
      ])
      stub_specimen_batch

      labels = capture_labels { described_class.new("o1", gateway: gateway).generate }

      # 同じ検体は院内の管が先。
      expect(labels.map { |l| [l[:group].outsource_id, l[:group].outsource_name, l[:group].item_labels] })
        .to eq([["", "", ["TP"]], ["lab1", "検査センター", %w[AST ALT]]])
      expect(labels.map { |l| l[:number] }.uniq.length).to eq(2)
      expect(
        a_request(:post, "#{base_url}/").with { |req|
          entries = JSON.parse(req.body)["entry"]
          entries.map { |e| e.dig("request", "ifNoneExist") } == [
            key_condition("o1", "250", "T01", ""),
            key_condition("o1", "250", "T01", "lab1")
          ] &&
            entries.map { |e| e.dig("resource", "identifier") } == [
              [{ "system" => described_class::TUBE_KEY_SYSTEM, "value" => "o1/250/T01/" }],
              [{ "system" => described_class::TUBE_KEY_SYSTEM, "value" => "o1/250/T01/lab1" },
               { "system" => described_class::TUBE_DESTINATION_SYSTEM, "value" => "lab1" }]
            ]
        }
      ).to have_been_made.once
    end

    it "matches issued tubes by destination and creates only the missing one" do
      issued = label_specimen("s1", number: "00000000017", specimen_code: "250")
      stub_search(
        [item("i1", number: 1, name: "AST", specimen: serum).merge("performer" => [lab]),
         item("i2", number: 2, name: "TP", specimen: serum)],
        specimens: [issued]
      )
      stub_specimen_batch

      labels = capture_labels { described_class.new("o1", gateway: gateway).generate }

      # 行き先の識別子が無い発行済みの管は院内の管。
      expect(labels.map { |l| l[:group].outsource_id }).to eq(["", "lab1"])
      expect(labels[0][:number]).to eq("00000000017")
      expect(
        a_request(:post, "#{base_url}/").with { |req|
          JSON.parse(req.body)["entry"].map { |e| e.dig("request", "ifNoneExist") } ==
            [key_condition("o1", "250", "T01", "lab1")]
        }
      ).to have_been_made.once
    end
  end

  describe "セットの管" do
    let(:serum) { { code: "250", name: "血清", container: "T01", container_name: "分離剤管" } }
    let(:plasma) { { code: "245", name: "血漿", container: "T06", container_name: "血糖管" } }
    let(:blood) { { code: "212", name: "全血", container: "T03", container_name: "EDTA管" } }

    def member(id, parent, **options)
      item(id, **options).merge("basedOn" => [{ "reference" => "ServiceRequest/#{parent}" }])
    end

    def labels_of(items, specimens: [])
      captured = nil
      allow(Reports::LabLabelRenderer).to receive(:new) do |args|
        captured = args
        instance_double(Reports::LabLabelRenderer, render: "%PDF")
      end
      stub_search(items, specimens: specimens)
      stub_specimen_batch
      described_class.new("o1", gateway: gateway).generate
      captured[:labels].map { |l| [l[:group].specimen_code, l[:group].outsource_id, l[:group].item_labels, l[:number]] }
    end

    # 術前セット ← 血算(全血) ← WBC、生化セット ← TP(血清)・血糖(血漿)
    let(:nested_set) do
      [
        item("set", number: 1, name: "術前セット"),
        member("cbc", "set", number: 2, name: "血算", specimen: blood),
        member("wbc", "cbc", number: 3, name: "WBC", specimen: blood),
        member("chem", "set", number: 4, name: "生化セット"),
        member("tp", "chem", number: 5, name: "TP", specimen: serum),
        member("glu", "chem", number: 6, name: "血糖", specimen: plasma)
      ]
    end

    it "splits a set by the specimens of its members, down to nested sets" do
      expect(labels_of(nested_set).map { |l| l.first(3) })
        .to eq([["212", "", ["血算"]], ["245", "", ["血糖"]], ["250", "", ["TP"]]])
    end

    it "prints the panel name when all members go into one tube" do
      items = [item("liver", number: 1, name: "肝機能セット"),
               member("ast", "liver", number: 2, name: "AST", specimen: serum),
               member("alt", "liver", number: 3, name: "ALT", specimen: serum)]

      expect(labels_of(items).map { |l| l.first(3) }).to eq([["250", "", ["肝機能セット"]]])
    end

    it "splits the outsourced members of a set into their own tube" do
      items = [item("anemia", number: 1, name: "貧血セット"),
               member("fe", "anemia", number: 2, name: "Fe", specimen: serum),
               member("b12", "anemia", number: 3, name: "VB12", specimen: serum)
                 .merge("performer" => [{ "reference" => "Organization/lab1", "display" => "検査センター" }])]

      expect(labels_of(items).map { |l| l.first(3) }).to eq([["250", "", ["Fe"]], ["250", "lab1", ["VB12"]]])
    end

    it "splits the same specimen by container" do
      items = [item("a", number: 1, name: "TP", specimen: serum),
               item("b", number: 2, name: "遮光項目", specimen: serum.merge(container: "T10", container_name: "遮光管"))]

      labels = labels_of(items)

      expect(labels.map { |l| l[2] }).to eq([["TP"], ["遮光項目"]])
      expect(labels.map(&:last).uniq.length).to eq(2)
    end

    it "keeps the printed tube of an order whose set was issued as one unspecified tube" do
      issued = label_specimen("s1", number: "00000000017", specimen_code: "250").except("type")

      expect(labels_of(nested_set, specimens: [issued])).to eq([["", "", ["術前セット"], "00000000017"]])
      expect(a_request(:post, "#{base_url}/")).not_to have_been_made
    end

    it "does not take a tube of an item without a specimen for the tube of a set" do
      issued = label_specimen("s1", number: "00000000017", specimen_code: "250").except("type")
      items = nested_set + [item("other", number: 9, name: "検体なし項目")]

      expect(labels_of(items, specimens: [issued]).map(&:first)).to eq(["212", "245", "250", ""])
    end
  end

  it "raises UpstreamError when a Specimen create in the batch fails" do
    stub_search([item("i1", number: 1, name: "末梢血液一般検査",
                      specimen: { code: "212", name: "全血", container: "T03", container_name: "EDTA管" })])
    stub_request(:post, "#{base_url}/").to_return(status: 200, body: {
      "resourceType" => "Bundle", "type" => "batch-response",
      "entry" => [{ "response" => { "status" => "422 Unprocessable Content" } }]
    }.to_json)

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::UpstreamError)
  end

  it "reuses the numbers of already issued Specimens (reprint creates nothing)" do
    stub_search(
      [item("i1", number: 1, name: "末梢血液一般検査",
            specimen: { code: "212", name: "全血", container: "T03", container_name: "EDTA管" })],
      specimens: [label_specimen("sp1", number: "00000000456", specimen_code: "212")]
    )
    create = stub_specimen_batch

    captured = nil
    allow(Reports::LabLabelRenderer).to receive(:new) do |args|
      captured = args
      instance_double(Reports::LabLabelRenderer, render: "%PDF")
    end

    described_class.new("o1", gateway: gateway).generate

    expect(captured[:labels].map { |l| l[:number] }).to eq(["00000000456"])
    expect(create).not_to have_been_requested
  end

  it "raises NotFound when the order does not exist" do
    stub_search(order_body: nil, include_patient: false)

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::NotFound)
  end

  it "raises UpstreamError when the patient is not included" do
    stub_search([item("i1", number: 1, name: "末梢血液一般検査")], include_patient: false)

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::UpstreamError, %r{Patient/p1})
  end

  it "raises UpstreamError when the order search fails" do
    stub_search(status: 500)

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::UpstreamError)
  end

  it "raises NotLabOrder for a non-lab ServiceRequest" do
    stub_search(order_body: order.merge("category" => []))

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::NotLabOrder)
  end

  it "raises NoLabelTarget when the order has no items" do
    stub_search([])

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::NoLabelTarget)
  end

  describe "複数オーダーの一括発行" do
    let(:blood) { { code: "212", name: "全血", container: "T03", container_name: "EDTA管" } }
    let(:serum) { { code: "250", name: "血清", container: "T01", container_name: "分離剤管" } }
    let(:order2) { order.merge("id" => "o2", "subject" => { "reference" => "Patient/p2" }, "priority" => "urgent") }
    let(:patient2) { { "resourceType" => "Patient", "id" => "p2" } }

    def item_of(order_id, id, specimen)
      item(id, number: 1, name: id, specimen: specimen)
        .merge("basedOn" => [{ "reference" => "ServiceRequest/#{order_id}" }])
    end

    def stub_two_orders(specimens: [])
      resources = [order, order2, patient, patient2,
                   item_of("o1", "i1", blood), item_of("o1", "i2", serum), item_of("o2", "i3", blood)] + specimens
      stub_request(:get, "#{base_url}/ServiceRequest")
        .with(query: hash_including("_id" => "o2,o1"))
        .to_return(status: 200, body: searchset(resources).to_json)
    end

    def capture_labels
      captured = nil
      allow(Reports::LabLabelRenderer).to receive(:new) do |args|
        captured = args
        instance_double(Reports::LabLabelRenderer, render: "%PDF")
      end
      yield
      captured[:labels]
    end

    it "prints only unissued tubes across orders, in the given order, with one create batch" do
      stub_two_orders(specimens: [label_specimen("sp1", number: "00000000111", specimen_code: "212")])
      create = stub_specimen_batch

      labels = capture_labels { described_class.new(%w[o2 o1], scope: "unissued", gateway: gateway).generate }

      expect(labels.map { |l| [l[:order]["id"], l[:patient]["id"], l[:group].specimen_code] })
        .to eq([%w[o2 p2 212], %w[o1 p1 250]])
      expect(create).to have_been_requested.once
      expect(
        a_request(:post, "#{base_url}/").with { |req|
          JSON.parse(req.body)["entry"].map { |e| e.dig("request", "ifNoneExist") } ==
            [key_condition("o2", "212", "T03", ""), key_condition("o1", "250", "T01", "")]
        }
      ).to have_been_made.once
    end

    it "reprints only issued tubes that have not arrived and creates nothing" do
      stub_two_orders(specimens: [
        label_specimen("sp1", number: "00000000111", specimen_code: "212"),
        label_specimen("sp2", number: "00000000222", specimen_code: "250",
                       received: "2026-08-09T10:00:00+09:00"),
        label_specimen("sp3", number: "00000000333", specimen_code: "212", order_id: "o2")
      ])
      create = stub_specimen_batch

      labels = capture_labels { described_class.new(%w[o2 o1], scope: "issued", gateway: gateway).generate }

      expect(labels.map { |l| l[:number] }).to eq(%w[00000000333 00000000111])
      expect(create).not_to have_been_requested
    end

    it "raises NoLabelTarget when no tube falls in the scope" do
      stub_two_orders

      expect { described_class.new(%w[o2 o1], scope: "issued", gateway: gateway).generate }
        .to raise_error(described_class::NoLabelTarget)
    end

    it "splits long id lists into several searches" do
      stub_const("#{described_class}::SEARCH_SLICE", 1)
      first = stub_request(:get, "#{base_url}/ServiceRequest")
              .with(query: hash_including("_id" => "o1"))
              .to_return(status: 200, body: searchset([order, patient, item_of("o1", "i1", blood)]).to_json)
      second = stub_request(:get, "#{base_url}/ServiceRequest")
               .with(query: hash_including("_id" => "o2"))
               .to_return(status: 200, body: searchset([order2, patient2, item_of("o2", "i3", blood)]).to_json)
      stub_specimen_batch

      labels = capture_labels { described_class.new(%w[o1 o2], scope: "unissued", gateway: gateway).generate }

      expect(labels.map { |l| l[:order]["id"] }).to eq(%w[o1 o2])
      expect(first).to have_been_requested.once
      expect(second).to have_been_requested.once
    end
  end

  it "renders with the bundled layout file (no DB registration involved)" do
    stub_search([item("i1", number: 1, name: "末梢血液一般検査", abbreviation: "CBC",
                      specimen: { code: "212", name: "全血", container: "T03", container_name: "EDTA管" })])
    stub_specimen_batch

    captured = nil
    renderer = instance_double(Reports::LabLabelRenderer, render: "%PDF")
    expect(Reports::LabLabelRenderer).to receive(:new) do |args|
      captured = args
      renderer
    end

    described_class.new("o1", gateway: gateway).generate

    expect(captured[:layout_path]).to eq(described_class::LAYOUT_PATH)
    expect(described_class::LAYOUT_PATH).to exist
  end
end
