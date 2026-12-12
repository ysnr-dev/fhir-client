require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::PatientImporter do
  let(:system) { Integrations::ReceiptComputer::PatientResource::IDENTIFIER_SYSTEM }

  let(:store) do
    Class.new do
      attr_accessor :patients
      attr_reader :searches

      def initialize
        @patients = []
        @searches = []
      end

      def search(type, params, **)
        @searches << [type, params]
        patients
      end

      def conditional_put(_type, resource, _criteria)
        @written = resource
        resource.merge("id" => "written")
      end

      attr_reader :written
    end.new
  end

  subject(:importer) { described_class.new(store: store) }

  def patient(number)
    { "resourceType" => "Patient", "id" => "pat-#{number}", "identifier" => [{ "system" => system, "value" => number }] }
  end

  it "looks up the 桁揃え違い candidates in one search" do
    importer.find("00002")

    expect(store.searches).to eq([["Patient", { "identifier" => "#{system}|00002,#{system}|2", "_count" => "10" }]])
  end

  it "prefers the patient carrying the レセコン's own number when both forms exist" do
    store.patients = [patient("2"), patient("00002")]

    expect(importer.find("00002")["id"]).to eq("pat-00002")
  end

  it "falls back to the number without leading zeros" do
    store.patients = [patient("2")]

    expect(importer.find("00002")["id"]).to eq("pat-2")
  end

  it "returns nil when no candidate matches" do
    expect(importer.find("00002")).to be_nil
  end
  describe "#call" do
    def record(**overrides)
      Integrations::ReceiptComputer::Records::PatientRecord.new(
        { number: "00002", family: "テスト", given: "太郎", family_kana: "テスト", given_kana: "タロウ",
          birth_date: "1990-01-01", gender: "male" }.merge(overrides)
      )
    end

    before do
      store.patients = [patient("2").merge("birthDate" => "1990-01-01", "gender" => "male")]
    end

    it "merges into the patient found by number when it is the same person" do
      importer.call(record)

      expect(store.written["id"]).to eq("pat-2")
    end

    it "refuses to overwrite a different person carrying the same number" do
      expect { importer.call(record(birth_date: "1980-05-05")) }
        .to raise_error(Integrations::ReceiptComputer::PatientMismatch) { |error|
          expect(error.patient_fhir_id).to eq("pat-2")
          expect(error.differences).to eq(["生年月日"])
          expect(error.message).to include("00002", "生年月日")
        }
      expect(store.written).to be_nil
    end
  end
end
