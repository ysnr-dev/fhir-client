class SeedAllergyDrugGroups < ActiveRecord::Migration[8.0]
  # アレルギーの系統に使う群の見本を足し、入っている見本の群にアレルギーの設定の初期値を入れる
  # (docs/allergy-class-design.md §4)。本番は起動時の db:prepare で seed が走らないので migration に畳む。
  def up
    say_with_time "seed allergy settings of master_drug_groups" do
      Master::DrugGroup.reset_column_information
      path = Rails.root.join("db/seed_data/drug_groups.json")
      result = DrugGroupPresets.load!(path)
      configured = DrugGroupPresets.apply_allergy_defaults!(path)
      say "created #{result.created}, kept #{result.kept}, configured #{configured}", true
      result.created + configured
    end
  end

  def down
    # 施設で直した群・使い始めた群を消さない。
  end
end
