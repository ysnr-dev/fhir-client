require "rails_helper"

RSpec.describe ReceiptBillingSubmission do
  let(:visit) { { patient_fhir_id: "pat-1", perform_date: "2026-12-01" } }

  def record(fingerprint, inpatient:, department_code:)
    described_class.record!(**visit, department_code: department_code, fingerprint: fingerprint,
                            registration_key: "uid", sent_at: Time.current, inpatient: inpatient)
  end

  it "keeps whether the 控え was sent as 入院" do
    expect(record("a", inpatient: true, department_code: "01").inpatient).to be(true)
    expect(record("a", inpatient: false, department_code: "02").inpatient).to be(false)
  end

  it "rewrites content_changed only on the 控え built the same way (外来 / 入院)" do
    inpatient = record("a", inpatient: true, department_code: "01")
    outpatient = record("a", inpatient: false, department_code: "02")

    described_class.note_fingerprint(**visit, fingerprint: "b", inpatient: true)

    expect(inpatient.reload.content_changed).to be(true)
    expect(outpatient.reload).to have_attributes(content_changed: false, checked_at: nil)
  end
end
