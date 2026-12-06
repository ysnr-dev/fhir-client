module Master
  # 予防接種のワクチン種類(docs/immunization-design.md §3.1)。接種記録の vaccineCode の先頭に入り、
  # 定期検査の規則が種類で最終接種日を引く。program・route・dose_ml は登録フォームの初期値、
  # seasonal は年ごとに打つ種類(接種回数を通し番号にしない)。interval_days は次回接種予定日の初期値に使う
  # 標準の間隔、live は注射の生ワクチン(次の注射の生ワクチンまで間隔をあける確認の対象)。
  class VaccineType < ApplicationRecord
    self.table_name = "master_vaccine_types"

    PROGRAMS = %w[routine-a routine-b temporary voluntary].freeze
    ROUTES = %w[SC IM ID TD PO NS].freeze

    has_many :products, -> { order(Arel.sql("display_order NULLS LAST"), :id) },
             class_name: "Master::VaccineProduct", foreign_key: :vaccine_type_id, inverse_of: :vaccine_type,
             dependent: :destroy

    validates :code, presence: true, uniqueness: true, format: { with: /\A[a-z0-9][a-z0-9-]*\z/ }
    validates :name, presence: true
    validates :program, inclusion: { in: PROGRAMS }, allow_nil: true
    validates :route, inclusion: { in: ROUTES }, allow_nil: true
    validates :dose_ml, numericality: { greater_than: 0 }, allow_nil: true
    validates :doses, numericality: { only_integer: true, greater_than: 0 }, allow_nil: true
    validates :interval_days, numericality: { only_integer: true, greater_than: 0 }, allow_nil: true

    # 登録フォームが種類と一緒に採用製品を使うので、一覧の応答に添える。
    def as_json(options = {})
      super.merge("dose_ml" => dose_ml&.to_f, "products" => products.as_json)
    end
  end
end
