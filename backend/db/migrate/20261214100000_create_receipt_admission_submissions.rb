class CreateReceiptAdmissionSubmissions < ActiveRecord::Migration[8.0]
  # 医事会計へ最後に揃えた入院の経過の控え(docs/receipt-admission-design.md §4-4)。送ったかどうかの判断には使わず、
  # 「どの移動まで送ったか」の手がかりと、入院日が変わったことの検知にだけ使う。
  def change
    create_table :receipt_admission_submissions do |t|
      t.string :encounter_id, null: false
      t.string :patient_fhir_id, null: false
      t.date :admitted_on, null: false         # 送った入院日(レセコン側の鍵の片方)
      t.jsonb :timeline, null: false, default: {} # 送った居場所の列(レセコンのコード)と退院日
      t.datetime :synced_at, null: false
      t.timestamps
    end
    add_index :receipt_admission_submissions, :encounter_id, unique: true
  end
end
