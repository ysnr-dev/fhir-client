require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::InpatientBillingVisit do
  let(:records) { Integrations::ReceiptComputer::Records }
  let(:patient) { { "resourceType" => "Patient", "id" => "p1" } }
  let(:internal) { records::Stay.new(department_code: "01", department_name: "内科") }
  let(:surgery) { records::Stay.new(department_code: "10", department_name: "外科") }
  let(:record) do
    records::AdmissionRecord.new(
      encounter_id: "e1", patient_fhir_id: "p1", status: :admitted, admitted_on: "2026-12-01",
      initial: internal, moves: [records::Move.new(date: "2026-12-05", stay: surgery)], physician_ids: ["dr1"]
    )
  end
  let(:snapshot) do
    records::AdmissionSnapshot.new(patient_number: "00002", admitted_on: "2026-12-01", physician_codes: ["10009"],
                                   coverage_set_key: "0001", coverage_pending: false)
  end
  let(:adapter) { double("adapter", admission: snapshot) }
  let(:mapper) { instance_double(Integrations::CodeMapper) }
  let(:store) { instance_double(Integrations::FhirStore, read: { "id" => "e1" }) }
  let(:timeline) { instance_double(Integrations::ReceiptComputer::AdmissionTimelineBuilder, call: record) }

  subject(:visit) do
    described_class.new(adapter: adapter, mapper: mapper, store: store)
                   .call(encounter_id: "e1", patient: patient, perform_date: date)
  end

  let(:date) { "2026-12-03" }

  before do
    allow(Integrations::ReceiptComputer::AdmissionTimelineBuilder).to receive(:new).and_return(timeline)
    allow(Integrations::ReceiptComputer::PatientRegistrar).to receive(:receipt_number!).and_return("00002")
    allow(mapper).to receive(:to_external).with("department", anything) { |_, code| code }
    allow(mapper).to receive(:to_external).with("physician", "dr1").and_return("10001")
  end

  it "takes the 診療科 of the day, the 主治医 and the 保険 of the レセコン's 入院" do
    expect(visit).to be_sendable
    expect(visit).to have_attributes(admitted_on: "2026-12-01", department_code: "01", department_name: "内科",
                                     external_department_code: "01", physician_code: "10001",
                                     coverage_set_key: "0001")
  end

  context "on the day of a 転科" do
    let(:date) { "2026-12-05" }

    it "uses the 診療科 the patient moved to" do
      expect(visit.department_code).to eq("10")
    end
  end

  it "falls back to the レセコン's 担当医 when the 主治医 is not mapped" do
    allow(mapper).to receive(:to_external).with("physician", "dr1").and_return(nil)

    expect(visit.physician_code).to eq("10009")
  end

  context "outside the 入院期間" do
    let(:date) { "2026-11-30" }

    it "refuses without asking the レセコン" do
      expect(visit.problem).to include("入院期間の外")
      expect(adapter).not_to have_received(:admission)
    end
  end

  it "refuses when the レセコン has no 入院 yet" do
    allow(adapter).to receive(:admission).and_return(nil)

    expect(visit.problem).to include("入院が登録されていません")
  end

  it "refuses while the 保険 is provisional" do
    snapshot.coverage_pending = true

    expect(visit.problem).to include("保険が仮")
  end

  it "refuses another patient's 入院" do
    record.patient_fhir_id = "other"

    expect(visit.problem).to include("入院中の受診ではありません")
  end

  it "reports a 仮番号 patient as the reason" do
    allow(Integrations::ReceiptComputer::PatientRegistrar).to receive(:receipt_number!)
      .and_raise(Integrations::ReceiptComputer::NotFound, "医事会計に登録されていない患者です")

    expect(visit.problem).to include("登録されていない患者")
  end
end
