require "rails_helper"

RSpec.describe "国公費マスタ・地単公費マスタの取込" do
  def fixture(name)
    File.open(Rails.root.join("spec/fixtures/files", name), "rb")
  end

  describe MasterImport::NationalPublicExpenseImporter do
    it "項番順の 70 列を取り込む" do
      result = described_class.call(fixture("national_public_expenses_sample.csv"))

      expect(result.imported_count).to eq(14)
      row = Master::NationalPublicExpense.find_by(law_number: "54")
      expect(row).to have_attributes(
        name: "特定医療費",
        agency_numbers: "601,701,702,703",
        program_started_on: "20150101",
        ends_on: "99991231",
        income_segment: "K",
        patient_ratio_30: "20",
        income_limit: "1",
        limit_amount: "30000",
        limit_sheet: "1"
      )
    end

    it "値の無い欄の「-」「ー」は空にする" do
      described_class.call(fixture("national_public_expenses_sample.csv"))

      row = Master::NationalPublicExpense.find_by(law_number: "15")
      expect(row.agency_numbers).to eq("")
      expect(Master::NationalPublicExpense.where(scope_note: %w[- ー])).to be_empty
    end

    it "取り込み直すと全件を入れ替える" do
      2.times { described_class.call(fixture("national_public_expenses_sample.csv")) }

      expect(Master::NationalPublicExpense.count).to eq(14)
    end
  end

  describe MasterImport::RegionalPublicExpenseImporter do
    it "項番順の 94 列を取り込む" do
      result = described_class.call(fixture("regional_public_expenses_sample.csv"))

      expect(result.imported_count).to eq(12)
      row = Master::RegionalPublicExpense.find_by(payer_number: "83016022", subdivision_code: "1")
      expect(row).to have_attributes(
        name: "北海道特定疾患治療研究事業",
        short_name: "北海道特定疾患",
        prefecture_code: "01",
        city_code: "",
        valid_from: "19000101",
        valid_to: "99991231",
        income_segment: "3",
        condition_kind: "0",
        outpatient_range: "4",
        limit_kind: "1",
        limit_combined: "1",
        outpatient_limit_per_month: "2500",
        priority: "1",
        accumulate_before_payer_change: "0"
      )
    end

    it "列数が合わない行はエラーにする" do
      broken = StringIO.new(%("a","b"\r\n))

      expect { described_class.call(broken) }.to raise_error(MasterImport::ImportError, /expected 94 columns/)
    end
  end
end
