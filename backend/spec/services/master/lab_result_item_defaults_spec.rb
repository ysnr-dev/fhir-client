require "rails_helper"

RSpec.describe Master::LabResultItemDefaults do
  def create_item(code, overrides = {})
    Master::LabResultItem.create!({ result_item_code: code, name: "項目#{code}", data_type: "PQ" }.merge(overrides))
  end

  it "派生したままの行に、データ型・単位・選択肢・JLAC10・測定法を入れる" do
    create_item("160008010-03", jlac11_code: "B1004000021200055")
    create_item("160161410")
    create_item("160010410")

    result = described_class.fill!

    expect(result).to have_attributes(filled: 3, kept: 0)
    expect(Master::LabResultItem.find_by!(result_item_code: "160008010-03"))
      .to have_attributes(data_type: "PQ", display_unit: "g/dL", ucum_unit: "g/dL",
                          jlac10_code: "2A030000001999901", method_name: "その他の測定法")
    expect(Master::LabResultItem.find_by!(result_item_code: "160161410"))
      .to have_attributes(data_type: "CD", code_value_list: "1：陽性、2：陰性", display_unit: nil,
                          value_code_system: "http://jpfhir.jp/fhir/LaboResult/CodeSystem/JP_PosNegHold_CS")
    expect(Master::LabResultItem.find_by!(result_item_code: "160010410").data_type).to eq("ST")
  end

  it "施設で型・単位・選択肢を直した行には触らず、JLAC10 と測定法は空のときだけ入れる" do
    create_item("160161410", data_type: "ST")
    create_item("160006510", data_type: "CO", code_value_list: "1：(-)、2：(+)")
    create_item("160172550", display_unit: "EU")
    create_item("160008010-03", jlac10_code: "施設の値", method_name: "施設の測定法")

    result = described_class.fill!

    expect(result).to have_attributes(filled: 1, kept: 3)
    expect(Master::LabResultItem.find_by!(result_item_code: "160161410").data_type).to eq("ST")
    expect(Master::LabResultItem.find_by!(result_item_code: "160006510").code_value_list).to eq("1：(-)、2：(+)")
    expect(Master::LabResultItem.find_by!(result_item_code: "160172550")).to have_attributes(display_unit: "EU", ucum_unit: nil)
    expect(Master::LabResultItem.find_by!(result_item_code: "160008010-03"))
      .to have_attributes(display_unit: "g/dL", jlac10_code: "施設の値", method_name: "施設の測定法")
  end

  it "2 回目は何も入れない" do
    create_item("160008010-03")
    create_item("160161410")
    described_class.fill!

    expect(described_class.fill!).to have_attributes(filled: 0, kept: 2)
  end

  describe "同梱の CSV" do
    let(:rows) { CSV.read(Rails.root.join(described_class::CSV_PATH), headers: true) }

    it "単項目のオーダー項目を 1 件ずつ指し、型と値の持ち方が合っている" do
      singles = CSV.read(Rails.root.join("db/seed_data/lab_order_items.csv"), headers: true)
                   .select { |row| row["kind"] == "single" }.map { |row| row["order_item_code"] }
      codes = rows.map { |row| row["result_item_code"] }
      expect(codes).to eq(codes.uniq)
      expect(codes - singles).to be_empty

      rows.each do |row|
        case row["data_type"]
        when "CD", "CO" then expect(row["code_value_list"]).to match(/\A[^、：]+：[^、：]+(、[^、：]+：[^、：]+)+\z/), row.to_s
        when "PQ" then expect([row["display_unit"], row["code_value_list"]]).to match([be_present, be_nil]), row.to_s
        else expect(row["data_type"]).to eq("ST")
        end
      end
    end

    it "基準値を入れる項目は数値型になる" do
      ranges = CSV.read(Rails.root.join("db/seed_data/lab_reference_ranges.csv"), headers: true).map { |row| row["result_item_code"] }
      non_numeric = rows.reject { |row| row["data_type"] == "PQ" }.map { |row| row["result_item_code"] }
      expect(ranges & non_numeric).to be_empty
    end
  end
end
