class CreateMasterPublicExpenses < ActiveRecord::Migration[8.0]
  # 国公費マスタ・地単公費マスタ(厚生労働省 医療費助成の制度マスタ)。カルテの公費・医療費助成の登録で、
  # 公費負担者番号から制度の内容(受給者証名・所得区分・自己負担上限額など)を引く。
  #
  # どちらも配布 CSV の項目をそのまま持つ参照表で、コード値・金額・日付(YYYYMMDD)は配布どおりの
  # 文字列で入れる。1 つの制度(公費負担者番号)が所得区分・年齢などの条件ごとに複数行になるので、
  # 索引は非一意。
  NATIONAL_COLUMNS = %i[
    priority law_number agency_unit agency_numbers department
    system_started_on program_started_on ends_on basis_law name
    disease_limited inpatient outpatient scope_note
    dietary_range living_range dietary_note
    other_law_priority regional_priority priority_note
    insurance_priority copayment_summary subsidy_method
    insurance_ratio_30 public_ratio_30 patient_ratio_30
    insurance_ratio_20 public_ratio_20 patient_ratio_20
    insurance_ratio_10 public_ratio_10 patient_ratio_10
    welfare_applicable welfare_combined welfare_public_ratio welfare_assistance_ratio
    uninsured_public_ratio uninsured_patient_ratio
    income_segment high_cost_long_term severe_patient severe_continuous ventilator borderline
    income_limit limit_amount per_diem per_diem_method limit_note other_limit_note
    limit_sheet limit_sheet_medium limit_sheet_note
    count_sheet count_sheet_medium count_sheet_note
    in_kind in_kind_partial in_kind_partial_note
    high_cost_public_priority high_cost_specified_benefit high_cost_specified_disease high_cost_ordinary
    special_calc special_reduction special_condition special_limit_by_ratio
    special_limit_30 special_limit_20 special_limit_10
  ].freeze

  REGIONAL_COLUMNS = %i[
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

  def change
    create_table :master_national_public_expenses do |t|
      NATIONAL_COLUMNS.each { |column| t.text column, null: false, default: "" }
      t.timestamps
    end
    add_index :master_national_public_expenses, :law_number

    create_table :master_regional_public_expenses do |t|
      REGIONAL_COLUMNS.each { |column| t.text column, null: false, default: "" }
      t.timestamps
    end
    add_index :master_regional_public_expenses, :payer_number
  end
end
