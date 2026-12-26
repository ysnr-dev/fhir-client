module Master
  # 注射の配合変化。オーダー画面が全件を読んで手元で照合するのでページングしない。
  # docs/drug-check-master-design.md
  class DrugIncompatibilitiesController < BaseController
    before_action :set_record, only: %i[show update destroy]

    def index
      scope = Master::DrugIncompatibility.all
      if params[:q].present?
        scope = flexible_name_match(scope, params[:q], %w[name_a name_b code_a code_b note])
      end
      render json: scope.order(:code_a, :code_b)
    end
  end
end
