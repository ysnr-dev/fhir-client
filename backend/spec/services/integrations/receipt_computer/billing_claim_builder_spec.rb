require "rails_helper"
require "support/billing_fhir_fixtures"

RSpec.describe Integrations::ReceiptComputer::BillingClaimBuilder do
  let(:patient_id) { "pat-1" }
  let(:date) { "2026-09-20" }

  # 上流 FHIR の読み取りだけを差し替える。組み立ての正しさを見たいので HTTP は挟まない。
  let(:store) { BillingFhirFixtures::FakeStore.new }

  subject(:builder) { described_class.new(store: store) }

  def build = builder.call(patient_fhir_id: patient_id, perform_date: date)

  # 剤区分の割り当ては連携先ごとの話なので、日レセの電文に直したうえで確かめる。
  def orca_classes = Integrations::Orca::MedicalMessage.build(build.items).first

  def prescription_header(id: "rx-1", day: date)
    order_header(order_type: "prescription", id: id, date: day)
  end

  def medication_request(code:, dose:, category: "1", rp: "1", days: nil, as_needed: false, name: "薬",
                         parent: "rx-1", id: nil)
    timing_coding = [
      { "system" => "http://fhir-client.local/CodeSystem/medicine-usage", "code" => "1012040400000000" },
      { "system" => "http://fhir-client.local/CodeSystem/medicine-usage-basic-category", "code" => category }
    ]
    dosage = {
      "timing" => { "code" => { "coding" => timing_coding } },
      "doseAndRate" => [{ "doseQuantity" => { "value" => dose, "unit" => "錠" } }]
    }
    dosage["asNeededBoolean"] = true if as_needed

    request = {
      "resourceType" => "MedicationRequest", "id" => id || "mr-#{code}-#{rp}", "status" => "active",
      "authoredOn" => date,
      "identifier" => [
        { "system" => "http://jpfhir.jp/fhir/core/mhlw/IdSystem/Medication-RPGroupNumber", "value" => rp }
      ],
      "medicationCodeableConcept" => {
        "text" => name,
        "coding" => [{ "system" => "http://fhir-client.local/CodeSystem/medicine-code", "code" => code }]
      },
      "dosageInstruction" => [dosage],
      "basedOn" => [{ "reference" => "ServiceRequest/#{parent}" }]
    }
    if days
      request["dispenseRequest"] = { "expectedSupplyDuration" => { "value" => days, "unit" => "日" } }
    end
    request
  end

  describe "処方" do
    before { store.add(prescription_header) }

    it "groups a RP into one 剤 and carries the 用法コード and 投与日数" do
      store.add(medication_request(code: "610406089", dose: 3, days: 7, name: "A錠"),
                medication_request(code: "620098801", dose: 1, days: 7, name: "B錠"))

      items = build.items

      expect(items.length).to eq(1)
      expect(items.first.category).to eq(:oral)
      # 「回数」は内服では投与日数
      expect(items.first.days).to eq("7")
      expect(items.first.lines.map(&:code)).to eq(%w[610406089 620098801])
      expect(items.first.lines.map(&:kind).uniq).to eq([:medicine])
      expect(items.first.lines.first.unit).to eq("錠")
      expect(items.first.usage_code).to eq("1012040400000000")
    end

    it "sends the daily dose (rateRatio) as the quantity when the dose was ordered per dose" do
      request = medication_request(code: "610406089", dose: 1, days: 7)
      request["dosageInstruction"][0]["doseAndRate"][0]["rateRatio"] = {
        "numerator" => { "value" => 2, "unit" => "錠" },
        "denominator" => { "value" => 1, "unit" => "日", "system" => "http://unitsofmeasure.org", "code" => "d" }
      }
      store.add(request)

      expect(build.items.first.lines.first.quantity).to eq("2")
    end

    it "splits separate RP numbers into separate 剤" do
      store.add(medication_request(code: "1", dose: 1, rp: "1"), medication_request(code: "2", dose: 1, rp: "2"))

      expect(build.items.length).to eq(2)
    end

    it "keeps two identical RPs apart (a RP is never merged into 回数)" do
      store.add(medication_request(code: "1", dose: 1, rp: "1"), medication_request(code: "1", dose: 1, rp: "2"))

      expect(build.items.length).to eq(2)
    end

    it "uses 頓服 for as-needed even though the 用法マスタ has no such category" do
      store.add(medication_request(code: "1", dose: 1, as_needed: true))

      expect(build.items.first.category).to eq(:as_needed)
      expect(orca_classes.first["Medical_Class"]).to eq("220")
    end

    it "sends 外用 の頓用 as 外用" do
      store.add(medication_request(code: "1", dose: 7, category: "2", as_needed: true))

      expect(build.items.first.category).to eq(:topical)
      expect(orca_classes.first["Medical_Class"]).to eq("230")
    end

    it "uses 外用 for the topical category" do
      store.add(medication_request(code: "1", dose: 1, category: "2"))

      expect(build.items.first.category).to eq(:topical)
      expect(orca_classes.first["Medical_Class"]).to eq("230")
    end

    it "reports 注射 in a prescription as not sendable rather than dropping it silently" do
      store.add(medication_request(code: "1", dose: 1, category: "3", name: "注射薬"))

      result = build

      expect(result.items).to be_empty
      expect(result.skipped.map(&:name)).to eq(["注射薬"])
    end

    def generic_request(general: "2325003B2ZZZ")
      request = medication_request(code: "1", dose: 3, days: 7, name: "【般】ファモチジン散２％")
      request["medicationCodeableConcept"]["coding"] = [
        { "system" => "http://jpfhir.jp/fhir/core/mhlw/CodeSystem/MedicationGeneralOrderCode", "code" => general }
      ]
      request
    end

    it "sends 一般名処方 as the cheapest brand of that 一般名, marked generic" do
      Master::Medicine.create!(medicine_code: "610406079", name: "ガスター散２％", generic_name_code: "2325003B2ZZZ", price: 15.1)
      Master::Medicine.create!(medicine_code: "610463165", name: "ファモチジン細粒２％", generic_name_code: "2325003B2ZZZ", price: 10.2)
      Master::Medicine.create!(medicine_code: "600000001", name: "廃止品", generic_name_code: "2325003B2ZZZ", price: 1.0,
                               abolished_on: "20240331")
      store.add(generic_request)

      line = build.items.first.lines.first
      expect(line.code).to eq("610463165")
      expect(line.generic).to be(true)
      expect(line.name).to eq("【般】ファモチジン散２％")
      expect(orca_classes.first["Medication_info"].first["Medication_Generic_Flg"]).to eq("yes")
    end

    it "reports 一般名処方 whose 一般名 no brand in the 医薬品マスタ carries" do
      store.add(generic_request(general: "x"))

      expect(build.items).to be_empty
      expect(build.skipped.first.reason).to include("一般名処方の銘柄")
    end

    it "sends 外用 without 日数 (総量 × 1)" do
      store.add(medication_request(code: "1", dose: 1, category: "2", days: 14))

      expect(build.items.first.days).to be_nil
      expect(orca_classes.first["Medical_Class_Number"]).to eq("1")
    end

    it "carries the 院外 区分 of the 処方 header to the 連携先" do
      header = prescription_header(id: "rx-ext")
      header["category"] << { "coding" => [{ "system" => "http://fhir-client.local/CodeSystem/prescription-category",
                                             "code" => "external" }] }
      store.add(header, medication_request(code: "1", dose: 1, parent: "rx-ext"))

      expect(build.items.first.dispensing).to eq(:external)
      expect(orca_classes.first["Medical_Class"]).to eq("212")
    end

    it "does not bill 持参 prescriptions (the patient's own medicine)" do
      header = prescription_header(id: "rx-brought")
      header["category"] << { "coding" => [{ "system" => "http://fhir-client.local/CodeSystem/prescription-category",
                                             "code" => "brought" }] }
      store.add(header, medication_request(code: "1", dose: 1, parent: "rx-brought"))

      expect(build.items).to be_empty
      expect(build.skipped).to be_empty
    end

    it "ignores prescriptions that were cancelled" do
      store.add(medication_request(code: "1", dose: 1).merge("status" => "revoked"))

      expect(build.items).to be_empty
      expect(build.skipped).to be_empty
    end

    it "collects by the 投与開始日 (occurrence), not the day the order was written" do
      store.add(prescription_header(id: "rx-2", day: "2026-09-19"),
                medication_request(code: "1", dose: 1, parent: "rx-2"))

      expect(build.items).to be_empty
      expect(store.searches.find { |type, _| type == "ServiceRequest" }.last["occurrence"]).to eq(date)
    end

    it "writes whole-number doses without a decimal point" do
      store.add(medication_request(code: "1", dose: 2.0))

      expect(build.items.first.lines.first.quantity).to eq("2")
    end

    it "converts a dose ordered in 力価 to the 薬価算定単位 through the dose conversion master" do
      Master::MedicineDoseConversion.create!(medicine_code: "620004513", from_unit: "mg", factor: 100,
                                             to_unit: "ｇ", source: "explicit")
      request = medication_request(code: "620004513", dose: 150, days: 5, name: "セフゾン細粒")
      request["dosageInstruction"][0]["doseAndRate"][0]["doseQuantity"]["unit"] = "mg"
      store.add(request)

      line = build.items.first.lines.first
      expect([line.quantity, line.unit]).to eq(["1.5", "ｇ"])
    end

    it "converts a dose ordered in 包装単位 to the 薬価算定単位" do
      Master::MedicineDoseConversion.create!(medicine_code: "660407074", from_unit: "枚", factor: 1.to_d / 7,
                                             to_unit: "ｇ", source: "manual", kind: "package")
      request = medication_request(code: "660407074", dose: 70, days: 1, name: "ＭＳ温シップ")
      request["dosageInstruction"][0]["doseAndRate"][0]["doseQuantity"]["unit"] = "枚"
      store.add(request)

      line = build.items.first.lines.first
      expect([line.quantity, line.unit]).to eq(["490", "ｇ"])
    end

    it "matches the dose unit regardless of 全角 / 半角" do
      Master::MedicineDoseConversion.create!(medicine_code: "620004513", from_unit: "ｍｇ", factor: 100,
                                             to_unit: "ｇ", source: "explicit")
      request = medication_request(code: "620004513", dose: 150, days: 5, name: "セフゾン細粒")
      request["dosageInstruction"][0]["doseAndRate"][0]["doseQuantity"]["unit"] = "ｍｇ"
      store.add(request)

      line = build.items.first.lines.first
      expect([line.quantity, line.unit]).to eq(["1.5", "ｇ"])
    end
  end

  describe "実施入力を持たない種別(検体検査など)" do
    let(:lab_system) { "http://fhir-client.local/CodeSystem/lab-order-item" }

    it "resolves 項目コード to レセ電算コード through the 項目マスタ" do
      Master::LabOrderItem.create!(order_item_code: "L1", name: "末梢血液一般", receipt_code: "160008010")
      store.add(order_header(order_type: "lab"), order_detail(item_code: "L1", system: lab_system, name: "末梢血液一般"))

      items = build.items

      expect(items.length).to eq(1)
      expect(items.first.category).to eq(:lab)
      expect(items.first.lines.first.code).to eq("160008010")
      expect(items.first.lines.first.kind).to eq(:procedure)
      # 検体検査は「検査」の 600
      expect(orca_classes.first["Medical_Class"]).to eq("600")
    end

    it "carries the 点数表の区分番号 when the 診療行為マスタ knows the code" do
      Master::LabOrderItem.create!(order_item_code: "L1", name: "末梢血液一般", receipt_code: "160008010")
      medical_procedure!("160008010", name: "末梢血液一般検査", chapter: "D", section: "005")
      store.add(order_header(order_type: "lab"), order_detail(item_code: "L1", system: lab_system))

      expect(build.items.first.lines.first.section).to eq("D005")
    end

    it "reports items whose 項目マスタ has no レセ電算コード instead of dropping them" do
      Master::LabOrderItem.create!(order_item_code: "L2", name: "セット", receipt_code: nil)
      store.add(order_header(order_type: "lab"), order_detail(item_code: "L2", system: lab_system, name: "生化学セット"))

      result = build

      expect(result.items).to be_empty
      expect(result.skipped.map(&:name)).to eq(["生化学セット"])
      expect(result.skipped.first.reason).to include("レセプト電算コード")
    end

    it "keeps the 剤 for the items that did resolve" do
      Master::LabOrderItem.create!(order_item_code: "L1", name: "ok", receipt_code: "160008010")
      Master::LabOrderItem.create!(order_item_code: "L2", name: "ng", receipt_code: nil)
      store.add(order_header(order_type: "lab"),
                order_detail(item_code: "L1", system: lab_system, name: "ok"),
                order_detail(item_code: "L2", system: lab_system, name: "ng"))

      result = build

      expect(result.items.first.lines.length).to eq(1)
      expect(result.skipped.length).to eq(1)
    end

    it "does not treat a 処方 header (no order-type) as an order" do
      store.add(order_header(order_type: "prescription"))

      expect(build.items).to be_empty
      expect(build.skipped).to be_empty
    end

    it "says nothing about 種別 that have nothing to bill (看護指示・食事・他科依頼・チーム依頼・紹介)" do
      store.add(order_header(order_type: "nursing", id: "n-1"), order_header(order_type: "meal", id: "m-1"),
                order_header(order_type: "consult", id: "c-1"), order_header(order_type: "team-request", id: "t-1"),
                order_header(order_type: "referral", id: "r-1"))

      expect(build.skipped).to be_empty
    end

    it "reports order types it does not know, even without 明細" do
      store.add(order_header(order_type: "future-type", name: "新しい種別"))

      expect(build.skipped.first.kind).to eq("future-type")
      expect(build.skipped.first.reason).to include("まだ医事会計へ送りません")
    end

    describe "細菌検査(ヘッダ ← 検体グループ明細 ← 検査項目明細の 3 層)" do
      let(:micro_system) { "http://fhir-client.local/CodeSystem/micro-order-item" }
      let(:specimen_system) { "http://fhir-client.local/CodeSystem/janis-specimen-type" }
      let(:result_item_system) { "http://fhir-client.local/CodeSystem/micro-result-item" }
      let(:organism_system) { "http://fhir-client.local/CodeSystem/janis-organism" }

      def specimen_group(id: "group-1", parent: "order-1", type: "101", name: "喀出痰", collected: true)
        collection = collected ? { "collectedDateTime" => "#{date}T09:30:00+09:00" } : {}
        {
          "resourceType" => "ServiceRequest", "id" => id, "status" => "active",
          "code" => { "text" => name },
          "contained" => [{ "resourceType" => "Specimen", "id" => "specimen",
                            "type" => { "coding" => [{ "system" => specimen_system, "code" => type }], "text" => name },
                            "collection" => collection }],
          "specimen" => [{ "reference" => "#specimen" }],
          "basedOn" => [{ "reference" => "ServiceRequest/#{parent}" }]
        }
      end

      def micro_items(*codes, group: "group-1")
        names = Master::MicroOrderItem.where(item_code: codes).pluck(:item_code, :name).to_h
        codes.map do |code|
          order_detail(item_code: code, system: micro_system, name: names[code], id: "#{group}-item-#{code}", parent: group)
        end
      end

      def report(status: "final", order: "order-1", isolates: {})
        observations = isolates.flat_map do |isolate_id, (organism, tested)|
          isolate = { "resourceType" => "Observation", "id" => isolate_id,
                      "code" => { "coding" => [{ "system" => result_item_system, "code" => "isolate" }] },
                      "valueCodeableConcept" => { "coding" => [{ "system" => organism_system, "code" => organism }] } }
          drugs = tested ? [{ "resourceType" => "Observation", "id" => "#{isolate_id}-abpc",
                              "derivedFrom" => [{ "reference" => "Observation/#{isolate_id}" }] }] : []
          [isolate, *drugs]
        end
        store.add(observations)
        store.add("resourceType" => "DiagnosticReport", "id" => "rep-#{order}", "status" => status,
                  "basedOn" => [{ "reference" => "ServiceRequest/#{order}" }],
                  "result" => observations.map { |o| { "reference" => "Observation/#{o['id']}" } })
      end

      def codes_of(item) = item.lines.map(&:code)

      before do
        rows = [%w[1 塗抹・鏡検 smear 160057710], %w[2 培養・同定 culture], %w[3 薬剤感受性 susceptibility],
                %w[4 嫌気性菌培養 anaerobic], %w[5 真菌培養 fungal], %w[6 抗酸菌塗抹 afb-smear 160057510],
                %w[7 抗酸菌培養 afb-culture 160059210], %w[8 血液培養（好気ボトル） culture],
                %w[9 血液培養（嫌気ボトル） anaerobic]]
        rows.each do |code, name, method, receipt|
          Master::MicroOrderItem.create!(item_code: code, name: name, billing_method: method, receipt_code: receipt)
        end
        Master::MicroSpecimenType.create!(code: "101", name: "喀出痰", category: "口腔・気道・呼吸器",
                                          culture_receipt_code: "160144510")
        Master::MicroSpecimenType.create!(code: "401", name: "静脈血", category: "血液・穿刺液",
                                          culture_receipt_code: "160058610")
        store.add(order_header(order_type: "micro", id: "order-1"))
      end

      it "sends one 細菌培養同定検査 per 検体 with the code of its 材料" do
        store.add(specimen_group, micro_items("1", "2"))

        built = build

        expect(built.items.length).to eq(1)
        expect(built.items.first.category).to eq(:micro)
        expect(codes_of(built.items.first)).to eq(%w[160057710 160144510])
        expect(built.skipped).to be_empty
        # 細菌検査は「検査」の 600
        expect(orca_classes.first["Medical_Class"]).to eq("600")
      end

      it "adds 嫌気性培養加算 and 真菌培養加算 to the 一般培養 instead of a second 培養" do
        store.add(specimen_group, micro_items("2", "4", "5"))

        expect(codes_of(build.items.first)).to eq(%w[160144510 160058970 160244770])
      end

      it "sends only the 所定点数 when 嫌気性培養 is ordered without the 一般培養" do
        store.add(specimen_group, micro_items("4"))

        expect(codes_of(build.items.first)).to eq(%w[160144510])
      end

      it "bundles the 好気・嫌気 bottles of a 血液培養 into one 培養 with 嫌気性培養加算 and 採血" do
        receipt_codes!("lab" => { "blood_draw" => "160095710" })
        store.add(specimen_group(type: "401", name: "静脈血"), micro_items("8", "9"))

        expect(codes_of(build.items.first)).to eq(%w[160058610 160058970 160095710])
      end

      it "sends each 血液培養 order (2 セット) as its own 培養, merged into one 剤 × 2" do
        store.add(order_header(order_type: "micro", id: "order-2"),
                  specimen_group(type: "401", name: "静脈血"), micro_items("8", "9"),
                  specimen_group(id: "group-2", parent: "order-2", type: "401", name: "静脈血"),
                  micro_items("8", "9", group: "group-2"))

        items = build.items

        expect(items.length).to eq(1)
        expect(items.first.count).to eq("2")
      end

      it "sends one 細菌顕微鏡検査 per 検体 even when 2 stains are ordered, with 集菌塗抹法加算 if set" do
        receipt_codes!("micro" => { "concentration_smear_addition" => "160185570" })
        store.add(specimen_group, micro_items("1", "6", "7"))

        expect(codes_of(build.items.first)).to eq(%w[160057510 160185570 160059210])
      end

      it "does not send a 検体 that is not collected yet" do
        store.add(specimen_group(collected: false), micro_items("2"))

        built = build

        expect(built.items).to be_empty
        expect(built.skipped.first.reason).to eq("検体が未採取です")
      end

      it "treats a 検体 with a result as collected" do
        store.add(specimen_group(collected: false), micro_items("2"))
        report(status: "preliminary")

        expect(codes_of(build.items.first)).to eq(%w[160144510])
      end

      it "treats a 検体 the 検査室 has received as collected" do
        store.add(specimen_group(collected: false), micro_items("2"),
                  task(order: "order-1", status: "accepted", code: "micro-exam"))

        expect(codes_of(build.items.first)).to eq(%w[160144510])
      end

      it "does not send an order the 検査室 cancelled" do
        store.add(specimen_group, micro_items("2"), task(order: "order-1", status: "cancelled", code: "micro-exam"))

        built = build

        expect(built.items).to be_empty
        expect(built.skipped.first.reason).to eq("検査室で中止されています")
      end

      it "reports 項目 without a 送り方 and drops 送らない items silently" do
        Master::MicroOrderItem.create!(item_code: "10", name: "施設項目")
        Master::MicroOrderItem.create!(item_code: "11", name: "記録だけ", billing_method: "none")
        store.add(specimen_group, micro_items("2", "10", "11"))

        built = build

        expect(codes_of(built.items.first)).to eq(%w[160144510])
        expect(built.skipped.map(&:name)).to eq(["施設項目"])
        expect(built.skipped.first.reason).to include("送り方")
      end

      it "reports the 培養 when the 検体種別 has no 培養のコード" do
        Master::MicroSpecimenType.create!(code: "999", name: "その他の材料", category: "その他")
        store.add(specimen_group(type: "999", name: "その他の材料"), micro_items("2"))

        built = build

        expect(built.items).to be_empty
        expect(built.skipped.first.reason).to include("その他の材料")
      end

      describe "薬剤感受性" do
        it "waits for the 最終報告" do
          store.add(specimen_group, micro_items("2", "3"))
          report(status: "preliminary", isolates: { "iso-1" => ["1301", true] })

          built = build

          expect(codes_of(built.items.first)).to eq(%w[160144510])
          expect(built.skipped.map(&:reason)).to eq(["最終報告前のため送りません"])
        end

        it "counts the 菌種 that have 感受性 results" do
          store.add(specimen_group, micro_items("2", "3"))
          report(isolates: { "iso-1" => ["1301", true], "iso-2" => ["2101", true], "iso-3" => ["3001", false] })

          expect(codes_of(build.items.first)).to eq(%w[160144510 160146310])
        end

        it "counts the same 菌種 once and caps at 3 菌種以上" do
          store.add(specimen_group, micro_items("2", "3"))
          report(isolates: { "a" => ["1301", true], "b" => ["1301", true], "c" => ["2101", true],
                             "d" => ["3001", true], "e" => ["4001", true] })

          expect(codes_of(build.items.first).last).to eq("160146410")
        end

        it "does not send it when no 分離菌 was tested" do
          store.add(specimen_group, micro_items("2", "3"))
          report(isolates: { "iso-1" => ["1301", false] })

          built = build

          expect(codes_of(built.items.first)).to eq(%w[160144510])
          expect(built.skipped.first.reason).to include("分離菌")
        end
      end

      it "asks the 上流 for the 検査項目 two levels below the header and the 結果" do
        build

        search = store.searches.find { |type, _| type == "ServiceRequest" }.last
        expect(Array(search["_revinclude:iterate"])).to include("ServiceRequest:based-on")
        expect(Array(search["_revinclude"])).to include("DiagnosticReport:based-on")
        expect(search["_include:iterate"]).to eq("DiagnosticReport:result")
      end
    end

    it "keeps a パネル as one line without descending to its 構成項目" do
      Master::LabOrderItem.create!(order_item_code: "L9", name: "生化学セット", receipt_code: "160008010")
      Master::LabOrderItem.create!(order_item_code: "L1", name: "AST", receipt_code: "160020010")
      store.add(order_header(order_type: "lab"),
                order_detail(item_code: "L9", system: lab_system, name: "生化学セット", id: "panel"),
                order_detail(item_code: "L1", system: lab_system, name: "AST", id: "member", parent: "panel"))

      expect(build.items.first.lines.map(&:code)).to eq(%w[160008010])
    end

    it "bills the 構成項目 of a パネル that has no レセ電算コード of its own" do
      Master::LabOrderItem.create!(order_item_code: "SET-01", name: "生化学セット", receipt_code: nil)
      Master::LabOrderItem.create!(order_item_code: "L1", name: "AST", receipt_code: "160022510")
      Master::LabOrderItem.create!(order_item_code: "L2", name: "ALT", receipt_code: "160022610")
      store.add(order_header(order_type: "lab"),
                order_detail(item_code: "SET-01", system: lab_system, name: "生化学セット", id: "panel"),
                order_detail(item_code: "L1", system: lab_system, name: "AST", id: "m-1", parent: "panel"),
                order_detail(item_code: "L2", system: lab_system, name: "ALT", id: "m-2", parent: "panel"))

      result = build

      expect(result.items.first.lines.map(&:code)).to eq(%w[160022510 160022610])
      expect(result.skipped).to be_empty
    end

    it "follows the 項目マスタ's パネル構成 when the セット was ordered without its 構成項目 (nested セット included)" do
      Master::LabOrderItem.create!(order_item_code: "SET-06", name: "術前セット", receipt_code: nil)
      Master::LabOrderItem.create!(order_item_code: "SET-01", name: "生化学セット", receipt_code: nil)
      Master::LabOrderItem.create!(order_item_code: "P1", name: "末梢血液一般", receipt_code: "160008010")
      Master::LabOrderItem.create!(order_item_code: "P1-1", name: "白血球数", receipt_code: nil)
      Master::LabOrderItem.create!(order_item_code: "L1", name: "AST", receipt_code: "160022510")
      Master::LabPanelItem.create!(panel_item_code: "SET-06", member_item_code: "P1", display_order: 1, member_type: "required")
      Master::LabPanelItem.create!(panel_item_code: "SET-06", member_item_code: "SET-01", display_order: 2, member_type: "required")
      Master::LabPanelItem.create!(panel_item_code: "SET-06", member_item_code: "L1", display_order: 3, member_type: "required")
      Master::LabPanelItem.create!(panel_item_code: "SET-01", member_item_code: "L1", display_order: 1, member_type: "required")
      Master::LabPanelItem.create!(panel_item_code: "P1", member_item_code: "P1-1", display_order: 1, member_type: "required")
      store.add(order_header(order_type: "lab"),
                order_detail(item_code: "SET-06", system: lab_system, name: "術前セット", id: "set"))

      result = build

      expect(result.items.first.lines.map(&:code)).to eq(%w[160008010 160022510])
      expect(result.skipped).to be_empty
    end

    it "ignores a cancelled 伝票" do
      store.add(order_header(order_type: "lab").merge("status" => "revoked"),
                order_detail(item_code: "L1", system: lab_system))

      expect(build.items).to be_empty
      expect(build.skipped).to be_empty
    end
  end

  describe "実施記録を持つ種別" do
    let(:rad_system) { "http://fhir-client.local/CodeSystem/rad-order-item" }

    it "builds one 剤 from the hub: 手技 → 2 件目の手技 → 薬剤 → 材料 → コメント" do
      medical_procedure!("170001210", name: "胸部単純撮影", chapter: "E", section: "001")
      store.add(
        order_header(order_type: "rad"),
        procedure_hub(order_type: "rad", code: "170001210", name: "胸部単純撮影", note: "立位",
                      materials: [{ code: "700010000", name: "フィルム", quantity: 2, unit: "枚" }]),
        child_procedure(order_type: "rad", code: "170000210", name: "電子画像管理加算"),
        administration(code: "620009999", dose: 100, name: "造影剤")
      )

      items = build.items

      expect(items.length).to eq(1)
      item = items.first
      expect(item.category).to eq(:rad)
      expect(item.performed_at).to eq("2026-09-20T10:30:00+09:00")
      expect(item.source_ref).to eq("Procedure/proc-1")
      expect(item.lines.map { |l| [l.kind, l.code, l.quantity] }).to eq([
        [:procedure, "170001210", "1"],
        [:procedure, "170000210", "1"],
        [:medicine, "620009999", "100"],
        [:material, "700010000", "2"],
        [:comment, "810000001", nil]
      ])
      expect(item.lines.first.section).to eq("E001")
      expect(item.lines.last.name).to eq("立位")
      expect(item.lines[3].unit).to eq("枚")
      expect(orca_classes.first["Medical_Class"]).to eq("700")
    end

    it "adds the 撮影部位 選択式コメント (820) of the ordered items once each" do
      Master::RadItem.create!(item_code: "R1", name: "胸部正面", receipt_code: "170001210", site_comment_code: "820181010")
      Master::RadItem.create!(item_code: "R2", name: "胸部側面", receipt_code: "170001210", site_comment_code: "820181010")
      Master::Comment.create!(comment_code: "820181010", name: "撮影部位（単純撮影）：胸部", pattern: "20")
      store.add(order_header(order_type: "rad"),
                order_detail(item_code: "R1", system: rad_system, id: "d1"),
                order_detail(item_code: "R2", system: rad_system, id: "d2"),
                procedure_hub(order_type: "rad", code: "170001210"))

      lines = build.items.first.lines
      expect(lines.map { |l| [l.kind, l.code, l.name] }).to eq([[:procedure, "170001210", "手技"],
                                                               [:comment, "820181010", "撮影部位（単純撮影）：胸部"]])
      expect(orca_classes.first["Medication_info"].last).to eq("Medication_Code" => "820181010",
                                                              "Medication_Name" => "撮影部位（単純撮影）：胸部")
    end

    it "translates 放射線の器材マスタ into the 特定器材コード" do
      Master::RadMaterial.create!(material_code: "RM1", name: "造影用シリンジ", receipt_material_code: "700090000")
      store.add(order_header(order_type: "rad"),
                procedure_hub(order_type: "rad", code: "170001210",
                              materials: [{ code: "RM1", name: "造影用シリンジ", quantity: 1,
                                            system: BillingFhirFixtures::RAD_MATERIAL }]))

      expect(build.items.first.lines.last.code).to eq("700090000")
    end

    it "reports 器材 that has no 特定器材コード instead of dropping it" do
      Master::RadMaterial.create!(material_code: "RM2", name: "未紐付け")
      store.add(order_header(order_type: "rad"),
                procedure_hub(order_type: "rad", code: "170001210",
                              materials: [{ code: "RM2", name: "未紐付け", system: BillingFhirFixtures::RAD_MATERIAL }]))

      expect(build.skipped.first.reason).to include("特定器材コード")
    end

    it "reports 器材 entered by name only instead of dropping it" do
      hub = procedure_hub(order_type: "treatment", code: "140000610")
      hub["usedCode"] = [{ "text" => "手入力の被覆材" }]
      store.add(order_header(order_type: "treatment"), hub)

      result = build

      expect(result.items.first.lines.map(&:kind)).to eq([:procedure])
      expect(result.skipped.map { |s| [s.name, s.reason] }).to eq([["手入力の被覆材", "材料に特定器材コードがありません"]])
    end

    it "does not bill an order of the day that has no 実施記録" do
      Master::RadItem.create!(item_code: "R1", name: "胸部", receipt_code: "170001210")
      store.add(order_header(order_type: "rad", name: "胸部XP"),
                order_detail(item_code: "R1", system: rad_system))

      result = build

      expect(result.items).to be_empty
      expect(result.skipped.first.reason).to include("未実施")
    end

    it "does not bill the order twice when it has a 実施記録" do
      Master::RadItem.create!(item_code: "R1", name: "胸部", receipt_code: "170001210")
      store.add(order_header(order_type: "rad"), order_detail(item_code: "R1", system: rad_system),
                procedure_hub(order_type: "rad", code: "170001210"))

      expect(build.items.length).to eq(1)
      expect(build.skipped).to be_empty
    end

    it "bills from the order when its items need no 実施入力 and the 部門 marked the Task done" do
      Master::RadItem.create!(item_code: "R1", name: "胸部", receipt_code: "170001210", requires_perform_input: false)
      store.add(order_header(order_type: "rad"), order_detail(item_code: "R1", system: rad_system),
                task(order: "hdr-1", status: "completed"))

      expect(build.items.first.lines.first.code).to eq("170001210")
    end

    it "waits for the 部門 when its items need no 実施入力 but the Task is still open" do
      Master::RadItem.create!(item_code: "R1", name: "胸部", receipt_code: "170001210", requires_perform_input: false)
      store.add(order_header(order_type: "rad"), order_detail(item_code: "R1", system: rad_system),
                task(order: "hdr-1", status: "accepted"))

      expect(build.items).to be_empty
      expect(build.skipped.first.reason).to include("実施済になっていません")
    end

    it "merges identical 剤 into 回数 (the same 処置 done twice)" do
      store.add(order_header(order_type: "treatment"),
                procedure_hub(order_type: "treatment", code: "140000110", id: "p1", time: "09:00"),
                procedure_hub(order_type: "treatment", code: "140000110", id: "p2", time: "15:00"))

      items = build.items

      expect(items.length).to eq(1)
      expect(items.first.count).to eq("2")
      expect(orca_classes.first["Medical_Class_Number"]).to eq("2")
    end

    it "keeps 手術 and 麻酔 on one hub, letting the 連携先 split them by 章" do
      medical_procedure!("150000010", name: "手術", chapter: "K", section: "001")
      medical_procedure!("150233410", name: "閉鎖循環式全身麻酔５", chapter: "L", section: "008")
      store.add(order_header(order_type: "surgery"),
                procedure_hub(order_type: "surgery", code: "150000010", period_end: "2026-09-20T12:00:00+09:00"),
                child_procedure(order_type: "surgery", code: "150233410"),
                administration(code: "620001111", dose: 10, name: "麻酔薬"))

      expect(build.items.length).to eq(1)
      expect(orca_classes.map { |c| c["Medical_Class"] }).to eq(%w[500 540])
      expect(orca_classes.last["Medication_info"].map { |m| m["Medication_Code"] }).to eq(%w[150233410 620001111])
    end

    it "ignores hubs performed on another day even when the search returned them" do
      store.add(procedure_hub(order_type: "rad", code: "170001210", date: "2026-09-19"))

      expect(build.items).to be_empty
    end

    it "judges the day in Japan time" do
      hub = procedure_hub(order_type: "rad", code: "170001210")
      hub["performedDateTime"] = "2026-09-19T16:00:00Z"
      store.add(hub)

      expect(build.items.length).to eq(1)
    end

    it "reports 子 and 薬剤 whose hub is missing instead of dropping them" do
      store.add(administration(code: "620009999", dose: 1, name: "迷子の薬剤", hub: "gone"))

      expect(build.skipped.first.name).to eq("迷子の薬剤")
      expect(build.skipped.first.reason).to include("親")
    end

    it "does not touch the 麻酔チャート tree" do
      store.add(procedure_hub(order_type: "anesthesia-chart", code: nil))

      expect(build.items).to be_empty
      expect(build.skipped).to be_empty
    end

    it "reports a hub of a 種別 whose 送り方 is not implemented yet" do
      store.add(order_header(order_type: "transfusion", name: "輸血"),
                procedure_hub(order_type: "transfusion", code: nil))

      expect(build.items).to be_empty
      expect(build.skipped.map(&:kind)).to eq(["輸血"])
    end

    it "reports a 実施記録 that was stopped, and does not also call the order 未実施" do
      store.add(order_header(order_type: "injection"),
                procedure_hub(order_type: "injection", code: nil, status: "stopped"),
                administration(code: "620007342", dose: 1))

      result = build

      expect(result.items).to be_empty
      expect(result.skipped.length).to eq(1)
      expect(result.skipped.first.reason).to include("中止")
    end

    it "reports an infusion that is still running and bills nothing for it" do
      store.add(order_header(order_type: "injection"),
                procedure_hub(order_type: "injection", code: nil, status: "in-progress"),
                administration(code: "620007342", dose: 1))

      result = build

      expect(result.items).to be_empty
      expect(result.skipped.map(&:reason)).to contain_exactly(include("終わっていない"))
    end

    it "reports a 実施記録 marked 実施せず" do
      store.add(order_header(order_type: "injection"), procedure_hub(order_type: "injection", code: nil, status: "not-done"))

      expect(build.skipped.first.reason).to include("実施せず")
    end

    it "reports a 手技 recorded without a 診療行為コード" do
      hub = procedure_hub(order_type: "treatment", code: nil)
      hub["code"] = { "text" => "手入力の処置" }
      store.add(hub)

      expect(build.items).to be_empty
      expect(build.skipped.first.reason).to include("診療行為コード")
    end

    it "reports a 実施記録 saved without any 手技 instead of dropping it" do
      store.add(order_header(order_type: "rad", name: "胸部X線"), procedure_hub(order_type: "rad", code: nil))

      expect(build.items).to be_empty
      expect(build.skipped.map { |s| [s.kind, s.name, s.reason] }).to eq([["放射線検査", "胸部X線", "実施記録に手技がありません"]])
    end

    it "sends the 薬剤 of a 実施記録 without 手技 and reports the missing 手技" do
      store.add(order_header(order_type: "treatment"), procedure_hub(order_type: "treatment", code: nil),
                administration(code: "620009999", dose: 10, name: "イソジン液"))

      expect(build.items.first.lines.map { |l| [l.kind, l.code] }).to eq([[:medicine, "620009999"]])
      expect(build.skipped.map(&:reason)).to eq(["実施記録に手技がありません"])
    end
  end

  describe "注射" do
    def injection(usage_type: nil, route: "IV", method: nil, ma_method: nil, drugs: [%w[620007342 2 袋]])
      store.add(order_header(order_type: "injection"), procedure_hub(order_type: "injection", code: nil))
      drugs.each_with_index do |(code, dose, unit), i|
        store.add(injection_request(id: "mr-#{code}", code: code, usage_type: usage_type, route: route, method: method),
                  administration(code: code, dose: dose.to_i, unit: unit, name: "薬#{i}", route: route,
                                 method: ma_method || method, request: "mr-#{code}"))
      end
      build
    end

    it "builds one 剤 of 薬剤 per 施用 and carries 経路・手技・用法種別 for the 連携先" do
      result = injection(usage_type: "drip", drugs: [%w[620007342 2 袋], %w[620001234 1 A]])

      item = result.items.first
      expect(result.items.length).to eq(1)
      expect(item.category).to eq(:injection)
      expect(item.lines.map { |l| [l.kind, l.code, l.quantity, l.unit] })
        .to eq([[:medicine, "620007342", "2", "袋"], [:medicine, "620001234", "1", "A"]])
      expect(item.route).to eq("IV")
      expect(item.usage_type).to eq("drip")
      expect(result.skipped).to be_empty
      expect(orca_classes.first["Medical_Class"]).to eq("330")
      expect(orca_classes.first["Medication_info"].map { |m| m["Medication_Code"] }).to eq(%w[620007342 620001234])
    end

    it "converts doses given in 力価 or 容量 to the 薬価算定単位 through the dose conversion master" do
      Master::MedicineDoseConversion.create!(medicine_code: "640407001", from_unit: "mg", factor: 100,
                                             to_unit: "瓶", source: "explicit")
      Master::MedicineDoseConversion.create!(medicine_code: "620007342", from_unit: "mL", factor: 500,
                                             to_unit: "袋", source: "volume")
      result = injection(usage_type: "drip", drugs: [%w[640407001 150 mg], %w[620007342 250 mL]])

      expect(result.items.first.lines.map { |l| [l.code, l.quantity, l.unit] })
        .to eq([["640407001", "1.5", "瓶"], ["620007342", "0.5", "袋"]])
    end

    it "sends a ワンショット 静注 as 320" do
      injection(usage_type: "one-shot", method: "30")

      expect(orca_classes.first["Medical_Class"]).to eq("320")
    end

    it "sends 中心静脈 as 350 even when dripped" do
      injection(usage_type: "drip", method: "31")

      expect(orca_classes.first["Medical_Class"]).to eq("350")
    end

    it "sends 皮下・筋肉内 as 310" do
      injection(route: "IM", method: "33")

      expect(orca_classes.first["Medical_Class"]).to eq("310")
    end

    it "sends other 手技 (関節腔内 など) as 340" do
      injection(route: "OTHER", method: "3D")

      expect(orca_classes.first["Medical_Class"]).to eq("340")
    end

    it "falls back to the 投与経路 when the 手技 is not recorded" do
      injection(route: "SC")

      expect(orca_classes.first["Medical_Class"]).to eq("310")
    end

    it "reads the 手技 from the 実施記録 when the オーダー has none" do
      injection(route: "IV", ma_method: "31")

      expect(orca_classes.first["Medical_Class"]).to eq("350")
    end

    it "reads the 用法種別 from an order of another day (連日の注射) through the store" do
      store.add(procedure_hub(order_type: "injection", code: nil, order: "hdr-yesterday"),
                injection_request(id: "mr-old", usage_type: "drip", parent: "hdr-yesterday"),
                administration(code: "620007342", dose: 1, route: "IV", request: "mr-old"))

      expect(orca_classes.first["Medical_Class"]).to eq("330")
    end

    it "merges two identical 施用 into 回数 2" do
      store.add(order_header(order_type: "injection"),
                procedure_hub(order_type: "injection", code: nil, id: "p1", time: "09:00"),
                procedure_hub(order_type: "injection", code: nil, id: "p2", time: "21:00"),
                administration(code: "620007342", dose: 1, hub: "p1", id: "ma1", route: "IV", method: "30"),
                administration(code: "620007342", dose: 1, hub: "p2", id: "ma2", route: "IV", method: "30"))

      expect(build.items.length).to eq(1)
      expect(orca_classes.first["Medical_Class_Number"]).to eq("2")
      expect(orca_classes.first["Medical_Class"]).to eq("320")
    end

    it "does not bill an 注射 order of the day that has no 実施記録" do
      store.add(order_header(order_type: "injection", name: "点滴"),
                injection_request(id: "mr-1", usage_type: "drip"))

      result = build

      expect(result.items).to be_empty
      expect(result.skipped.first.reason).to include("未実施")
    end
  end
