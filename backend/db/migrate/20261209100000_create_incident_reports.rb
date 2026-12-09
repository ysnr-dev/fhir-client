class CreateIncidentReports < ActiveRecord::Migration[8.0]
  # インシデント報告(docs/incident-report-design.md)。診療録の外に置く医療安全の記録で、患者のいない
  # 報告(設備・物品)もあるので上流 FHIR には置かず backend に持つ。患者・部署・報告者は上流の id と
  # 表示名を焼き付ける(患者の氏名は持たず、画面が Patient を id で引く)。
  def change
    create_table :incident_reports do |t|
      t.date :occurred_on, null: false                 # 発生日
      t.string :occurred_time                          # 発生時刻(HH:MM)
      t.string :category, null: false                  # 事例の概要(薬剤・輸血・治療処置…)
      t.string :subcategory                            # 概要の中の内容(転倒・転落など)
      t.string :level, null: false                     # 影響度レベル(0・1・2・3a・3b・4a・4b・5)
      t.string :potential_severity                     # レベル 0 のとき、実施されていた場合の影響
      t.string :patient_id                             # 上流 Patient.id(患者のいない報告は NULL)
      t.string :unit_ref                               # 発生部署(Location/xx か Organization/xx)
      t.string :unit_name
      t.string :place                                  # 発生場所
      t.text :summary, null: false                     # 事例の内容
      t.text :response, null: false, default: ""       # 行った対応
      t.text :background, null: false, default: ""     # 背景・要因
      t.jsonb :factors, null: false, default: []       # 発生要因(コードの並び)
      t.text :prevention, null: false, default: ""     # 改善策
      t.string :reporter_id                            # 報告した Practitioner.id
      t.string :reporter_name
      t.string :reporter_occupation                    # 報告者の職種
      t.string :status, null: false, default: "submitted"
      t.text :review_note, null: false, default: ""    # 医療安全管理者の所見
      t.string :reviewed_by_id
      t.string :reviewed_by_name
      t.datetime :reviewed_at
      t.string :external_report, null: false, default: "none" # 医療事故情報の報告(none / target / reported)
      t.date :external_reported_on
      t.timestamps
    end
    add_index :incident_reports, :occurred_on
    add_index :incident_reports, :reporter_id
    add_index :incident_reports, :patient_id
  end
end
