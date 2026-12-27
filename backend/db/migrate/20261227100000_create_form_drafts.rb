class CreateFormDrafts < ActiveRecord::Migration[8.0]
  # 入力途中のフォームの控え(docs/features/karte.md「入力途中の内容の保護」)。利用者 × フォーム × 患者 × 対象につき 1 つ。
  # 保存(上流への登録)までの間だけ置くもので、期限(expires_at)を過ぎたら消す。外部キーは張らない(他と同じ方針)。
  def change
    create_table :form_drafts do |t|
      t.string :practitioner_id, null: false            # 上流 Practitioner の id
      t.string :form, null: false                       # フォームの種類(clinical-note など)
      t.string :patient_id, null: false                 # 上流 Patient の id
      t.string :target_id, null: false, default: ""     # 編集対象の id。新規は空
      t.string :target_version, null: false, default: "" # 編集を始めたときの版(ETag)。新規は空
      t.text :payload, null: false                      # フォームの内容(JSON を暗号化したもの)
      t.datetime :expires_at, null: false
      t.timestamps
    end
    add_index :form_drafts, %i[practitioner_id form patient_id target_id], unique: true, name: "index_form_drafts_on_owner_and_target"
    add_index :form_drafts, :expires_at
  end
end
