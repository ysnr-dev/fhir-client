class CreateMasterDrugGroups < ActiveRecord::Migration[8.0]
  # 薬剤群マスタ(docs/drug-group-design.md)。複数の成分に名前を付け、警告の規則・マルチチャート・
  # 薬剤チェック・データ抽出から同じ名前で参照する。医薬品マスタとは FK で結ばない(取込で id が変わる)。
  def change
    create_table :master_drug_groups do |t|
      t.string :code, null: false                 # 式やチャート定義が持つコード(英小文字・数字・ハイフン)
      t.string :name, null: false
      t.jsonb :members, null: false, default: []  # 群に入れる薬([{ code, name }]。成分・ATC 分類・YJ コードの先頭)
      t.jsonb :excludes, null: false, default: [] # members に当たった薬のうち外すもの(同じ形)
      t.text :note
      t.integer :display_order
      t.timestamps
    end
    add_index :master_drug_groups, :code, unique: true
  end
end
