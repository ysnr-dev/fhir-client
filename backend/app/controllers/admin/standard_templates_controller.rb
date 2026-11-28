module Admin
  # 標準テンプレート(StandardTemplates)の一覧と本体。取り込みは画面のインポートと同じ処理で行う。
  # テンプレート一覧・文書テンプレートの画面から使うので、帳票レイアウトと同じくアプリ本体の
  # ログイン認証で保護する(ADMIN_TOKEN 未設定なら認証なし)。
  class StandardTemplatesController < BaseController
    skip_before_action :authorize_admin!
    skip_before_action :verify_admin_csrf!
    include UserAuthentication
    before_action :authorize_user!

    def index
      items = StandardTemplates.summaries
      render json: { total: items.size, items: items }
    end

    def show
      render json: StandardTemplates.payload(params[:key])
    rescue StandardTemplates::NotFound
      render json: { error: "標準テンプレートが見つかりません" }, status: :not_found
    end
  end
end
