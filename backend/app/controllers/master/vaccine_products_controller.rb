module Master
  # ワクチン種類ごとの採用製品(docs/immunization-design.md §3.2)。種類マスタの画面から足し引きする。
  class VaccineProductsController < BaseController
    before_action :set_record, only: %i[update destroy]

    def index
      scope = Master::VaccineProduct.all
      scope = scope.where(vaccine_type_id: params[:vaccine_type_id]) if params[:vaccine_type_id].present?
      render json: paginate(scope.order(Arel.sql("display_order NULLS LAST")), max_per: 500)
    end
  end
end
