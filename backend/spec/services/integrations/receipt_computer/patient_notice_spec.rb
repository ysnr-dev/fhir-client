require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::PatientNotice do
  let(:record) do
    Integrations::ReceiptComputer::Records::PatientRecord.new(number: "00002", family: "日医", given: "花子",
                                                              birth_date: "1980-05-05", gender: "female")
  end
  let(:error) do
    Integrations::ReceiptComputer::PatientMismatch.new(patient_fhir_id: "pat-2", record: record,
                                                       differences: %w[生年月日 性別])
  end

  let(:store) do
    Class.new do
      attr_accessor :tasks, :teams
      attr_reader :searches, :created, :updated

      def initialize
        @tasks = []
        @teams = []
        @searches = []
      end

      def search(type, params, **)
        @searches << [type, params]
        type == "Task" ? tasks : teams
      end

      def create(_type, resource) = (@created = resource)

      def put(_type, id, resource) = (@updated = [id, resource])
    end.new
  end

  subject(:notice) { described_class.new(store: store) }

  it "writes a notification for the patient, addressed to the 医事課 team" do
    store.teams = [{ "id" => "team-1", "name" => "医事課" }]

    notice.mismatch(error)

    task = store.created
    expect(task["code"]["coding"].first["code"]).to eq("receipt-patient-mismatch")
    expect(task["for"]).to eq({ "reference" => "Patient/pat-2" })
    expect(task["owner"]).to eq({ "reference" => "CareTeam/team-1", "display" => "医事課" })
    expect(task["input"].map { |i| [i["type"]["text"], i["valueString"]] })
      .to eq([["医事会計の患者", "00002 日医　花子・1980-05-05・女"], %w[違う項目 生年月日・性別]])
    expect(store.searches.first).to eq(["Task", { "code" => "http://fhir-client.local/CodeSystem/task-code|receipt-patient-mismatch",
                                                  "subject" => "Patient/pat-2", "status" => "requested", "_count" => "1" }])
  end

  it "leaves the owner empty when no 医事課 team is registered" do
    notice.mismatch(error)

    expect(store.created).not_to have_key("owner")
  end

  it "re-issues the open notification instead of piling up another" do
    store.tasks = [{ "id" => "task-9", "authoredOn" => "2026-12-01T09:00:00+09:00" }]

    notice.mismatch(error)

    id, task = store.updated
    expect(id).to eq("task-9")
    expect(task["id"]).to eq("task-9")
    expect(task["authoredOn"]).to eq("2026-12-01T09:00:00+09:00")
    expect(store.created).to be_nil
  end
  it "tells the 医事課 that the レセコン deleted a patient, without its details" do
    notice.deleted(patient_fhir_id: "pat-22", patient_number: "00022")

    task = store.created
    expect(task["code"]["coding"].first["code"]).to eq("receipt-patient-deleted")
    expect(task["priority"]).to eq("routine")
    expect(task["for"]).to eq({ "reference" => "Patient/pat-22" })
    expect(task["input"]).to eq([{ "type" => { "text" => "医事会計の患者" }, "valueString" => "00022" }])
    expect(store.searches.first[1]["code"]).to end_with("|receipt-patient-deleted")
  end
end
