require "rails_helper"

RSpec.describe "Master::VaccineTypes", type: :request do
  def with_admin_token(token)
    previous = ENV["ADMIN_TOKEN"]
    token.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = token
    yield
  ensure
    previous.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = previous
  end

  it "lists types in display order with their products and filters by enabled" do
    Master::VaccineType.create!(code: "mr", name: "麻しん風しん混合", display_order: 20)
    Master::VaccineType.create!(code: "dpt", name: "三種混合", display_order: 15, enabled: false)
    influenza = Master::VaccineType.create!(code: "influenza", name: "インフルエンザ", seasonal: true, dose_ml: 0.5, display_order: 10)
    influenza.products.create!(hot_code: "182000302", name: "インフルエンザＨＡワクチン“化血研”", manufacturer: "ＫＭバイオロジクス")

    with_admin_token(nil) { get "/master/vaccine_types" }
    expect(response).to have_http_status(:ok)
    items = response.parsed_body["items"]
    expect(items.map { |i| i["code"] }).to eq(%w[influenza dpt mr])
    expect(items.first["dose_ml"]).to eq(0.5)
    expect(items.first["products"].map { |p| p["hot_code"] }).to eq(%w[182000302])

    with_admin_token(nil) { get "/master/vaccine_types", params: { enabled: "true" } }
    expect(response.parsed_body["items"].map { |i| i["code"] }).to eq(%w[influenza mr])
  end

  it "creates, updates by code and rejects a bad program" do
    with_admin_token(nil) do
      post "/master/vaccine_types",
           params: { code: "hpv", name: "HPV", program: "routine-a", route: "IM", interval_days: 60, live: false,
                     age_from_months: 144, age_to_months: 192 }, as: :json
    end
    expect(response).to have_http_status(:created)
    expect(response.parsed_body).to include("interval_days" => 60, "live" => false,
                                            "age_from_months" => 144, "age_to_months" => 192)

    with_admin_token(nil) { patch "/master/vaccine_types/hpv", params: { age_to_months: 100 }, as: :json }
    expect(response).to have_http_status(:unprocessable_content)

    with_admin_token(nil) { patch "/master/vaccine_types/hpv", params: { program: nil, seasonal: true }, as: :json }
    expect(response).to have_http_status(:ok)
    expect(Master::VaccineType.find_by(code: "hpv")).to have_attributes(program: nil, seasonal: true)

    with_admin_token(nil) { post "/master/vaccine_types", params: { code: "x", name: "x", program: "unknown" }, as: :json }
    expect(response).to have_http_status(:unprocessable_content)
  end

  it "adds and removes products, and removes them with the type" do
    type = Master::VaccineType.create!(code: "covid19", name: "新型コロナ")
    with_admin_token(nil) do
      post "/master/vaccine_products",
           params: { vaccine_type_id: type.id, hot_code: "129000101", name: "コミナティ筋注", manufacturer: "ファイザー" }, as: :json
    end
    expect(response).to have_http_status(:created)
    product_id = response.parsed_body["id"]

    with_admin_token(nil) do
      post "/master/vaccine_products", params: { vaccine_type_id: type.id, hot_code: "129000101", name: "コミナティ筋注" }, as: :json
    end
    expect(response).to have_http_status(:unprocessable_content)

    with_admin_token(nil) { get "/master/vaccine_products", params: { vaccine_type_id: type.id } }
    expect(response.parsed_body["items"].map { |p| p["id"] }).to eq([product_id])

    with_admin_token(nil) { delete "/master/vaccine_types/covid19" }
    expect(response).to have_http_status(:no_content)
    expect(Master::VaccineProduct.count).to eq(0)
  end
end
