module Master
  # レジメンの適応基準のうち検査結果値。検査項目は検査結果項目のコードか JLAC11 の分析物 5 桁で持つ。
  class RegimenLabCriterion < ApplicationRecord
    self.table_name = "master_regimen_lab_criteria"

    # 腎機能 / 肝機能 / 血液検査 / その他
    CATEGORIES = %w[renal hepatic blood other].freeze
    # 定性の基準(陰性であること / 陽性であること)。
    EXPECTED_RESULTS = %w[negative positive].freeze
    MAX_VALID_DAYS = 36_500

    validates :regimen_code, presence: true
    validates :category, inclusion: { in: CATEGORIES }
    validates :item_name, presence: true
    validates :expected_result, inclusion: { in: EXPECTED_RESULTS }, allow_blank: true
    validates :valid_days, numericality: { only_integer: true, in: 1..MAX_VALID_DAYS }, allow_nil: true
    validate :limits_are_ordered
    validate :expected_result_excludes_limits

    scope :in_display_order, -> { order(Arel.sql("display_order NULLS LAST")).order(:id) }

    private

    def limits_are_ordered
      return if lower_limit.blank? || upper_limit.blank? || lower_limit < upper_limit

      errors.add(:upper_limit, "は下限より大きくしてください")
    end

    def expected_result_excludes_limits
      return if expected_result.blank? || (lower_limit.blank? && upper_limit.blank?)

      errors.add(:expected_result, "は下限・上限と一緒に登録できません")
    end
  end
end
