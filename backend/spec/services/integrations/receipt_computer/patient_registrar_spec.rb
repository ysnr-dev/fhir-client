require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::PatientRegistrar do
  let(:system) { Integrations::ReceiptComputer::PatientResource::IDENTIFIER_SYSTEM }
  let(:provisional_system) { described_class::PROVISIONAL_IDENTIFIER_SYSTEM }
  let(:kana_url) { Integrations::ReceiptComputer::PatientResource::KANA_REPRESENTATION_URL }

  # 患者を id で持ち、番号の identifier 検索に答えるだけの上流。
  let(:store) do
    Class.new do
      attr_reader :patients, :writes

      def initialize
        @patients = {}
        @writes = []
      end

      def search(_type, params, **)
        wanted = params["identifier"].to_s.split(",")
        patients.values.select do |p|
          Array(p["identifier"]).any? { |i| wanted.include?("#{i['system']}|#{i['value']}") }
        end
      end

      def read(_type, id) = patients.fetch(id)

      def create(_type, resource)
        id = "new-#{patients.size + 1}"
        @writes << [:create, resource]
        patients[id] = resource.merge("id" => id)
      end

      def put(_type, id, resource)
        @writes << [:put, resource]
        patients[id] = resource.merge("id" => id)
      end
    end.new
  end

  let(:adapter) do
    double("adapter", find_patients: [], register_patient: receipt_record("00031"))
  end
  let(:log) { double("log", write: nil) }

  subject(:registrar) { described_class.new(adapter: adapter, store: store, log: log) }

  def receipt_record(number, **overrides)
    Integrations::ReceiptComputer::Records::PatientRecord.new(
      { number: number, family: "採番", given: "検証", family_kana: "サイバン", given_kana: "ケンショウ",
        birth_date: "1975-06-06", gender: "female" }.merge(overrides)
    )
  end

  def form_patient(identifier: nil)
    {
      "resourceType" => "Patient",
      "identifier" => identifier,
      "name" => [
        { "family" => "採番", "given" => ["検証"], "extension" => [{ "url" => kana_url, "valueCode" => "IDE" }] },
        { "family" => "サイバン", "given" => ["ケンショウ"], "extension" => [{ "url" => kana_url, "valueCode" => "SYL" }] }
      ],
      "birthDate" => "1975-06-06", "gender" => "female",
      "telecom" => [{ "system" => "email", "value" => "a@example.jp" }]
    }.compact
  end

  def provisional_patient(id = "pat-k1")
    store.patients[id] = form_patient(identifier: [{ "system" => system, "value" => "K1" },
                                                   { "system" => provisional_system, "value" => "K1" }]).merge("id" => id)
  end

  describe "#create" do
    it "creates the カルテ patient with the number the レセコン issued, keeping the form's values" do
      patient = registrar.create(form_patient)

      expect(patient["identifier"]).to eq([{ "system" => system, "value" => "00031" }])
      expect(patient["telecom"]).to eq([{ "system" => "email", "value" => "a@example.jp" }])
      expect(adapter).to have_received(:register_patient)
    end

    it "returns the candidates instead of registering when the レセコン already has the same person" do
      allow(adapter).to receive(:find_patients).and_return([receipt_record("00022")])

      expect { registrar.create(form_patient) }
        .to raise_error(Integrations::ReceiptComputer::DuplicatePatients) { |e| expect(e.candidates.map(&:number)).to eq(["00022"]) }
      expect(adapter).not_to have_received(:register_patient)
    end

    it "registers a different person with the same name when forced" do
      allow(adapter).to receive(:find_patients).and_return([receipt_record("00022")])

      expect(registrar.create(form_patient, force: true)["identifier"].first["value"]).to eq("00031")
      expect(adapter).not_to have_received(:find_patients)
    end

    # 番号の衝突でカルテの別の患者を上書きしない。
    it "does not write when another カルテ patient already holds the issued number" do
      store.patients["other"] = { "id" => "other", "identifier" => [{ "system" => system, "value" => "31" }] }

      expect { registrar.create(form_patient) }.to raise_error(Integrations::ReceiptComputer::NumberTaken)
      expect(store.writes).to be_empty
    end
  end

  describe "#register" do
    it "registers a 仮番号 patient and switches it to the レセコン number, keeping the 仮番号 to search by" do
      provisional_patient

      patient = registrar.register("pat-k1")

      expect(patient["identifier"]).to eq([{ "system" => system, "value" => "00031" },
                                           { "system" => provisional_system, "value" => "K1" }])
      expect(described_class.provisional?(patient)).to be(false)
    end

    it "refuses a patient that is already in the レセコン" do
      store.patients["pat-2"] = form_patient(identifier: [{ "system" => system, "value" => "00002" }]).merge("id" => "pat-2")

      expect { registrar.register("pat-2") }.to raise_error(Integrations::ReceiptComputer::Rejected)
    end

    it "refuses a 身元不明 patient" do
      provisional_patient["meta"] = { "tag" => [{ "system" => described_class::PATIENT_TAG_SYSTEM, "code" => "unidentified" }] }

      expect { registrar.register("pat-k1") }.to raise_error(Integrations::ReceiptComputer::Rejected, /身元不明/)
    end
  end

  describe "#adopt" do
    let(:handler) { instance_double(Integrations::ReceiptComputer::EventHandler) }

    before do
      allow(Integrations::ReceiptComputer::EventHandler).to receive(:new).and_return(handler)
      allow(handler).to receive(:import_patient) { |number|
        found = store.search("Patient", { "identifier" => "#{system}|#{number}" }).first
        { patient_fhir_id: found&.dig("id") || "imported" }
      }
      store.patients["imported"] = { "id" => "imported" }
    end

    it "imports the chosen レセコン patient" do
      expect(registrar.adopt("00022")["id"]).to eq("imported")
      expect(handler).to have_received(:import_patient).with("00022")
    end

    it "switches a 仮番号 patient to the chosen number before importing" do
      provisional_patient
      allow(adapter).to receive(:fetch_patient).and_return(
        Integrations::ReceiptComputer::Records::PatientSnapshot.new(patient: receipt_record("00022"))
      )

      patient = registrar.adopt("00022", patient_fhir_id: "pat-k1")

      expect(patient["id"]).to eq("pat-k1")
      expect(patient["identifier"].first).to eq({ "system" => system, "value" => "00022" })
    end

    it "refuses to switch a 仮番号 patient to someone else's number" do
      provisional_patient
      allow(adapter).to receive(:fetch_patient).and_return(
        Integrations::ReceiptComputer::Records::PatientSnapshot.new(patient: receipt_record("00022", birth_date: "1980-01-01"))
      )

      expect { registrar.adopt("00022", patient_fhir_id: "pat-k1") }
        .to raise_error(Integrations::ReceiptComputer::PatientMismatch)
      expect(store.writes).to be_empty
    end
  end
end
