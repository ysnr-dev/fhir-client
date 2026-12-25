module Master
  class MedicineUsagesController < BaseController
    include Importable
    before_action :set_record, only: %i[show update destroy]

    # 用法を選ぶモーダルは、投与方法に当てはまる用法を全件引いて並べる。絞らなければ
    # マスタの全件(1,803 件)になるので、1 ページの上限を既定の 100 件より広げておく。
    OPTIONS_MAX_PER = 2000

    def index
      scope = Master::MedicineUsage.all
      scope = scope.where(usage_code: params[:usage_code]) if params[:usage_code].present?
      scope = flexible_name_match(scope, params[:usage_name], %w[search_name]) if params[:usage_name].present?
      scope = scope.where(basic_usage_category: params[:basic_usage_category]) if params[:basic_usage_category].present?
      scope = scope.where(detailed_usage_category: params[:detailed_usage_category]) if params[:detailed_usage_category].present?

      render json: paginate(scope, max_per: OPTIONS_MAX_PER)
    end

    # 投与方法の選択肢。基本用法区分(内服・外用…)ごとに、その中の用法詳細区分(経口・舌下…)を区分コード順で返す。
    def categories
      rows = Master::MedicineUsage
        .where.not(basic_usage_category: [nil, ""])
        .distinct
        .pluck(:basic_usage_category_code, :detailed_usage_category_code, :basic_usage_category, :detailed_usage_category)
        .sort_by { |basic_code, detailed_code, *| [basic_code.to_s, detailed_code.to_s] }

      render json: rows.group_by { |row| row[2] }.map { |basic, group|
        { basic_usage_category: basic, detailed_usage_categories: group.map(&:last).compact_blank.uniq }
      }
    end
  end
end
