module Integrations
  module Receipt
    # カルテ → レセコンへの会計送信。encounter_id(入院の Encounter)を付けると、入院中のその日の診療行為として
    # 扱う(診療科・担当医・保険は入院から決まるので受け取らない)。
    class BillingsController < BaseController
      def preview
        render json: sender.preview(patient_fhir_id: params.require(:patient_id),
                                    perform_date: params.require(:date),
                                    practitioner_id: params[:practitioner_id],
                                    encounter_id: params[:encounter_id])
      end

      def status
        result, sent_fingerprint = sender.status(patient_fhir_id: params.require(:patient_id),
                                                 perform_date: params.require(:date),
                                                 department_code: params[:department_code],
                                                 encounter_id: params[:encounter_id])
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

      # 期間に在院していた入院の、送る内容のある日ごとの状態(入院会計送信の一覧)。
      def inpatient_days
        render json: ReceiptComputer::InpatientBillingDays.new.call(from: params.require(:from), to: params.require(:to))
      rescue ReceiptComputer::InpatientBillingDays::InvalidPeriod => e
        render json: { error: e.message }, status: :unprocessable_entity
      end

      def create
        result = sender.call(
          patient_fhir_id: params.require(:patient_id),
          perform_date: params.require(:date),
          department_code: params[:department_code],
          practitioner_id: params[:practitioner_id],
          coverage_set_key: params[:coverage_set_key],
          encounter_id: params[:encounter_id],
          requested_by: requested_by
        )

        render json: { billing: result_json(result[:billing]), diagnoses: result_json(result[:diagnoses]) },
               status: result[:billing].failed? ? :bad_gateway : :ok
      end

      def destroy
        result = sender.cancel(patient_fhir_id: params.require(:patient_id),
                               perform_date: params.require(:date),
                               department_code: params[:department_code],
                               encounter_id: params[:encounter_id],
                               requested_by: requested_by)

        render json: result_json(result), status: result.failed? ? :bad_gateway : :ok
      end

      private

      def sender = @sender ||= ReceiptComputer::BillingSender.new
    end
  end
end
