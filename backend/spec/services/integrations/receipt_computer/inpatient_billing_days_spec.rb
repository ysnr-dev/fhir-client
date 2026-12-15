require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::InpatientBillingDays do
  let(:records) { Integrations::ReceiptComputer::Records }
  let(:order_type) { Integrations::ReceiptComputer::Coding::ORDER_TYPE }
  let(:system) { Integrations::ReceiptComputer::PatientResource::IDENTIFIER_SYSTEM }
  let(:patients) do
    %w[2 3].map do |number|
      { "resourceType" => "Patient", "id" => "p#{number}", "name" => [{ "text" => "患者 #{number}" }],
        "identifier" => [{ "system" => system, "value" => number }] }
    end
  end
  let(:procedures) { [] }
  let(:requests) { [] }
  let(:store) do
    instance_double(Integrations::FhirStore).tap do |s|
      allow(s).to receive(:search).with("Encounter", anything, anything)
                                  .and_return(patients.map { |p| { "resourceType" => "Encounter", "id" => "e-#{p['id']}" } } + patients)
      allow(s).to receive(:search).with("Procedure", anything, anything).and_return(procedures)
      allow(s).to receive(:search).with("ServiceRequest", anything, anything).and_return(requests)
    end
  end
  let(:builder) { instance_double(Integrations::ReceiptComputer::AdmissionTimelineBuilder) }
  let(:snapshots) { [snapshot("00002"), snapshot("00003", pending: true)] }
  let(:adapter) do
    double("adapter", system_type: "orca", code_kinds: Integrations::Orca::Adapter::CODE_KINDS,
                      admissions_between: snapshots)
  end
  let(:admissions) { [admission("p2"), admission("p3", discharged_on: "2026-12-03")] }

  subject(:result) { described_class.new(adapter: adapter, store: store).call(from: "2026-12-01", to: "2026-12-05") }

  before do
    allow(Integrations::ReceiptComputer::AdmissionTimelineBuilder).to receive(:new).and_return(builder)
    allow(builder).to receive(:many).and_return(admissions)
    ExternalCodeMapping.create!(system_type: "orca", kind: "department", local_key: "01", external_code: "01")
  end

  def admission(patient_id, discharged_on: nil, moves: [])
    records::AdmissionRecord.new(encounter_id: "e-#{patient_id}", patient_fhir_id: patient_id,
                                 status: discharged_on ? :discharged : :admitted, admitted_on: "2026-11-20",
                                 initial: stay("01", "内科"), moves: moves, physician_ids: [],
                                 discharged_on: discharged_on)
  end

  def stay(department_code, department_name)
    records::Stay.new(ward: records::Place.new(id: "w1", name: "東3階病棟"),
                      room: records::Place.new(id: "r301", name: "301号室"),
                      department_code: department_code, department_name: department_name)
  end

  def snapshot(number, pending: false)
    records::AdmissionSnapshot.new(patient_number: number, admitted_on: "2026-11-20", discharged_on: nil,
                                   place: nil, physician_codes: [], coverage_set_key: "0001",
                                   coverage_pending: pending)
  end

  def hub(patient_id, date, type: "treatment", part_of: nil)
    { "resourceType" => "Procedure", "id" => "proc-#{patient_id}-#{date}", "status" => "completed",
      "subject" => { "reference" => "Patient/#{patient_id}" },
      "category" => { "coding" => [{ "system" => order_type, "code" => type }] },
      "partOf" => part_of && [{ "reference" => "Procedure/#{part_of}" }],
      "performedDateTime" => "#{date}T10:00:00+09:00" }.compact
  end

  def header(patient_id, date, type:, id: "hdr-#{type}-#{date}", status: "active", extra_category: nil)
    category = [{ "coding" => [{ "system" => order_type, "code" => type }] }]
    category << extra_category if extra_category
    { "resourceType" => "ServiceRequest", "id" => id, "status" => status, "category" => category,
      "subject" => { "reference" => "Patient/#{patient_id}" }, "occurrenceDateTime" => "#{date}T09:00:00+09:00" }
  end

  def submission(patient_id, date, changed: false, inpatient: true)
    ReceiptBillingSubmission.create!(patient_fhir_id: patient_id, perform_date: date, department_code: "01",
                                     fingerprint: "f", registration_key: "uid", inpatient: inpatient,
                                     content_changed: changed, sent_at: Time.zone.parse("#{date}T18:00:00+09:00"),
                                     checked_at: Time.current)
  end

  def days_of(patient_id) = result[:days].select { |d| d[:patient_id] == patient_id }.map { |d| d[:date] }

  context "with 実施記録" do
    let(:procedures) do
      [hub("p2", "2026-12-02"), hub("p2", "2026-12-03", part_of: "x"), hub("p2", "2026-12-04", type: "anesthesia-chart"),
       hub("p3", "2026-12-03"), hub("p3", "2026-12-04"), hub("p2", "2026-11-30")]
    end

    it "lists the days of the stay that have a completed hub of a billed 種別" do
      expect(days_of("p2")).to eq(["2026-12-02"])
      # 退院した日までを数える。
      expect(days_of("p3")).to eq(["2026-12-03"])
      expect(result[:days].first).to include(
        encounter_id: "e-p2", patient_number: "2", patient_name: "患者 2", ward_name: "東3階病棟",
        room_name: "301号室", department_name: "内科", admitted_on: "2026-11-20", state: "unsent"
      )
      expect(result[:truncated]).to be(false)
    end

    it "tells why the day cannot be sent" do
      expect(result[:days].find { |d| d[:patient_id] == "p2" }).not_to have_key(:problem)
      expect(result[:days].find { |d| d[:patient_id] == "p3" }[:problem])
        .to eq(Integrations::ReceiptComputer::InpatientBillingVisit::COVERAGE_PENDING)
    end

    context "when the レセコン has no 入院" do
      let(:snapshots) { [] }

      it "asks to send the 入院情報 first" do
        expect(result[:days].map { |d| d[:problem] }.uniq)
          .to eq([Integrations::ReceiptComputer::InpatientBillingVisit::NOT_ADMITTED])
      end
    end

    context "when the 診療科 of the day has no code" do
      let(:admissions) do
        [admission("p2", moves: [records::Move.new(date: "2026-12-02", stay: stay(nil, "外科"))])]
      end

      it "uses the 診療科 the patient moved to" do
        expect(result[:days].first).to include(department_name: "外科",
                                               problem: Integrations::ReceiptComputer::InpatientBillingVisit::NO_DEPARTMENT)
      end
    end
  end

  context "with オーダー" do
    let(:brought) do
      { "coding" => [{ "system" => Integrations::ReceiptComputer::Coding::PRESCRIPTION_CATEGORY, "code" => "brought" }] }
    end
    let(:requests) do
      [header("p2", "2026-12-01", type: "prescription"),
       header("p2", "2026-12-02", type: "prescription", extra_category: brought),
       header("p2", "2026-12-03", type: "lab", status: "revoked"),
       header("p2", "2026-12-04", type: "rad", id: "rad-done"),
       header("p2", "2026-12-05", type: "rad", id: "rad-waiting"),
       { "resourceType" => "Task", "status" => "completed", "focus" => { "reference" => "ServiceRequest/rad-done" } },
       { "resourceType" => "Task", "status" => "requested", "focus" => { "reference" => "ServiceRequest/rad-waiting" } }]
    end

    it "counts 処方 and the orders the 部門 completed, not 持参・取消・未実施" do
      expect(days_of("p2")).to eq(%w[2026-12-01 2026-12-04])
    end
  end

  context "with 控え" do
    let(:procedures) { [hub("p2", "2026-12-02")] }

    before do
      allow_any_instance_of(Integrations::ReceiptComputer::BillingChanges).to receive(:refresh) { |_, rows| rows }
      submission("p2", "2026-12-02")
      submission("p2", "2026-12-03", changed: true)
      submission("p2", "2026-12-04", inpatient: false)
    end

    it "tells 送信済 and 変更あり from the 入院 の控え, even on a day with nothing to send now" do
      expect(result[:days].map { |d| [d[:date], d[:state]] }).to eq([%w[2026-12-02 sent], %w[2026-12-03 changed]])
      expect(result[:days].first[:sent_at]).to be_present
    end
  end

  it "rejects a period that is reversed or too long" do
    service = described_class.new(adapter: adapter, store: store)

    expect { service.call(from: "2026-12-05", to: "2026-12-01") }.to raise_error(described_class::InvalidPeriod)
    expect { service.call(from: "2026-09-01", to: "2026-12-01") }.to raise_error(described_class::InvalidPeriod)
    expect { service.call(from: "x", to: "2026-12-01") }.to raise_error(described_class::InvalidPeriod)
  end
end
