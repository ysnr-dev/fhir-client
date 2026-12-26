module Master
  # 用量と患者条件(年齢・腎機能・体重)の規則。docs/drug-check-master-design.md
  class DrugDoseRule < ApplicationRecord
    self.table_name = "master_drug_dose_rules"

    SEVERITIES = %w[contraindicated caution].freeze
    RENAL_INDEXES = %w[egfr ccr].freeze
    CONCENTRATION_PERS = %w[L mL].freeze

    before_validation :normalize

    validates :code, presence: true
    validate { DrugRuleCode.validate(self, :code) }
    validates :name, presence: true
    validates :severity, inclusion: { in: SEVERITIES }
    validates :dosage_form, inclusion: { in: %w[1 4 6] }, allow_blank: true
    validates :renal_index, inclusion: { in: RENAL_INDEXES }, allow_blank: true
    validates :age_from, :age_to, numericality: { only_integer: true, greater_than_or_equal_to: 0 }, allow_nil: true
    validates :renal_below, :max_single_dose, :max_daily_dose, :max_cumulative_dose, :max_rate, :max_concentration,
              numericality: { greater_than: 0 }, allow_nil: true
    validates :concentration_per, inclusion: { in: CONCENTRATION_PERS }, allow_nil: true
    validates :max_days, numericality: { only_integer: true, greater_than: 0 }, allow_nil: true
    validate :consistent_conditions

    private

    def normalize
      self.code = DrugRuleCode.normalize(code)
      self.dose_unit = dose_unit.to_s.strip.presence
      self.dosage_form = dosage_form.presence
      self.renal_index = renal_index.presence
      self.concentration_per = max_concentration.present? ? concentration_per.presence : nil
      self.message = message.to_s.strip.presence
    end

    def consistent_conditions
      if age_from && age_to && age_from >= age_to
        errors.add(:age_to, "は下限より大きくしてください")
      end
      if renal_index.present? != renal_below.present?
        errors.add(:renal_below, "は腎機能の指標とあわせて入力してください")
      end

      has_weight_limit = max_single_dose.present? || max_daily_dose.present? || max_rate.present?
      has_limit = has_weight_limit || max_cumulative_dose.present? || max_concentration.present?
      errors.add(:dose_unit, "を入力してください") if has_limit && dose_unit.blank?
      errors.add(:per_kg, "は 1 回量・1 日量・投与速度の上限とあわせて指定してください") if per_kg && !has_weight_limit
      errors.add(:concentration_per, "を選択してください") if max_concentration.present? && concentration_per.blank?
      if cumulative_per_bsa && max_cumulative_dose.blank?
        errors.add(:cumulative_per_bsa, "は累積の上限とあわせて指定してください")
      end

      # 条件も上限も無い規則は、その薬を選ぶたびに出るだけになる。
      has_condition = age_from || age_to || renal_index.present?
      if !has_condition && !has_limit && max_days.blank?
        errors.add(:base, "年齢・腎機能の条件か用量・日数の上限のどれかを入力してください")
      end
      if !has_limit && max_days.blank? && message.blank?
        errors.add(:message, "を入力してください(上限が無い規則は文言だけを出します)")
      end
    end
  end
end