end

RSpec.describe Integrations::ReceiptComputer::BillingClaimBuilder, "施設設定のコードで送る種別" do
  let(:patient_id) { "pat-1" }
  let(:date) { "2026-09-20" }
  let(:store) { BillingFhirFixtures::FakeStore.new }

  subject(:builder) { described_class.new(store: store) }

  def build(patient: nil) = builder.call(patient_fhir_id: patient_id, perform_date: date, patient: patient)
  def orca_classes = Integrations::Orca::MedicalMessage.build(build.items).first

  def coded(system, code, display = nil)
    { "coding" => [{ "system" => system, "code" => code, "display" => display }.compact] }
  end

  describe "病理" do
    let(:exam) { "http://fhir-client.local/CodeSystem/jahis-patho-exam-category" }

    def patho_order(category: "N000", specimens: 2)
      header = order_header(order_type: "pathology", name: "病理")
      header["code"] = coded(exam, category, "組織診")
      store.add(header)
      specimens.times { |i| store.add(order_detail(item_code: "sp#{i}", system: "x", id: "sp-#{i}")) }
    end

    it "sends the 検査区分's code from the 施設設定 with the number of 検体 as 数量" do
      receipt_codes!("pathology" => { "N000" => "160060810" })
      patho_order

      item = build.items.first
      expect(item.category).to eq(:pathology)
      expect(item.lines.map { |l| [l.code, l.quantity] }).to eq([["160060810", "2"]])
      expect(orca_classes.first["Medical_Class"]).to eq("640")
    end

    it "reports when the 施設設定 has no code for the 区分" do
      patho_order(category: "N004")

      expect(build.items).to be_empty
      expect(build.skipped.first.reason).to include("施設設定に病理(N004)")
    end
  end

  describe "リハビリ" do
    let(:disease) { "http://fhir-client.local/CodeSystem/rehab-disease-category" }
    let(:therapy) { "http://fhir-client.local/CodeSystem/rehab-therapy-type" }

    def rehab_hub(id:, therapy_type:, units:, time: "10:00")
      hub = procedure_hub(order_type: "rehab", code: nil, id: id, time: time)
      hub["code"] = coded(therapy, therapy_type)
      hub["extension"] = [{ "url" => "http://fhir-client.local/StructureDefinition/rehab-performed-units",
                            "valueInteger" => units }]
      hub
    end

    before do
      header = order_header(order_type: "rehab", name: "運動器リハ")
      header["code"] = coded(disease, "musculoskeletal", "運動器リハビリテーション")
      store.add(header)
    end

    it "sends the code for 疾患別区分 × 療法士 with 単位数 as 回数" do
      receipt_codes!("rehab" => { "musculoskeletal" => { "pt" => "180755710" } })
      store.add(rehab_hub(id: "r1", therapy_type: "pt", units: 3))

      item = build.items.first
      expect(item.lines.first.code).to eq("180755710")
      expect(item.count).to eq("3")
      expect(orca_classes.first["Medical_Class"]).to eq("800")
      expect(orca_classes.first["Medical_Class_Number"]).to eq("3")
    end

    it "adds up 単位数 across sessions of the same day with the same code" do
      receipt_codes!("rehab" => { "musculoskeletal" => { "pt" => "180755710" } })
      store.add(rehab_hub(id: "r1", therapy_type: "pt", units: 2), rehab_hub(id: "r2", therapy_type: "pt", units: 1, time: "15:00"))

      expect(build.items.length).to eq(1)
      expect(build.items.first.count).to eq("3")
    end

    it "adds 疾患名 (830) and 発症年月日 (850) comments from the order when the 施設設定 names their codes" do
      receipt_codes!("rehab" => { "musculoskeletal" => { "pt" => "180755710", "disease_name_comment" => "830100217",
                                                        "onset_date_comment" => "850100224" } })
      Master::Comment.create!(comment_code: "830100217", name: "疾患名（運動器リハビリテーション料）；", pattern: "30")
      Master::Comment.create!(comment_code: "850100224", name: "発症年月日（運動器リハビリテーション料）", pattern: "50")
      header = store.resources["ServiceRequest"].first
      header["extension"] = [
        { "url" => "http://fhir-client.local/StructureDefinition/rehab-target-disease", "valueString" => "変形性膝関節症" },
        { "url" => "http://fhir-client.local/StructureDefinition/rehab-onset-date", "valueDate" => "2026-08-01" }
      ]
      store.add(rehab_hub(id: "r1", therapy_type: "pt", units: 2))

      lines = build.items.first.lines
      expect(lines.map { |l| [l.kind, l.code, l.name, l.quantity] }).to eq([
        [:procedure, "180755710", "運動器リハビリテーション PT", "1"],
        [:comment, "830100217", "変形性膝関節症", nil],
        [:comment, "850100224", "発症年月日（運動器リハビリテーション料） 2026-08-01", "2026-08-01"]
      ])
      info = orca_classes.first["Medication_info"]
      expect(info[1]).to eq("Medication_Code" => "830100217", "Medication_Name" => "変形性膝関節症")
      expect(info[2]).to eq("Medication_Code" => "850100224", "Medication_Number" => "2026-08-01")
    end

    it "reports a comment it cannot fill instead of sending the 剤 without saying so" do
      receipt_codes!("rehab" => { "musculoskeletal" => { "pt" => "180755710", "onset_date_comment" => "850100224" } })
      store.add(rehab_hub(id: "r1", therapy_type: "pt", units: 1))

      result = build
      expect(result.items.first.lines.map(&:kind)).to eq([:procedure])
      expect(result.skipped.first.reason).to include("起算日")
    end

    it "reports when the 施設設定 has no code for the 区分 × 療法士" do
      store.add(rehab_hub(id: "r1", therapy_type: "ot", units: 1))

      expect(build.items).to be_empty
      expect(build.skipped.first.reason).to include("musculoskeletal / ot")
    end
  end

  describe "透析" do
    let(:modality) { "http://fhir-client.local/CodeSystem/dialysis-modality" }
    let(:dialysis_codes) do
      { "hd" => { "under4" => "140007310", "from4to5" => "140007410", "over5" => "140007510" },
        "chdf" => { "single" => "140007810" } }
    end

    def dialysis_hub(code:, start: "09:00", finish: "13:00", id: "dx-1", status: "completed")
      hub = procedure_hub(order_type: "dialysis", code: nil, id: id, time: start, status: status,
                          period_end: "2026-09-20T#{finish}:00+09:00")
      hub["code"] = coded(modality, code, code.upcase)
      hub
    end

    before do
      receipt_codes!("dialysis" => dialysis_codes)
      store.add(order_header(order_type: "dialysis"))
    end

    it "picks the 人工腎臓 code by the 時間区分 of the performed period" do
      store.add(dialysis_hub(code: "hd", start: "09:00", finish: "13:30"))

      item = build.items.first
      expect(item.lines.map { |l| [l.kind, l.code] }).to eq([[:procedure, "140007410"]])
      expect(item.lines.first.name).to eq("HD 4時間以上5時間未満")
      expect(orca_classes.first["Medical_Class"]).to eq("400")
    end

    it "treats exactly 4 hours as 4〜5 時間 and under 4 hours as 4 時間未満" do
      store.add(dialysis_hub(code: "hd", start: "09:00", finish: "13:00", id: "dx-1"),
                dialysis_hub(code: "hd", start: "14:00", finish: "17:59", id: "dx-2"))

      expect(build.items.map { |i| i.lines.first.code }).to contain_exactly("140007410", "140007310")
    end

    it "uses the single code for 急性血液浄化 regardless of the duration" do
      store.add(dialysis_hub(code: "chdf", start: "00:00", finish: "23:30"))

      expect(build.items.first.lines.first.code).to eq("140007810")
    end

    it "adds 追加の手技, billable 薬剤 and the 血液浄化器 by its 特定器材コード, but not bundled 薬剤" do
      Master::BloodPurifier.create!(purifier_code: "000001", kind: "dialyzer", name: "ダイアライザ 15",
                                    receipt_material_code: "730010000")
      hub = dialysis_hub(code: "hd")
      hub["usedCode"] = [used_code("dialysis", code: "000001", name: "ダイアライザ 15", quantity: 1, unit: "本",
                                               system: "http://fhir-client.local/CodeSystem/blood-purifier")]
      child = procedure_hub(order_type: "dialysis", code: nil, id: "dx-child", time: "09:00")
                .merge("partOf" => [{ "reference" => "Procedure/dx-1" }])
      child["code"] = coded("http://fhir-client.local/CodeSystem/dialysis-procedure-code", "140009110", "加算")
      heparin = administration(code: "620000001", dose: 1, hub: "dx-1", name: "ヘパリン")
      heparin["extension"] = [{ "url" => "http://fhir-client.local/StructureDefinition/dialysis-bundled-medication",
                                "valueBoolean" => true }]
      store.add(hub, child, heparin, administration(code: "620000002", dose: 1, hub: "dx-1", name: "鉄剤"))

      expect(build.items.first.lines.map { |l| [l.kind, l.code] }).to eq([
        [:procedure, "140007410"],
        [:procedure, "140009110"],
        [:medicine, "620000002"],
        [:material, "730010000"]
      ])
    end

    it "reports a 血液浄化器 without a 特定器材コード" do
      Master::BloodPurifier.create!(purifier_code: "000002", kind: "dialyzer", name: "未紐付け")
      hub = dialysis_hub(code: "hd")
      hub["usedCode"] = [used_code("dialysis", code: "000002", name: "未紐付け",
                                               system: "http://fhir-client.local/CodeSystem/blood-purifier")]
      store.add(hub)

      expect(build.skipped.map(&:reason)).to include(a_string_including("特定器材コード"))
    end

    it "reports when the 施設設定 has no code for the 浄化方法 × 時間区分" do
      store.add(dialysis_hub(code: "hd", start: "09:00", finish: "14:30"))
      receipt_codes!("dialysis" => { "hd" => { "over5" => "" } })

      expect(build.items).to be_empty
      expect(build.skipped.first.reason).to include("hd / over5")
    end

    it "does not report the order on a day without a 実施記録 (期間継続型)" do
      expect(build.items).to be_empty
      expect(build.skipped).to be_empty
    end
  end

  describe "栄養指導" do
    let(:session) { "http://fhir-client.local/CodeSystem/nutrition-guidance-session-type" }

    it "sends the code for the 指導の種別 as 医学管理" do
      receipt_codes!("nutrition_guidance" => { "initial" => "113017410" })
      medical_procedure!("113017410", name: "外来栄養食事指導料１（初回）", chapter: "B", section: "001")
      store.add(order_header(order_type: "nutrition-guidance"))
      hub = procedure_hub(order_type: "nutrition-guidance", code: nil)
      hub["code"] = coded(session, "initial", "初回指導")
      store.add(hub)

      expect(build.items.first.lines.first.code).to eq("113017410")
      expect(orca_classes.first["Medical_Class"]).to eq("130")
    end
  end

  describe "指導・管理料" do
    def management_hub(code:, id:, date: "2026-09-20")
      procedure_hub(order_type: "medical-management", code: code, id: id).tap do |hub|
        hub["performedDateTime"] = date
      end
    end

    before do
      medical_procedure!("113001810", name: "特定疾患療養管理料（診療所）", chapter: "B", section: "000")
      medical_procedure!("113041910", name: "生活習慣病管理料１（糖尿病を主病）", chapter: "B", section: "001")
      medical_procedure!("113010370", name: "血糖自己測定指導加算", chapter: "B", section: "001")
      medical_procedure!("114001110", name: "往診料", chapter: "C", section: "000")
      store.add(order_header(order_type: "medical-management", status: "completed"))
    end

    it "sends each 管理料 with its 加算 as 医学管理" do
      store.add(management_hub(code: "113041910", id: "m1"))
      store.add(child_procedure(order_type: "medical-management", code: "113010370", hub: "m1"))

      expect(build.items.size).to eq(1)
      expect(build.items.first.lines.map(&:code)).to eq(%w[113041910 113010370])
      expect(orca_classes.first["Medical_Class"]).to eq("130")
      expect(build.skipped).to be_empty
    end

    it "sends different 管理料 as separate 剤 and 在宅 as 140" do
      store.add(management_hub(code: "113001810", id: "m1"))
      store.add(management_hub(code: "114001110", id: "m2"))

      expect(build.items.size).to eq(2)
      expect(orca_classes.map { |c| c["Medical_Class"] }).to contain_exactly("130", "140")
    end

    it "does not report a header without records" do
      expect(build.items).to be_empty
      expect(build.skipped).to be_empty
    end
  end

  describe "放射線治療" do
    let(:kind) { "http://fhir-client.local/CodeSystem/radiotherapy-procedure" }
    let(:technique) { "http://fhir-client.local/CodeSystem/radiotherapy-technique" }

    def fraction(id:, time: "10:00", order: "hdr-1", date: "2026-09-20", kind_code: "fraction")
      hub = procedure_hub(order_type: "radiotherapy", code: nil, id: id, time: time, order: order, date: date)
      hub["category"] = { "coding" => [{ "system" => BillingFhirFixtures::ORDER_TYPE, "code" => "radiotherapy" },
                                       { "system" => kind, "code" => kind_code }] }
      hub["code"] = coded(technique, "3d-crt", "3次元原体照射")
      hub
    end

    before do
      Master::RadiotherapyTechnique.create!(code: "3d-crt", name: "3次元原体照射", receipt_code: "180762810",
                                            receipt_code_second: "180762910", management_receipt_code: "180018510")
      store.add(order_header(order_type: "radiotherapy"))
    end

    it "sends 体外照射 with 放射線治療管理料 on the first fraction of the course" do
      store.add(fraction(id: "f1"))

      lines = build.items.first.lines
      expect(lines.map(&:code)).to eq(%w[180018510 180762810])
      expect(orca_classes.first["Medical_Class"]).to eq("840")
    end

    it "adds the 照射部位 comment to the 管理料 from the 治療処方's 標的" do
      receipt_codes!("radiotherapy" => { "site_comment" => "830100324" })
      header = store.resources["ServiceRequest"].first
      header["extension"] = [{
        "url" => "http://fhir-client.local/StructureDefinition/radiotherapy-volume",
        "extension" => [{ "url" => "label", "valueString" => "PTV1" },
                        { "url" => "bodySite", "valueCodeableConcept" => { "text" => "左乳房" } }]
      }]
      store.add(fraction(id: "f1"))

      lines = build.items.first.lines
      expect(lines.map { |l| [l.kind, l.code] }).to eq([[:procedure, "180018510"], [:comment, "830100324"], [:procedure, "180762810"]])
      expect(lines[1].name).to eq("PTV1：左乳房")
    end

    it "does not repeat 管理料 once the course has earlier fractions" do
      store.add(fraction(id: "f0", date: "2026-09-19"), fraction(id: "f1"))

      expect(build.items.first.lines.map(&:code)).to eq(%w[180762810])
    end

    it "uses the 2 回目 code for the second fraction of the same day" do
      store.add(fraction(id: "f0", date: "2026-09-19"), fraction(id: "f1"), fraction(id: "f2", time: "16:00"))

      expect(build.items.map { |i| i.lines.map(&:code) }).to eq([%w[180762810], %w[180762910]])
    end

    it "does not call a 期間型 order 未実施 on its start day, and ignores the 治療装置 in usedCode" do
      hub = fraction(id: "f1")
      hub["usedCode"] = [{ "coding" => [{ "system" => "http://fhir-client.local/CodeSystem/radiotherapy-device",
                                          "code" => "linac-1" }], "text" => "リニアック1号機" }]
      store.add(order_header(order_type: "radiotherapy", id: "course-2", name: "別コース"), hub)

      result = build

      expect(result.items.length).to eq(1)
      expect(result.skipped).to be_empty
    end

    it "ignores the 治療終了サマリー hub" do
      store.add(fraction(id: "s1", kind_code: "course-summary"))

      expect(build.items).to be_empty
      expect(build.skipped).to be_empty
    end
  end

  describe "送信時に足す加算" do
    let(:lab_system) { "http://fhir-client.local/CodeSystem/lab-order-item" }

    it "adds 血液採取 once when a 検体検査 of the day uses a 血液 specimen" do
      receipt_codes!("lab" => { "blood_draw" => "160095710" })
      Master::LabSpecimen.create!(specimen_code: "250", name: "血清", category: "血液")
      Master::LabOrderItem.create!(order_item_code: "L1", name: "AST", receipt_code: "160020010", specimen_code: "250")
      Master::LabOrderItem.create!(order_item_code: "L2", name: "ALT", receipt_code: "160020110", specimen_code: "250")
      store.add(order_header(order_type: "lab", id: "h1"), order_detail(item_code: "L1", system: lab_system, parent: "h1"),
                order_header(order_type: "lab", id: "h2"), order_detail(item_code: "L2", system: lab_system, parent: "h2"))

      items = build.items

      expect(items.flat_map(&:lines).count { |l| l.code == "160095710" }).to eq(1)
      expect(items.first.lines.last.name).to eq("血液採取")
    end

    it "does not add 血液採取 for 尿 specimens" do
      receipt_codes!("lab" => { "blood_draw" => "160095710" })
      Master::LabSpecimen.create!(specimen_code: "100", name: "尿", category: "尿・便")
      Master::LabOrderItem.create!(order_item_code: "U1", name: "尿一般", receipt_code: "160000110", specimen_code: "100")
      store.add(order_header(order_type: "lab"), order_detail(item_code: "U1", system: lab_system))

      expect(build.items.first.lines.map(&:code)).to eq(%w[160000110])
    end

    def regimen_injection
      header = order_header(order_type: "injection")
      header["requisition"] = { "system" => "http://fhir-client.local/Identifier/regimen-instance", "value" => "uuid" }
      store.add(header, procedure_hub(order_type: "injection", code: nil),
                injection_request(id: "mr-1", usage_type: "drip"),
                administration(code: "620007342", dose: 1, route: "IV", request: "mr-1"))
    end

    it "adds 外来化学療法加算 and 無菌製剤処理料 to a レジメン injection, inside the 点滴 剤" do
      receipt_codes!("injection" => { "outpatient_chemo_addition" => "130013990", "aseptic_preparation" => "130011070" })
      regimen_injection

      item = build(patient: { "birthDate" => "1990-01-01" }).items.first
      expect(item.lines.map(&:code)).to eq(%w[620007342 130013990 130011070])
      expect(orca_classes.first["Medical_Class"]).to eq("330")
    end

    it "uses the 15 歳未満 code for a child" do
      receipt_codes!("injection" => { "outpatient_chemo_addition" => "130013990",
                                      "outpatient_chemo_addition_child" => "130013890" })
      regimen_injection

      expect(build(patient: { "birthDate" => "2015-01-01" }).items.first.lines.map(&:code)).to include("130013890")
    end

    it "reports a missing 加算 code instead of sending the injection without it silently" do
      regimen_injection

      result = build
      expect(result.items.first.lines.map(&:code)).to eq(%w[620007342])
      expect(result.skipped.first.reason).to include("外来化学療法加算")
    end

    # 血液採取と外来化学療法加算は入院中の患者には算定しない。
    it "adds neither 血液採取 nor 外来化学療法加算 for an 入院 day, but keeps 無菌製剤処理料" do
      receipt_codes!("lab" => { "blood_draw" => "160095710" },
                     "injection" => { "outpatient_chemo_addition" => "130013990", "aseptic_preparation" => "130011070" })
      Master::LabSpecimen.create!(specimen_code: "250", name: "血清", category: "血液")
      Master::LabOrderItem.create!(order_item_code: "L1", name: "AST", receipt_code: "160020010", specimen_code: "250")
      store.add(order_header(order_type: "lab", id: "h1"), order_detail(item_code: "L1", system: lab_system, parent: "h1"))
      regimen_injection

      result = builder.call(patient_fhir_id: patient_id, perform_date: date, inpatient: true)

      expect(result.items.flat_map(&:lines).map(&:code)).to contain_exactly("160020010", "620007342", "130011070")
      expect(result.skipped).to be_empty
    end

    it "leaves an ordinary injection alone" do
      receipt_codes!("injection" => { "outpatient_chemo_addition" => "130013990" })
      store.add(order_header(order_type: "injection"), procedure_hub(order_type: "injection", code: nil),
                administration(code: "620007342", dose: 1, route: "IV"))

      expect(build.items.first.lines.map(&:code)).to eq(%w[620007342])
    end
  end
