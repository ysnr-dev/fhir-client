# 医薬品の名称検索(GET /master/medicines の name)。docs/features/medication.md「医薬品の検索」。
#
# 規格違い・名称類似の取り違えを減らすため、ほかのマスタの検索(BaseController#flexible_name_match)とは
# 次の点が違う。表記ゆれの正規化は SearchNormalizer と同じ(数字にはさまれた空白だけは残す)。
#   - 数字は前後の桁まで見て一致させる(「5」は「50」「2.5」に当たらない。「5%」は「50%」に当たらない)
#   - 販売名・読み・一般名のほか、成分マスタの成分名でも当たる(注射薬の大半は一般名の記載を持たない)
#   - 先頭が一致する薬、単剤、規格の小さい順に並べる
class MedicineNameSearch
  # 数字(%付きはまとめて 1 語)・英字・それ以外の文字に分ける。記号は区切りとして捨てる。
  TOKEN = /\d+(?:\.\d+)?%?|[a-z]+|[^a-z\d[:space:][:punct:]\p{S}]+/
  NUMBER = /\A\d/

  HIRAGANA = ("ぁ".."ゖ").to_a.join.freeze
  # 成分名を search_name などと同じ形(SearchNormalizer.normalize)にそろえる。
  INGREDIENT_NAME_SQL = "translate(regexp_replace(lower(normalize(i.name_ja, NFKC)), '[[:space:]・]+', '', 'g'), " \
                        "'#{HIRAGANA}', '#{HIRAGANA.tr('ぁ-ゖ', 'ァ-ヶ')}')".freeze

  # 販売名のうち薬の名前と剤形の境目を見つけるための語。
  FORM_WORDS = "(od|cr|la|sr|xr|er|徐放|腸溶|口腔内崩壊)?" \
               "(錠|カプセル|散|細粒|顆粒|ドライシロップ|ds|シロップ|内用|ゼリー|原末|末|液|" \
               "注|静注|筋注|皮下注|点滴|点眼|点鼻|点耳|眼軟膏|軟膏|クリーム|ローション|ゲル|" \
               "テープ|パップ|坐剤|坐薬|吸入|スプレー|外用)".freeze

  # 配合剤と、溶解液・バッグなどが付いたキット。「貼付」は除く。
  COMBINATION_SQL = "(COALESCE(master_medicines.search_name, '') LIKE '%配合%' " \
                    "OR COALESCE(master_medicines.search_generic, '') LIKE '%配合%' " \
                    "OR COALESCE(master_medicines.search_name, '') ~ '(^|[^貼])付' " \
                    "OR (SELECT COUNT(DISTINCT i.ingredient_id) FROM master_medicine_ingredients i " \
                    "WHERE i.code_prefix = #{DrugCodeScope::INGREDIENT_KEY_SQL}) > 1)".freeze

  BRAND_TEXT_SQL = "regexp_replace(COALESCE(master_medicines.search_name, ''), '^注射用', '')".freeze
  GENERIC_TEXT_SQL = "regexp_replace(COALESCE(master_medicines.search_generic, ''), '^【般】', '')".freeze

  # generic: 一般名(【般】〜)の行を探すとき true。
  def initialize(query, generic: false)
    @query = query.to_s
    @generic = generic
    @tokens = Master::SearchNormalizer.fold(@query).scan(TOKEN)
  end

  # すべての語に当たる医薬品に絞る。一般名の行は、同じ一般名処方コードの銘柄が当たれば残す(商品名でも引ける)。
  #   brands  一般名の行の元になる銘柄の scope
  def filter(scope, brands: nil)
    return scope if @query.blank?
    return scope.none if @tokens.empty?
    return scope.where(generic_name_code: matching(brands).select(:generic_name_code)) if @generic

    matching(scope)
  end

  # 並び順。名称の一致のしかた → 単剤・配合剤 → 薬の名前 → 剤形 → 規格の小さい順。
  def order(scope)
    clauses = [rank_sql, COMBINATION_SQL, *natural_order_sql].compact
    scope.order(*clauses.map { |sql| Arel.sql(sql) })
  end

  # 並び順(条件を入れずに一覧するとき)。薬の名前 → 剤形 → 規格の小さい順。
  def order_by_name(scope)
    scope.order(*natural_order_sql.map { |sql| Arel.sql(sql) })
  end

  # 並び順(同じ成分の薬の一覧)。text(検索用に正規化した名称)の規格違い → 同じ名前の薬 → 残り。その中は order と同じ。
  def order_similar(scope, text)
    column = @generic ? GENERIC_TEXT_SQL : BRAND_TEXT_SQL
    reference = quote(text.to_s.sub(/\A(注射用|【般】)/, ""))
    same_name = "#{base_sql(column)} = #{base_sql(reference)}"
    same_maker = "#{maker_sql(column)} IS NOT DISTINCT FROM #{maker_sql(reference)}"
    rank = "CASE WHEN #{same_name} AND #{same_maker} THEN 0 WHEN #{same_name} THEN 1 ELSE 2 END"
    order(scope.order(Arel.sql(rank)))
  end

  private

  # 名称のうち、剤形や規格より前の薬の名前。
  def base_sql(text)
    "regexp_replace(#{text}, '(#{FORM_WORDS}|[0-9]).*$', '')"
  end

  # 名称に付く屋号(「サワイ」など)。無ければ NULL。
  def maker_sql(text)
    "substring(#{text} from '「[^」]*」')"
  end

  def matching(scope)
    @tokens.reduce(scope) { |narrowed, token| narrowed.where(token_sql(token)) }
  end

  def token_sql(token)
    if token.match?(NUMBER)
      # 読み(search_kana)は 20 文字ほどで切れていて数字が途中で終わることがあるので見ない。
      # % で終わる語は桁が続かないので、直後の数字(「20%5mL」)を見ない。
      boundary = token.end_with?("%") ? "" : "(?![0-9]|\\.[0-9])"
      pattern = quote("(?<![0-9.])#{token.gsub('.', '\\.')}#{boundary}")
      return "(master_medicines.search_name ~ #{pattern} OR master_medicines.search_generic ~ #{pattern})"
    end

    pattern = quote("%#{like(token)}%")
    clauses = %w[search_name search_kana search_generic].map { |column| "master_medicines.#{column} LIKE #{pattern}" }
    # 英字だけの語(mg・na・od など)は成分名では探さない。
    clauses << ingredient_sql(pattern) unless token.match?(/\A[a-z]/)
    "(#{clauses.join(' OR ')})"
  end

  # 成分名が当たる医薬品。成分マスタに上 9 桁の行がある薬は、上 7 桁の行では引かない(DrugCodeScope と同じ引き方)。
  # 成分マスタは数千行なので、当たるコードを先に引いてから医薬品を絞る。
  def ingredient_sql(pattern)
    @ingredient_sql ||= {}
    @ingredient_sql[pattern] ||= begin
      prefixes = Master::MedicineIngredient.from("master_medicine_ingredients i")
                                           .where("#{INGREDIENT_NAME_SQL} LIKE #{pattern}")
                                           .distinct.pluck("i.code_prefix")
      if prefixes.empty?
        "FALSE"
      else
        list = "(#{prefixes.map { |prefix| quote(prefix) }.join(', ')})"
        "(LEFT(master_medicines.yakka_code, 9) IN #{list} OR (LEFT(master_medicines.yakka_code, 7) IN #{list} " \
          "AND #{DrugCodeScope::INGREDIENT_KEY_SQL} IN #{list}))"
      end
    end
  end

  # 一致のしかた(小さいほど上)。数字だけの検索では付けない。
  def rank_sql
    lead = @tokens.find { |token| !token.match?(NUMBER) }
    return if lead.nil?

    head = quote("#{like(lead)}%")
    anywhere = quote("%#{like(lead)}%")
    if @generic
      return "CASE WHEN #{GENERIC_TEXT_SQL} LIKE #{head} THEN 0 " \
             "WHEN master_medicines.search_generic LIKE #{anywhere} THEN 1 ELSE 2 END"
    end

    "CASE WHEN #{BRAND_TEXT_SQL} LIKE #{head} OR master_medicines.search_kana LIKE #{head} THEN 0 " \
      "WHEN (#{GENERIC_TEXT_SQL} LIKE #{head} OR #{ingredient_sql(head)}) AND NOT #{COMBINATION_SQL} THEN 1 " \
      "WHEN master_medicines.search_name LIKE #{anywhere} OR master_medicines.search_kana LIKE #{anywhere} THEN 2 " \
      "ELSE 3 END"
  end

  def natural_order_sql
    text = @generic ? GENERIC_TEXT_SQL : BRAND_TEXT_SQL
    base = base_sql(text)
    form = "substring(substr(#{text}, length(#{base}) + 1) from '^[^0-9]*')"
    strength = "regexp_match(#{text}, '([0-9]+(?:\\.[0-9]+)?)(mg|μg|mcg|g|%)')"
    dose = "(#{strength})[1]::numeric * CASE (#{strength})[2] WHEN 'g' THEN 1000 " \
           "WHEN 'μg' THEN 0.001 WHEN 'mcg' THEN 0.001 ELSE 1 END"
    [
      "#{base} COLLATE \"C\"",
      "master_medicines.dosage_form",
      "length(#{form})",
      "#{form} COLLATE \"C\"",
      "#{dose} NULLS LAST",
      "#{text} COLLATE \"C\""
    ]
  end

  def like(text)
    ActiveRecord::Base.sanitize_sql_like(text)
  end

  def quote(value)
    ActiveRecord::Base.connection.quote(value)
  end
end
