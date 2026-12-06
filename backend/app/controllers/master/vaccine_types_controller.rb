module Master
  # ワクチン種類マスタのメンテナンス。画面から手で登録する単純編集型(docs/immunization-design.md §3.1)。
  class VaccineTypesController < BaseController
    before_action :set_record, only: %i[show update destroy]

    def index
      scope = Master::VaccineType.includes(:products)
      scope = scope.where(code: params[:code].split(",")) if params[:code].present?
      scope = scope.where(enabled: true) if params[:enabled] == "true"
      render json: paginate(scope.order(Arel.sql("display_order NULLS LAST")), max_per: 500)
    end

    private

    def set_record
      @record = Master::VaccineType.find_by(code: params[:id]) || Master::VaccineType.find(params[:id])
    end
  end
end
