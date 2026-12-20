class AddAllergyToMasterDrugGroups < ActiveRecord::Migration[8.0]
  # 薬剤群をアレルギーの系統として使うための列(docs/allergy-class-design.md §4)。
  def change
    add_column :master_drug_groups, :allergy_check, :string, null: false, default: "none"
    add_column :master_drug_groups, :allergy_cross_groups, :jsonb, null: false, default: []
  end
end
