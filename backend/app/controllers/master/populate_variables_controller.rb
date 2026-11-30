module Master
  # 施設が定義する初期値式の変数のマスタ。code はテンプレートの式が参照する名前なので、作成後は変えさせない。
  class PopulateVariablesController < BaseController
    before_action :set_record, only: %i[show update destroy]

    def index
      scope = Master::PopulateVariable.all
      scope = scope.where(enabled: true) if params[:enabled] == "true"
      render json: paginate(scope.order(Arel.sql("display_order NULLS LAST")), max_per: 500)
    end

    def update
      if @record.update(record_params.except("code"))
        render json: @record
      else
        render_validation_errors(@record)
      end
    end
  end
end
