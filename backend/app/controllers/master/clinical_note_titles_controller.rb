module Master
  # 診療記録のタイトルのマスタ。フォームの選択肢として全件をまとめて引く。
  class ClinicalNoteTitlesController < BaseController
    before_action :set_record, only: %i[update destroy]

    def index
      render json: paginate(
        Master::ClinicalNoteTitle.order(Arel.sql("display_order NULLS LAST")).order(:id),
        max_per: 500
      )
    end

    private

    # BaseController の permit は jsonb のネストを落とすので、セクションの並びは項目を挙げて受け取る。
    def record_params
      super.merge(params.permit(sections: %i[code title initial_text]))
    end
  end
end
