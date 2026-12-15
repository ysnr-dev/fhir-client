require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::AdmissionStates do
  let(:records) { Integrations::ReceiptComputer::Records }
  let(:system) { Integrations::ReceiptComputer::PatientResource::IDENTIFIER_SYSTEM }
  let(:patients) do
    %w[2 3 4 5].to_h do |number|
      ["p#{number}", { "resourceType" => "Patient", "id" => "p#{number}",
                       "identifier" => [{ "system" => system, "value" => number }] }]
    end
  end
  let(:encounters) { patients.keys.map { |id| { "resourceType" => "Encounter", "id" => "e-#{id}" } } }
  let(:store) do
    instance_double(Integrations::FhirStore).tap do |s|
      allow(s).to receive(:search).with("Encounter", hash_including("_include" => "Encounter:subject"), anything)
                                  .and_return(encounters + patients.values)
      allow(s).to receive(:search).with("Patient", anything, anything).and_return([])
    end
  end
  let(:builder) { instance_double(Integrations::ReceiptComputer::AdmissionTimelineBuilder) }
  let(:adapter) do
    double("adapter", system_type: "orca", code_kinds: Integrations::Orca::Adapter::CODE_KINDS).tap do |a|
      allow(a).to receive(:admissions).with(date: "2026-12-14").and_return([
        snapshot("00002", "301"),
        snapshot("00003", "302"),
        snapshot("00004", "301", pending: true),
        snapshot("00009", "303")
      ])
    end
  end

  before do
    allow(Integrations::ReceiptComputer::AdmissionTimelineBuilder).to receive(:new).and_return(builder)
    allow(builder).to receive(:many).and_return(patients.keys.map { |id| admission(id) })
    allow(Integrations::ReceiptComputer::PatientRegistrar).to receive(:provisional?).and_return(false)
    ExternalCodeMapping.create!(system_type: "orca", kind: "ward", local_key: "w1", external_code: "01")
  end

  def admission(patient_id)
    stay = records::Stay.new(ward: records::Place.new(id: "w1", name: "東3階病棟"),
                             room: records::Place.new(id: "r301", name: "301号室"),
                             department_code: "01", department_name: "内科")
    records::AdmissionRecord.new(encounter_id: "e-#{patient_id}", patient_fhir_id: patient_id, status: :admitted,
                                 admitted_on: "2026-12-01", initial: stay, moves: [], physician_ids: [])
  end

  def snapshot(number, room, pending: false)
    records::AdmissionSnapshot.new(
      patient_number: number, admitted_on: "2026-12-01", discharged_on: nil,
      place: records::AdmissionPlace.new(ward_code: "01", room_code: room, department_code: "01"),
      physician_codes: [], coverage_set_key: pending ? "0999" : "0001", coverage_pending: pending
    )
  end

  it "compares each 入院 with the レセコン and lists what only the レセコン has" do
    result = described_class.new(adapter: adapter, store: store).call(date: "2026-12-14")

    expect(result[:states]).to eq([
      { encounter_id: "e-p2", state: "synced" },
      { encounter_id: "e-p3", state: "different" },
      { encounter_id: "e-p4", state: "coverage_pending" },
      { encounter_id: "e-p5", state: "unsent" }
    ])
    expect(result[:record_only]).to eq([{ patient_number: "00009", admitted_on: "2026-12-01",
                                          ward_code: "01", room_code: "303" }])
  end

  it "marks the 仮番号 patients as unregistered" do
    allow(Integrations::ReceiptComputer::PatientRegistrar).to receive(:provisional?) { |patient| patient["id"] == "p5" }

    result = described_class.new(adapter: adapter, store: store).call(date: "2026-12-14")

    expect(result[:states].last).to eq(encounter_id: "e-p5", state: "unregistered")
  end
end
