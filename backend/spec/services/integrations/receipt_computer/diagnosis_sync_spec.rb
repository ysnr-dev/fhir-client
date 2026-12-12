require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::DiagnosisSync do
  let(:store) do
    instance_double(Integrations::FhirStore).tap do |s|
      allow(s).to receive(:read).with("Patient", "p1")
                                .and_return({ "identifier" => [{ "system" => "urn:oid:1.2.392.100495.20.3.51.11234567890", "value" => "2" }] })
    end
  end
  let(:collector) { instance_double(Integrations::ReceiptComputer::DiagnosisCollector) }
  let(:log) { instance_double(Integrations::EventLog, write: nil) }
  let(:records) { [] }
  let(:adapter) do
    double("adapter").tap do |a|
      allow(a).to receive(:recorded_diagnoses).and_return([records, false])
      allow(a).to receive(:diagnosis_key) { |d| d.codes.any? ? "#{d.codes.join(',')}@#{d.start_date}" : nil }
      allow(a).to receive(:write_diagnoses).and_return(Integrations::ReceiptComputer::Records::Result.new(outcome: :succeeded, code: "000"))
    end
  end

  subject(:sync) { described_class.new(adapter: adapter, store: store, log: log) }

  before do
    allow(Integrations::ReceiptComputer::DiagnosisCollector).to receive(:new).and_return(collector)
    allow(Integrations::ReceiptComputer::PatientResource).to receive(:number_of).and_return("2")
  end

  def diagnosis(code, start: "2026-12-01", finish: nil, outcome: nil, main: false)
    Integrations::ReceiptComputer::Records::Diagnosis.new(name: "病名#{code}", codes: code ? [code] : [], modifier_codes: {},
                           start_date: start, end_date: finish, outcome: outcome, main: main)
  end

  def record(code, start: "2026-12-01", finish: nil, outcome: nil, main: false)
    Integrations::ReceiptComputer::Records::RecordedDiagnosis.new(key: "#{code}@#{start}", name: "記録#{code}", start_date: start, end_date: finish,
                                   outcome: outcome, main: main, source: {})
  end

  def preview_rows = sync.preview(patient_fhir_id: "p1")[:diagnoses]

  context "with 病名 on both sides" do
    let(:records) do
      [record("1"), record("2"), record("3", outcome: :dead, finish: "2026-12-05"), record("9")]
    end

    before do
      allow(collector).to receive(:all).and_return([
        diagnosis("1"),
        diagnosis("2", main: true),
        diagnosis("3", outcome: :inactive, finish: "2026-12-05"),
        diagnosis("4"),
        diagnosis("5", finish: "2026-11-01", outcome: :resolved),
        diagnosis(nil),
        diagnosis(nil, finish: "2026-11-01", outcome: :resolved)
      ])
    end

    it "sorts each 病名 into new / changed / same / ended / unsendable" do
      # 3 は死亡で記録されているが、死亡はカルテに無い転帰なので、閉じていれば同じと見る。
      # コードの無い病名は、終了済みなら送らないだけで「送れない」とは言わない。
      expect(preview_rows.map { |d| d[:state] }).to eq(%w[same changed same new ended unsendable ended])
      expect(preview_rows[1][:changes]).to eq(%w[主病名])
    end

    it "lists 病名 only the レセコン has, so the user can choose to delete them" do
      expect(sync.preview(patient_fhir_id: "p1")[:record_only].map { |r| r[:name] }).to eq(%w[記録9])
    end

    it "writes new and changed 病名, deletes only the chosen ones, and reports the ones without a code" do
      result = sync.call(patient_fhir_id: "p1", coverage_set_key: "0001", delete_keys: ["9@2026-12-01"])

      expect(adapter).to have_received(:write_diagnoses) do |args|
        expect(args[:updates].map { |d, r| [d.name, r&.name] }).to eq([%w[病名2 記録2], ["病名4", nil]])
        expect(args[:deletions].map(&:name)).to eq(%w[記録9])
        expect(args[:coverage_set_key]).to eq("0001")
      end
      expect(result.outcome).to eq(:warning)
      expect(result.skipped.map { |s| s[:name] }).to eq(%w[病名])
    end

    it "deletes nothing unless asked" do
      sync.call(patient_fhir_id: "p1", coverage_set_key: "0001")

      expect(adapter).to have_received(:write_diagnoses).with(hash_including(deletions: []))
    end
  end

  it "says there is nothing to send when everything matches" do
    allow(collector).to receive(:all).and_return([])
    allow(adapter).to receive(:write_diagnoses).and_return(nil)

    expect(sync.call(patient_fhir_id: "p1").code).to eq("no_changes")
  end
end
