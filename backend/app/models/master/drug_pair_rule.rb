module Master
  # 薬 2 つの組み合わせで書く規則(相互作用・配合変化)の共通部分。
  # 列は code_a/name_a・code_b/name_b・severity・note。
  module DrugPairRule
    extend ActiveSupport::Concern

    SEVERITIES = %w[contraindicated caution].freeze

    included do
      before_validation :normalize_codes

      validates :code_a, :code_b, presence: true
      validate { DrugRuleCode.validate(self, :code_a, :code_b) }
      validates :name_a, :name_b, presence: true
      validates :severity, inclusion: { in: SEVERITIES }
      validate :distinct_pair
    end

    private

    def normalize_codes
      self.code_a = DrugRuleCode.normalize(code_a)
      self.code_b = DrugRuleCode.normalize(code_b)
    end

    # 同じ組み合わせは向きを問わず 1 件だけ(A-B と B-A を別々に持たない)。
    def distinct_pair
      return if code_a.blank? || code_b.blank?

      if code_a == code_b
        errors.add(:code_b, "は相手と別の薬にしてください")
        return
      end
      duplicate = self.class.where(code_a: code_a, code_b: code_b)
                      .or(self.class.where(code_a: code_b, code_b: code_a))
                      .where.not(id: id)
      errors.add(:base, "同じ組み合わせが登録済みです") if duplicate.exists?
    end
  end
end