end

RSpec.describe Integrations::ReceiptComputer::BillingClaimBuilder, "輸血" do
  let(:patient_id) { "pat-1" }
  let(:date) { "2026-09-20" }
  let(:store) { BillingFhirFixtures::FakeStore.new }
  let(:product) { "http://fhir-client.local/CodeSystem/transfusion-product" }

  subject(:builder) { described_class.new(store: store) }

  def build = builder.call(patient_fhir_id: patient_id, perform_date: date)
  def orca_classes = Integrations::Orca::MedicalMessage.build(build.items).first

  def bag(code:, units:, id:, name: "製剤")
    administration(code: code, dose: units, unit: "単位", id: id, name: name, system: product)
  end

  before do
    Master::TransfusionProduct.create!(item_code: "RBC2", name: "赤血球液-LR 2単位", category: "rbc", unit_label: "単位",
                                       medicine_code: "621772901")
    Master::TransfusionProduct.create!(item_code: "AUTO", name: "貯血式自己血", category: "auto", unit_label: "mL")
    store.add(order_header(order_type: "transfusion"), procedure_hub(order_type: "transfusion", code: nil))
  end

  it "sends the 手技 (1 回目 + 2 回目以降 per 200mL) and one 袋 per bag as 医薬品, in 510" do
    receipt_codes!("transfusion" => { "first" => "150224910", "subsequent" => "150286310" })
    store.add(bag(code: "RBC2", units: 2, id: "b1"), bag(code: "RBC2", units: 2, id: "b2"))

    item = build.items.first
    expect(item.lines.map { |l| [l.kind, l.code, l.quantity] }).to eq([
      [:procedure, "150224910", "1"],
      [:procedure, "150286310", "3"],
      [:medicine, "621772901", "1"],
      [:medicine, "621772901", "1"]
    ])
    expect(orca_classes.first["Medical_Class"]).to eq("510")
    expect(build.skipped).to be_empty
  end

  it "sends only the 1 回目 手技 for a single 単位" do
    receipt_codes!("transfusion" => { "first" => "150224910" })
    store.add(bag(code: "RBC2", units: 1, id: "b1"))

    expect(build.items.first.lines.map(&:code)).to eq(%w[150224910 621772901])
  end

  it "reports 自己血 (no 医薬品コード) and sends no 手技 for it" do
    receipt_codes!("transfusion" => { "first" => "150224910" })
    store.add(bag(code: "AUTO", units: 400, id: "b1", name: "自己血"))

    result = build
    expect(result.items).to be_empty
    expect(result.skipped.first.reason).to include("医薬品コード")
  end

  it "reports a missing 手技 code but still sends the 製剤" do
    store.add(bag(code: "RBC2", units: 2, id: "b1"))

    result = build
    expect(result.items.first.lines.map(&:code)).to eq(%w[621772901])
    expect(result.skipped.first.reason).to include("保存血液輸血(1 回目)")
  end

  it "says a 輸血 order without a 実施記録 may simply not have been transfused" do
    store.resources["Procedure"].clear
    store.resources["ServiceRequest"].first["occurrenceDateTime"] = "#{date}T10:00:00+09:00"

    expect(build.skipped.map(&:reason)).to eq(["輸血の実施記録がありません(輸血しなかった場合は送るものはありません)"])
  end

  describe "交差適合試験の加算" do
    def test_type!(code)
      store.resources["ServiceRequest"].first["code"] = {
        "coding" => [{ "system" => "http://fhir-client.local/CodeSystem/transfusion-test-type", "code" => code }]
      }
    end

    def numbered_bag(code:, number:, id:, units: 2, status: "completed")
      bag(code: code, units: units, id: id).merge(
        "status" => status,
        "extension" => [{ "url" => "http://fhir-client.local/StructureDefinition/transfusion-lot-number",
                          "valueString" => number }]
      )
    end

    def dispensed(number:, crossmatch:, id: "md-#{number}")
      dispense = {
        "resourceType" => "MedicationDispense", "id" => id, "status" => "completed",
        "identifier" => [{ "system" => "http://fhir-client.local/IdSystem/blood-product-number", "value" => number }],
        "partOf" => [{ "reference" => "Procedure/disp-1" }]
      }
      if crossmatch
        dispense["extension"] = [{
          "url" => "http://fhir-client.local/StructureDefinition/transfusion-crossmatch",
          "valueCodeableConcept" => { "coding" => [{ "system" => "http://fhir-client.local/CodeSystem/transfusion-crossmatch",
                                                     "code" => crossmatch }] }
        }]
      end
      dispense
    end

    before do
      Master::TransfusionProduct.where(item_code: "RBC2").update_all(requires_crossmatch: true)
      Master::TransfusionProduct.create!(item_code: "FFP2", name: "新鮮凍結血漿-LR 240", category: "ffp", unit_label: "単位",
                                         medicine_code: "634120001", requires_crossmatch: false)
      receipt_codes!("transfusion" => { "first" => "150224910", "subsequent" => "150286310" })
      store.add({ "resourceType" => "Procedure", "id" => "disp-1", "status" => "completed",
                  "category" => { "coding" => [{ "system" => "http://fhir-client.local/CodeSystem/procedure-category",
                                                 "code" => "transfusion-dispense" }] },
                  "basedOn" => [{ "reference" => "ServiceRequest/hdr-1" }],
                  "performedDateTime" => "#{date}T09:00:00+09:00" })
    end

    def addition_lines = build.items.first.lines.select { |l| l.code.start_with?("1502255", "1502256", "1504049") }
                              .map { |l| [l.code, l.quantity] }

    it "adds 血液交叉試験加算 per transfused bag that was crossmatched at 出庫" do
      test_type!("crossmatch")
      store.add(numbered_bag(code: "RBC2", number: "A1", id: "b1"), numbered_bag(code: "RBC2", number: "A2", id: "b2"),
                dispensed(number: "A1", crossmatch: "compatible"), dispensed(number: "A2", crossmatch: "compatible"))

      expect(addition_lines).to eq([%w[150225510 2]])
      expect(build.items.first.lines.map(&:kind)).to eq(%i[procedure procedure procedure medicine medicine])
      expect(build.skipped).to be_empty
    end

    it "adds 間接クームス検査加算 too when the 施設 has set its code" do
      test_type!("crossmatch")
      receipt_codes!("transfusion" => { "first" => "150224910", "indirect_coombs_addition" => "150225610" })
      store.add(numbered_bag(code: "RBC2", number: "A1", id: "b1"), dispensed(number: "A1", crossmatch: "compatible"))

      expect(addition_lines).to eq([%w[150225510 1], %w[150225610 1]])
    end

    it "sends only コンピュータクロスマッチ加算 for a computer crossmatch" do
      test_type!("computer-crossmatch")
      receipt_codes!("transfusion" => { "first" => "150224910", "indirect_coombs_addition" => "150225610" })
      store.add(numbered_bag(code: "RBC2", number: "A1", id: "b1"), dispensed(number: "A1", crossmatch: "compatible"))

      expect(addition_lines).to eq([%w[150404970 1]])
    end

    it "does not count bags returned unused, bags whose 試験 was omitted, nor 自己血" do
      test_type!("crossmatch")
      store.add(numbered_bag(code: "RBC2", number: "A1", id: "b1"),
                numbered_bag(code: "RBC2", number: "A2", id: "b2", status: "not-done"),
                numbered_bag(code: "FFP2", number: "F1", id: "b3"),
                numbered_bag(code: "AUTO", number: "S1", id: "b4", units: 400),
                dispensed(number: "A1", crossmatch: "compatible"), dispensed(number: "A2", crossmatch: "compatible"),
                dispensed(number: "F1", crossmatch: "omitted"), dispensed(number: "S1", crossmatch: "compatible"))

      expect(addition_lines).to eq([%w[150225510 1]])
    end

    it "adds nothing for T&S bags released without a 交差適合試験" do
      test_type!("type-screen")
      store.add(numbered_bag(code: "RBC2", number: "A1", id: "b1"), dispensed(number: "A1", crossmatch: nil))

      expect(addition_lines).to be_empty
      expect(build.skipped).to be_empty
    end

    it "reports a bag that cannot be tied to its 出庫 by 製剤番号" do
      test_type!("crossmatch")
      store.add(numbered_bag(code: "RBC2", number: "A9", id: "b1"), numbered_bag(code: "FFP2", number: "F9", id: "b2"),
                dispensed(number: "A1", crossmatch: "compatible"))

      expect(addition_lines).to be_empty
      expect(build.skipped.map(&:reason)).to eq(["製剤番号で出庫記録と結べないため交差適合試験の加算を送れません"])
    end

    it "adds no 加算 when the 手技 itself cannot be sent" do
      test_type!("crossmatch")
      receipt_codes!("transfusion" => { "first" => "" })
      store.add(numbered_bag(code: "RBC2", number: "A1", id: "b1"), dispensed(number: "A1", crossmatch: "compatible"))

      expect(build.items.first.lines.map(&:code)).to eq(%w[621772901])
    end

    it "asks the 上流 for the 出庫記録 of the order" do
      test_type!("crossmatch")
      store.add(numbered_bag(code: "RBC2", number: "A1", id: "b1"), dispensed(number: "A1", crossmatch: "compatible"))
      build

      expect(store.searches).to include(["Procedure", {
                                          "based-on" => "ServiceRequest/hdr-1",
                                          "category" => "http://fhir-client.local/CodeSystem/procedure-category|transfusion-dispense",
                                          "_revinclude" => "MedicationDispense:part-of"
                                        }])
    end
  end
end
