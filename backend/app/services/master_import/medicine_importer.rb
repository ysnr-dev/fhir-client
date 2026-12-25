module MasterImport
  # 医薬品マスターの全件ファイル(y_ALL{YYYYMMDD}.csv / .zip、ヘッダなし・42 列)を取り込む。
  # 年度の最終版(y_r07_ALL{YYYYMMDD})も同じ形。世代の突き合わせは GenerationImporter。
  class MedicineImporter < GenerationImporter
    self.model = Master::Medicine
    self.columns = %i[
      change_category master_type medicine_code
      name_kanji_length name name_kana_length name_kana
      unit_code unit_name_length unit_name
      price_type price
      reserve1 narcotic_category nerve_destruction_flag biological_product_flag generic_flag
      reserve2 dental_specific_flag contrast_medium_category injection_volume listing_method_category
      brand_name_related_code
      old_price_type old_price
      name_change_flag kana_change_flag dosage_form reserve3
      changed_on abolished_on yakka_code publication_order transitional_measure_on
      basic_name
      listed_on generic_name_code generic_name_description generic_name_addition_category
      anti_hiv_flag long_term_listed_related_code selective_treatment_category
    ].freeze
    self.decimal_columns = %i[price old_price].freeze
    self.search_columns = { search_kana: :name_kana }.freeze

    MASTER = "medicines".freeze

    self.master = MASTER
    self.code_column = :medicine_code
    self.code_label = "医薬品コード"
    self.full_filename = /\Ay_(?:r\d{2}_)?ALL(\d{8})\.(csv|zip)\z/i
    self.diff_filename = /\Ay_\d{8}\.csv\z/i
    self.filename_hint = "y_ALL{YYYYMMDD}.csv / .zip"

    private

    def row_attrs(attrs, now)
      row = super
      row[:search_name] = Master::SearchNormalizer.normalize_medicine_name(row[:name])
      row[:search_generic] = Master::SearchNormalizer.normalize_medicine_name(row[:generic_name_description])
      row
    end
  end
end
