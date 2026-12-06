module Master
  class HotCode < ApplicationRecord
    self.table_name = "master_hot_codes"

    # hot_code is not unique in the source master: multiple distinct products
    # can share the same HOT code (see MasterImport::HotCodeImporter).
    validates :hot_code, presence: true

    # ワクチン・トキソイド・混合製剤。薬価未収載のワクチンは薬価基準コードが空なので、個別医薬品コードでも見る。
    # 販売名に「ワクチン」を含まない製品が多いので、コードのある行は名称では絞らない(docs/immunization-design.md §0)。
    # 両方のコードが空の行(黄熱ワクチンなど)は分類が引けないので、注射の販売名で拾う。
    VACCINE_CLASS_PREFIXES = %w[631 632 636].freeze
    VACCINE_NAME_PATTERN = "ワクチン|トキソイド".freeze
    scope :vaccines, lambda {
      patterns = VACCINE_CLASS_PREFIXES.map { |prefix| "#{prefix}%" }
      where("yakka_code LIKE ANY (ARRAY[:patterns]) OR individual_medicine_code LIKE ANY (ARRAY[:patterns]) " \
            "OR (yakka_code IS NULL AND individual_medicine_code IS NULL AND category = '注' AND sales_name ~ :names)",
            patterns: patterns, names: VACCINE_NAME_PATTERN)
    }
  end
end
