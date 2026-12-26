class AddInfusionLimitsToMasterDrugDoseRules < ActiveRecord::Migration[8.0]
  def change
    # 注射の投与速度の上限(dose_unit / 時)。per_kg なら体重 1 kg あたり。
    add_column :master_drug_dose_rules, :max_rate, :decimal, precision: 12, scale: 4
    # 注射の濃度の上限(dose_unit / concentration_per)。
    add_column :master_drug_dose_rules, :max_concentration, :decimal, precision: 12, scale: 4
    # 濃度の分母(L か mL)。
    add_column :master_drug_dose_rules, :concentration_per, :string
  end
end
