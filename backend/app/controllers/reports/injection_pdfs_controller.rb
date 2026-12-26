module Reports
  class InjectionPdfsController < BaseController
    # GET /reports/injections/:order_id/pdf
    # 注射オーダー(1 日分)1 件ぶんの注射箋(注射指示票を兼ねる)。新規タブで表示できるよう inline。
    def show
      pdf = InjectionReport.new(params[:order_id]).generate_order
      send_data pdf,
                filename: "injection-#{params[:order_id]}.pdf",
                type: "application/pdf",
                disposition: "inline"
    end

    # POST /reports/injections/pdf
    # 複数オーダーの注射箋を order_ids の順に 1 つの PDF にまとめる(一覧からの一括発行)。
    # id が多いと URL に載らないので POST で受ける。
    def batch
      order_ids = Array(params[:order_ids]).map(&:to_s).compact_blank
      return render json: { error: "invalid_injection_batch" }, status: :bad_request if order_ids.empty?

      send_data InjectionReport.new(order_ids).generate_order,
                filename: "injections.pdf",
                type: "application/pdf",
                disposition: "inline"
    end
  end
end
