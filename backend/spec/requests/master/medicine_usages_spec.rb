require "rails_helper"

RSpec.describe "Master::MedicineUsages", type: :request do
  def valid_attrs(overrides = {})
    { usage_code: "9999999999999999", usage_name: "テスト用法" }.merge(overrides)
  end

  describe "POST /master/medicine_usages/import" do
    it "imports the uploaded xlsx file" do
      file = fixture_file_upload(
        "medicine_usages_sample.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      )

      post "/master/medicine_usages/import", params: { file: file }

      expect(response).to have_http_status(:ok)
      expect(JSON.parse(response.body)["imported"]).to eq(1803)
      expect(Master::MedicineUsage.count).to eq(1803)
    end

    it "returns 422 when file is missing" do
      post "/master/medicine_usages/import", params: {}

      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "CRUD" do
    it "creates, reads, updates, lists, and deletes a record" do
      post "/master/medicine_usages", params: valid_attrs, as: :json
      expect(response).to have_http_status(:created)
      id = JSON.parse(response.body)["id"]

      get "/master/medicine_usages/#{id}"
      expect(JSON.parse(response.body)["usage_name"]).to eq("テスト用法")

      patch "/master/medicine_usages/#{id}", params: { usage_name: "更新後" }, as: :json
      expect(JSON.parse(response.body)["usage_name"]).to eq("更新後")

      get "/master/medicine_usages", params: { usage_name: "更新後" }
      expect(JSON.parse(response.body)["total"]).to eq(1)

      delete "/master/medicine_usages/#{id}"
      expect(response).to have_http_status(:no_content)
    end

    it "returns 422 when usage_code is missing" do
      post "/master/medicine_usages", params: { usage_name: "無効" }, as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "GET /master/medicine_usages (表記ゆれ検索)" do
    before do
      Master::MedicineUsage.create!(usage_code: "1013044400000000", usage_name: "１日３回朝昼夕食後")
      Master::MedicineUsage.create!(usage_code: "2A05000100000000", usage_name: "ネブライザー")
    end

    def usage_names_for(query)
      get "/master/medicine_usages", params: { usage_name: query }
      JSON.parse(response.body)["items"].map { |i| i["usage_name"] }
    end

    it "半角数字で全角数字の用法名にヒットする" do
      expect(usage_names_for("1日3回")).to eq(["１日３回朝昼夕食後"])
    end

    it "ひらがなでカタカナの用法名にヒットする" do
      expect(usage_names_for("ねぶらいざー")).to eq(["ネブライザー"])
    end
  end

  describe "GET /master/medicine_usages (区分フィルタ)" do
    before do
      Master::MedicineUsage.create!(
        usage_code: "1011000000000000", usage_name: "内服A",
        basic_usage_category_code: "1", basic_usage_category: "内服",
        detailed_usage_category_code: "A", detailed_usage_category: "経口"
      )
      Master::MedicineUsage.create!(
        usage_code: "2A05000000000000", usage_name: "外用B",
        basic_usage_category_code: "2", basic_usage_category: "外用",
        detailed_usage_category_code: "H", detailed_usage_category: "点眼"
      )
    end

    it "filters by each category independently" do
      get "/master/medicine_usages", params: { basic_usage_category: "内服" }
      body = JSON.parse(response.body)
      expect(body["total"]).to eq(1)
      expect(body["items"].first["usage_name"]).to eq("内服A")

      get "/master/medicine_usages", params: { detailed_usage_category: "点眼" }
      expect(JSON.parse(response.body)["items"].map { |i| i["usage_name"] }).to eq(["外用B"])
    end
  end

  describe "GET /master/medicine_usages (件数)" do
    it "投与方法の用法を 1 ページで全件返せる" do
      now = Time.current
      Master::MedicineUsage.insert_all!(
        Array.new(120) { |i| { usage_code: format("%016d", i), usage_name: "用法#{i}", created_at: now, updated_at: now } }
      )

      get "/master/medicine_usages", params: { per: 2000 }

      body = JSON.parse(response.body)
      expect(body["total"]).to eq(120)
      expect(body["items"].size).to eq(120)
    end
  end

  describe "GET /master/medicine_usages/categories" do
    def create_usage(code, basic_code, basic, detailed_code = nil, detailed = nil)
      Master::MedicineUsage.create!(
        usage_code: code, usage_name: "用法#{code}",
        basic_usage_category_code: basic_code, basic_usage_category: basic,
        detailed_usage_category_code: detailed_code, detailed_usage_category: detailed
      )
    end

    it "基本用法区分ごとに詳細区分を区分コード順で返す" do
      create_usage("2A00000000000000", "2", "外用", "A", "貼付")
      create_usage("1100000000000000", "1", "内服", "1", "舌下")
      create_usage("1000000000000000", "1", "内服", "0", "経口")
      create_usage("1010000000000000", "1", "内服", "0", "経口")
      create_usage("4000000000000000", "4", "注入")
      Master::MedicineUsage.create!(usage_code: "9000000000000000", usage_name: "区分の無い用法")

      get "/master/medicine_usages/categories"

      expect(response).to have_http_status(:ok)
      expect(JSON.parse(response.body)).to eq([
        { "basic_usage_category" => "内服", "detailed_usage_categories" => %w[経口 舌下] },
        { "basic_usage_category" => "外用", "detailed_usage_categories" => %w[貼付] },
        { "basic_usage_category" => "注入", "detailed_usage_categories" => [] }
      ])
    end
  end
end
