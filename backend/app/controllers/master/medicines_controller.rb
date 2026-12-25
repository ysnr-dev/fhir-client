module Master
  class MedicinesController < BaseController
    include GenerationImportable
    before_action :set_record, only: %i[show update destroy]

    def index
      # 一般名検索(処方オーダーの一般名処方用)。銘柄ではなく、一般名処方マスタ由来の
      # 一般名(【般】付き)を1件ずつ返す。レスポンス形は銘柄検索と同じ。
      if params[:generic] == "true"
        # 名称は一般名のほか、その一般名の銘柄の販売名でも引ける。
        search = MedicineNameSearch.new(params[:name], generic: true)
        scope = search.filter(generic_medicines, brands: generic_brands)
        scope = scope.where(generic_name_code: params[:medicine_code].split(",")) if params[:medicine_code].present?
        scope = filter_by_similarity(scope, "generic_name_code")
        scope = scope.where(dosage_form: params[:dosage_form]) if params[:dosage_form].present?
        scope = filter_by_yakko_code(scope, "generic_name_code")
        scope = filter_by_yakko_name(scope, params[:yakko_name], code_column: "generic_name_code") if params[:yakko_name].present?
        scope = filter_by_adoption(scope, GENERIC_ADOPTED_SQL)
        return render json: paginate(sort_searched(scope, search))
      end

      # 同じコードの世代から、基準日(投与開始日 available_on、省略は今日)のものを 1 行ずつ返す。
      # medicine_code はカンマ区切りで複数指定できる(保存済みのオーダーの薬をまとめて引き直すとき)。
      # その日に有効な世代が無いコードも最も近い世代で返す。検索は、その日に有効な薬だけを出し、
      # 選定療養の行(名称の末尾が「（選）」)は出さない。
      scope = if params[:medicine_code].present?
                medicines_with_type(Master::Medicine.resolved_on(on_date, codes: params[:medicine_code].split(",")))
              else
                medicines_with_type(Master::Medicine.on(on_date).where(NOT_SELECTIVE_TREATMENT_SQL))
              end
      scope = scope.where(yakka_code: params[:yakka_code]) if params[:yakka_code].present?
      # 剤形区分(1:内用薬、4:注射薬、6:外用薬、8:歯科用薬剤)。注射オーダーの医薬品検索で使う。
      scope = scope.where(dosage_form: params[:dosage_form]) if params[:dosage_form].present?
      # 造影剤区分(0:該当しない、1:造影剤、2:造影の補助剤=発泡顆粒・腸管洗浄剤)。
      # 放射線検査の造影剤選択で使う。剤形では絞れない(経口造影剤は内用薬のため)。
      scope = scope.where.not(contrast_medium_category: [nil, "", "0"]) if params[:contrast_medium] == "true"
      search = MedicineNameSearch.new(params[:name])
      scope = filter_by_similarity(search.filter(scope), "yakka_code")
      # 薬効分類は YJコード(yakka_code)の上4桁。番号の先頭 / 名称検索の2通りで絞り込む。
      scope = filter_by_yakko_code(scope, "yakka_code")
      scope = filter_by_yakko_name(scope, params[:yakko_name]) if params[:yakko_name].present?
      scope = filter_by_adoption(scope, ADOPTED_SQL)
      scope = available_on(scope)

      render json: paginate(sort_searched(scope, search))
    end

    # 使えなくなった薬の代替薬(薬剤付加情報の代替薬。docs/lot-number-design.md §1.5)。処方の DO・セットの展開が使う。
    #   medicine_code  調べる薬(カンマ区切り)
    #   on             オーダーの投与開始日(YYYY-MM-DD。省略は今日)
    #   internal       院内で調剤するオーダーか(true なら採用中止日も見る)
    # 応答は、置き換える薬だけの 医薬品コード → { reason: "discontinued" | "abolished", medicine: 代替薬の行 }。
    def substitutes
      day = params[:on].to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? params[:on] : FacilityClock.today.iso8601
      resolved = Master::MedicineSubstitution.new(day: day, internal: params[:internal] == "true")
                                             .resolve(code_list(:medicine_code, /\A\d{9}\z/))
      medicines = medicines_with_type(Master::Medicine.resolved_on(Date.iso8601(day), codes: resolved.values.map { |r| r[:code] }))
                  .index_by(&:medicine_code)
      render json: resolved.transform_values { |r| { reason: r[:reason], medicine: medicines[r[:code]] } }
    end

    # 薬の群に当たる医薬品コードを全件返す(データ抽出の「薬効分類・ATC 分類・成分で指定」を実行時に展開する。
    # docs/data-extract-design.md)。廃止された薬も過去のオーダーにあるので含める。どの指定もカンマ区切りで
    # 複数指定でき、和をとる。
    #   yakko_prefix   薬効分類(YJ コードの先頭 2〜7 桁)
    #   atc_prefix     ATC 分類(2〜4 階層目。成分マスタで引く)
    #   ingredient_id  成分の ID(成分マスタで引く。配合剤も当たる)
    #   drug_group     薬剤群のコード(群の構成に当たり、除外に当たらない薬。マスタに無い群は何にも当たらない)
    def codes
      groups = Master::DrugGroup.where(code: params[:drug_group].to_s.split(",").map(&:strip))
      scope = [
        DrugCodeScope.matching(yj_prefixes: params[:yakko_prefix].to_s.split(","),
                               atc_prefixes: params[:atc_prefix].to_s.split(","),
                               ingredient_ids: params[:ingredient_id].to_s.split(",")),
        *groups.map { |group| DrugCodeScope.drug_group(group.member_codes, group.exclude_codes) }
      ].compact.reduce { |merged, part| merged.or(part) }
      return render json: { codes: [] } if scope.nil?

      render json: { codes: scope.distinct.order(:medicine_code).pluck(:medicine_code) }
    end

    private

    # 世代を選ぶ基準日。オーダーの投与開始日(available_on)、無ければ今日。
    def on_date
      @on_date ||= Date.iso8601(params[:available_on].to_s)
    rescue Date::Error
      @on_date = FacilityClock.today
    end

    # similar_to(レセプト電算コードか一般名処方コード)の薬。オーダーの薬の「変更」で、同じ成分の薬を先に出すのに使う。
    def similar_medicine
      return if params[:similar_to].blank?

      @similar_medicine ||= Master::Medicine.resolved_on(on_date, codes: [params[:similar_to]]).first ||
                            Master::Medicine.on(on_date).find_by(generic_name_code: params[:similar_to])
    end

    # similar_to の薬と、成分・投与経路(YJ コード体系の上 7 桁)が同じ薬に絞る。その薬自身は出さない。
    def filter_by_similarity(scope, code_column)
      return scope if params[:similar_to].blank?

      code = similar_medicine&.yakka_code.presence || similar_medicine&.generic_name_code
      return scope.none if code.to_s.length < 7

      own_column = code_column == "generic_name_code" ? "generic_name_code" : "medicine_code"
      scope.where("LEFT(master_medicines.#{code_column}, 7) = ?", code.first(7))
           .where.not(own_column => params[:similar_to])
    end

    # 名称か薬効分類で探したときは、似た名称・規格を見分けやすい順に並べる。
    def sort_searched(scope, search)
      if similar_medicine
        text = params[:generic] == "true" ? similar_medicine.search_generic : similar_medicine.search_name
        return search.order_similar(scope, text)
      end
      return search.order(scope) if [params[:name], params[:yakko_code], params[:yakko_name]].any?(&:present?)

      # 採用薬は、条件を入れなくても全体を見渡せるよう名前順に並べる。
      params[:adopted] == "true" ? search.order_by_name(scope) : scope
    end

    def code_list(name, pattern)
      params[name].to_s.split(",").map(&:strip).select { |value| value.match?(pattern) }.uniq
    end

    # 院内採用薬(薬剤付加情報)。EXISTS なので件数(paginate の COUNT)を増やさない。
    ADOPTED_SQL = "EXISTS (SELECT 1 FROM master_medicine_attributes a " \
                  "WHERE a.medicine_code = master_medicines.medicine_code " \
                  "AND a.settings->>'adopted' = 'true' " \
                  "AND COALESCE(a.settings->>'discontinued_on', '9999-12-31') > :day)".freeze
    # 一般名の行は、同じ一般名処方コードの銘柄が 1 つでも採用薬なら採用薬とみなす。
    GENERIC_ADOPTED_SQL = "EXISTS (SELECT 1 FROM master_medicine_attributes a " \
                          "JOIN master_medicines m ON m.medicine_code = a.medicine_code " \
                          "WHERE m.generic_name_code = master_medicines.generic_name_code " \
                          "AND a.settings->>'adopted' = 'true' " \
                          "AND COALESCE(a.settings->>'discontinued_on', '9999-12-31') > :day)".freeze

    # 選定療養区分 2 は、長期収載品を患者の希望で使うときの請求用の行(元の薬と同じ薬を、名称の末尾に
    # 「（選）」を付けた別コードで持つ)。オーダーでは元の薬を選ぶ。
    NOT_SELECTIVE_TREATMENT_SQL = "master_medicines.selective_treatment_category IS DISTINCT FROM '2'".freeze

    # available_on(YYYY-MM-DD。オーダーの投与開始日)にもう使えない薬を外す。廃止年月日・経過措置年月日は
    # その薬を使える最後の日(YYYYMMDD)で、8 桁でない値("0"・空)は期限なしを表す。
    AVAILABLE_ON_SQL = %w[abolished_on transitional_measure_on].map { |column|
      "(master_medicines.#{column} IS NULL OR master_medicines.#{column} !~ '^[0-9]{8}$' " \
        "OR master_medicines.#{column} >= :day)"
    }.join(" AND ").freeze

    def available_on(scope)
      day = params[:available_on].to_s
      return scope unless day.match?(/\A\d{4}-\d{2}-\d{2}\z/)

      scope.where(AVAILABLE_ON_SQL, day: day.delete("-"))
    end

    # adopted=true で院内採用薬だけに絞る。採用中止日が available_on(省略は今日)以前の薬は外す。
    def filter_by_adoption(scope, sql)
      return scope unless params[:adopted] == "true"

      day = params[:available_on].to_s
      scope.where(sql, day: day.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? day : FacilityClock.today.iso8601)
    end

    # 院内フォーミュラリの印(docs/formulary-design.md)。検索結果の各行に、
    # 推奨順位(複数の群に載っていれば最小)とその群の名前を添える。
    # 相関サブクエリなので JOIN と違い件数(paginate の COUNT)を増やさない。
    FORMULARY_RANK_SQL = "(SELECT MIN(fe.rank) FROM master_formulary_entries fe " \
                         "WHERE fe.medicine_code = master_medicines.medicine_code)".freeze
    FORMULARY_GROUP_NAME_SQL = "(SELECT g.name FROM master_formulary_entries fe " \
                               "JOIN master_formulary_groups g ON g.id = fe.formulary_group_id " \
                               "WHERE fe.medicine_code = master_medicines.medicine_code " \
                               "ORDER BY fe.rank, fe.id LIMIT 1)".freeze
    # 一般名の行は、同じ一般名処方コードの銘柄が 1 つでも載っていれば推奨とみなす。
    GENERIC_FORMULARY_RANK_SQL = "(SELECT MIN(fe.rank) FROM master_formulary_entries fe " \
                                 "JOIN master_medicines m ON m.medicine_code = fe.medicine_code " \
                                 "WHERE m.generic_name_code = master_medicines.generic_name_code)".freeze
    GENERIC_FORMULARY_GROUP_NAME_SQL = "(SELECT g.name FROM master_formulary_entries fe " \
                                       "JOIN master_medicines m ON m.medicine_code = fe.medicine_code " \
                                       "JOIN master_formulary_groups g ON g.id = fe.formulary_group_id " \
                                       "WHERE m.generic_name_code = master_medicines.generic_name_code " \
                                       "ORDER BY fe.rank, fe.id LIMIT 1)".freeze

    # 用量入力の初期単位にする包装単位(投与量換算マスタの包装単位の行。複数あれば先に登録したもの)。
    PACKAGE_UNIT_SQL = "(SELECT c.from_unit FROM master_medicine_dose_conversions c " \
                       "WHERE c.medicine_code = master_medicines.medicine_code AND c.kind = 'package' " \
                       "ORDER BY c.id LIMIT 1)".freeze

    # 薬効分類名称(yakko_name)と薬効分類番号(yakko_code=YJ上4桁)を各医薬品に付与する。
    # master_medicine_types.code は一意なので LEFT JOIN で件数は増えない。
    # yj_code(個別医薬品コード)は医薬品マスタに無いため、HOTコードマスタを
    # レセプト電算コード(medicine_code = receipt_code_1)で引く相関サブクエリで付与する。
    # 1件に複数の包装(HOT行)が対応しうるが個別医薬品コードは同一なので LIMIT 1 でよく、
    # JOIN と違い件数(paginate の COUNT)を増やさない。
    def medicines_with_type(base)
      base
        .joins("LEFT JOIN master_medicine_types ON master_medicine_types.code = LEFT(master_medicines.yakka_code, 4)")
        .select(
          "master_medicines.*",
          "LEFT(master_medicines.yakka_code, 4) AS yakko_code",
          "master_medicine_types.name AS yakko_name",
          "(SELECT hc.individual_medicine_code FROM master_hot_codes hc " \
          "WHERE hc.receipt_code_1 = master_medicines.medicine_code " \
          "AND hc.individual_medicine_code <> '' LIMIT 1) AS yj_code",
          "#{FORMULARY_RANK_SQL} AS formulary_rank",
          "#{FORMULARY_GROUP_NAME_SQL} AS formulary_group_name",
          "#{PACKAGE_UNIT_SQL} AS package_unit",
        )
    end

    # 一般名処方の候補の元になる銘柄。使える銘柄が 1 つも残っていない一般名は出さない。
    def generic_brands
      available_on(Master::Medicine.on(on_date))
        .where.not(generic_name_code: [nil, ""])
        .where.not(generic_name_description: [nil, ""])
    end

    # 一般名処方(【般】〜)の候補。医薬品マスタの一般名処方コード・一般名記載を、
    # コードごとに 1 件へまとめて返す(同じ一般名に多数の銘柄がぶら下がるため)。
    # 一般名には薬価・YJコード・剤形が一意に定まらない項目があるので、代表行
    # (コードごとの最小 id)の値をそのまま使い、無い項目は NULL で返す。
    # 呼び出し側が銘柄と取り違えないよう generic=true を立てる。
    def generic_medicines
      Master::Medicine
        .where(id: generic_brands.group(:generic_name_code).select("MIN(id)"))
        .joins("LEFT JOIN master_medicine_types ON master_medicine_types.code = LEFT(master_medicines.generic_name_code, 4)")
        .select(
          "master_medicines.id",
          "master_medicines.generic_name_code AS medicine_code",
          "master_medicines.generic_name_description AS name",
          "NULL AS name_kana",
          "master_medicines.unit_code",
          "master_medicines.unit_name",
          "master_medicines.dosage_form",
          "NULL AS injection_volume",
          "NULL AS yakka_code",
          "NULL AS price",
          "master_medicines.generic_name_description",
          # 規制区分・製品区分は代表行の値をそのまま返す(同じ一般名の銘柄間で変わらない)。
          "master_medicines.narcotic_category",
          "master_medicines.biological_product_flag",
          "master_medicines.contrast_medium_category",
          "NULL AS abolished_on",
          "LEFT(master_medicines.generic_name_code, 4) AS yakko_code",
          "master_medicine_types.name AS yakko_name",
          "NULL AS yj_code",
          "#{GENERIC_FORMULARY_RANK_SQL} AS formulary_rank",
          "#{GENERIC_FORMULARY_GROUP_NAME_SQL} AS formulary_group_name",
          "TRUE AS generic",
        )
    end

    # 薬効分類番号の先頭 1〜4 桁での絞り込み。番号でない値は何にも当たらない。
    def filter_by_yakko_code(scope, code_column)
      code = params[:yakko_code].to_s
      return scope if code.blank?
      return scope.none unless code.match?(/\A\d{1,4}\z/)

      scope.where("master_medicines.#{code_column} LIKE ?", "#{code}%")
    end

    # 薬効分類名称での絞り込み。名称を表記ゆれ吸収検索で該当コードに解決し、
    # その薬効分類番号(4桁)を持つ医薬品に絞る。一般名検索では薬価コードの代わりに
    # 一般名処方コードの上4桁を見る(どちらも YJ コード体系で上4桁が薬効分類番号)。
    def filter_by_yakko_name(scope, query, code_column: "yakka_code")
      codes = flexible_name_match(Master::MedicineType.all, query, %w[search_name]).pluck(:code)
      return scope.none if codes.empty?

      scope.where("LEFT(master_medicines.#{code_column}, 4) IN (?)", codes)
    end
  end
end
