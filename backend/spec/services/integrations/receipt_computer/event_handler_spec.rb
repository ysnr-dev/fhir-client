require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::EventHandler do
  let(:record) do
    Integrations::ReceiptComputer::Records::PatientRecord.new(number: "00002", family: "日医", given: "花子",
                                                              birth_date: "1980-05-05", gender: "female")
  end
  let(:snapshot) { Integrations::ReceiptComputer::Records::PatientSnapshot.new(patient: record, coverages: [], coverage_sets: []) }
  let(:adapter) { double("adapter", fetch_patient: snapshot, system_type: "orca", code_kinds: []) }
  let(:store) { instance_double(Integrations::FhirStore) }
  let(:log) { double("log", write: nil) }
  let(:patient_importer) { instance_double(Integrations::ReceiptComputer::PatientImporter) }
  let(:coverage_importer) { instance_double(Integrations::ReceiptComputer::CoverageImporter, call: { imported: 0, cancelled: 0 }) }
  let(:notice) { instance_double(Integrations::ReceiptComputer::PatientNotice, mismatch: nil, deleted: nil) }

  subject(:handler) { described_class.new(adapter: adapter, store: store, log: log) }

  before do
    allow(Integrations::ReceiptComputer::PatientImporter).to receive(:new).and_return(patient_importer)
    allow(Integrations::ReceiptComputer::CoverageImporter).to receive(:new).and_return(coverage_importer)
    allow(Integrations::ReceiptComputer::PatientNotice).to receive(:new).and_return(notice)
  end

  def mismatch
    Integrations::ReceiptComputer::PatientMismatch.new(patient_fhir_id: "pat-2", record: record, differences: ["生年月日"])
  end

  it "notifies the 医事課 and fails when the patient looks like someone else" do
    error = mismatch
    allow(patient_importer).to receive(:call).and_raise(error)

    expect { handler.call({ "type" => "patient.changed", "patient_number" => "00002" }) }
      .to raise_error(Integrations::ReceiptComputer::PatientMismatch)
    expect(notice).to have_received(:mismatch).with(error)
  end

  it "still raises the mismatch when the notice cannot be written" do
    allow(patient_importer).to receive(:call).and_raise(mismatch)
    allow(notice).to receive(:mismatch).and_raise(Integrations::FhirStore::UpstreamError, "boom")

    expect { handler.call({ "type" => "patient.changed", "patient_number" => "00002" }) }
      .to raise_error(Integrations::ReceiptComputer::PatientMismatch)
  end

  # 既にカルテに居る患者でも、受付を付ける前に本人確認を通す。
  it "imports the patient on every 受付 so a different person is never given the 受付" do
    allow(patient_importer).to receive(:call).and_raise(mismatch)
    reception_importer = instance_double(Integrations::ReceiptComputer::ReceptionImporter, call: nil)
    allow(Integrations::ReceiptComputer::ReceptionImporter).to receive(:new).and_return(reception_importer)
    allow(Integrations::CodeMapper).to receive(:new).and_return(double("mapper"))

    expect do
      handler.call({ "type" => "reception.created", "patient_number" => "00002",
                     "reception" => { "key" => "2026-12-12:00001", "date" => "2026-12-12" } })
    end.to raise_error(Integrations::ReceiptComputer::PatientMismatch)
    expect(adapter).to have_received(:fetch_patient).with("00002")
    expect(reception_importer).not_to have_received(:call)
  end
  # 削除された患者はレセコンから読めず本人確認ができないので、カルテの患者には触らず知らせるだけにする。
  it "leaves the カルテ patient alone and notifies when the レセコン deletes a patient" do
    allow(patient_importer).to receive(:find).with("00022").and_return({ "id" => "pat-22" })

    result = handler.call({ "type" => "patient.deleted", "patient_number" => "00022" })

    expect(notice).to have_received(:deleted).with(patient_fhir_id: "pat-22", patient_number: "00022")
    expect(result).to eq({ patient_fhir_id: "pat-22", noticed: true })
  end

  it "does nothing when no カルテ patient carries the deleted number" do
    allow(patient_importer).to receive(:find).and_return(nil)

    handler.call({ "type" => "patient.deleted", "patient_number" => "00022" })

    expect(notice).not_to have_received(:deleted)
  end
end
