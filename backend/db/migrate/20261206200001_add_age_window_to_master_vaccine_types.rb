class AddAgeWindowToMasterVaccineTypes < ActiveRecord::Migration[8.0]
  # 接種スケジュール表(月齢 × 種類)に標準の接種時期として塗る月齢の範囲(docs/immunization-design.md §5.6)。
  def change
    add_column :master_vaccine_types, :age_from_months, :integer
    add_column :master_vaccine_types, :age_to_months, :integer
  end
end
