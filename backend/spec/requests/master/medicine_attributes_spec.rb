require "rails_helper"

RSpec.describe "Master::MedicineAttributes", type: :request do
  def body = JSON.parse(response.body)

  before do
    Master::Medicine.create!(medicine_code: "620000001", name: "献血アルブミン２５％静注", unit_name: "瓶",
                             dosage_form: "4", biological_product_flag: "0")
    Master::Medicine.create!(medicine_code: "620000002", name: "ビームゲン注０．５ｍＬ", unit_name: "瓶",
                             dosage_form: "4", biological_product_flag: "1")
    Master::Medicine.create!(medicine_code: "620000003", name: "生理食塩液", unit_name: "瓶",
                             dosage_form: "4", biological_product_flag: "0")
    Master::Medicine.create!(medicine_code: "620000004", name: "メロペネム点滴静注用０．５ｇ", unit_name: "瓶",
                             dosage_form: "4", biological_product_flag: "0", yakka_code: "6139400F1024")
  end

  # ロット管理以外の項目の既定(行が無い・設定していない薬)。
  let(:other_defaults) do
    { "antimicrobial_category" => "none", "ddd" => nil, "adopted" => false, "discontinued_on" => nil, "substitute_code" => nil,
      "default_dose" => nil, "default_usage_code" => nil, "no_crush" => false, "no_split" => false, "departments" => [] }
  end

  describe "GET /master/medicine_attributes/lookup" do
    it "行が無ければ医薬品マスタの生物学的製剤の印を既定にし、行の値があればそれを使う" do
      Master::MedicineAttribute.create!(medicine_code: "620000001", settings: { "lot_required" => true })
      Master::MedicineAttribute.create!(medicine_code: "620000003", settings: {})

      get "/master/medicine_attributes/lookup", params: { medicine_code: "620000001,620000002,620000003,999" }

      looked_up = other_defaults.merge("last_available_on" => nil)
      expect(body).to eq(
        "620000001" => { "lot_required" => true }.merge(looked_up),
        "620000002" => { "lot_required" => true }.merge(looked_up),
        "620000003" => { "lot_required" => false }.merge(looked_up),
        "999" => { "lot_required" => false }.merge(looked_up)
      )
    end

    it "明示の false で既定を外せる" do
      Master::MedicineAttribute.create!(medicine_code: "620000002", settings: { "lot_required" => false })

      get "/master/medicine_attributes/lookup", params: { medicine_code: "620000002" }

      expect(body["620000002"]).to include("lot_required" => false)
    end

    it "その薬を使える最後の日(廃止年月日と経過措置年月日の早いほう)を添える" do
      Master::Medicine.find_by(medicine_code: "620000001").update!(abolished_on: "20261130", transitional_measure_on: "0")
      Master::Medicine.find_by(medicine_code: "620000002").update!(abolished_on: "99999999", transitional_measure_on: "20270331")
      Master::Medicine.find_by(medicine_code: "620000003").update!(abolished_on: "99999999")

      get "/master/medicine_attributes/lookup", params: { medicine_code: "620000001,620000002,620000003" }

      expect(body.transform_values { |v| v["last_available_on"] })
        .to eq("620000001" => "2026-11-30", "620000002" => "2027-03-31", "620000003" => nil)
    end
  end

  describe "GET /master/medicine_attributes" do
    it "登録済みの行に医薬品名と実効値を添え、default=true で既定で対象の薬も並べる" do
      Master::MedicineAttribute.create!(medicine_code: "620000001", settings: { "lot_required" => true }, note: "血漿分画")

      get "/master/medicine_attributes", params: { default: "true" }

      expect(body["definitions"].map { |d| d.values_at("key", "type") }).to eq([
        %w[lot_required boolean], %w[antimicrobial_category enum], %w[ddd quantity], %w[adopted boolean], %w[discontinued_on date], %w[substitute_code medicine],
        %w[default_dose number], %w[default_usage_code usage],
        %w[no_crush boolean], %w[no_split boolean], %w[departments departments]
      ])
      expect(body["definitions"][1]["options"].map { |o| o["value"] }).to eq(%w[none notify approve])
      expect(body["definitions"][2]["units"]).to eq(%w[g mg MU])
      expect(body["items"].map { |i| i.values_at("medicine_code", "medicine_name", "registered") }).to eq([
        ["620000001", "献血アルブミン２５％静注", true],
        ["620000002", "ビームゲン注０．５ｍＬ", false],
      ])
      expect(body["items"].map { |i| i["effective"]["lot_required"] }).to eq([true, true])
    end
  end

  describe "POST /master/medicine_attributes" do
    it "項目の表に無いキーと、形の違う値は 422" do
      post "/master/medicine_attributes", params: { medicine_code: "620000003", settings: { bogus: true } }, as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/master/medicine_attributes", params: { medicine_code: "620000003", settings: { lot_required: "yes" } },
                                          as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "同じ薬は 2 行にできない" do
      Master::MedicineAttribute.create!(medicine_code: "620000003")
      post "/master/medicine_attributes", params: { medicine_code: "620000003" }, as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "null の項目は保存せず既定に戻す" do
      post "/master/medicine_attributes", params: { medicine_code: "620000002", settings: { lot_required: nil } },
                                          as: :json

      expect(response).to have_http_status(:created)
      expect(body["settings"]).to eq({})
      expect(body["effective"]).to eq({ "lot_required" => true }.merge(other_defaults))
    end

    it "抗菌薬には特定抗菌薬の区分と DDD を保存でき、数値は文字列でも受け取る" do
      post "/master/medicine_attributes",
           params: { medicine_code: "620000004",
                     settings: { antimicrobial_category: "approve", ddd: { value: "3", unit: "g" } } },
           as: :json

      expect(response).to have_http_status(:created)
      expect(body["effective"]).to include("antimicrobial_category" => "approve", "ddd" => { "value" => 3.0, "unit" => "g" })
      expect(body["applicable"]).to eq("lot_required" => true, "antimicrobial_category" => true, "ddd" => true,
                                       "adopted" => true, "discontinued_on" => true, "substitute_code" => true,
                                       "default_dose" => true, "default_usage_code" => true,
                                       "no_crush" => false, "no_split" => false, "departments" => true)
    end

    it "抗菌薬でない薬に特定抗菌薬の区分を保存すると 422" do
      post "/master/medicine_attributes", params: { medicine_code: "620000003", settings: { antimicrobial_category: "notify" } },
                                          as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "区分の値と DDD の単位は表の値だけ" do
      post "/master/medicine_attributes", params: { medicine_code: "620000004", settings: { antimicrobial_category: "yes" } },
                                          as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/master/medicine_attributes", params: { medicine_code: "620000004", settings: { ddd: { value: 2, unit: "mL" } } },
                                          as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "粉砕不可・分割不可は内用薬だけ" do
      Master::Medicine.create!(medicine_code: "610000001", name: "ニフェジピンＣＲ錠２０ｍｇ", unit_name: "錠",
                               dosage_form: "1")
      post "/master/medicine_attributes", params: { medicine_code: "610000001", settings: { no_crush: true } }, as: :json
      expect(response).to have_http_status(:created)

      post "/master/medicine_attributes", params: { medicine_code: "620000003", settings: { no_split: true } }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "処方できる診療科は科コードの並びで、空の並びは保存しない" do
      post "/master/medicine_attributes",
           params: { medicine_code: "620000003", settings: { departments: %w[01 13], adopted: true } }, as: :json
      expect(response).to have_http_status(:created)
      expect(body["effective"]).to include("departments" => %w[01 13], "adopted" => true)

      patch "/master/medicine_attributes/#{body['id']}", params: { settings: { departments: [], adopted: true } },
                                                         as: :json
      expect(body["settings"]).to eq("adopted" => true)

      post "/master/medicine_attributes", params: { medicine_code: "620000001", settings: { departments: ["内科"] } },
                                          as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "採用中止日と代替薬" do
    it "保存でき、一覧に代替薬の名称を添える" do
      post "/master/medicine_attributes",
           params: { medicine_code: "620000001",
                     settings: { adopted: true, discontinued_on: "2026-12-31", substitute_code: "620000003" } },
           as: :json
      expect(response).to have_http_status(:created)
      expect(body["substitute_name"]).to eq("生理食塩液")

      get "/master/medicine_attributes"
      item = body["items"].find { |i| i["medicine_code"] == "620000001" }
      expect(item["effective"]).to include("discontinued_on" => "2026-12-31", "substitute_code" => "620000003")
      expect(item["substitute_name"]).to eq("生理食塩液")
    end

    it "日付の形でない採用中止日、医薬品マスタに無い代替薬、自分自身の代替薬は 422" do
      [{ discontinued_on: "2026/12/31" }, { substitute_code: "999999999" }, { substitute_code: "620000001" }].each do |settings|
        post "/master/medicine_attributes", params: { medicine_code: "620000001", settings: settings }, as: :json
        expect(response).to have_http_status(:unprocessable_content)
      end
    end
  end

  describe "用量・用法の初期値" do
    before { Master::MedicineUsage.create!(usage_code: "1013044400000000", usage_name: "１日３回朝昼夕食後") }

    it "保存でき、一覧に用法の名称を添える。数値は文字列でも受け取る" do
      post "/master/medicine_attributes",
           params: { medicine_code: "620000001", settings: { default_dose: "1.5", default_usage_code: "1013044400000000" } },
           as: :json
      expect(response).to have_http_status(:created)
      expect(body["effective"]).to include("default_dose" => 1.5, "default_usage_code" => "1013044400000000")
      expect(body["default_usage_name"]).to eq("１日３回朝昼夕食後")

      get "/master/medicine_attributes/lookup", params: { medicine_code: "620000001" }
      expect(body["620000001"]).to include("default_dose" => 1.5, "default_usage_code" => "1013044400000000")
    end

    it "0 以下の用量と、用法マスタに無い用法は 422" do
      [{ default_dose: 0 }, { default_usage_code: "9999" }].each do |settings|
        post "/master/medicine_attributes", params: { medicine_code: "620000001", settings: settings }, as: :json
        expect(response).to have_http_status(:unprocessable_content)
      end
    end
  end

  describe "POST /master/medicine_attributes/import_adoption" do
    def csv_file(text, encoding: "UTF-8")
      Rack::Test::UploadedFile.new(StringIO.new(text.encode(encoding)), "text/csv", original_filename: "adoption.csv")
    end

    it "載っている薬を院内採用にし、ほかの項目は残す。医薬品マスタに無いコードは数えて飛ばす" do
      Master::MedicineAttribute.create!(medicine_code: "620000002", settings: { "lot_required" => false })

      post "/master/medicine_attributes/import_adoption",
           params: { file: csv_file("医薬品コード,名称\n620000002,ビームゲン\n620000003,生食\n999,不明\n",
                                    encoding: "Windows-31J") }

      expect(body).to eq("imported" => 2, "skipped" => 1)
      expect(Master::MedicineAttribute.find_by(medicine_code: "620000002").settings)
        .to eq("lot_required" => false, "adopted" => true)
      expect(Master::MedicineAttribute.find_by(medicine_code: "620000003").settings).to eq("adopted" => true)
    end

    it "医薬品コードの無い行は 422 で、何も書かない" do
      post "/master/medicine_attributes/import_adoption",
           params: { file: csv_file("\uFEFF医薬品コード,名称\n620000002,ビームゲン\n,生食\n") }

      expect(response).to have_http_status(:unprocessable_content)
      expect(body["error"]).to include("row 3")
      expect(Master::MedicineAttribute.count).to eq(0)
    end
  end
end
