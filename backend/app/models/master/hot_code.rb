module Master
  class HotCode < ApplicationRecord
    self.table_name = "master_hot_codes"

    # hot_code is not unique in the source master: multiple distinct products
    # can share the same HOT code (see MasterImport::HotCodeImporter).
    validates :hot_code, presence: true

    # ワクチン・トキソイド・混合製剤。薬価未収載のワクチンは薬価基準コードが空なので、個別医薬品コードでも見る。
    # 販売名に「ワクチン」を含まない製品が多いので、名称では絞らない(docs/immunization-design.md §0)。
    VACCINE_CLASS_PREFIXES = %w[631 632 636].freeze
    scope :vaccines, lambda {
      patterns = VACCINE_CLASS_PREFIXES.map { |prefix| "#{prefix}%" }
      where("yakka_code LIKE ANY (ARRAY[:patterns]) OR individual_medicine_code LIKE ANY (ARRAY[:patterns])",
            patterns: patterns)
    }
  end
end
