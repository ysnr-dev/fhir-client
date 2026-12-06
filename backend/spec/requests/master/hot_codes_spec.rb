require "rails_helper"

RSpec.describe "Master::HotCodes", type: :request do
  def valid_attrs(overrides = {})
    { hot_code: "999999999", hot7_code: "9999999", sales_name: "テスト薬" }.merge(overrides)
  end

  describe "POST /master/hot_codes/import" do
    it "imports the uploaded file and replaces existing data" do
      file = fixture_file_upload("hot_code_sample.txt", "text/plain")

      post "/master/hot_codes/import", params: { file: file }

      expect(response).to have_http_status(:ok)
      expect(JSON.parse(response.body)["imported"]).to eq(3)
      expect(Master::HotCode.count).to eq(3)
    end

    it "returns 422 when file is missing" do
      post "/master/hot_codes/import", params: {}

      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "GET /master/hot_codes?vaccine=true" do
    it "returns vaccines by drug class, including products without a price code or the word in the name" do
      Master::HotCode.create!(valid_attrs(hot_code: "100000001", sales_name: "コミナティ筋注", individual_medicine_code: "631341DA1020"))
      Master::HotCode.create!(valid_attrs(hot_code: "100000002", sales_name: "ビームゲン注０．５ｍＬ", yakka_code: "6313402A1036"))
      Master::HotCode.create!(valid_attrs(hot_code: "100000003", sales_name: "ゴービック水性懸濁注シリンジ", individual_medicine_code: "636140AG1020"))
      Master::HotCode.create!(valid_attrs(hot_code: "100000004", sales_name: "ロキソニン錠６０ｍｇ", yakka_code: "1149019F1560"))

      get "/master/hot_codes", params: { vaccine: "true", per: 100 }

      expect(response).to have_http_status(:ok)
      expect(JSON.parse(response.body)["items"].map { |i| i["hot_code"] }).to eq(%w[100000001 100000002 100000003])
    end

    it "returns injectable vaccines without either code by name" do
      Master::HotCode.create!(valid_attrs(hot_code: "100000005", sales_name: "黄熱ワクチン", category: "注"))
      Master::HotCode.create!(valid_attrs(hot_code: "100000006", sales_name: "成人用沈降ジフテリアトキソイド", category: "注"))
      Master::HotCode.create!(valid_attrs(hot_code: "100000007", sales_name: "生理食塩液", category: "注"))
      Master::HotCode.create!(valid_attrs(hot_code: "100000008", sales_name: "ワクチン外用", category: "外"))

      get "/master/hot_codes", params: { vaccine: "true", per: 100 }

      expect(JSON.parse(response.body)["items"].map { |i| i["hot_code"] }).to eq(%w[100000005 100000006])
    end
  end

  describe "CRUD" do
    it "creates, reads, updates, lists, and deletes a record" do
      post "/master/hot_codes", params: valid_attrs, as: :json
      expect(response).to have_http_status(:created)
      id = JSON.parse(response.body)["id"]

      get "/master/hot_codes/#{id}"
      expect(response).to have_http_status(:ok)
      expect(JSON.parse(response.body)["sales_name"]).to eq("テスト薬")

      patch "/master/hot_codes/#{id}", params: { sales_name: "更新済み" }, as: :json
      expect(response).to have_http_status(:ok)
      expect(JSON.parse(response.body)["sales_name"]).to eq("更新済み")

      get "/master/hot_codes", params: { sales_name: "更新済み" }
      body = JSON.parse(response.body)
      expect(body["total"]).to eq(1)
      expect(body["items"].size).to eq(1)

      delete "/master/hot_codes/#{id}"
      expect(response).to have_http_status(:no_content)

      get "/master/hot_codes/#{id}"
      expect(response).to have_http_status(:not_found)
    end

    it "returns 422 when hot_code is missing" do
      post "/master/hot_codes", params: { sales_name: "無効" }, as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end
  end
end
