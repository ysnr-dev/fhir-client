class CreateMasterPopulateVariables < ActiveRecord::Migration[8.0]
  # 施設が定義する初期値式の変数(docs/features/templates.md「施設の変数」)。
  def change
    create_table :master_populate_variables do |t|
      t.string :code, null: false
      t.string :name, null: false
      t.boolean :enabled, null: false, default: true
      t.integer :display_order
      t.string :kind, null: false
      t.string :questionnaire_url
      t.string :link_id
      t.string :scope
      t.string :attr
      t.text :expression
      t.text :description
      t.timestamps
    end
    add_index :master_populate_variables, :code, unique: true
  end
end
