require "rails_helper"

RSpec.describe "Master::MedicalProcedures", type: :request do
  def body
    JSON.parse(response.body)
  end

  describe "POST /master/medical_procedures/import" do
    # 配布のままの名前(s_ALL{YYYYMMDD}.csv)で送る。
    def upload(name = "s_ALL20260731.csv")
      Rack::Test::UploadedFile.new(Rails.root.join("spec/fixtures/files/medical_procedures_sample.csv"), "text/csv",
                                   original_filename: name)
    end

    it "全件ファイルを取り込み、件数と年度版を返す" do
      post "/master/medical_procedures/import", params: { file: upload }

      expect(response).to have_http_status(:ok)
      expect(body).to include("imported" => 4, "file_date" => "2026-07-31", "edition" => "2026-06-01", "warnings" => [])
      expect(body["counts"]).to include("created" => 4)
      expect(Master::MedicalProcedure.count).to eq(4)
    end

    it "取り込み直しても行を増やさない" do
      post "/master/medical_procedures/import", params: { file: upload }
      post "/master/medical_procedures/import", params: { file: upload("s_ALL20260901.csv") }

      expect(body["counts"]).to include("unchanged" => 4, "created" => 0)
      expect(Master::MedicalProcedure.count).to eq(4)
    end

    it "reset=true は全世代を消してから取り込む" do
      Master::MedicalProcedure.create!(procedure_code: "stale", changed_on: "20280601")

      post "/master/medical_procedures/import", params: { file: upload, reset: "true" }

      expect(response).to have_http_status(:ok)
      expect(Master::MedicalProcedure.where(procedure_code: "stale")).not_to exist
    end

    it "改定分ファイルは 422" do
      post "/master/medical_procedures/import", params: { file: upload("s_20261201.csv") }

      expect(response).to have_http_status(:unprocessable_content)
      expect(body["error"]).to include("全件ファイル")
    end

    it "returns 422 when file is missing" do
      post "/master/medical_procedures/import", params: {}

      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "GET /master/medical_procedures/import_files" do
    it "取り込んだファイルを新しい順に返す" do
      Master::ImportFile.create!(master: "medical_procedures", filename: "s_ALL20260731.csv",
                                 file_date: "2026-07-31", edition: "2026-06-01", counts: { created: 4 },
                                 imported_at: 2.days.ago)
      Master::ImportFile.create!(master: "medical_procedures", filename: "s_ALL20261201.csv",
                                 file_date: "2026-12-01", edition: "2026-06-01", counts: { unchanged: 4 },
                                 imported_at: 1.day.ago)

      get "/master/medical_procedures/import_files"

      expect(body["items"].map { |i| i["filename"] }).to eq(%w[s_ALL20261201.csv s_ALL20260731.csv])
      expect(body["items"].first).to include("file_date" => "2026-12-01", "edition" => "2026-06-01",
                                             "counts" => { "unchanged" => 4 })
    end
  end

  describe "GET /master/medical_procedures" do
    before do
      Master::MedicalProcedure.create!(
        procedure_code: "170000410", name: "単純撮影（イ）の写真診断",
        name_kana: "ﾀﾝｼﾞｭﾝｻﾂｴｲﾉｼｬｼﾝｼﾝﾀﾞﾝ", code_table_number_alpha: "E",
        points: 85.00, publication_order: "052330000", abolished_on: "99999999"
      )
      Master::MedicalProcedure.create!(
        procedure_code: "111000110", name: "初診料", name_kana: "ｼｮｼﾝﾘｮｳ",
        code_table_number_alpha: "A", points: 291.00,
        publication_order: "000230000", abolished_on: "99999999"
      )
      Master::MedicalProcedure.create!(
        procedure_code: "170099999", name: "廃止された撮影", code_table_number_alpha: "E",
        publication_order: "999000000", abolished_on: "20250331"
      )
    end

    it "公表順序番号の順で返す" do
      get "/master/medical_procedures"

      expect(body["items"].map { |i| i["procedure_code"] }).to eq(%w[111000110 170000410 170099999])
    end

    it "コードのカンマ区切りで一括取得できる" do
      get "/master/medical_procedures", params: { procedure_code: "170000410,111000110" }

      expect(body["items"].map { |i| i["procedure_code"] }).to match_array(%w[170000410 111000110])
    end

    context "同じコードに世代があるとき" do
      before do
        Master::MedicalProcedure.where(procedure_code: "170000410").update_all(valid_from: "2024-06-01", valid_to: "2026-05-31")
        Master::MedicalProcedure.create!(
          procedure_code: "170000410", name: "単純撮影（イ）の写真診断", name_kana: "ﾀﾝｼﾞｭﾝｻﾂｴｲﾉｼｬｼﾝｼﾝﾀﾞﾝ",
          code_table_number_alpha: "E", points: 88.00, publication_order: "052330000", valid_from: "2026-06-01"
        )
        Master::MedicalProcedure.create!(
          procedure_code: "170088888", name: "来年からの撮影", code_table_number_alpha: "E",
          publication_order: "052340000", valid_from: "2099-06-01"
        )
      end

      def points_by_code(params)
        get "/master/medical_procedures", params: params
        body["items"].to_h { |i| [i["procedure_code"], i["points"]] }
      end

      it "active=true は基準日 on の世代だけを 1 コード 1 行で返す(省略は今日)" do
        expect(points_by_code(active: "true", code_table_number_alpha: "E")).to eq("170000410" => "88.0")
        expect(points_by_code(active: "true", code_table_number_alpha: "E", on: "2026-05-31")).to eq("170000410" => "85.0")
        # 2024-05-31 に使えるのは、その日がまだ最終日より前の「廃止された撮影」だけ。
        expect(points_by_code(active: "true", code_table_number_alpha: "E", on: "2024-05-31").keys).to eq(%w[170099999])
      end

      it "コード指定は、基準日に有効な世代が無くても最も近い世代で返す" do
        codes = "170000410,170088888,170099999"

        expect(points_by_code(procedure_code: codes, on: "2025-01-01")).to include("170000410" => "85.0")
        expect(points_by_code(procedure_code: codes, on: "2020-01-01").keys).to match_array(codes.split(","))
        expect(points_by_code(procedure_code: codes, on: "2020-01-01")).to include("170000410" => "85.0")
      end

      it "世代の期間を添える" do
        get "/master/medical_procedures", params: { procedure_code: "170000410", on: "2025-01-01" }

        expect(body["items"].first).to include("valid_from" => "2024-06-01", "valid_to" => "2026-05-31")
      end
    end

    it "active=true は廃止されていない診療行為だけ返す" do
      get "/master/medical_procedures", params: { active: "true" }

      expect(body["items"].map { |i| i["procedure_code"] }).to eq(%w[111000110 170000410])
    end

    it "コード表用番号のアルファベット部(点数表の章)で絞り込める" do
      get "/master/medical_procedures", params: { code_table_number_alpha: "E", active: "true" }

      expect(body["items"].map { |i| i["procedure_code"] }).to eq(%w[170000410])
    end

    it "点数表コード(k_code)を添えて返す" do
      Master::MedicalProcedure.create!(
        procedure_code: "150465050", name: "骨移植術（特殊）", code_table_number_alpha: "K",
        code_table_section: "059", code_table_branch: "00", code_table_item: "003",
        point_table_section_number: "K0593ｲ", publication_order: "500000001"
      )
      Master::MedicalProcedure.create!(
        procedure_code: "150398910", name: "内視鏡下甲状腺悪性腫瘍手術", code_table_number_alpha: "K",
        code_table_section: "463", code_table_branch: "02", code_table_item: "002",
        point_table_section_number: "", publication_order: "500000002"
      )
      Master::MedicalProcedure.create!(
        procedure_code: "150000190", name: "新生児加算（手術）", code_table_number_alpha: "K",
        code_table_section: "000", code_table_branch: "00", code_table_item: "000",
        publication_order: "500000003"
      )

      get "/master/medical_procedures", params: { code_table_number_alpha: "K" }

      expect(body["items"].map { |i| i["k_code"] }).to eq(["K0593ｲ", "K463-22", nil])
      expect(body["items"].first).to include("procedure_code" => "150465050",
                                              "point_table_section_number" => "K0593ｲ")
    end

    it "カナ読み(ひらがな)でヒットする" do
      get "/master/medical_procedures", params: { name: "たんじゅんさつえい" }

      expect(body["items"].map { |i| i["procedure_code"] }).to eq(%w[170000410])
    end
  end
end
