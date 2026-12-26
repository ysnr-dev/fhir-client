module Reports
  class InjectionLabelPdfsController < BaseController
    # GET /reports/injection_labels/:order_id/pdf
    # 注射オーダー 1 件ぶんの注射ラベル(1 ページ = RP 1 つ)。
    def show
      pdf = InjectionReport.new(params[:order_id]).generate_labels
      send_data pdf,
                filename: "injection-labels-#{params[:order_id]}.pdf",
                type: "application/pdf",
                disposition: "inline"
    end

    # POST /reports/injection_labels/pdf
    # 複数オーダーの注射ラベルを order_ids の順に 1 つの PDF にまとめる(一覧からの一括発行)。
    # id が多いと URL に載らないので POST で受ける。
    def batch
      order_ids = Array(params[:order_ids]).map(&:to_s).compact_blank
      return render json: { error: "invalid_injection_batch" }, status: :bad_request if order_ids.empty?

      send_data InjectionReport.new(order_ids).generate_labels,
                filename: "injection-labels.pdf",
                type: "application/pdf",
                disposition: "inline"
    end
  end
end
