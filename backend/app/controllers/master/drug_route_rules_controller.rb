module Master
  # 注射の投与経路の規則。オーダー画面が全件を読んで手元で照合するのでページングしない。
  # docs/drug-check-master-design.md
  class DrugRouteRulesController < BaseController
    before_action :set_record, only: %i[show update destroy]

    def index
      scope = Master::DrugRouteRule.all
      scope = flexible_name_match(scope, params[:q], %w[name code note]) if params[:q].present?
      render json: scope.order(:code, :severity)
    end

    private

    # routes は配列なので permit の書き方が違う。
    def record_params
      params.permit(:code, :name, :severity, :note, routes: [])
    end
  end
end
