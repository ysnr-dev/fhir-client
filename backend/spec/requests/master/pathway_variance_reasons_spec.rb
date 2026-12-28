require "rails_helper"

RSpec.describe "Master::PathwayVarianceReasons", type: :request do
  it "lists reasons in display order and filters enabled ones" do
    Master::PathwayVarianceReason.create!(code: "zz-late", name: "後", category: "social", display_order: 9020)
    Master::PathwayVarianceReason.create!(code: "zz-off", name: "無効", category: "staff", display_order: 9010, enabled: false)
    Master::PathwayVarianceReason.create!(code: "zz-early", name: "先", category: "patient", display_order: 9000)

    get "/master/pathway_variance_reasons", params: { per: 500 }
    expect(response).to have_http_status(:ok)
    codes = response.parsed_body["items"].map { |i| i["code"] }.select { |c| c.start_with?("zz-") }
    expect(codes).to eq(%w[zz-early zz-off zz-late])

    get "/master/pathway_variance_reasons", params: { enabled: "true", per: 500 }
    codes = response.parsed_body["items"].map { |i| i["code"] }.select { |c| c.start_with?("zz-") }
    expect(codes).to eq(%w[zz-early zz-late])
  end

  it "creates, updates by code and deletes" do
    post "/master/pathway_variance_reasons", params: { code: "zz-new", name: "新規", category: "system" }, as: :json
    expect(response).to have_http_status(:created)

    patch "/master/pathway_variance_reasons/zz-new", params: { name: "名称変更", enabled: false }, as: :json
    expect(response).to have_http_status(:ok)
    expect(Master::PathwayVarianceReason.find_by(code: "zz-new")).to have_attributes(name: "名称変更", enabled: false)

    delete "/master/pathway_variance_reasons/zz-new"
    expect(response).to have_http_status(:no_content)
  end

  it "rejects a duplicate code, a malformed code and an unknown category" do
    Master::PathwayVarianceReason.create!(code: "zz-dup", name: "既存", category: "patient")

    [
      { code: "zz-dup", name: "重複", category: "patient" },
      { code: "Bad Code", name: "x", category: "patient" },
      { code: "zz-other", name: "x", category: "other" },
      { code: "zz-none", name: "x" }
    ].each do |params|
      post "/master/pathway_variance_reasons", params: params, as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  it "ships seed rows that satisfy the model" do
    rows = CSV.read(Rails.root.join("db/seed_data/pathway_variance_reasons.csv"), headers: true)
    Master::PathwayVarianceReason.where(code: rows["code"]).delete_all
    rows.each { |row| expect(Master::PathwayVarianceReason.new(row.to_h)).to be_valid }
    expect(rows["category"].uniq).to match_array(Master::PathwayVarianceReason::CATEGORIES)
  end
end
