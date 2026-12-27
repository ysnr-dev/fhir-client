class AddSectionsToMasterClinicalNoteTitles < ActiveRecord::Migration[8.0]
  # タイトルごとの見出しの並びと初期文([{ code, title, initial_text }])。空なら記載形式の既定のセクション。
  def change
    add_column :master_clinical_note_titles, :sections, :jsonb, null: false, default: []
  end
end
