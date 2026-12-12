require "rails_helper"

RSpec.describe Integrations::Orca::DiseaseMessage do
  def diagnosis(outcome: nil, codes: %w[4609008], prefix: [], postfix: [], main: false)
    Integrations::ReceiptComputer::Records::Diagnosis.new(
      name: "病名", codes: codes, modifier_codes: { prefix: prefix, postfix: postfix },
      suspected: false, start_date: "2026-09-01", end_date: nil, outcome: outcome, main: main
    )
  end

  def child(**attrs) = described_class.build([diagnosis(**attrs)], "0001").first.first

  # diseasev2 の Disease_OutCome は F 治ゆ / D 死亡 / N R S U W 中止 / O 削除。
  # C は存在せず、D は死亡なので、カルテの inactive を D にすると死亡扱いになる。
  it "sends 治ゆ as F" do
    expect(child(outcome: :resolved)["Disease_OutCome"]).to eq("F")
  end

  it "sends an inactive 病名 as 不変 (中止), never as 死亡" do
    expect(child(outcome: :inactive)["Disease_OutCome"]).to eq("N")
  end

  it "leaves 継続 without a 転帰" do
    expect(child(outcome: nil)).not_to have_key("Disease_OutCome")
  end

  it "prefixes 修飾語 with ZZZ and orders 接頭語 → 病名 → 接尾語" do
    codes = child(prefix: %w[2056], postfix: %w[8002])["Disease_Single"].map { |d| d["Disease_Single_Code"] }

    expect(codes).to eq(%w[ZZZ2056 4609008 ZZZ8002])
  end

  it "reports 病名 without a code instead of dropping them" do
    _, skipped = described_class.build([diagnosis(codes: [])], "0001")

    expect(skipped.first[:reason]).to include("レセプト電算コード")
  end

  it "flags 主病名 as PD and leaves other 病名 without a 主病フラグ" do
    expect(child(main: true)["Disease_Category"]).to eq("PD")
    expect(child(main: false)).not_to have_key("Disease_Category")
  end

  # 日レセは疑いフラグ・開始日・病名・転帰日・入外・保険組合せの完全一致で削除対象を探す。
  it "builds a deletion from the values the 日レセ returned" do
    source = {
      "Disease_Single" => [{ "Disease_Single_Code" => "4659007" }, { "Disease_Single_Code" => "ZZZ8002" }],
      "Disease_StartDate" => "2026-12-03", "Disease_EndDate" => "2026-12-10",
      "Insurance_Combination_Number" => "0001", "Department_Code" => "01"
    }

    expect(described_class.deletion(source)).to eq(
      "Disease_Single" => [{ "Disease_Single_Code" => "4659007" }, { "Disease_Single_Code" => "ZZZ8002" }],
      "Disease_StartDate" => "2026-12-03", "Disease_EndDate" => "2026-12-10",
      "Disease_OutCome" => "O", "Insurance_Combination_Number" => "0001"
    )
  end

  it "keys a 病名 by its code sequence and start date" do
    expect(described_class.key(described_class.single_codes(diagnosis(postfix: %w[8002])), "2026-09-01"))
      .to eq("4609008,ZZZ8002@2026-09-01")
    expect(described_class.key([], "2026-09-01")).to be_nil
  end

  it "reads 中止群 as inactive and keeps 死亡 apart" do
    expect(%w[F D N R W].map { |c| described_class.outcome_of(c) }).to eq(%i[resolved dead inactive inactive inactive])
    expect(described_class.outcome_of("")).to be_nil
  end
end
