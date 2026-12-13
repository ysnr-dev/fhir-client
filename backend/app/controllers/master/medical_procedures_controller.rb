module Master
  # 医科診療行為マスタ。配布の全件ファイルの取込(世代の突き合わせ)と、実施入力の手技検索のための
  # 一覧を持つ。手動メンテはしないので create/update/destroy は無い。
  class MedicalProceduresController < BaseController
    include GenerationImportable

    # 同じコードの世代から、基準日 on(YYYY-MM-DD、省略は今日)のものを 1 行ずつ返す。
    def index
      # active=true はその日に使える診療行為だけ(実施入力の検索はこちらを使う)。それ以外は、その日に
      # 有効な世代が無いコードも最も近い世代で返す(保存済みの実施情報から手技名を戻すため)。
      scope = params[:active] == "true" ? Master::MedicalProcedure.on(on_date) : Master::MedicalProcedure.resolved_on(on_date)
      # カンマ区切りで複数指定可(保存済みの実施情報から手技名を一括復元するため)。
      scope = scope.where(procedure_code: params[:procedure_code].split(",")) if params[:procedure_code].present?
      # コード表用番号のアルファベット部。点数表の章にあたり、放射線(画像診断)は E。
      if params[:code_table_number_alpha].present?
        scope = scope.where(code_table_number_alpha: params[:code_table_number_alpha])
      end
      if params[:name].present?
        scope = flexible_name_match(scope, params[:name], %w[search_name search_kana])
      end

      render json: paginate(scope.order(Arel.sql("publication_order NULLS LAST")).order(:procedure_code))
    end
  end
end
