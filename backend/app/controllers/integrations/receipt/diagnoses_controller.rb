module Integrations
  module Receipt
    # カルテ → レセコンへ病名だけを送る(病名タブの「医事送信」)。
    class DiagnosesController < BaseController
      def preview
        render json: sync.preview(patient_fhir_id: params.require(:patient_id))
      end

      def create
        result = sync.call(
          patient_fhir_id: params.require(:patient_id),
          coverage_set_key: params[:coverage_set_key],
          delete_keys: Array(params[:delete_keys]),
          requested_by: requested_by
        )

        render json: result_json(result), status: result.failed? ? :bad_gateway : :ok
      end

      private

      def sync = @sync ||= ReceiptComputer::DiagnosisSync.new
    end
  end
end
