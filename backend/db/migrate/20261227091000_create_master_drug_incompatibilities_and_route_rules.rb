class CreateMasterDrugIncompatibilitiesAndRouteRules < ActiveRecord::Migration[8.0]
  def change
    # 配合変化。注射の同じ RP(同じボトル・シリンジ)に混ぜられない・注意する組み合わせ。
    create_table :master_drug_incompatibilities do |t|
      t.string :code_a, null: false
      t.string :name_a, null: false
      t.string :code_b, null: false
      t.string :name_b, null: false
      t.string :severity, null: false
      t.text :note
      t.timestamps
      t.index %i[code_a code_b], unique: true
      t.index :code_b
    end

    # 投与経路。注射で投与できない・注意する経路。
    create_table :master_drug_route_rules do |t|
      t.string :code, null: false
      t.string :name, null: false
      t.string :routes, array: true, null: false, default: []
      t.string :severity, null: false
      t.text :note
      t.timestamps
      t.index %i[code severity], unique: true
    end
  end
end
