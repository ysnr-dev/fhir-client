class SeedMoreDrugGroups < ActiveRecord::Migration[8.0]
  # 薬剤群の見本(docs/drug-group-design.md §2)を本番にも入れる。本番は起動時の db:prepare で seed が走らず、
  # Shell も無いので migration に畳む(db:seed と同じ DrugGroupPresets を呼ぶ)。
  # 同じコードの群があれば上書きしないので、入っている見本はそのまま残り、無い群だけが入る。
  def up
    say_with_time "seed master_drug_groups" do
      Master::DrugGroup.reset_column_information
      result = DrugGroupPresets.load!(Rails.root.join("db/seed_data/drug_groups.json"))
      say "created #{result.created}, kept #{result.kept}", true
      result.created
    end
  end

  def down
    # 施設で直した群・使い始めた群を消さない。
  end
end
