class SeedRegimenAdvisoryRules < ActiveRecord::Migration[8.0]
  # レジメンの薬剤で判定する規則の記入例 2 件(抗がん薬の開始前の HBV 検査・免疫チェックポイント阻害薬と甲状腺機能。
  # docs/advisory-design.md §2.9)。無効で入る。検査の結果項目コードは seed の結果項目マスタのもの。
  # 本番は seed が走らないので migration に畳む(db:seed と同じ AdvisoryRulePresets を呼ぶ)。
  # 同じコードの規則があれば上書きしない(何度実行しても同じ)。
  CODES = %w[chemo-hbv-screening ici-thyroid].freeze

  def up
    say_with_time "seed master_advisory_rules (regimen)" do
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
