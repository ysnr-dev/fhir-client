class SeedDrugGroups < ActiveRecord::Migration[8.0]
  # 薬剤群の見本(抗血栓薬・骨吸収抑制薬・NSAIDs・セフェム系)の初期投入。本番は起動時の db:prepare で
  # seed が走らず、Shell も無いので migration に畳む(db:seed と同じ DrugGroupPresets を呼ぶ)。
  # 同じコードの群があれば上書きしない(何度実行しても同じ)。
  def up
    say_with_time "seed master_drug_groups" do
      Master::DrugGroup.reset_column_information
      result = DrugGroupPresets.load!(Rails.root.join("db/seed_data/drug_groups.json"))
      say "created #{result.created}, kept #{result.kept}", true
      result.created
    end
  end

  def down
    # 施設で直した群を消さない。テーブルごと消すのは create migration の down。
  end
end
