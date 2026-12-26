module Master
  # 注射で投与できない・注意する投与経路。docs/drug-check-master-design.md §2.5
  class DrugRouteRule < ApplicationRecord
    self.table_name = "master_drug_route_rules"

    SEVERITIES = %w[contraindicated caution].freeze
    # 投与経路のコード(frontend の fhir/injectionHelpers.ts の ROUTE_OPTIONS)と、静脈内のワンショット。
    # IV は静脈内すべて(点滴もワンショットも)。
    ROUTES = %w[IV IV:one-shot IM SC ID IA IT IP].freeze

    before_validation :normalize_values

    validates :code, presence: true
    validate { DrugRuleCode.validate(self, :code) }
    validates :code, uniqueness: { scope: :severity, message: "は同じ区分で登録済みです" }
    validates :name, presence: true
    validates :severity, inclusion: { in: SEVERITIES }
    validate :known_routes

    private

    def normalize_values
      self.code = DrugRuleCode.normalize(code)
      self.routes = Array(routes).compact_blank.uniq
    end

    def known_routes
      return errors.add(:routes, "を選択してください") if routes.empty?

      unknown = routes - ROUTES
      errors.add(:routes, "に使えない値があります: #{unknown.join('、')}") if unknown.any?
    end
  end
end
