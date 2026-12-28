require "faraday"

# チーム医療のチームの初期値(db/seed_data/care_teams.json、docs/care-team-design.md §1)を上流の CareTeam に入れる。
# seeds.rb と migration の両方から呼ぶ。
#
# 種別(category)が同じチームが上流に既にあれば入れない。メンバーは環境ごとの Practitioner を指すので持たせず、
# 管理組織は自院の Organization が設定済みのときだけ付ける。上流に届かなければ、入れたところまでで止めて
# 理由を error に残す(例外にしない。初期値が無くても画面からチームを登録できるため)。
class CareTeamPresets
  Result = Struct.new(:created, :kept, :error, keyword_init: true)

  class UpstreamError < StandardError; end

  JSON_PATH = "db/seed_data/care_teams.json".freeze

  def self.load!(path = Rails.root.join(JSON_PATH), gateway: FhirGateway.new)
    new(JSON.parse(File.read(path)), gateway).load!
  end

  def initialize(teams, gateway)
    @teams = teams
    @gateway = gateway
  end

  def load!
    result = Result.new(created: 0, kept: 0, error: nil)
    managing_organization_id = FacilitySettings.self_organization_id
    @teams.each do |team|
      if registered?(team.dig("category", 0, "coding", 0))
        result.kept += 1
        next
      end

      create!(team, managing_organization_id)
      result.created += 1
    end
    result
  rescue UpstreamError, FhirTokenProvider::TokenError, Faraday::Error, JSON::ParserError => e
    result.error = e.message
    result
  end

  private

  def registered?(coding)
    query = URI.encode_www_form(category: "#{coding['system']}|#{coding['code']}", _summary: "count")
    response = @gateway.forward(method: :get, path: "/CareTeam", query: query, headers: { "Prefer" => "handling=strict" })
    raise UpstreamError, "CareTeam?category=#{coding['code']}: #{response.status}" unless response.success?

    JSON.parse(response.body)["total"].to_i.positive?
  end

  def create!(team, managing_organization_id)
    if managing_organization_id
      team = team.merge("managingOrganization" => [{ "reference" => "Organization/#{managing_organization_id}" }])
    end
    response = @gateway.forward(method: :post, path: "/CareTeam", body: team.to_json,
                                headers: { "Content-Type" => "application/fhir+json" })
    raise UpstreamError, "CareTeam #{team['name']}: #{response.status} #{response.body}" unless response.success?
  end
end
