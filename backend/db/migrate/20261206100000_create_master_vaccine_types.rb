class CreateMasterVaccineTypes < ActiveRecord::Migration[8.0]
  # 予防接種のワクチン種類と、種類ごとの採用製品(docs/immunization-design.md §3)。
  def change
    create_table :master_vaccine_types do |t|
      t.string :code, null: false
      t.string :name, null: false
      t.string :program
      t.string :route
      t.decimal :dose_ml, precision: 5, scale: 2
      t.integer :doses
      t.boolean :seasonal, null: false, default: false
      t.boolean :enabled, null: false, default: true
      t.integer :display_order
      t.timestamps
    end
    add_index :master_vaccine_types, :code, unique: true

    create_table :master_vaccine_products do |t|
      t.references :vaccine_type, null: false, foreign_key: { to_table: :master_vaccine_types }
      t.string :hot_code, null: false
      t.string :name, null: false
      t.string :manufacturer
      t.boolean :enabled, null: false, default: true
      t.integer :display_order
      t.timestamps
    end
    add_index :master_vaccine_products, %i[vaccine_type_id hot_code name], unique: true,
              name: "index_master_vaccine_products_unique"
  end
end
