require "rails_helper"

RSpec.describe "国公費マスタ・地単公費マスタ", type: :request do
  def items_for(path, params)
    get path, params: params
    expect(response).to have_http_status(:ok)
    JSON.parse(response.body)["items"]
  end

  describe "POST /master/national_public_expenses/import" do
    it "imports the uploaded file" do
      file = fixture_file_upload("national_public_expenses_sample.csv", "text/csv")

      post "/master/national_public_expenses/import", params: { file: file }

      expect(response).to have_http_status(:ok)
      expect(JSON.parse(response.body)["imported"]).to eq(14)
    end

    it "returns 422 when file is missing" do
      post "/master/national_public_expenses/import", params: {}

      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "POST /master/regional_public_expenses/import" do
    it "imports the uploaded file" do
      file = fixture_file_upload("regional_public_expenses_sample.csv", "text/csv")

      post "/master/regional_public_expenses/import", params: { file: file }

      expect(response).to have_http_status(:ok)
      expect(JSON.parse(response.body)["imported"]).to eq(12)
    end
  end

  describe "GET /master/national_public_expenses" do
    before do
      MasterImport::NationalPublicExpenseImporter.call(
        File.open(Rails.root.join("spec/fixtures/files/national_public_expenses_sample.csv"), "rb")
      )
    end

    def names_for(payer_number, on: "2026-12-02")
      items_for("/master/national_public_expenses", payer_number: payer_number, on: on).map { |i| i["name"] }
    end

    it "法別番号と実施機関番号の合う行を返す" do
      expect(names_for("54136015")).to eq(["特定医療費"])
    end

    it "実施機関番号が決まっていない事業は法別番号だけで引く" do
      expect(names_for("15130018")).to eq(["更生医療"] * 4)
    end

    it "実施機関番号を持つ行が無ければ、番号を決めていない行を返す" do
      expect(names_for("28131234").uniq).to contain_exactly(
        "一類感染症等患者の入院", "新型インフルエンザ等感染症等外出自粛対象者の医療"
      )
    end

    it "その日に行われている事業だけを返す" do
      expect(names_for("28130707", on: "2023-06-01")).to eq(["新型コロナ特例対応（入院補助）"])
      expect(names_for("28130707").uniq).not_to include("新型コロナ特例対応（入院補助）")
    end

    it "どの行も実施機関番号が合わなければ、1 つの事業だけのときは法別番号の合う行をすべて返す" do
      expect(names_for("54139019")).to eq(["特定医療費"])
    end

    it "どの行も実施機関番号が合わず、複数の事業にまたがるときは何も返さない" do
      %w[研究治療費等の支給 医療費].zip(%w[304 101]).each do |name, agency|
        Master::NationalPublicExpense.create!(law_number: "51", name: name, agency_numbers: agency,
                                              program_started_on: "19000101", ends_on: "99991231")
      end

      expect(names_for("51139011")).to eq([])
      expect(names_for("51133047")).to eq(["研究治療費等の支給"])
    end

    it "地単公費マスタにある番号は、実施機関番号を自治体が決める事業に当てない" do
      Master::NationalPublicExpense.create!(law_number: "86", name: "被爆体験者精神影響等調査研究事業",
                                            agency_unit: "自治体で固有番号を指定", agency_numbers: "601,602",
                                            program_started_on: "19000101", ends_on: "99991231")
      Master::RegionalPublicExpense.create!(payer_number: "86226024", valid_from: "19000101", valid_to: "99991231")

      expect(names_for("86426010")).to eq(["被爆体験者精神影響等調査研究事業"])
      expect(names_for("86226024")).to eq([])
    end

    it "8 桁でなければ何も返さない" do
      expect(names_for("5413")).to eq([])
    end
  end

  describe "GET /master/regional_public_expenses" do
    before do
      MasterImport::RegionalPublicExpenseImporter.call(
        File.open(Rails.root.join("spec/fixtures/files/regional_public_expenses_sample.csv"), "rb")
      )
    end

    def codes_for(params)
      items_for("/master/regional_public_expenses", { on: "2026-12-02" }.merge(params))
        .map { |i| i["subdivision_code"] }
    end

    it "公費負担者番号の合う行を事業内区分コードの順に返す" do
      expect(codes_for(payer_number: "83016022")).to eq(%w[1 2 3 4])
    end

    it "有効期間を過ぎた行は返さない" do
      expect(codes_for(payer_number: "47010244")).to eq([])
      expect(codes_for(payer_number: "47010244", on: "2025-07-31")).to eq(%w[1])
    end

    it "生年月日を渡すと年齢の条件に合う行だけを返す" do
      expect(codes_for(payer_number: "90010026", birth_date: "2025-01-10")).to eq(%w[1 2])
      expect(codes_for(payer_number: "90010026", birth_date: "2022-01-10")).to eq(%w[3 4])
      expect(codes_for(payer_number: "90010026", birth_date: "2017-01-10")).to eq(%w[5 6])
      expect(codes_for(payer_number: "90010026", birth_date: "2000-01-10")).to eq([])
    end

    it "同じ事業・事業内区分コードで有効期間が重なる行は、有効開始日の新しい版だけを返す" do
      Master::RegionalPublicExpense.create!(name: "南島原市こども医療支援事業", payer_number: "80420144",
                                            subdivision_code: "1", valid_from: "20231001", valid_to: "99991231")
      newer = Master::RegionalPublicExpense.create!(name: "南島原市こども医療支援事業", payer_number: "80420144",
                                                    subdivision_code: "1", valid_from: "20250701", valid_to: "99991231")

      items = items_for("/master/regional_public_expenses", payer_number: "80420144", on: "2026-12-02")
      expect(items.map { |i| i["id"] }).to eq([newer.id])
    end

    it "生年月日が無ければ年齢では絞らない" do
      expect(codes_for(payer_number: "90010026")).to eq(%w[1 2 3 4 5 6])
    end
  end
end
