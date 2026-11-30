module Master
  # 施設が定義する初期値式の変数(docs/features/templates.md「施設の変数」)。
  # code が式から参照する名前(%code)。値はフロントエンドが組み立てる
  # (frontend/src/fhir/populateCustomVariables.ts)。
  #   answer     … テンプレート(questionnaire_url、版なし)の確定済みの最新の回答から、項目(link_id)の値を取る
  #   expression … 式(FHIRPath)の結果。ほかの % 変数を組み合わせる
  class PopulateVariable < ApplicationRecord
    self.table_name = "master_populate_variables"

    KINDS = %w[answer expression].freeze
    # 回答を探す範囲。patient は患者の全期間、encounter は記入中と同じ受診・入院。
    SCOPES = %w[patient encounter].freeze
    # 回答から取り出す値。value は値(選択肢はコード)、display は表示名、authored は記入日。
    ATTRS = %w[value display authored].freeze

    validates :code, presence: true, uniqueness: true, format: { with: /\A[a-z][A-Za-z0-9]*\z/ }
    validates :name, presence: true
    validates :kind, inclusion: { in: KINDS }
    with_options if: -> { kind == "answer" } do
      validates :questionnaire_url, :link_id, presence: true
      validates :scope, inclusion: { in: SCOPES }
      validates :attr, inclusion: { in: ATTRS }
    end
    validates :expression, presence: true, if: -> { kind == "expression" }

    before_validation :clear_other_kind

    private

    def clear_other_kind
      if kind == "answer"
        self.expression = nil
      elsif kind == "expression"
        self.questionnaire_url = self.link_id = self.scope = self.attr = nil
      end
    end
  end
end
