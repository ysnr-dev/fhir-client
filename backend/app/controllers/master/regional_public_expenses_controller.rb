module Master
  # 地単公費マスタ。配布ファイルそのままの参照表なので、取込と検索だけを持つ。
  class RegionalPublicExpensesController < BaseController
    include Importable
    include PublicExpenseLookup

    def index
      if params[:payer_number].present?
        rows = Master::RegionalPublicExpense.for_payer(
          params[:payer_number], on: lookup_date, birth_date: parse_date(params[:birth_date])
        )
        render json: lookup_result(rows)
      else
        render json: paginate(Master::RegionalPublicExpense.all)
      end
    end
  end
end
