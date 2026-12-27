module Master
  # 入力途中のフォームの控え(docs/features/karte.md「入力途中の内容の保護」)。
  # 本人の控えだけを読み書きする。administrator は医療従事者に紐付かないので持たない(403)。
  class FormDraftsController < BaseController
    before_action :require_owner!
    before_action :require_target!

    # 控えが無ければ 200 で draft: null を返す。
    def show
      render json: { draft: detail(FormDraft.alive.find_by(key)) }
    end

    # 置き換え(利用者 × フォーム × 患者 × 対象につき 1 つ)。
    def update
      FormDraft.sweep_expired
      draft = FormDraft.find_by(key) || FormDraft.create_or_find_by!(key) { |d| assign(d) }
      assign(draft)
      if draft.save
        render json: { draft: detail(draft).except(:payload) }
      else
        render_validation_errors(draft)
      end
    rescue ActiveRecord::RecordInvalid => e
      render_validation_errors(e.record)
    end

    def destroy
      FormDraft.where(key).delete_all
      head :no_content
    end

    private

    # ログイン中は本人に固定し、パラメータは見ない(KartePaneFavoritesController と同じ)。
    def owner_id
      return current_user&.practitioner_fhir_id if @user_auth == :session

      params[:practitioner_id].presence
    end

    def require_owner!
      render json: { error: "forbidden" }, status: :forbidden if owner_id.blank?
    end

    def require_target!
      return if params[:form].present? && params[:patient_id].present?

      render json: { errors: ["form と patient_id を指定してください"] }, status: :unprocessable_content
    end

    def key
      {
        practitioner_id: owner_id,
        form: params[:form].to_s,
        patient_id: params[:patient_id].to_s,
        target_id: params[:target_id].to_s
      }
    end

    def assign(draft)
      draft.payload = params[:payload].to_s
      draft.target_version = params[:target_version].to_s
      draft.expires_at = FormDraft::TTL.from_now
    end

    def detail(draft)
      return nil unless draft

      { payload: draft.payload, target_version: draft.target_version, updated_at: draft.updated_at }
    end
  end
end
