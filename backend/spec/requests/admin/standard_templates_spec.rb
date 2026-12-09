require "rails_helper"

RSpec.describe "Admin::StandardTemplates", type: :request do
  describe "GET /admin/standard_templates" do
    it "lists every standard template with what the screen needs to match it" do
      get "/admin/standard_templates"

      expect(response).to have_http_status(:ok)
      items = response.parsed_body["items"]
      expect(items.map { |i| i["key"] }).to all(be_present)
      expect(items.map { |i| i["key"] }.uniq.size).to eq(items.size)

      hbcr = items.find { |i| i["key"] == "hbcr-01" }
      expect(hbcr).to include(
        "kind" => "questionnaire",
        "title" => "院内がん登録 標準登録様式 2016年版",
        "url" => "http://fhir-client.local/Questionnaire/hbcr-01",
        "version" => "2016.1",
        "report_layout" => false
      )
      surgery = items.find { |i| i["key"] == "sur-preop-01" }
      expect(surgery["category"]).to eq("code" => "9c4e1f37-8a52-4bd6-b071-3f8e2a5c9d14", "name" => "手術")
      expect(items.find { |i| i["key"] == "nutrition-plan-01" }["report_layout"]).to be(true)

      form = items.find { |i| i["key"] == "referral-form-01" }
      expect(form).to include("kind" => "form", "title" => "診療情報提供書")
      expect(form["category"]).to include("name" => "紹介状")
      expect(items.find { |i| i["key"] == "referral-word-01" }).to include("kind" => "office", "title" => "診療情報提供書(Word)")
    end
  end

  describe "GET /admin/standard_templates/:key" do
    it "returns a questionnaire with its report layout in the export wrapper shape" do
      get "/admin/standard_templates/nutrition-plan-01"

      body = response.parsed_body
      expect(body["kind"]).to eq("questionnaire")
      expect(body.dig("questionnaire", "resourceType")).to eq("Questionnaire")
      expect(body.dig("reportLayout", "name")).to eq("栄養管理計画書")
      expect(JSON.parse(body.dig("reportLayout", "tlf"))).to include("items")
      expect(JSON.parse(body.dig("reportLayout", "mapping"))).to be_present
    end

    it "omits the report layout for a questionnaire without one" do
      get "/admin/standard_templates/family-01"

      expect(response.parsed_body).not_to have_key("reportLayout")
    end

    it "returns a document form in the export format" do
      get "/admin/standard_templates/referral-form-01"

      expect(response.parsed_body.dig("form", "format")).to eq("document-form-template")
    end

    it "returns an office document as base64" do
      get "/admin/standard_templates/referral-word-01"

      body = response.parsed_body
      expect(body).to include("kind" => "office", "file_name" => "referral-word-01.docx")
      expect(Base64.strict_decode64(body["file_data"])[0, 2]).to eq("PK")
    end

    it "returns 404 for an unknown key" do
      get "/admin/standard_templates/nothing-01"

      expect(response).to have_http_status(:not_found)
    end
  end

  describe "manifest" do
    let(:manifest) { JSON.parse(StandardTemplates::MANIFEST_PATH.read) }
    let(:listed) do
      manifest.values.flatten.flat_map { |spec| spec.values_at("file", "tlf", "mapping").compact }
    end

    it "lists every file in the directory, and only existing files" do
      files = Dir.children(StandardTemplates::DIR) - ["manifest.json"]
      expect(listed).to match_array(files)
    end

    it "gives each questionnaire a unique canonical" do
      canonicals = manifest["questionnaires"].map do |spec|
        questionnaire = JSON.parse(StandardTemplates::DIR.join(spec["file"]).read)
        expect(questionnaire["resourceType"]).to eq("Questionnaire")
        "#{questionnaire['url']}|#{questionnaire['version']}"
      end
      expect(canonicals.uniq.size).to eq(canonicals.size)
    end

    it "pairs each report layout with the template's linkIds" do
      manifest["questionnaires"].select { |spec| spec["tlf"] }.each do |spec|
        questionnaire = JSON.parse(StandardTemplates::DIR.join(spec["file"]).read)
        link_ids = []
        collect = ->(items) { Array(items).each { |item| link_ids << item["linkId"]; collect.(item["item"]) } }
        collect.(questionnaire["item"])
        layout = ReportLayout.new(
          name: spec["file"], questionnaire_url: questionnaire["url"], questionnaire_version: questionnaire["version"],
          tlf: StandardTemplates::DIR.join(spec["tlf"]).read,
          mapping: spec["mapping"] ? StandardTemplates::DIR.join(spec["mapping"]).read : ""
        )
        expect(layout).to be_valid, "#{spec['tlf']}: #{layout.errors.full_messages.join(', ')}"

        block_ids = JSON.parse(layout.tlf)["items"].select { |item| item["type"] == "text-block" }.pluck("id")
        known = link_ids.map { |id| Reports::ItemIdMapper.convert(id) } + Reports::LayoutMapping::RESERVED_META_IDS
        expect(block_ids - known).to be_empty, "#{spec['tlf']} has blocks without a linkId: #{(block_ids - known).join(', ')}"
        rule_link_ids = JSON.parse(layout.mapping.presence || "[]").filter_map { |rule| rule["linkId"] }
        expect(rule_link_ids - link_ids).to be_empty, "#{spec['mapping']} names unknown linkIds"
      end
    end

    it "includes the templates the facility settings point at by default" do
      urls = manifest["questionnaires"].map { |spec| JSON.parse(StandardTemplates::DIR.join(spec["file"]).read)["url"] }
      defaults = FacilitySettings::SETTINGS.values
        .map { |definition| definition[:default] }
        .grep(Hash)
        .flat_map { |value| value.select { |k, v| k.to_s.end_with?("template") && v.present? }.values }
      expect(defaults).not_to be_empty
      expect(urls).to include(*defaults)
    end
  end
end
