module MasterImport
  # 国公費マスタ(Kunikohi_km_all_*.csv、UTF-8、ヘッダなし、70 列)。列の並びは
  # 「国公費マスター 設定項目一覧」の項番順。
  class NationalPublicExpenseImporter < CsvImporter
    prepend PublicExpenseCsv

    self.model = Master::NationalPublicExpense
    self.encoding = :utf8
    self.columns = %i[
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
  end
end
