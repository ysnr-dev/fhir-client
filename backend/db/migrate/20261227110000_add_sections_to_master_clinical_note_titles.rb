class AddSectionsToMasterClinicalNoteTitles < ActiveRecord::Migration[8.0]
  # タイトルごとのセクションの並び([{ code, title, initial_text }])。空なら記載形式の既定。
  def change
    add_column :master_clinical_note_titles, :sections, :jsonb, null: false, default: []
  end
end
