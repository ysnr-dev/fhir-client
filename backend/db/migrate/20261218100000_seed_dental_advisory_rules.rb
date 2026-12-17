class SeedDentalAdvisoryRules < ActiveRecord::Migration[8.0]
  # 歯科の処置前の確認の規則 3 件(抗血栓薬の内服・骨吸収抑制薬の投与歴・骨吸収抑制薬の開始前の歯科受診。
  # docs/drug-group-design.md §9.1)。薬剤群(SeedDrugGroups の見本)で書いた式で、無効で入る。
  # 本番は seed が走らないので migration に畳む(db:seed と同じ AdvisoryRulePresets を呼ぶ)。
  # 同じコードの規則があれば上書きしない(何度実行しても同じ)。
  CODES = %w[antithrombotic-active antiresorptive-history antiresorptive-start].freeze

  def up
    say_with_time "seed master_advisory_rules (dental)" do
      Master::AdvisoryRule.reset_column_information
      result = AdvisoryRulePresets.load!(Rails.root.join("db/seed_data/advisory_rules.csv"), only: CODES)
      say "created #{result.created}, kept #{result.kept}", true
      result.created
    end
  end

  def down
    # 施設で直した規則を消さない。
  end
end
