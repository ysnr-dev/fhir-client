require "rails_helper"

RSpec.describe CareTeamPresets do
  let(:base_url) { "http://fhir.example" }
  let(:gateway) do
    provider = FhirTokenProvider.new(base_url: base_url, client_id: nil, client_secret: nil, host_header: nil)
    FhirGateway.new(base_url: base_url, host_header: nil, token_provider: provider)
  end
  let(:path) { Rails.root.join(described_class::JSON_PATH) }

  after { FhirGateway.reset_connections! }

  def stub_count(kind, total)
    stub_request(:get, "#{base_url}/CareTeam")
      .with(query: { category: "http://fhir-client.local/CodeSystem/care-team-kind|#{kind}", _summary: "count" })
      .to_return(status: 200, body: { resourceType: "Bundle", total: total }.to_json)
  end

  it "上流に無い種別のチームだけを、メンバー無しで作る" do
    %w[nst pressure-ulcer ast pharmacy].each { |kind| stub_count(kind, 1) }
    %w[radiology medical-office].each { |kind| stub_count(kind, 0) }
    FacilitySettings.current.update!(self_organization_fhir_id: "org-1")
    posted = []
    stub_request(:post, "#{base_url}/CareTeam").to_return do |request|
      posted << JSON.parse(request.body)
      { status: 201, body: "{}" }
    end

    result = described_class.load!(path, gateway: gateway)

    expect(result).to have_attributes(created: 2, kept: 4, error: nil)
    expect(posted.map { |team| team["name"] }).to eq(%w[放射線部 医事課])
    expect(posted).to all(include("managingOrganization" => [{ "reference" => "Organization/org-1" }]))
    expect(posted.any? { |team| team.key?("participant") }).to be(false)
  end

  it "検索が失敗したら作らずに止め、理由を返す" do
    stub_request(:get, %r{\A#{base_url}/CareTeam}).to_return(status: 503, body: "")

    result = described_class.load!(path, gateway: gateway)

    expect(result).to have_attributes(created: 0, kept: 0, error: "CareTeam?category=nst: 503")
    expect(a_request(:post, "#{base_url}/CareTeam")).not_to have_been_made
  end

  it "上流に届かなくても例外にしない" do
    stub_request(:get, %r{\A#{base_url}/CareTeam}).to_timeout

    expect(described_class.load!(path, gateway: gateway).error).to be_present
  end
end
