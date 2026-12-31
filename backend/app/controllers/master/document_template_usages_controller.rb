module Master
  # 文書作成のテンプレート選択に出す「頻用」と「最近」(docs/features/templates.md)。本人の分だけを読み書きする。
  # administrator は医療従事者に紐付かないので持たない(403)。
  class DocumentTemplateUsagesController < BaseController
    before_action :require_owner!

    def index
      usages = DocumentTemplateUsage.where(practitioner_id: owner_id).order(:id)
      render json: { items: usages.map { |usage| detail(usage) } }
    end

    # favorite で頻用の印を付け外しし、used: true で最後に使った日時を今にする。渡さない方は変えない。
    def update
      unless [nil, true, false].include?(params[:favorite])
        return render json: { errors: ["favorite は真偽値で指定してください"] }, status: :unprocessable_content
      end
      return render_not_found unless DocumentTemplate.exists?(code: params[:template_code])

      key = { practitioner_id: owner_id, template_code: params[:template_code] }
      usage = DocumentTemplateUsage.find_by(key) || DocumentTemplateUsage.create_or_find_by!(key)
      usage.favorite = params[:favorite] unless params[:favorite].nil?
      usage.used_at = Time.current if params[:used] == true
      usage.save!
      render json: detail(usage)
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

    def detail(usage)
      { template_code: usage.template_code, favorite: usage.favorite, used_at: usage.used_at }
    end
  end
end
