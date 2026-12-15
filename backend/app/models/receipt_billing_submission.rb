# 医事会計へ最後に送った内容の控え。1 行 = 患者 + 診療日 + 診療科で、送り直すたびに上書きする。
# inpatient は入院中の診療行為として送った控え(送信内容の組み立てが外来と違う)。
#
# 送ったかどうかはレセコンに訊く。この控えは、レセコンが送信済みと答え、登録キーが一致したときにだけ
# 指紋を比べるための補助で、消えても食い違っても「判定できない」になるだけ(docs/receipt-billing-design.md §4-2)。
class ReceiptBillingSubmission < ApplicationRecord
  validates :patient_fhir_id, :perform_date, :fingerprint, :registration_key, :sent_at, presence: true

  def self.for_visit(patient_fhir_id:, perform_date:, department_code:)
    find_by(patient_fhir_id: patient_fhir_id, perform_date: perform_date, department_code: department_code.to_s)
  end

  # sent_at は送信内容を組み始めた時刻。組んでいる間の更新も「送信後」に数える。
  def self.record!(patient_fhir_id:, perform_date:, department_code:, fingerprint:, registration_key:, sent_at:,
                   inpatient: false)
    row = find_or_initialize_by(patient_fhir_id: patient_fhir_id, perform_date: perform_date,
                                department_code: department_code.to_s)
    row.update!(fingerprint: fingerprint, registration_key: registration_key, sent_at: sent_at,
                inpatient: inpatient, checked_at: nil, content_changed: false)
    row
  end

  # 今の送信内容の指紋を作ったついでに、一覧の判定(content_changed)を書き直す。一覧は最終更新で
  # 絞るので物理削除を拾えないが、送信モーダルを開けばここで正しい値に戻る。
  # 指紋は外来と入院で組み立てが違うので、同じ組み立ての控えだけを書き直す。
  def self.note_fingerprint(patient_fhir_id:, perform_date:, fingerprint:, inpatient: false)
    where(patient_fhir_id: patient_fhir_id, perform_date: perform_date, inpatient: inpatient).find_each do |row|
      row.update!(content_changed: row.fingerprint != fingerprint, checked_at: Time.current)
    end
  end

  def self.forget(patient_fhir_id:, perform_date:, department_code:)
    where(patient_fhir_id: patient_fhir_id, perform_date: perform_date, department_code: department_code.to_s)
      .delete_all
  end
end
