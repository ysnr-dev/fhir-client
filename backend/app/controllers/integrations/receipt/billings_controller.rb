module Integrations
  module Receipt
    # カルテ → レセコンへの会計送信。
    class BillingsController < BaseController
      def preview
        render json: sender.preview(patient_fhir_id: params.require(:patient_id),
                                    perform_date: params.require(:date),
                                    practitioner_id: params[:practitioner_id])
      end

      def status
        result, sent_fingerprint = sender.status(patient_fhir_id: params.require(:patient_id),
                                                 perform_date: params.require(:date),
                                                 department_code: params[:department_code])
        render json: {
          sent: result.sent?, state: result.state, message: result.message,
          settlements: result.settlements&.map(&:to_h),
          sent_fingerprint: sent_fingerprint
        }.compact
      end

      # その日の受診ごとの状態(外来一覧の「送信済」「会計済」と送り忘れの絞り込み)。
      def states
        rows = sender.reception_states(perform_date: params.require(:date))
        render json: { states: rows.map(&:to_h) }
      end

      # 控えのある受診ごとに、送信後にカルテが変わったか(外来一覧の「変更あり」)。
      def changes
        rows = ReceiptComputer::BillingChanges.new.call(perform_date: params.require(:date))
        render json: { changes: rows }
      end

      def create
        result = sender.call(
          patient_fhir_id: params.require(:patient_id),
          perform_date: params.require(:date),
          department_code: params[:department_code],
          practitioner_id: params[:practitioner_id],
          coverage_set_key: params[:coverage_set_key],
          requested_by: requested_by
        )

        render json: { billing: result_json(result[:billing]), diagnoses: result_json(result[:diagnoses]) },
               status: result[:billing].failed? ? :bad_gateway : :ok
      end

      def destroy
        result = sender.cancel(patient_fhir_id: params.require(:patient_id),
                               perform_date: params.require(:date),
                               department_code: params[:department_code],
                               requested_by: requested_by)

        render json: result_json(result), status: result.failed? ? :bad_gateway : :ok
      end

      private

      def sender = @sender ||= ReceiptComputer::BillingSender.new
    end
  end
end
