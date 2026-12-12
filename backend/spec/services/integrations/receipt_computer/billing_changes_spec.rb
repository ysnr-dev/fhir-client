require "rails_helper"
require "support/billing_fhir_fixtures"

RSpec.describe Integrations::ReceiptComputer::BillingChanges do
  include BillingFhirFixtures

  let(:date) { "2026-09-20" }
  let(:store) { BillingFhirFixtures::FakeStore.new.add({ "resourceType" => "Patient", "id" => "pat-1" }) }
  let(:sent_at) { Time.zone.parse("2026-09-20T12:00:00+09:00") }

  subject(:changes) { described_class.new(store: store).call(perform_date: date) }

  before do
    Master::TreatmentItem.create!(item_code: "T1", name: "創傷処置", receipt_code: "140000110")
    medical_procedure!("140000110", name: "創傷処置", chapter: "J", section: "000")
    store.add(order_header(order_type: "treatment"),
              procedure_hub(order_type: "treatment", code: "140000110", name: "創傷処置"))
  end

  def current_fingerprint
    built = Integrations::ReceiptComputer::BillingClaimBuilder.new(store: store)
                                                              .call(patient_fhir_id: "pat-1", perform_date: date)
    diagnoses = Integrations::ReceiptComputer::DiagnosisCollector.new(store: store)
                                                                 .call(patient_fhir_id: "pat-1", perform_date: date)
    Integrations::ReceiptComputer::ClaimFingerprint.of(items: built.items, diagnoses: diagnoses)
  end

  def submission(fingerprint)
    ReceiptBillingSubmission.create!(patient_fhir_id: "pat-1", perform_date: date, department_code: "01",
                                     fingerprint: fingerprint, registration_key: "uid-1", sent_at: sent_at)
  end

  def touch(time)
    store.read("Procedure", "proc-1")["meta"] = { "lastUpdated" => time }
  end

  it "is empty when nothing was sent that day" do
    expect(changes).to eq([])
  end

  it "rebuilds the fingerprint of a 受診 updated after sending and tells it changed" do
    row = submission("old")
    touch("2026-09-20T13:00:00+09:00")

    expect(changes).to eq([{ patient_id: "pat-1", department_code: "01", changed: true }])
    expect(row.reload.checked_at).to be_present
  end

  it "tells unchanged when the update after sending did not change what is sent" do
    submission(current_fingerprint)
    touch("2026-09-20T13:00:00+09:00")

    expect(changes.first[:changed]).to be(false)
  end

  it "does not rebuild a 受診 whose records were last updated before sending" do
    row = submission("old")
    touch("2026-09-20T11:00:00+09:00")

    expect(changes.first[:changed]).to be(false)
    expect(row.reload.checked_at).to be_nil
  end

  it "asks the 上流 once per watched type for every sent patient, with the 最終更新 after the earliest send" do
    submission("old")

    changes

    searches = store.searches.select { |_, params| params.key?("_lastUpdated") }
    expect(searches.map(&:first)).to match_array(described_class::WATCHED.keys)
    expect(searches.map { |_, params| params["subject"] }.uniq).to eq(["Patient/pat-1"])
    expect(searches.first.last["_lastUpdated"]).to eq("gt2026-09-20T12:00:00.000+09:00")
  end
end
