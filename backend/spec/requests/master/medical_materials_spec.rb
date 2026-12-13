require "rails_helper"

RSpec.describe "Master::MedicalMaterials", type: :request do
  def body
    JSON.parse(response.body)
  end

  describe "POST /master/medical_materials/import" do
    it "imports the uploaded file" do
      file = Rack::Test::UploadedFile.new(Rails.root.join("spec/fixtures/files/medical_materials_sample.csv"), "text/csv", original_filename: "t_ALL20260227.csv")

      post "/master/medical_materials/import", params: { file: file }

      expect(response).to have_http_status(:ok)
      expect(body["imported"]).to eq(4)
      expect(Master::MedicalMaterial.count).to eq(4)
    end

    it "returns 422 when file is missing" do
      post "/master/medical_materials/import", params: {}

      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "GET /master/medical_materials" do
    before do
      Master::MedicalMaterial.create!(
        material_code: "710010004", name: "中心静脈用カテーテル（標準・シングルルーメン）",
        name_kana: "ﾁｭｳｼﾝｼﾞｮｳﾐｬｸﾖｳｶﾃｰﾃﾙ", material_category: "0",
        publication_order: "118000", abolished_on: "99999999"
      )
      Master::MedicalMaterial.create!(
        material_code: "700010000", name: "半切", name_kana: "ﾊﾝｾﾂ", material_category: "1",
        publication_order: "982000", abolished_on: "99999999"
      )
      Master::MedicalMaterial.create!(
        material_code: "700099999", name: "廃止された器材",
        publication_order: "999000", abolished_on: "20250331"
      )
    end

    it "公表順序番号の順で返す" do
      get "/master/medical_materials"

      expect(body["items"].map { |i| i["material_code"] }).to eq(%w[710010004 700010000 700099999])
    end

    it "コードのカンマ区切りで一括取得できる" do
      get "/master/medical_materials", params: { material_code: "700010000,700099999" }

      expect(body["items"].map { |i| i["material_code"] }).to match_array(%w[700010000 700099999])
    end

    it "active=true は廃止されていない器材だけ返す" do
      get "/master/medical_materials", params: { active: "true" }

      expect(body["items"].map { |i| i["material_code"] }).to eq(%w[710010004 700010000])
    end

    it "特定器材種別で絞り込める" do
      get "/master/medical_materials", params: { material_category: "1" }

      expect(body["items"].map { |i| i["material_code"] }).to eq(%w[700010000])
    end

    it "カナ読み(ひらがな)でヒットする" do
      get "/master/medical_materials", params: { name: "かてーてる" }

      expect(body["items"].map { |i| i["material_code"] }).to eq(%w[710010004])
    end

    it "空白区切りの語をすべて含むもので絞り込む" do
      get "/master/medical_materials", params: { name: "中心静脈 シングルルーメン" }
      expect(body["items"].map { |i| i["material_code"] }).to eq(%w[710010004])

      # 片方しか含まない器材は落ちる(AND 検索)。
      get "/master/medical_materials", params: { name: "中心静脈 半切" }
      expect(body["items"]).to be_empty
    end

    it "基本漢字名称とコードでもヒットする" do
      Master::MedicalMaterial.find_by!(material_code: "700010000").update!(basic_name: "フィルム・半切")

      get "/master/medical_materials", params: { name: "ふぃるむ" }
      expect(body["items"].map { |i| i["material_code"] }).to eq(%w[700010000])

      get "/master/medical_materials", params: { name: "7100100" }
      expect(body["items"].map { |i| i["material_code"] }).to eq(%w[710010004])
    end

    it "区分で絞り込める" do
      Master::MedicalMaterial.find_by!(material_code: "700010000")
                             .update!(notification_table_number: "1", notification_section_number: "2")

      get "/master/medical_materials", params: { group: "1-2" }
      expect(body["items"].map { |i| i["material_code"] }).to eq(%w[700010000])

      # 区分番号が空なら別表ごと。
      get "/master/medical_materials", params: { group: "1-" }
      expect(body["items"].map { |i| i["material_code"] }).to eq(%w[700010000])
    end
  end

  describe "GET /master/medical_materials (世代)" do
    before do
      Master::MedicalMaterial.create!(material_code: "710010004", name: "中心静脈用カテーテル", price: 1790,
                                      notification_table_number: "2", notification_section_number: "21",
                                      valid_from: "2024-06-01", valid_to: "2026-05-31")
      Master::MedicalMaterial.create!(material_code: "710010004", name: "中心静脈用カテーテル", price: 1650,
                                      notification_table_number: "2", notification_section_number: "21",
                                      valid_from: "2026-06-01")
      Master::MedicalMaterial.create!(material_code: "710019999", name: "終わったカテーテル", price: 500,
                                      notification_table_number: "2", notification_section_number: "21",
                                      valid_from: "2024-06-01", valid_to: "2026-05-31")
    end

    def prices(params)
      get "/master/medical_materials", params: params
      body["items"].to_h { |i| [i["material_code"], i["price"]] }
    end

    it "active=true は基準日 on の世代だけを 1 コード 1 行で返す(省略は今日)" do
      expect(prices(active: "true", name: "カテーテル")).to eq("710010004" => "1650.0")
      expect(prices(active: "true", name: "カテーテル", on: "2026-05-31")).to eq(
        "710010004" => "1790.0", "710019999" => "500.0"
      )
    end

    it "コード指定は、終わった器材も最も近い世代で返す" do
      expect(prices(material_code: "710010004,710019999")).to eq("710010004" => "1650.0", "710019999" => "500.0")
    end

    it "区分の件数は基準日に使える器材で数える" do
      get "/master/medical_materials/groups"
      expect(body["items"].sum { |g| g["count"] }).to eq(1)

      get "/master/medical_materials/groups", params: { on: "2026-05-31" }
      expect(body["items"].sum { |g| g["count"] }).to eq(2)
    end
  end

  describe "GET /master/medical_materials/groups" do
    it "有効な器材を別表の順に告示の区分でまとめ、基本漢字名称に共通する先頭を区分の名前にする" do
      create = lambda do |code, basic_name, table, section, order|
        Master::MedicalMaterial.create!(
          material_code: code, name: basic_name, basic_name: basic_name, abolished_on: "99999999",
          publication_order: order, notification_table_number: table, notification_section_number: section
        )
      end
      create.call("700010000", "フィルム・半切", "3", "1", "100")
      create.call("700030000", "フィルム・大角", "3", "2", "110")
      create.call("732530000", "ペースメーカー・シングルチャンバ・標準型", "2", "112", "200")
      create.call("710010065", "ペースメーカー・デュアルチャンバ（４型）", "2", "112", "210")
      create.call("739200000", "液体酸素・定置式液化酸素貯槽（ＣＥ）", "0", "0", "300")
      Master::MedicalMaterial.create!(
        material_code: "700099999", name: "廃止された器材", abolished_on: "20250331",
        notification_table_number: "2", notification_section_number: "9"
      )

      get "/master/medical_materials/groups"

      expect(body["items"]).to eq([
        { "key" => "2-112", "table" => "2", "table_label" => "検査・処置・手術など", "label" => "ペースメーカー", "count" => 2 },
        { "key" => "3-", "table" => "3", "table_label" => "フィルム", "label" => "フィルム", "count" => 2 },
        { "key" => "0-", "table" => "0", "table_label" => "その他", "label" => "その他", "count" => 1 }
      ])

      # 語を渡すと、区分の名前と件数はそのままで、当たった件数が付く。
      get "/master/medical_materials/groups", params: { name: "でゅある 半切" }
      expect(body["items"].map { |g| g["hits"] }).to eq([0, 0, 0])

      get "/master/medical_materials/groups", params: { name: "でゅある" }
      expect(body["items"].map { |g| [g["label"], g["count"], g["hits"]] })
        .to eq([["ペースメーカー", 2, 1], ["フィルム", 2, 0], ["その他", 1, 0]])

      get "/master/medical_materials/groups", params: { name: "フィルム" }
      expect(body["items"].map { |g| g["hits"] }).to eq([0, 2, 0])
    end
  end
end
