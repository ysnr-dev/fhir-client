# 医事会計へ最後に揃えた入院の経過の控え。1 行 = 入院(Encounter)。
#
# 送ったかどうかはレセコンに訊く。この控えは「どの移動まで送ったか」の手がかりと、入院日が変わったことの
# 検知にだけ使い、消えても食い違っても「判定できない」になるだけ(docs/receipt-admission-design.md §4-4)。
#
# 日ごとの外泊と食事はレセコンから読めないので、送った姿をここに控えて、変わった日だけを送る。
# 消えたら全部の日を送り直すだけで、結果は変わらない(§6)。
class ReceiptAdmissionSubmission < ApplicationRecord
  validates :encounter_id, :patient_fhir_id, :admitted_on, :synced_at, presence: true

  def self.record!(encounter_id:, patient_fhir_id:, admitted_on:, places:, discharged_on:, days: {})
    row = find_or_initialize_by(encounter_id: encounter_id)
    row.update!(patient_fhir_id: patient_fhir_id, admitted_on: admitted_on,
                timeline: { "places" => places, "discharged_on" => discharged_on, "days" => days },
                synced_at: Time.current)
    row
  end

  def self.forget(encounter_id:) = where(encounter_id: encounter_id).delete_all

  # 送った居場所の列。先頭が入院した時点、あとは移動(古い順)。
  def places = Array(timeline["places"])

  # 送った日ごとの姿。{ 日付 => { "away" => 外泊か, "meals" => [朝, 昼, 夕] } }
  def days = timeline["days"] || {}
end
