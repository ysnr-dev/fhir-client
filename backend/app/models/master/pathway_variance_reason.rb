module Master
  # クリニカルパスのバリアンスの理由のマスタ(docs/clinical-pathway-design.md §7.20)。
  # 理由は施設が決め、大分類は集計の軸なので 4 つに固定する。
  class PathwayVarianceReason < ApplicationRecord
    self.table_name = "master_pathway_variance_reasons"

    # 患者 / 医療者 / 病院システム / 社会
    CATEGORIES = %w[patient staff system social].freeze

    validates :code, presence: true, uniqueness: true, format: { with: /\A[a-z0-9][a-z0-9-]*\z/ }
    validates :name, presence: true
    validates :category, inclusion: { in: CATEGORIES }
  end
end
