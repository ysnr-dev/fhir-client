require "rails_helper"
require "support/billing_fhir_fixtures"

RSpec.describe Integrations::ReceiptComputer::BillingSender do
  let(:records) { Integrations::ReceiptComputer::Records }
  let(:date) { "2026-09-20" }
  let(:store) do
    BillingFhirFixtures::FakeStore.new.add(
      { "resourceType" => "Patient", "id" => "pat-1",
        "identifier" => [{ "system" => "http://fhir-client.local/IdSystem/patient-number", "value" => "00002" }] }
    )
  end

  # 受けた会計を覚えるだけのレセコン。
  let(:adapter) do
    Class.new do
      attr_reader :claims, :result

      def initialize(result)
        @claims = []
        @result = result
      end

      def system_type = "orca"
      def code_kinds = Integrations::Orca::Adapter::CODE_KINDS

      def describe_billing(items) = Integrations::Orca::Adapter.allocate.describe_billing(items)

      def send_billing(claim)
        @claims << claim
        result
      end

      def send_diagnoses(**) = nil

      def reception_states(date:)
        [Integrations::ReceiptComputer::Records::ReceptionState.new(patient_number: "00002", department_code: "01",
                                                                   state: :settled),
         Integrations::ReceiptComputer::Records::ReceptionState.new(patient_number: "A0021", department_code: nil,
                                                                   state: :sent)]
      end
    end.new(records::Result.new(outcome: :succeeded, code: "00", message: "処理終了"))
  end

  let(:log) { instance_double(Integrations::EventLog, write: nil) }

  subject(:sender) { described_class.new(adapter: adapter, store: store, log: log) }

  before do
    allow(Integrations::ReceiptComputer::PatientResource).to receive(:number_of).and_return("00002")
    Master::TreatmentItem.create!(item_code: "T1", name: "創傷処置", receipt_code: "140000110")
    medical_procedure!("140000110", name: "創傷処置", chapter: "J", section: "000")
    store.add(order_header(order_type: "treatment"),
              procedure_hub(order_type: "treatment", code: "140000110", name: "創傷処置",
                            materials: [{ code: "700010000", name: "ガーゼ", quantity: 3 }]))
  end

  describe "#preview" do
    it "shows the 剤 the way the レセコン will receive them, with the 区分 name" do
      preview = sender.preview(patient_fhir_id: "pat-1", perform_date: date)

      item = preview[:items].first
      expect(item[:class_code]).to eq("400")
      expect(item[:class_name]).to eq("処置")
      expect(item[:name]).to eq("処置")
      expect(item[:performed_at]).to eq("2026-09-20T10:30:00+09:00")
      expect(item[:lines].map { |l| l[:kind] }).to eq(%w[procedure material])
      expect(item[:lines].last).to include(code: "700010000", quantity: "3", unit: "個")
      expect(preview[:diagnoses]).to eq([])
      expect(preview[:skipped]).to eq([])
    end

    it "lists what the 連携先 cannot place, next to what the builder skipped" do
      medical_procedure!("111000110", name: "初診料", chapter: "A", section: "000")
      store.add(child_procedure(order_type: "treatment", code: "111000110", name: "初診料"))

      preview = sender.preview(patient_fhir_id: "pat-1", perform_date: date)

      expect(preview[:skipped].map { |s| s[:name] }).to eq(["初診料"])
    end

    it "still previews without 区分 names when no レセコン is configured" do
      sender = described_class.new(adapter: nil, store: store, log: log)
      allow(Integrations::ReceiptComputer).to receive(:adapter!)
        .and_raise(Integrations::ReceiptComputer::NotConfigured, "未設定")

      preview = sender.preview(patient_fhir_id: "pat-1", perform_date: date)

      expect(preview[:items].first[:class_code]).to be_nil
      expect(preview[:items].first[:lines].length).to eq(2)
    end
  end

  describe "担当医の対応付け" do
    it "refuses to send, with a reason, when the 担当医 has no 医師コード, without calling the レセコン" do
      allow(Integrations::CodeMapper).to receive(:new)
        .and_return(instance_double(Integrations::CodeMapper, to_external: nil))
      store.add({ "resourceType" => "Practitioner", "id" => "dr-1", "name" => [{ "text" => "児玉 義憲" }] })

      result = sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01", practitioner_id: "dr-1")

      expect(result[:billing].outcome).to eq(:failed)
      expect(result[:billing].message).to include("児玉 義憲")
      expect(result[:billing].message).to include("対応付け")
      expect(adapter.claims).to be_empty
    end

    it "tells the preview whether the 担当医 is mapped" do
      allow(Integrations::CodeMapper).to receive(:new)
        .and_return(instance_double(Integrations::CodeMapper, to_external: nil))
      store.add({ "resourceType" => "Practitioner", "id" => "dr-1", "name" => [{ "family" => "児玉", "given" => ["義憲"] }] })

      preview = sender.preview(patient_fhir_id: "pat-1", perform_date: date, practitioner_id: "dr-1")

      expect(preview[:physician]).to include(mapped: false, name: "児玉 義憲")
      expect(preview[:physician][:message]).to include("対応付け")
    end
  end

  describe "#reception_states" do
    it "strips the zero padding of numeric 患者番号 and maps the 診療科 to the chart's code" do
      allow(Integrations::CodeMapper).to receive(:new)
        .and_return(instance_double(Integrations::CodeMapper, to_local: "01"))

      rows = sender.reception_states(perform_date: date)

      expect(rows.map(&:patient_number)).to eq(%w[2 A0021])
      expect(rows.map(&:state)).to eq(%i[settled sent])
      expect(rows.first.department_code).to eq("01")
    end
  end

  describe "#call" do
    it "sends the built 剤 and records the outcome" do
      allow(Integrations::CodeMapper).to receive(:new)
        .and_return(instance_double(Integrations::CodeMapper, to_external: "01"))

      result = sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01",
                           coverage_set_key: "0001", requested_by: "u1")

      claim = adapter.claims.first
      expect(claim.patient_number).to eq("00002")
      expect(claim.items.first.lines.map(&:kind)).to eq(%i[procedure material])
      expect(claim.auto_basic_fee).to be(true)
      expect(result[:billing].outcome).to eq(:succeeded)
      expect(log).to have_received(:write).with(hash_including(action: "billing.send", outcome: :succeeded))
    end

    it "passes the 診察開始時刻 of the day's 外来 Encounter as the 診療時刻" do
      allow(Integrations::CodeMapper).to receive(:new)
        .and_return(instance_double(Integrations::CodeMapper, to_external: "01"))
      store.add({ "resourceType" => "Encounter", "id" => "enc-1", "status" => "finished",
                  "class" => { "code" => "AMB" }, "subject" => { "reference" => "Patient/pat-1" },
                  "period" => { "start" => "2026-09-20T19:45:00+09:00", "end" => "2026-09-20T20:10:00+09:00" } },
                { "resourceType" => "Encounter", "id" => "enc-old", "status" => "finished",
                  "class" => { "code" => "AMB" }, "subject" => { "reference" => "Patient/pat-1" },
                  "period" => { "start" => "2026-09-19T09:00:00+09:00" } })

      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")

      expect(adapter.claims.first.time).to eq("19:45")
    end

    it "leaves the 診療時刻 empty when the day has no 外来 Encounter" do
      allow(Integrations::CodeMapper).to receive(:new)
        .and_return(instance_double(Integrations::CodeMapper, to_external: "01"))

      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")

      expect(adapter.claims.first.time).to be_nil
    end

    it "downgrades success to a warning when something could not be sent" do
      allow(Integrations::CodeMapper).to receive(:new)
        .and_return(instance_double(Integrations::CodeMapper, to_external: "01"))
      store.add(order_header(order_type: "future-type", id: "r-1", name: "新しい種別"))

      result = sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")

      expect(result[:billing].outcome).to eq(:warning)
      expect(result[:billing].skipped.first[:reason]).to include("まだ医事会計へ送りません")
    end
  end

  describe "送信後の変更" do
    # 登録キーを返し、状態照会でその登録を見せるレセコン。
    let(:adapter) do
      Class.new do
        attr_accessor :registered_key, :result_outcome

        def initialize
          @registered_key = "uid-1"
          @result_outcome = :succeeded
        end

        def system_type = "orca"
        def code_kinds = Integrations::Orca::Adapter::CODE_KINDS
        def describe_billing(items) = Integrations::Orca::Adapter.allocate.describe_billing(items)
        attr_accessor :diagnosis_outcome

        def send_diagnoses(**)
          return nil if diagnosis_outcome.nil?

          Integrations::ReceiptComputer::Records::Result.new(outcome: diagnosis_outcome, message: "病名")
        end

        def send_billing(_claim)
          Integrations::ReceiptComputer::Records::Result.new(outcome: result_outcome, code: "00", message: "処理終了",
                                                             registration_key: "uid-1")
        end

        def billing_status(**)
          Integrations::ReceiptComputer::Records::BillingStatus.new(state: :sent, registration_key: registered_key)
        end

        def cancel_billing(**) = Integrations::ReceiptComputer::Records::Result.new(outcome: :succeeded)
      end.new
    end

    before do
      allow(Integrations::CodeMapper).to receive(:new)
        .and_return(instance_double(Integrations::CodeMapper, to_external: "01", to_local: "01"))
    end

    def status = sender.status(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")
    def fingerprint = sender.preview(patient_fhir_id: "pat-1", perform_date: date)[:fingerprint]

    it "keeps the fingerprint of what was sent, equal to the preview while nothing changed" do
      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")

      _, sent = status
      expect(sent).to be_present
      expect(sent).to eq(fingerprint)
      expect(ReceiptBillingSubmission.sole).to have_attributes(registration_key: "uid-1", department_code: "01",
                                                               inpatient: false)
    end

    it "differs from the preview once the chart changed after sending" do
      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")
      medical_procedure!("140000210", name: "熱傷処置", chapter: "J", section: "001")
      store.add(child_procedure(order_type: "treatment", code: "140000210", name: "熱傷処置"))

      _, sent = status
      expect(sent).not_to eq(fingerprint)
    end

    it "does not compare when the レセコン holds another registration" do
      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")
      adapter.registered_key = "uid-2"

      _, sent = status
      expect(sent).to be_nil
    end

    it "keeps the previous fingerprint when a send fails" do
      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")
      adapter.result_outcome = :failed

      expect { sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01") }
        .not_to(change { ReceiptBillingSubmission.sole.attributes })
    end

    # 外来一覧は最終更新で絞るので削除を拾えない。モーダルで指紋を作れば一覧の判定も戻る。
    it "rewrites the list's judgement whenever the preview builds the fingerprint" do
      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")
      ReceiptBillingSubmission.sole.update!(content_changed: true)

      fingerprint

      expect(ReceiptBillingSubmission.sole.content_changed).to be(false)
    end

    it "does not keep a fingerprint when the 病名 did not reach the レセコン" do
      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")
      adapter.diagnosis_outcome = :failed

      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")

      _, sent = status
      expect(sent).to be_nil
    end

    it "forgets the fingerprint once the send is canceled" do
      sender.call(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")

      sender.cancel(patient_fhir_id: "pat-1", perform_date: date, department_code: "01")

      expect(ReceiptBillingSubmission.count).to eq(0)
    end
  end

  describe "入院中の診療行為" do
    let(:visit_class) { Integrations::ReceiptComputer::InpatientBillingVisit }
    let(:visit) do
      visit_class::Visit.new(encounter_id: "enc-1", admitted_on: "2026-09-01", department_code: "01",
                             department_name: "内科", external_department_code: "01", physician_code: "10001",
                             coverage_set_key: "0003")
    end

    before do
      allow(Integrations::CodeMapper).to receive(:new)
        .and_return(instance_double(Integrations::CodeMapper, to_external: "01"))
      allow(visit_class).to receive(:new).and_return(instance_double(visit_class, call: visit))
    end

    it "sends the day as 入院, with the 診療科・担当医・保険 of the 入院 and no auto 診察料" do
      result = sender.call(patient_fhir_id: "pat-1", perform_date: date, encounter_id: "enc-1",
                           coverage_set_key: "9999", requested_by: "u1")

      expect(result[:billing].outcome).to eq(:succeeded)
      expect(adapter.claims.first).to have_attributes(admitted_on: "2026-09-01", department_code: "01",
                                                      physician_code: "10001", coverage_set_key: "0003",
                                                      auto_basic_fee: false)
    end

    it "does not call the レセコン when the 入院 cannot take it, and says why" do
      visit.problem = "医事会計に入院が登録されていません"

      result = sender.call(patient_fhir_id: "pat-1", perform_date: date, encounter_id: "enc-1")

      expect(result[:billing]).to have_attributes(outcome: :failed, message: "医事会計に入院が登録されていません")
      expect(adapter.claims).to be_empty
    end

    it "shows the reason in the preview" do
      visit.problem = "入院の保険が仮のままです"

      preview = sender.preview(patient_fhir_id: "pat-1", perform_date: date, encounter_id: "enc-1")

      expect(preview[:inpatient]).to eq(admitted_on: "2026-09-01", department_name: "内科",
                                        problem: "入院の保険が仮のままです")
    end
  end
end
