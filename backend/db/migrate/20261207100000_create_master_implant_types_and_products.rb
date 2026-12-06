class CreateMasterImplantTypesAndProducts < ActiveRecord::Migration[8.0]
  # 植込み機器の種別マスタと院内の製品台帳(docs/implant-device-design.md §1.3・§3)。
  def change
    create_table :master_implant_types do |t|
      t.string :code, null: false
      t.string :name, null: false
      t.string :kind, null: false
      t.string :default_mri_safety
      t.boolean :enabled, null: false, default: true
      t.integer :display_order
      t.timestamps
    end
    add_index :master_implant_types, :code, unique: true

    create_table :master_implant_products do |t|
      t.string :gtin, null: false
      t.string :name, null: false
      t.string :manufacturer
      t.string :model_number
      t.string :implant_type_code
      t.string :mri_safety
      t.string :mri_condition
      t.string :material_code
      t.timestamps
    end
    add_index :master_implant_products, :gtin, unique: true
  end
end
