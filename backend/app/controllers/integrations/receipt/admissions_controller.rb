module Integrations
  module Receipt
    # カルテ → レセコンへの入院情報の送信(入院・移動・担当医・退院と、それぞれの取消)。
    class AdmissionsController < BaseController
      # その日の入院ごとの状態(入院患者一覧の「医事」の印)と、レセコンにだけある入院。
      def states
        render json: ReceiptComputer::AdmissionStates.new.call(date: params.require(:date))
      end

      # これから送る処理の列と、止まっている理由。
      def preview
        render json: sync.preview(encounter_id: params.require(:encounter_id))
      end

      # 入院 1 件を揃える。レセコンが受け付けなかった処理も結果(outcome: failed と理由)として返す。
      def sync_one
        render json: sync.call(encounter_id: params.require(:encounter_id),
                               coverage_set_key: params[:coverage_set_key],
                               mode: params[:mode], requested_by: requested_by)
      end

      private

      def sync = @sync ||= ReceiptComputer::AdmissionSync.new
    end
  end
end
