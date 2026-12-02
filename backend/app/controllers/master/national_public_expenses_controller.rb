module Master
  # 国公費マスタ。配布ファイルそのままの参照表なので、取込と検索だけを持つ。
  class NationalPublicExpensesController < BaseController
    include Importable
    include PublicExpenseLookup

    def index
      if params[:payer_number].present?
        render json: lookup_result(Master::NationalPublicExpense.for_payer(params[:payer_number], on: lookup_date))
      else
        render json: paginate(Master::NationalPublicExpense.all)
      end
    end
  end
end
