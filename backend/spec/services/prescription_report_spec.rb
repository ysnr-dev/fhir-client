require "rails_helper"

# 上流アクセスは「batch Bundle POST 1 本」であること、
# レイアウトの選択(院外だけ様式第2号)、RP のグルーピング、自院 Organization の
# フォールバック、失敗時の例外マッピングを検証する(PDF 描画は
# PrescriptionRenderer が担うのでモックする)。
RSpec.describe PrescriptionReport do
  let(:base_url) { "http://fhir.example" }
  let(:gateway) do
    FhirGateway.new(
      base_url: base_url, host_header: nil,
      token_provider: FhirTokenProvider.new(base_url: base_url, client_id: nil, client_secret: nil, host_header: nil)
    )
  end

  def build_order(setting: "outpatient", category: "external")
    {
      "resourceType" => "ServiceRequest",
      "id" => "o1",
      "category" => [
        { "coding" => [{ "system" => described_class::ORDER_TYPE_SYSTEM, "code" => "prescription" }] },
        CareSetting.category(setting),
        { "coding" => [{ "system" => described_class::PRESCRIPTION_CATEGORY_SYSTEM, "code" => category }] }
      ],
      "subject" => { "reference" => "Patient/p1" },
      "authoredOn" => "2026-08-20T09:15:30+09:00",
      "occurrenceDateTime" => "2026-08-21"
    }
  end

  let(:order) { build_order }
  let(:patient) { { "resourceType" => "Patient", "id" => "p1" } }
  let(:institution) do
    {
      "resourceType" => "Organization",
      "id" => "org1",
      "name" => "テスト病院",
      "identifier" => [{ "system" => described_class::INSTITUTION_NO_SYSTEM, "value" => "1311234567" }]
    }
  end

  def medication_request(id, rp:, index:, name:, code: "610000001", generic: false, dose: 3, unit: "錠",
                         days: nil, count: nil, usage: "１日３回朝昼夕食後　服用", usage_code: "u1",
                         category: nil, comment: nil,
                         supplements: [], substitution: nil, dispense_instructions: [])
    system = generic ? described_class::GENERAL_ORDER_CODE_SYSTEM : described_class::MEDICINE_CODE_SYSTEM
    dosage = {
      "timing" => {
        "code" => { "coding" => [{ "system" => described_class::USAGE_CODE_SYSTEM,
                                   "code" => usage_code, "display" => usage }] }
      },
      "doseAndRate" => [{ "doseQuantity" => { "value" => dose, "unit" => unit } }]
    }
    dosage["timing"]["repeat"] = { "count" => count } if count
    if category
      dosage["timing"]["code"]["coding"] << { "system" => PrescriptionDose::USAGE_CATEGORY_SYSTEM, "code" => category }
    end
    instructions = supplements.map do |code, display|
      { "coding" => [{ "system" => described_class::SUPPLEMENTARY_USAGE_SYSTEM, "code" => code,
                       "display" => display }], "text" => display }
    end
    instructions << { "text" => comment } if comment
    dosage["additionalInstruction"] = instructions if instructions.any?
    resource = {
      "resourceType" => "MedicationRequest",
      "id" => id,
      "identifier" => [
        { "system" => described_class::RP_NUMBER_SYSTEM, "value" => rp.to_s },
        { "system" => described_class::ORDER_IN_RP_SYSTEM, "value" => index.to_s }
      ],
      "medicationCodeableConcept" => { "coding" => [{ "system" => system, "code" => code, "display" => name }] },
      "basedOn" => [{ "reference" => "ServiceRequest/o1" }]
    }
    resource["dispenseRequest"] = { "expectedSupplyDuration" => { "value" => days, "unit" => "日" } } if days
    resource["dosageInstruction"] = [dosage]
    resource["substitution"] = substitution if substitution
    if dispense_instructions.any?
      resource["dispenseRequest"] ||= {}
      resource["dispenseRequest"]["extension"] = dispense_instructions.map do |code|
        { "url" => described_class::DISPENSE_INSTRUCTION_EXT_URL,
          "valueCodeableConcept" => { "coding" => [{ "system" => described_class::DISPENSE_INSTRUCTION_SYSTEM,
                                                     "code" => code }] } }
      end
    end
    resource
  end

  def batch_entry(resource)
    { "response" => { "status" => "200 OK" }, "resource" => resource }
  end

  def searchset(resources)
    { "resourceType" => "Bundle", "type" => "searchset",
      "entry" => resources.map { |r| { "resource" => r } } }
  end

  let(:order_search_url) do
    "ServiceRequest?_id=o1&_count=100&_include=ServiceRequest%3Asubject&_revinclude=MedicationRequest%3Abased-on"
  end

  # batch の応答。オーダー検索には患者(_include)と明細(_revinclude)が混ざって返る。
  def stub_batch(medication_requests, order_body: order, organizations: [institution], entries: nil)
    stub_request(:post, "#{base_url}/")
      .to_return(status: 200, body: {
        "resourceType" => "Bundle", "type" => "batch-response",
        "entry" => entries || [
          batch_entry(searchset([order_body, patient].compact + medication_requests)),
          batch_entry(searchset(organizations))
        ]
      }.to_json)
  end

  def capture_renderer
    captured = nil
    allow(Reports::PrescriptionRenderer).to receive(:render) do |prescriptions|
      captured = prescriptions.first
      "%PDF"
    end
    -> { captured }
  end

  it "fetches the order, patient, details and institution in one batch" do
    batch = stub_batch([medication_request("m1", rp: 1, index: 1, name: "テスト錠", days: 7)])
    captured = capture_renderer

    expect(described_class.new("o1", gateway: gateway).generate).to eq("%PDF")

    expect(captured.call[:patient]).to eq(patient)
    expect(captured.call[:order]).to eq(order)
    expect(batch).to have_been_requested.once
    expect(
      a_request(:post, "#{base_url}/").with { |req|
        urls = JSON.parse(req.body)["entry"].map { |e| e.dig("request", "url") }
        urls == [
          order_search_url,
          "Organization?identifier=#{CGI.escape(described_class::INSTITUTION_NO_SYSTEM)}%7C&_count=10"
        ]
      }
    ).to have_been_made.once
  end

  it "ignores included resources that do not belong to the order" do
    other = medication_request("m9", rp: 1, index: 9, name: "他のオーダーの薬", days: 7)
    other["basedOn"] = [{ "reference" => "ServiceRequest/o2" }]
    stub_batch([medication_request("m1", rp: 1, index: 1, name: "テスト錠", days: 7), other])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    expect(captured.call[:rps].flat_map(&:medicines).map(&:name)).to eq(["テスト錠"])
  end

  it "selects the external layout only for outpatient external prescriptions" do
    {
      %w[outpatient external] => :external,
      %w[outpatient internal] => :internal,
      %w[inpatient regular] => :internal
    }.each do |(setting, category), expected|
      stub_batch([medication_request("m1", rp: 1, index: 1, name: "テスト錠", days: 7)],
                 order_body: build_order(setting: setting, category: category))
      captured = capture_renderer

      described_class.new("o1", gateway: gateway).generate

      layout = described_class::LAYOUTS.fetch(expected)
      expect(captured.call[:layout_path]).to eq(layout[:path])
      expect(captured.call[:lines_per_page]).to eq(layout[:lines_per_page])
    end
  end

  it "selects the QR layout for external prescriptions when the facility setting is on" do
    FacilitySettings.current.update!(prescription_print: { "external_qr" => true })
    {
      %w[outpatient external] => :external_qr,
      %w[outpatient internal] => :internal
    }.each do |(setting, category), expected|
      stub_batch([medication_request("m1", rp: 1, index: 1, name: "テスト錠", days: 7)],
                 order_body: build_order(setting: setting, category: category))
      captured = capture_renderer

      described_class.new("o1", gateway: gateway).generate

      expect(captured.call[:layout_path]).to eq(described_class::LAYOUTS.dig(expected, :path))
    end
  end

  it "falls back to the internal layout when the category is missing" do
    stub_batch([medication_request("m1", rp: 1, index: 1, name: "テスト錠", days: 7)],
               order_body: order.merge("category" => order["category"].first(1)))
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    expect(captured.call[:layout_path]).to eq(described_class::LAYOUTS.dig(:internal, :path))
  end

  it "groups medication requests by RP number in order" do
    stub_batch([
      medication_request("m3", rp: 2, index: 1, name: "頓服薬", count: 10, usage: "疼痛時",
                               usage_code: "1050110000000000", category: "1"),
      medication_request("m2", rp: 1, index: 2, name: "ムコスタ錠", days: 7, comment: "胃保護"),
      medication_request("m1", rp: 1, index: 1, name: "【般】ファモチジン散２％", generic: true,
                                dose: 3, unit: "ｇ", days: 7)
    ])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    rps = captured.call[:rps]
    expect(rps.map(&:rp_number)).to eq([1, 2])
    # RP 内は RP 内番号順。一般名処方は一般名処方コードの display が名称になる。
    expect(rps[0].medicines.map(&:name)).to eq(["【般】ファモチジン散２％", "ムコスタ錠"])
    expect(rps[0].medicines[0].dose).to eq(3)
    expect(rps[0].medicines[0].unit).to eq("ｇ")
    expect(rps[0].dose_days).to eq(7)
    expect(rps[1].dose_count).to eq(10)
    expect(rps[1].usage_name).to eq("疼痛時")
  end

  it "treats 外用 の頓用 as a total amount without a dose count" do
    stub_batch([
      medication_request("m1", rp: 1, index: 1, name: "湿布", dose: 7, unit: "枚", count: 3, usage: "疼痛時　貼付",
                               usage_code: "2A50110000000000", category: "2")
    ])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    rp = captured.call[:rps].first
    expect(rp.dose_count).to be_nil
    expect(rp.medicines.first.dose).to eq(7)
    expect(rp.medicines.first.single).to be_nil
  end

  it "reads the 約束処方 of its component lines" do
    promised = lambda do |group|
      { "url" => described_class::PROMISED_PRESCRIPTION_EXT_URL,
        "extension" => [
          { "url" => "code", "valueString" => "000001" },
          { "url" => "name", "valueString" => "混合軟膏Ａ" },
          { "url" => "group", "valueInteger" => group },
          { "url" => "amount", "valueQuantity" => { "value" => 100, "unit" => "ｇ" } }
        ] }
    end
    stub_batch([
      medication_request("m1", rp: 1, index: 1, name: "ヒルドイドソフト軟膏", dose: 50, unit: "ｇ")
        .merge("extension" => [promised.call(1)]),
      medication_request("m2", rp: 1, index: 2, name: "リンデロンＶＧ軟膏", dose: 50, unit: "ｇ")
        .merge("extension" => [promised.call(1)]),
      medication_request("m3", rp: 1, index: 3, name: "白色ワセリン", dose: 10, unit: "ｇ")
    ])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    medicines = captured.call[:rps][0].medicines
    expect(medicines.map { |m| m.promised&.to_h }).to eq([
      { group: 1, name: "混合軟膏Ａ", amount: 100, unit: "ｇ" },
      { group: 1, name: "混合軟膏Ａ", amount: 100, unit: "ｇ" },
      nil
    ])
  end

  it "reads a dose ordered in 力価 from the JP Core 力価区分 (原薬量)" do
    potency = medication_request("m1", rp: 1, index: 1, name: "セフゾン細粒", dose: 150, unit: "mg", days: 5)
    potency["dosageInstruction"][0]["doseAndRate"][0]["type"] = {
      "coding" => [{ "system" => described_class::DOSE_STRENGTH_TYPE_SYSTEMS.first, "code" => "2", "display" => "原薬量" }]
    }
    stub_batch([potency, medication_request("m2", rp: 1, index: 2, name: "ムコスタ錠", days: 5)])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    expect(captured.call[:rps][0].medicines.map(&:potency)).to eq([true, false])
  end

  it "reads the per-dose and daily doses of an oral medicine for 併記" do
    oral = medication_request("m1", rp: 1, index: 1, name: "ムコスタ錠", dose: 1, days: 7)
    dosage = oral["dosageInstruction"][0]
    dosage["timing"]["code"]["coding"] = [
      { "system" => described_class::USAGE_CODE_SYSTEM, "code" => "1013044400000000", "display" => "１日３回朝昼夕食後　服用" },
      { "system" => PrescriptionDose::USAGE_CATEGORY_SYSTEM, "code" => "1", "display" => "内服" }
    ]
    dosage["doseAndRate"][0]["rateRatio"] = {
      "numerator" => { "value" => 3, "unit" => "錠" },
      "denominator" => { "value" => 1, "unit" => "日", "system" => "http://unitsofmeasure.org", "code" => "d" }
    }
    stub_batch([oral])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    medicine = captured.call[:rps][0].medicines[0]
    expect(medicine.dose).to eq(3)
    expect(medicine.dose_text).to eq("1回1錠（1日3錠）")
  end

  it "reads supplementary usage codes apart from the usage comment" do
    stub_batch([
      medication_request("m1", rp: 1, index: 1, name: "ワーファリン錠", days: 14, comment: "食後すぐ",
                               supplements: [["D0148BFI", "毎月1日・4日・8日・11日・15日・18日"],
                                             ["D0MPT000", "毎月22日・25日・29日"],
                                             ["V22.5NNN", "夕 2.5錠"], ["V13.5NNN", "朝 3.5錠"]]),
      medication_request("m2", rp: 1, index: 2, name: "ムコスタ錠", days: 14, comment: "食後すぐ",
                               supplements: [["D0148BFI", "毎月1日・4日・8日・11日・15日・18日"],
                                             ["D0MPT000", "毎月22日・25日・29日"]])
    ])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    rp = captured.call[:rps].first
    expect(rp.usage_comment).to eq("食後すぐ")
    expect(rp.supplement).to eq("毎月1日・4日・8日・11日・15日・18日・22日・25日・29日")
    expect(rp.medicines.map(&:uneven)).to eq(["朝 3.5錠・夕 2.5錠", ""])
  end

  it "reads the dispense instruction in the option order" do
    stub_batch([
      medication_request("m1", rp: 1, index: 1, name: "A錠", days: 7, dispense_instructions: %w[C OP]),
      medication_request("m2", rp: 2, index: 1, name: "B錠", days: 7)
    ])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    expect(captured.call[:rps].map(&:dispense_instruction)).to eq(["一包化・粉砕", ""])
  end

  it "reads 後発品変更不可 and its reason (医療上必要 / 患者希望)" do
    blocked = lambda do |reason|
      substitution = {
        "allowedCodeableConcept" => { "coding" => [{ "system" => described_class::SUBSTITUTION_PROHIBITED_SYSTEM,
                                                     "code" => "1" }] }
      }
      if reason
        substitution["reason"] = { "coding" => [{ "system" => described_class::SUBSTITUTION_BLOCK_REASON_SYSTEM,
                                                  "code" => reason }] }
      end
      substitution
    end
    allowed = { "allowedCodeableConcept" => { "coding" => [{ "system" => described_class::SUBSTITUTION_PROHIBITED_SYSTEM,
                                                             "code" => "0" }] } }
    stub_batch([
      medication_request("m1", rp: 1, index: 1, name: "A錠", days: 7, substitution: blocked.call("medical-necessity")),
      medication_request("m2", rp: 1, index: 2, name: "B錠", days: 7, substitution: blocked.call("patient-request")),
      medication_request("m3", rp: 1, index: 3, name: "C錠", days: 7, substitution: blocked.call(nil)),
      medication_request("m4", rp: 1, index: 4, name: "D錠", days: 7, substitution: allowed),
      medication_request("m5", rp: 1, index: 5, name: "E錠", days: 7)
    ])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    # 理由の無い変更不可は医療上必要として刷る(患者希望は理由があるときだけ)。
    expect(captured.call[:rps].first.medicines.map(&:substitution_block)).to eq(
      [described_class::MEDICAL_NECESSITY, described_class::PATIENT_REQUEST, described_class::MEDICAL_NECESSITY,
       nil, nil]
    )
  end

  it "continues with a nil organization when the institution search returns none" do
    stub_batch([medication_request("m1", rp: 1, index: 1, name: "テスト錠", days: 7)],
               organizations: [])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    expect(captured.call[:organization]).to be_nil
  end

  it "ignores organizations without the institution identifier (defense against match-all)" do
    # 未知の検索パラメータを無視する上流だと全 Organization が返り得る。
    # identifier を実際に持つものだけを自院として採用する。
    stub_batch([medication_request("m1", rp: 1, index: 1, name: "テスト錠", days: 7)],
               organizations: [{ "resourceType" => "Organization", "id" => "dept", "name" => "内科" },
                               institution])
    captured = capture_renderer

    described_class.new("o1", gateway: gateway).generate

    expect(captured.call[:organization]).to eq(institution)
  end

  describe "with a configured self organization" do
    # 自院が設定済みなら identifier 検索ではなく read で引く。連携先医療機関に
    # 保険医療機関番号を登録していても取り違えない。
    def stub_batch_with_read(organization_entry)
      stub_request(:post, "#{base_url}/")
        .to_return(status: 200, body: {
          "resourceType" => "Bundle", "type" => "batch-response",
          "entry" => [
            batch_entry(searchset([order, patient,
                                   medication_request("m1", rp: 1, index: 1, name: "テスト錠", days: 7)])),
            organization_entry
          ]
        }.to_json)
    end

    before { FacilitySettings.current.update!(self_organization_fhir_id: "org1") }

    it "reads the configured Organization instead of searching by identifier" do
        stub_batch_with_read(batch_entry(institution))
      captured = capture_renderer

      described_class.new("o1", gateway: gateway).generate

      expect(captured.call[:organization]).to eq(institution)
      expect(
        a_request(:post, "#{base_url}/").with { |req|
          JSON.parse(req.body)["entry"].map { |e| e.dig("request", "url") }[1] == "Organization/org1"
        }
      ).to have_been_made.once
    end

    it "continues with a nil organization when the configured Organization is gone" do
        stub_batch_with_read({ "response" => { "status" => "404 Not Found" } })
      captured = capture_renderer

      described_class.new("o1", gateway: gateway).generate

      expect(captured.call[:organization]).to be_nil
    end
  end

  describe "with several orders" do
    def order_of(id, patient_id, setting: "inpatient", category: "regular")
      build_order(setting:, category:).merge("id" => id, "subject" => { "reference" => "Patient/#{patient_id}" })
    end

    def medication_of(id, order_id, name)
      medication_request(id, rp: 1, index: 1, name:, days: 7)
        .merge("basedOn" => [{ "reference" => "ServiceRequest/#{order_id}" }])
    end

    let(:patients) do
      %w[p1 p2].map { |id| { "resourceType" => "Patient", "id" => id } }
    end

    def captured_prescriptions
      captured = nil
      allow(Reports::PrescriptionRenderer).to receive(:render) do |prescriptions|
        captured = prescriptions
        "%PDF"
      end
      -> { captured }
    end

    it "keeps the given order and gives each order its own patient, details and layout" do
      stub_batch([], entries: [
        batch_entry(searchset([
          order_of("o1", "p1"), order_of("o2", "p2", setting: "outpatient", category: "external"), *patients,
          medication_of("m1", "o1", "一の薬"), medication_of("m2", "o2", "二の薬")
        ])),
        batch_entry(searchset([institution]))
      ])
      captured = captured_prescriptions

      described_class.new(%w[o2 o1], gateway: gateway).generate

      expect(captured.call.map { |p| p[:order]["id"] }).to eq(%w[o2 o1])
      expect(captured.call.map { |p| p[:patient]["id"] }).to eq(%w[p2 p1])
      expect(captured.call.map { |p| p[:rps].first.medicines.first.name }).to eq(%w[二の薬 一の薬])
      expect(captured.call.map { |p| p[:layout_path] })
        .to eq(described_class::LAYOUTS.values_at(:external, :internal).pluck(:path))
    end

    it "splits the search so that one search stays within _count" do
      ids = (1..101).map { |n| "o#{n}" }
      orders = ids.map { |id| order_of(id, "p1") }
      medications = ids.map { |id| medication_of("m-#{id}", id, "テスト錠") }
      stub_batch([], entries: [
        batch_entry(searchset(orders.first(100) + [patients.first] + medications.first(100))),
        batch_entry(searchset(orders.last(1) + [patients.first] + medications.last(1))),
        batch_entry(searchset([institution]))
      ])
      captured = captured_prescriptions

      described_class.new(ids, gateway: gateway).generate

      expect(captured.call.map { |p| p[:order]["id"] }).to eq(ids)
      expect(captured.call.map { |p| p[:organization] }.uniq).to eq([institution])
      expect(
        a_request(:post, "#{base_url}/").with { |req| JSON.parse(req.body)["entry"].size == 3 }
      ).to have_been_made.once
    end

    it "stops the whole batch when one order has nothing to print" do
      stub_batch([], entries: [
        batch_entry(searchset([order_of("o1", "p1"), order_of("o2", "p2"), *patients,
                               medication_of("m1", "o1", "一の薬")])),
        batch_entry(searchset([institution]))
      ])

      expect { described_class.new(%w[o1 o2], gateway: gateway).generate }
        .to raise_error(described_class::NoMedication)
    end
  end

  it "raises NotFound when the order does not exist" do
    stub_batch([], order_body: nil)

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::NotFound)
  end

  it "raises NotPrescriptionOrder for orders with an order type (lab etc.)" do
    stub_batch([], order_body: order.merge(
      "category" => [{ "coding" => [{ "system" => described_class::ORDER_TYPE_SYSTEM, "code" => "lab" }] }]
    ))

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::NotPrescriptionOrder)
  end

  it "raises BroughtMedication for 持参 orders (no dispensing, so no prescription form)" do
    stub_batch([medication_request("m1", rp: 1, index: 1, name: "ノルバスク錠５ｍｇ", days: 14)],
               order_body: build_order(setting: "inpatient", category: "brought"))

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::BroughtMedication)
  end

  it "raises NoMedication when the order has no medication requests" do
    stub_batch([])

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::NoMedication)
  end

  it "raises UpstreamError when a batch entry fails" do
    stub_batch([], entries: [
      { "response" => { "status" => "500 Internal Server Error" } },
      batch_entry(searchset([institution]))
    ])

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::UpstreamError)
  end

  it "raises UpstreamError when the patient is not included" do
    stub_batch([], entries: [
      batch_entry(searchset([order, medication_request("m1", rp: 1, index: 1, name: "テスト錠", days: 7)])),
      batch_entry(searchset([institution]))
    ])

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::UpstreamError, %r{Patient/p1})
  end

  it "raises UpstreamError when the batch request itself fails" do
    stub_request(:post, "#{base_url}/").to_return(status: 500, body: {}.to_json)

    expect { described_class.new("o1", gateway: gateway).generate }
      .to raise_error(described_class::UpstreamError)
  end
end
