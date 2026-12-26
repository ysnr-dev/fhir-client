require "rails_helper"

RSpec.describe Master::DoseConversionBuilder do
  def create_medicine(code, attrs = {})
    Master::Medicine.create!({ medicine_code: code, name: "テスト薬#{code}", unit_name: "管" }.merge(attrs))
  end

  def create_hot(standard_unit, attrs = {})
    Master::HotCode.create!({ hot_code: "H#{standard_unit.object_id}", standard_unit: standard_unit }.merge(attrs))
  end

  # 並びは DB のコレーションに依存させず Ruby 側で揃える。
  def conversions_for(code)
    Master::MedicineDoseConversion.where(medicine_code: code)
      .pluck(:from_unit, :factor, :to_unit, :source)
      .map { |from_unit, factor, to_unit, source| [from_unit, factor.to_f, to_unit, source] }
      .sort_by(&:first)
  end

  it "力価量が明示された規格から力価行を作る" do
    create_medicine("610000001", unit_name: "錠")
    create_hot("１０ｍｇ１錠", receipt_code_1: "610000001")

    described_class.call

    expect(conversions_for("610000001")).to eq([["mg", 10.0, "錠", "explicit"]])
  end

  it "力価と容量の両方が読める注射薬には2行を作る" do
    create_medicine("620000001")
    create_hot("３０ｍｇ２０ｍＬ１管", receipt_code_1: "620000001")

    described_class.call

    expect(conversions_for("620000001")).to eq([
      ["mL", 20.0, "管", "volume"],
      ["mg", 30.0, "管", "explicit"],
    ])
  end

  it "濃度%から力価を算出する" do
    create_medicine("620000002")
    create_hot("０．５％１ｍＬ１管", receipt_code_1: "620000002")

    described_class.call

    expect(conversions_for("620000002")).to eq([
      ["mL", 1.0, "管", "volume"],
      ["mg", 5.0, "管", "from_percent"],
    ])
  end

  it "力価行を作れた散剤には 1:1 の行を作らない" do
    create_medicine("610000010", unit_name: "ｇ")
    create_hot("２％１ｇ", receipt_code_1: "610000010")

    described_class.call

    expect(conversions_for("610000010")).to eq([["mg", 20.0, "ｇ", "from_percent"]])
  end

  it "薬価算定単位が量そのものなら 1:1 の行を作る" do
    create_medicine("610000002", unit_name: "ｇ")
    create_hot("１０ｇ", receipt_code_1: "610000002")

    described_class.call

    expect(conversions_for("610000002")).to eq([["g", 1.0, "ｇ", "identity"]])
  end

  it "容量しか読めない輸液には容量行だけを作る" do
    create_medicine("620000003", unit_name: "袋")
    create_hot("２５０ｍＬ１袋", receipt_code_1: "620000003")

    described_class.call

    expect(conversions_for("620000003")).to eq([["mL", 250.0, "袋", "volume"]])
  end

  it "レセプト電算コードで引けなければ個別医薬品コードで規格単位を引く" do
    create_medicine("620000004", yakka_code: "1119400A1234")
    create_hot("５ｍｇ１管", individual_medicine_code: "1119400A1234")

    described_class.call

    expect(conversions_for("620000004")).to eq([["mg", 5.0, "管", "explicit"]])
  end

  it "規格を読み取れない医薬品には行を作らない" do
    create_medicine("610000003", unit_name: "錠")
    create_hot("１錠", receipt_code_1: "610000003")
    create_medicine("610000004", unit_name: "錠")

    result = described_class.call

    expect(conversions_for("610000003")).to be_empty
    expect(conversions_for("610000004")).to be_empty
    expect(result.unmapped_count).to eq(2)
  end

  it "規格単位を引けない医薬品は名前の規格から作り、要確認を立てる" do
    create_medicine("610000020", name: "アテノロール２５ｍｇ錠", unit_name: "錠")

    result = described_class.call

    expect(conversions_for("610000020")).to eq([["mg", 25.0, "錠", "from_name"]])
    expect(Master::MedicineDoseConversion.find_by(medicine_code: "610000020").needs_review).to be(true)
    expect(result.needs_review_count).to eq(1)
  end

  it "規格単位に力価が無い貼付剤も名前の規格から作る" do
    create_medicine("610000021", name: "ロキソプロフェンＮａテープ５０ｍｇ　７ｃｍ×１０ｃｍ", unit_name: "枚")
    create_hot("７ｃｍ×１０ｃｍ１枚", receipt_code_1: "610000021")

    described_class.call

    expect(conversions_for("610000021")).to eq([["mg", 50.0, "枚", "from_name"]])
  end

  it "規格単位から作れるなら名前は見ない" do
    create_medicine("610000022", name: "アテノロール９９ｍｇ錠", unit_name: "錠")
    create_hot("１０ｍｇ１錠", receipt_code_1: "610000022")

    result = described_class.call

    expect(conversions_for("610000022")).to eq([["mg", 10.0, "錠", "explicit"]])
    expect(result.needs_review_count).to be_zero
  end

  it "容量を読めない注射薬は医薬品マスタの注射容量から mL 行を作る" do
    create_medicine("620000020", unit_name: "瓶", injection_volume: "100", name: "テスト注射液")
    create_hot("２ｇ１瓶", receipt_code_1: "620000020")

    described_class.call

    expect(conversions_for("620000020")).to eq([
      ["g", 2.0, "瓶", "explicit"],
      ["mL", 100.0, "瓶", "injection_volume"],
    ])
  end

  it "規格から容量を読めるなら注射容量は使わない" do
    create_medicine("620000021", injection_volume: "20")
    create_hot("３０ｍｇ２０ｍＬ１管", receipt_code_1: "620000021")

    described_class.call

    expect(conversions_for("620000021").map(&:last)).to contain_exactly("volume", "explicit")
  end

  it "注射容量を持たない粉末バイアルには mL 行を作らない" do
    create_medicine("620000022", unit_name: "瓶", injection_volume: "0", name: "テスト静注用")
    create_hot("２５０ｍｇ１瓶", receipt_code_1: "620000022")

    described_class.call

    expect(conversions_for("620000022")).to eq([["mg", 250.0, "瓶", "explicit"]])
  end

  it "既に換算行を持つ医薬品はスキップして手動メンテを上書きしない" do
    create_medicine("620000005")
    create_hot("３０ｍｇ２０ｍＬ１管", receipt_code_1: "620000005")
    Master::MedicineDoseConversion.create!(
      medicine_code: "620000005", from_unit: "mg", factor: 99, to_unit: "管", source: "manual"
    )

    result = described_class.call

    expect(conversions_for("620000005")).to eq([["mg", 99.0, "管", "manual"]])
    expect(result.created_count).to be_zero
    expect(result.skipped_count).to eq(1)
  end

  it "力価行しか持たない注射薬には後から注射容量の mL 行を足す" do
    create_medicine("620000030", unit_name: "瓶", injection_volume: "100")
    Master::MedicineDoseConversion.create!(
      medicine_code: "620000030", from_unit: "mg", factor: 250, to_unit: "瓶", source: "explicit"
    )

    result = described_class.call

    expect(conversions_for("620000030")).to eq([
      ["mL", 100.0, "瓶", "injection_volume"],
      ["mg", 250.0, "瓶", "explicit"],
    ])
    expect(result.volume_filled_count).to eq(1)
  end

  it "手動でメンテした医薬品には mL 行を足さない" do
    create_medicine("620000031", unit_name: "瓶", injection_volume: "100")
    Master::MedicineDoseConversion.create!(
      medicine_code: "620000031", from_unit: "mg", factor: 250, to_unit: "瓶", source: "manual"
    )

    result = described_class.call

    expect(conversions_for("620000031").map(&:first)).to eq(["mg"])
    expect(result.volume_filled_count).to be_zero
  end

  it "既に mL 行を持つ注射薬は補完しない" do
    create_medicine("620000032", unit_name: "瓶", injection_volume: "100")
    Master::MedicineDoseConversion.create!(
      medicine_code: "620000032", from_unit: "mL", factor: 20, to_unit: "瓶", source: "volume"
    )

    result = described_class.call

    expect(conversions_for("620000032")).to eq([["mL", 20.0, "瓶", "volume"]])
    expect(result.volume_filled_count).to be_zero
  end

  it "注射容量を持たない粉末バイアルには後からも mL 行を足さない" do
    create_medicine("620000033", unit_name: "瓶", injection_volume: "0")
    Master::MedicineDoseConversion.create!(
      medicine_code: "620000033", from_unit: "mg", factor: 250, to_unit: "瓶", source: "explicit"
    )

    result = described_class.call

    expect(conversions_for("620000033").map(&:first)).to eq(["mg"])
    expect(result.volume_filled_count).to be_zero
  end

  it "2回目の実行では何も作らない" do
    create_medicine("620000006")
    create_hot("３０ｍｇ２０ｍＬ１管", receipt_code_1: "620000006")

    first = described_class.call
    second = described_class.call

    expect(first.created_count).to eq(2)
    expect(second.created_count).to be_zero
    expect(second.skipped_count).to eq(1)
  end

  it "薬価算定単位が医薬品マスタの単位と食い違うものに要確認を立てる" do
    create_medicine("610000005", unit_name: "錠")
    create_hot("１０ｍｇ１シート", receipt_code_1: "610000005")

    result = described_class.call

    expect(Master::MedicineDoseConversion.find_by(medicine_code: "610000005").needs_review).to be(true)
    expect(result.needs_review_count).to eq(1)
  end

  it "規格単位の容量が医薬品マスタの注射容量と食い違うものに要確認を立てる" do
    create_medicine("620000007", unit_name: "袋", injection_volume: "140")
    create_hot("血液２００ｍＬに由来する赤血球１袋", receipt_code_1: "620000007")

    described_class.call

    expect(Master::MedicineDoseConversion.find_by(medicine_code: "620000007", from_unit: "mL").needs_review)
      .to be(true)
  end

  it "注射容量が一致していれば要確認を立てない" do
    create_medicine("620000008", injection_volume: "20")
    create_hot("３０ｍｇ２０ｍＬ１管", receipt_code_1: "620000008")

    result = described_class.call

    expect(result.needs_review_count).to be_zero
  end

  describe "包装単位の言い換え" do
    def package_rows(code)
      Master::MedicineDoseConversion.where(medicine_code: code, kind: "package")
        .pluck(:from_unit, :factor, :to_unit, :source, :needs_review)
        .map { |from_unit, factor, *rest| [from_unit, factor.to_f, *rest] }
    end

    it "薬価算定単位が瓶の外用薬に 本 の行を作る" do
      create_medicine("660000001", unit_name: "瓶", dosage_form: "6")
      create_hot("０．１％５ｍＬ１瓶", receipt_code_1: "660000001")

      result = described_class.call

      expect(package_rows("660000001")).to eq([["本", 1.0, "瓶", "package", false]])
      expect(result.package_filled_count).to eq(1)
    end

    it "力価の行を既に持つ外用薬にも後から足し、2回目は足さない" do
      create_medicine("660000002", unit_name: "瓶", dosage_form: "6")
      Master::MedicineDoseConversion.create!(medicine_code: "660000002", from_unit: "mg", factor: 5,
                                             to_unit: "瓶", source: "explicit")

      described_class.call
      result = described_class.call

      expect(package_rows("660000002").size).to eq(1)
      expect(result.package_filled_count).to be_zero
    end

    it "手動でメンテした行を持つ医薬品と注射薬には作らない" do
      create_medicine("660000003", unit_name: "瓶", dosage_form: "6")
      Master::MedicineDoseConversion.create!(medicine_code: "660000003", from_unit: "mg", factor: 5,
                                             to_unit: "瓶", source: "manual")
      create_medicine("640000001", unit_name: "瓶", dosage_form: "4")

      described_class.call

      expect(package_rows("660000003")).to be_empty
      expect(package_rows("640000001")).to be_empty
    end

    it "包装単位の行だけを持つ医薬品は、力価の行を後から生成できる" do
      create_medicine("660000004", unit_name: "瓶", dosage_form: "6")
      described_class.call
      create_hot("０．１％５ｍＬ１瓶", receipt_code_1: "660000004")

      described_class.call

      expect(conversions_for("660000004").map(&:first)).to contain_exactly("mL", "mg", "本")
    end
  end

  describe "補正液の mEq 行" do
    it "名前の当量から 1 製剤あたりの mEq を作り、要確認にする" do
      create_medicine("620007291", name: "ＫＣＬ補正液１ｍＥｑ／ｍＬ　１モル２０ｍＬ", dosage_form: "4")
      create_medicine("621572001", name: "ＫＣＬ補正液キット２０ｍＥｑ　０．４モル５０ｍＬ", unit_name: "キット", dosage_form: "4")

      described_class.call

      expect(conversions_for("620007291")).to include(["mEq", 20.0, "管", "from_name"])
      expect(conversions_for("621572001")).to include(["mEq", 20.0, "キット", "from_name"])
      expect(Master::MedicineDoseConversion.where(from_unit: "mEq")).to all(be_needs_review)
    end

    it "自動生成の行だけを持つ医薬品には後から足し、手動でメンテした医薬品には足さない" do
      %w[620002554 620002555].each_with_index do |code, i|
        create_medicine(code, name: "アスパラカリウム注１０ｍＥｑ　１７．１２％１０ｍＬ", dosage_form: "4")
        Master::MedicineDoseConversion.create!(medicine_code: code, from_unit: "mL", factor: 10, to_unit: "管",
                                               source: i.zero? ? "volume" : "manual")
      end

      expect(described_class.call.equivalent_filled_count).to eq(1)
      expect(conversions_for("620002554")).to include(["mEq", 10.0, "管", "from_name"])
      expect(conversions_for("620002555").map(&:first)).to eq(["mL"])
      expect(described_class.call.equivalent_filled_count).to be_zero
    end
  end
end
