class CreateDocumentTemplateUsages < ActiveRecord::Migration[8.0]
  # 文書作成のテンプレート選択に出す「頻用」と「最近」(docs/features/templates.md)。医療従事者 × テンプレートで 1 行。
  # 本人の設定なので上流 FHIR には置かない。外部キーは張らない(他と同じ方針)。
  def change
    create_table :document_template_usages do |t|
      t.string :practitioner_id, null: false          # 上流 Practitioner の id
      t.string :template_code, null: false            # document_templates.code
      t.boolean :favorite, null: false, default: false
      t.datetime :used_at                             # 最後に文書を作った日時
      t.timestamps
    end
    add_index :document_template_usages, %i[practitioner_id template_code], unique: true,
              name: "index_document_template_usages_on_owner_and_template"
  end
end
