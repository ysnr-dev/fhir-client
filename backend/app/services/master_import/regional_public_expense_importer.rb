module MasterImport
  # 地単公費マスタ(m_regional_publicly_funded_all_*.csv、UTF-8(BOM 付き)、ヘッダなし、94 列)。
  # 列の並びは「地単公費マスタ 項目定義」の項番(新)の順。枝番のある項番(22・23・55・56)は
  # 枝番ごとに 1 列で、参考情報(項番 79)は配布ファイルに無い。
  class RegionalPublicExpenseImporter < CsvImporter
    prepend PublicExpenseCsv

    self.model = Master::RegionalPublicExpense
    self.encoding = :utf8
    self.columns = %i[
      name short_name prefecture_code city_code category1 category2 category3
      payer_number subdivision_code valid_from valid_to
      age_from_basis age_from age_until_basis age_until
      inpatient outpatient social_insurance national_insurance late_elderly
      single_parent_target income_segment income_segment_name
      high_cost_long_term severe_patient severe_continuous ventilator
      schooling multi_child multi_child_count multi_child_order
      scope_combination scope_and_items scope_or_items
      subsidy_method condition_kind first_visit_only first_admission_only
      continuous_admission admission_month_from admission_month_to
      visit_count_from visit_count_to accumulate_before_insurance_change
      inpatient_range inpatient_fixed_amount inpatient_ratio
      inpatient_fraction_numerator inpatient_fraction_denominator
      outpatient_range outpatient_fixed_amount outpatient_ratio
      outpatient_fraction_numerator outpatient_fraction_denominator
      dietary_range living_range limit_kind limit_combined
      inpatient_multiple_reduction outpatient_multiple_reduction
      rounding_unit rounding_method
      inpatient_limit_per_day inpatient_day_from inpatient_day_to
      inpatient_limit_per_month inpatient_limit_per_month_multiple
      outpatient_limit_per_visit outpatient_visit_limit_count
      outpatient_limit_per_day outpatient_day_limit_count
      outpatient_limit_per_month outpatient_limit_per_month_multiple
      dietary_limit_per_day dietary_limit_per_month
      living_limit_per_day living_limit_per_month
      other_subsidy other_program1 other_program2 other_program3
      priority living_split living_dietary_range living_environment_range
      living_dietary_limit_per_day living_dietary_limit_per_month
      living_environment_limit_per_day living_environment_limit_per_month
      accumulate_before_payer_change
      accumulate_law_number1 accumulate_law_number2 accumulate_law_number3 accumulate_law_number4
    ].freeze
  end
end
