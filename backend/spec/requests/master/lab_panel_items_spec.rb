require "rails_helper"

RSpec.describe "Master::LabPanelItems", type: :request do
  def body
    JSON.parse(response.body)
  end

  before do
    Master::LabOrderItem.create!(order_item_code: "P0001", name: "末梢血液一般検査", kind: "panel")
    Master::LabOrderItem.create!(order_item_code: "L0001", name: "白血球数")
    Master::LabOrderItem.create!(order_item_code: "L0002", name: "赤血球数")
  end

  it "パネルの構成を並び順で引ける" do
    Master::LabPanelItem.create!(panel_item_code: "P0001", member_item_code: "L0002", display_order: 2)
    Master::LabPanelItem.create!(panel_item_code: "P0001", member_item_code: "L0001", display_order: 1)

    get "/master/lab_panel_items", params: { panel_item_code: "P0001" }

    expect(body["items"].map { |m| m["member_item_code"] }).to eq(%w[L0001 L0002])
  end

  it "パネルコードのカンマ区切りで複数パネルの構成をまとめて引ける" do
    Master::LabOrderItem.create!(order_item_code: "P0002", name: "肝機能セット", kind: "panel")
    Master::LabPanelItem.create!(panel_item_code: "P0001", member_item_code: "L0001")
    Master::LabPanelItem.create!(panel_item_code: "P0002", member_item_code: "L0002")

    get "/master/lab_panel_items", params: { panel_item_code: "P0001,P0002" }

    expect(body["items"].map { |m| m["member_item_code"] }).to match_array(%w[L0001 L0002])
    expect(body["items"].map { |m| m["member_name"] }).to match_array(%w[白血球数 赤血球数])
  end

  it "nested=true はパネルの中のパネルの構成まで返す(相互参照でも止まる)" do
    Master::LabOrderItem.create!(order_item_code: "S0001", name: "術前セット", kind: "panel")
    Master::LabPanelItem.create!(panel_item_code: "S0001", member_item_code: "P0001")
    Master::LabPanelItem.create!(panel_item_code: "P0001", member_item_code: "L0001")
    Master::LabPanelItem.create!(panel_item_code: "P0001", member_item_code: "S0001")

    get "/master/lab_panel_items", params: { panel_item_code: "S0001" }
    expect(body["items"].map { |m| m["member_item_code"] }).to eq(%w[P0001])

    get "/master/lab_panel_items", params: { panel_item_code: "S0001", nested: "true" }
    expect(body["items"].map { |m| [m["panel_item_code"], m["member_item_code"]] })
      .to match_array([%w[S0001 P0001], %w[P0001 L0001], %w[P0001 S0001]])
  end

  it "1 回に 100 件を超えて引ける" do
    101.times { |i| Master::LabPanelItem.create!(panel_item_code: "P0001", member_item_code: format("M%04d", i)) }

    get "/master/lab_panel_items", params: { panel_item_code: "P0001", per: 500 }

    expect(body["items"].length).to eq(101)
  end

  it "追加時に並び順を採番し、二重追加・自己参照は登録できない" do
    post "/master/lab_panel_items", params: {
      panel_item_code: "P0001", member_item_code: "L0001",
    }, as: :json
    expect(response).to have_http_status(:created)
    expect(body["display_order"]).to eq(1)

    post "/master/lab_panel_items", params: {
      panel_item_code: "P0001", member_item_code: "L0002",
    }, as: :json
    expect(body["display_order"]).to eq(2)

    post "/master/lab_panel_items", params: {
      panel_item_code: "P0001", member_item_code: "L0001",
    }, as: :json
    expect(response).to have_http_status(:unprocessable_content)

    post "/master/lab_panel_items", params: {
      panel_item_code: "P0001", member_item_code: "P0001",
    }, as: :json
    expect(response).to have_http_status(:unprocessable_content)
  end

  it "更新・削除できる" do
    member = Master::LabPanelItem.create!(panel_item_code: "P0001", member_item_code: "L0001")

    patch "/master/lab_panel_items/#{member.id}", params: { member_type: "optional" }, as: :json
    expect(body["member_type"]).to eq("optional")

    delete "/master/lab_panel_items/#{member.id}"
    expect(response).to have_http_status(:no_content)
  end
end
