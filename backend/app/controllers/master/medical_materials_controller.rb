module Master
  # 特定器材(特定保険医療材料)マスタ。配布ファイルの全置換取込と、実施入力の
  # 器材検索のための一覧を持つ。手動メンテはしないので create/update/destroy は無い。
  class MedicalMaterialsController < BaseController
    include Importable

    # 語を当てる列。収載名・カナ・基本漢字名称・コード。
    NAME_COLUMNS = %w[search_name search_kana search_basic_name material_code].freeze
    # 有効な器材の区分の一覧(検索モーダルの区分の欄)。name を渡すと、区分ごとの当たった件数 hits を添える。
    def groups
      matched = params[:name].present? ? flexible_name_match(Master::MedicalMaterial.active, params[:name], NAME_COLUMNS) : nil
      render json: { items: Master::MedicalMaterial.groups(matched) }
    end

    def index
      scope = Master::MedicalMaterial.all
      # カンマ区切りで複数指定可(保存済みの実施情報から器材名を一括復元するため)。
      scope = scope.where(material_code: params[:material_code].split(",")) if params[:material_code].present?
      # 特定器材種別。フィルムと材料など、用途で絞りたいときに使う。
      scope = scope.where(material_category: params[:material_category]) if params[:material_category].present?
      # active=true は廃止されていないものだけ(実施入力の検索はこちらを使う)。
      scope = scope.active if params[:active] == "true"
      # 告示の区分(別表番号-区分番号。groups の key)。区分の中を一覧して選ぶときに使う。区分番号が空なら別表ごと。
      if params[:group].present?
        table, section = params[:group].to_s.split("-", 2)
        scope = scope.where(notification_table_number: table)
        scope = scope.where(notification_section_number: section) if section.present?
      end
      # 収載名・カナ・基本漢字名称・コードのどれかに語がすべて含まれるもの。
      if params[:name].present?
        scope = flexible_name_match(scope, params[:name], NAME_COLUMNS)
      end

      render json: paginate(scope.order(Arel.sql("publication_order NULLS LAST")).order(:material_code))
    end
  end
end
