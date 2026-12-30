require "rails_helper"
require "support/billing_fhir_fixtures"

# 外来の化学療法の点数(docs/receipt-billing-design.md §5-1)。送信内容の組み立てを通して確かめる。
RSpec.describe Integrations::ReceiptComputer::ChemoFees do
  let(:patient_id) { "pat-1" }
  let(:date) { "2026-09-20" }
  let(:store) { BillingFhirFixtures::FakeStore.new }
  let(:instance) { "uuid-1" }
  let(:instance_system) { "http://fhir-client.local/Identifier/regimen-instance" }

  # 実在の医薬品コードではない。薬価基準コードの上 2 桁(腫瘍用薬)と上 7 桁(加算の対象)だけに意味がある。
  let(:oxaliplatin) { "620000001" }
  let(:trastuzumab) { "620000002" }
  let(:infliximab) { "620000003" }
  let(:saline) { "620000004" }

  before do
    { oxaliplatin => "4291410A1020", trastuzumab => "4291406D3021",
      infliximab => "2399402F1026", saline => "3311401A1010" }.each do |code, yakka|
      Master::Medicine.create!(medicine_code: code, name: "薬#{code}", yakka_code: yakka, valid_from: "2020-01-01")
    end
    receipt_codes!("oncology_fee" => { "level" => "1" },
                   "injection" => { "outpatient_chemo_addition" => "130013990",
                                    "outpatient_chemo_addition_child" => "130013890" })
  end

  def build(patient: { "birthDate" => "1960-01-01" }, inpatient: false)
    Integrations::ReceiptComputer::BillingClaimBuilder.new(store: store)
                                                      .call(patient_fhir_id: patient_id, perform_date: date,
                                                            patient: patient, inpatient: inpatient)
  end

  def codes(result) = result.items.map { |i| i.lines.map(&:code) }

  def regimen(icd10: "C187", problem: true)
    header = order_header(order_type: "chemo-regimen", id: "regimen-1", date: "2026-08-01")
    header["identifier"] = [{ "system" => instance_system, "value" => instance }]
    if problem
      header["reasonReference"] = [{ "reference" => "Condition/problem-1" }]
      store.add("resourceType" => "Condition", "id" => "problem-1",
                "category" => [{ "coding" => [{ "code" => "problem-list-item" }] }],
                "code" => { "coding" => [{ "system" => described_class::ICD10, "code" => icd10 }] })
    end
    store.add(header)
  end

  def dose(day: date, code: oxaliplatin, route: "IV", method: nil, setting: "outpatient")
    key = "#{day}-#{code}"
    header = order_header(order_type: "injection", id: "inj-#{key}", date: day)
    header["requisition"] = { "system" => instance_system, "value" => instance }
    header["category"] << CareSetting.category(setting)
    store.add(header, procedure_hub(order_type: "injection", code: nil, id: "hub-#{key}", order: "inj-#{key}", date: day),
              administration(code: code, dose: 1, route: route, method: method, id: "ma-#{key}", hub: "hub-#{key}"))
  end

  def management(code, id: "mm-1", name: "管理料")
    store.add(order_header(order_type: "medical-management", id: "hdr-#{id}", status: "completed"),
              procedure_hub(order_type: "medical-management", code: code, id: id, order: "hdr-#{id}", name: name))
  end

  describe "悪性腫瘍が主病の患者" do
    before { regimen }

    it "claims 診療料のイ as its own 医学管理 剤 instead of 外来化学療法加算, and leaves 再診料 out" do
      dose

      result = build
      expect(codes(result)).to eq([[oxaliplatin], ["113704610"]])
      expect(result.skipped).to be_empty
      expect(result.auto_basic_fee).to be(false)
      expect(Integrations::Orca::MedicalMessage.build(result.items).first.last["Medical_Class"]).to eq("130")
    end

    it "uses the codes of the 届出の区分" do
      receipt_codes!("oncology_fee" => { "level" => "3" })
      dose

      expect(codes(build).last).to eq(["113705010"])
    end

    it "claims the 皮下注射 point only when every 抗悪性腫瘍剤 was subcutaneous" do
      dose(code: trastuzumab, route: "SC")
      expect(codes(build).last).to eq(["113711110"])

      dose
      expect(codes(build).last).to eq(["113704610"])
    end

    it "does not claim the fee on a day without 抗悪性腫瘍剤" do
      dose(code: saline)

      result = build
      expect(codes(result)).to eq([[saline]])
      expect(result.auto_basic_fee).to be(true)
      expect(result.skipped).to be_empty
    end

    it "switches to イ(3) from the 4th day of the month, counting only outpatient doses of this month" do
      %w[2026-08-31 2026-09-01 2026-09-08].each { |day| dose(day: day) }
      dose(day: "2026-09-10", setting: "inpatient")
      dose(day: "2026-09-11", code: saline)
      dose
      expect(codes(build).last).to eq(["113704610"])

      dose(day: "2026-09-15")
      expect(codes(build).last).to eq(["113704510"])
    end

    it "claims once a week from the 4th day on" do
      %w[2026-09-01 2026-09-08 2026-09-15].each { |day| dose(day: day) }
      dose(day: "2026-09-21")
      result = Integrations::ReceiptComputer::BillingClaimBuilder.new(store: store)
      dose(day: "2026-09-23")

      expect(codes(result.call(patient_fhir_id: patient_id, perform_date: "2026-09-21")).last).to eq(["113704510"])
      second = result.call(patient_fhir_id: patient_id, perform_date: "2026-09-23")
      expect(codes(second)).to eq([[oxaliplatin]])
      expect(second.skipped.map(&:reason).join).to include("週 1 回")
    end

    it "adds 小児加算 for a patient under 15" do
      dose

      expect(codes(build(patient: { "birthDate" => "2011-09-21" })).last).to eq(%w[113704610 113041470])
      expect(codes(build(patient: { "birthDate" => "2011-09-20" })).last).to eq(%w[113704610])
    end

    it "reports the missing 届出" do
      receipt_codes!("oncology_fee" => { "level" => "" })
      dose

      result = build
      expect(codes(result)).to eq([[oxaliplatin]])
      expect(result.skipped.first.reason).to include("届出")
      expect(result.auto_basic_fee).to be(true)
    end

    it "does not claim for a route outside the 対象 (筋肉内)" do
      dose(route: "IM")

      result = build
      expect(codes(result)).to eq([[oxaliplatin]])
      expect(result.skipped.first.reason).to include("投与経路")
    end

    it "does not claim within 7 days from the 退院日" do
      dose
      store.add("resourceType" => "Encounter", "id" => "adm", "status" => "finished", "class" => { "code" => "IMP" },
                "period" => { "start" => "2026-09-01T10:00:00+09:00", "end" => "2026-09-14T10:00:00+09:00" })
      expect(build.skipped.first.reason).to include("退院")

      store.resources["Encounter"].first["period"]["end"] = "2026-09-13T10:00:00+09:00"
      expect(codes(build).last).to eq(["113704610"])
    end

    it "claims only 無菌製剤処理料 for an 入院 day" do
      receipt_codes!("injection" => { "outpatient_chemo_addition" => "130013990", "aseptic_preparation" => "130011070" })
      dose

      result = build(inpatient: true)
      expect(codes(result)).to eq([[oxaliplatin, "130011070"]])
      expect(result.auto_basic_fee).to be(false)
      expect(result.skipped).to be_empty
    end

    it "moves 連携充実加算 registered as 指導・管理料 into the 診療料 剤" do
      dose
      management("113041570", name: "連携充実加算")

      result = build
      expect(codes(result)).to eq([[oxaliplatin], %w[113704610 113041570]])
      expect(result.skipped).to be_empty
    end

    it "reports 連携充実加算 on a day it cannot be added to" do
      receipt_codes!("oncology_fee" => { "level" => "2" })
      dose
      management("113041570", name: "連携充実加算")

      result = build
      expect(codes(result)).to eq([[oxaliplatin], ["113704810"]])
      expect(result.skipped.map(&:name)).to eq(["連携充実加算"])
    end

    it "sends ロ on a day without 投与, and drops it on a day with イ" do
      management("113038110", name: "診療料1 ロ")
      result = build
      expect(codes(result)).to eq([["113038110"]])
      expect(result.auto_basic_fee).to be(false)

      dose
      result = build
      expect(codes(result)).to eq([[oxaliplatin], ["113704610"]])
      expect(result.skipped.map(&:name)).to eq(["診療料1 ロ"])
    end
  end

  describe "悪性腫瘍以外が主病の患者" do
    before { regimen(icd10: "K509") }

    it "adds 外来化学療法加算 to the injection of a 対象の薬剤, followed by 無菌製剤処理料" do
      receipt_codes!("injection" => { "outpatient_chemo_addition" => "130013990", "aseptic_preparation" => "130011070" })
      dose(code: infliximab)

      result = build
      expect(codes(result)).to eq([[infliximab, "130013990", "130011070"]])
      expect(result.auto_basic_fee).to be(true)
    end

    it "uses the 15 歳未満 code for a child" do
      dose(code: infliximab)

      expect(codes(build(patient: { "birthDate" => "2015-01-01" }))).to eq([[infliximab, "130013890"]])
    end

    it "reports a missing 加算 code" do
      receipt_codes!("injection" => { "outpatient_chemo_addition" => "" })
      dose(code: infliximab)

      expect(build.skipped.first.reason).to include("外来化学療法加算")
    end

    it "adds nothing for other drugs" do
      dose

      result = build
      expect(codes(result)).to eq([[oxaliplatin]])
      expect(result.skipped).to be_empty
    end
  end

  describe "対象プロブレムの無いレジメン" do
    before do
      regimen(problem: false)
      Master::Disease.create!(management_number: "1", name: "Ｓ状結腸癌", receipt_code: "1533003", icd10_2013: "C187")
      dose
    end

    def billing_diagnosis(main:)
      condition = { "resourceType" => "Condition", "id" => "billing-1", "onsetDateTime" => "2026-08-01",
                    "code" => { "coding" => [{ "system" => Integrations::ReceiptComputer::Coding::DISEASE_RECEIPT,
                                               "code" => "1533003" }] } }
      if main
        condition["extension"] = [{ "url" => Integrations::ReceiptComputer::Coding::MAIN_DIAGNOSIS_EXT,
                                    "valueBoolean" => true }]
      end
      store.add(condition)
    end

    it "decides by the 主病名 of the 保険病名" do
      billing_diagnosis(main: true)

      expect(codes(build).last).to eq(["113704610"])
    end

    it "claims neither and reports it when the 主病 is unknown" do
      billing_diagnosis(main: false)

      result = build
      expect(codes(result)).to eq([[oxaliplatin]])
      expect(result.skipped.first.reason).to include("主病")
    end
  end

  it "leaves an ordinary injection alone" do
    store.add(order_header(order_type: "injection"), procedure_hub(order_type: "injection", code: nil),
              administration(code: oxaliplatin, dose: 1, route: "IV"))

    result = build
    expect(codes(result)).to eq([[oxaliplatin]])
    expect(result.skipped).to be_empty
  end

  describe ".tier_on" do
    it "counts the week across the end of the month" do
      # 2026-09-27(日)〜10-03(土)。9 月の 4 回目を 9/29 に算定した週。
      september = %w[2026-09-01 2026-09-08 2026-09-15 2026-09-29]
      october = %w[2026-10-01 2026-10-02 2026-10-03]

      expect(described_class.tier_on(september + october, "2026-10-03")).to eq(:first)
      expect(described_class.tier_on(september + ["2026-09-30"], "2026-09-30")).to be_nil
      expect(described_class.tier_on(september, "2026-09-29")).to eq(:later)
    end
  end
end
