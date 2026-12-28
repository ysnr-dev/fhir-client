require "csv"

class CreateMasterPathwayVarianceReasons < ActiveRecord::Migration[8.0]
  # クリニカルパスのバリアンスの理由のマスタ(docs/clinical-pathway-design.md §7.20)。
  # 本番は seed を流せないので、初期値(db/seed_data/pathway_variance_reasons.csv)もここで入れる。
  def up
    create_table :master_pathway_variance_reasons do |t|
      t.string :code, null: false
      t.string :name, null: false
      t.string :category, null: false
      t.boolean :enabled, null: false, default: true
      t.integer :display_order
      t.timestamps
    end
    add_index :master_pathway_variance_reasons, :code, unique: true

    now = Time.current
    rows = CSV.foreach(Rails.root.join("db/seed_data/pathway_variance_reasons.csv"), headers: true).map do |row|
      {
        code: row["code"],
        name: row["name"],
        category: row["category"],
        display_order: row["display_order"].to_i,
        enabled: true,
        created_at: now,
        updated_at: now
      }
    end
    Class.new(ActiveRecord::Base) { self.table_name = "master_pathway_variance_reasons" }.insert_all(rows)
  end

  def down
    drop_table :master_pathway_variance_reasons
  end
end
