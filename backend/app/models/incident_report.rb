# インシデント報告 1 件(docs/incident-report-design.md)。診療録の外に置く医療安全の記録で、
# 全職員が報告し、医療安全管理者が確認して分類を整える。集計と外部報告(医療事故情報収集等事業)は
# ここの区分(事例の概要・影響度レベル)から数える。
class IncidentReport < ApplicationRecord
  # 事例の概要(医療事故情報収集等事業の区分)。
  CATEGORIES = %w[drug transfusion treatment device tube exam care other].freeze
  # 影響度レベル(国立大学附属病院医療安全管理協議会の分類)。
  LEVELS = %w[0 1 2 3a 3b 4a 4b 5].freeze
  # レベル 0(誤った医療は実施されなかった)のとき、実施されていた場合に考えられた影響。
  POTENTIAL_SEVERITIES = %w[severe intensive minor].freeze
  # 濃厚な処置・治療を要した(3b)以上は、医療事故情報の報告の候補にする。
  ACCIDENT_LEVELS = %w[3b 4a 4b 5].freeze
  STATUSES = %w[submitted reviewed].freeze
  EXTERNAL_REPORTS = %w[none target reported].freeze
  TIME_PATTERN = /\A([01]\d|2[0-3]):[0-5]\d\z/
  TEXT_MAX = 10_000

  before_validation :normalize
  before_validation :assign_external_report, on: :create

  validates :occurred_on, presence: true
  validates :occurred_time, format: { with: TIME_PATTERN }, allow_nil: true
  validates :category, inclusion: { in: CATEGORIES }
  validates :level, inclusion: { in: LEVELS }
  validates :potential_severity, inclusion: { in: POTENTIAL_SEVERITIES }, allow_nil: true
  validates :potential_severity, presence: true, if: -> { level == "0" }
  validates :summary, presence: true
  validates :summary, :response, :background, :prevention, :review_note, length: { maximum: TEXT_MAX }
  validates :status, inclusion: { in: STATUSES }
  validates :external_report, inclusion: { in: EXTERNAL_REPORTS }
  validates :external_reported_on, presence: true, if: -> { external_report == "reported" }
  validate :factors_are_strings

  scope :ordered, -> { order(occurred_on: :desc, id: :desc) }
  scope :occurred_between, lambda { |from, to|
    scope = all
    scope = scope.where(occurred_on: from..) if from
    scope = scope.where(occurred_on: ..to) if to
    scope
  }

  private

  def normalize
    self.occurred_time = occurred_time.presence
    self.subcategory = subcategory.presence
    self.patient_id = patient_id.presence
    self.potential_severity = nil unless level == "0"
    self.external_reported_on = nil unless external_report == "reported"
    self.factors = [] if factors.nil?
  end

  def assign_external_report
    self.external_report = "target" if external_report == "none" && ACCIDENT_LEVELS.include?(level)
  end

  def factors_are_strings
    return if factors.is_a?(Array) && factors.all? { |factor| factor.is_a?(String) && factor.present? }

    errors.add(:factors, "はコードの配列で指定してください")
  end
end
