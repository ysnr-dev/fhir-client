module Master
  class JfagyAllergensController < BaseController
    include Importable

    # J-FAGY コード(12 桁)の階層の切れ目。先頭からこの桁数で切って残りを 0 で埋めると祖先のコードになる。
    ANCESTOR_PREFIX_LENGTHS = [4, 6, 8, 10].freeze

    def index
      scope = Master::JfagyAllergen.all
      scope = scope.where(jfagy_code: params[:jfagy_code]) if params[:jfagy_code].present?
      # 階層レベル(1〜6)での絞り込み。上位階層のみ表示する用途を想定。
      scope = scope.where(level: params[:level]) if params[:level].present?
      # 領域での絞り込み。メタコード3桁目が F=食品、M=医薬品、N=非食品・非医薬品。
      scope = scope.where("substr(jfagy_code, 3, 1) = ?", params[:domain]) if params[:domain].present?
      # 階層プレフィックス(例: J9FA=農産食品の配下)での絞り込み。
      if params[:code_prefix].present?
        scope = scope.where("jfagy_code LIKE ?", "#{sanitize_like(params[:code_prefix])}%")
      end
      # 主要品目(MAINFLAG=1)のみに絞る。
      scope = scope.where(main_flag: "1") if params[:main_only].present?
      if params[:name].present?
        scope = flexible_name_match(scope, params[:name], %w[search_name search_kana])
      end

      result = paginate(scope)
      render json: result.merge(items: with_paths(result[:items]))
    end

    private

    # 各行に祖先(上位から順)を path として添える。木の見出し行としても選べるよう、祖先も行と同じ形で返す。
    # ページ内の祖先はまとめて 1 回で引く。
    def with_paths(items)
      ancestors_by_item = items.to_h { |item| [item.id, ancestor_codes(item.jfagy_code)] }
      ancestors = Master::JfagyAllergen.where(jfagy_code: ancestors_by_item.values.flatten.uniq).index_by(&:jfagy_code)

      items.map do |item|
        item.as_json.merge("path" => ancestors_by_item[item.id].filter_map { |code| ancestors[code]&.as_json })
      end
    end

    def ancestor_codes(code)
      return [] unless code.length == 12

      ANCESTOR_PREFIX_LENGTHS.map { |len| code[0, len].ljust(12, "0") }.uniq - [code]
    end
  end
end
