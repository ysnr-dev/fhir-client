# 薬の群の書き方(薬効分類・ATC 分類・成分)から、当たる医薬品の scope を作る。
# データ抽出の展開(GET /master/medicines/codes)と薬剤群の「該当する医薬品」が同じ引き方を通る。
# 画面の照合(frontend/src/fhir/ingredientIndex.ts の ruleCodeMatches)と同じ結果になるようにそろえる。
class DrugCodeScope
  # 成分マスタは薬価基準コードの上 7 桁で持ち、規格で成分が変わる薬だけ上 9 桁で持つ。
  # 上 9 桁の行がある薬はそちらだけを見る(画面の照合と同じ引き方)。
  INGREDIENT_KEY_SQL = <<~SQL.squish.freeze
    CASE WHEN EXISTS (SELECT 1 FROM master_medicine_ingredients s WHERE s.code_prefix = LEFT(master_medicines.yakka_code, 9))
         THEN LEFT(master_medicines.yakka_code, 9) ELSE LEFT(master_medicines.yakka_code, 7) END
  SQL

  YJ_PREFIX = /\A\d{2,4}\z|\A\d{4}[0-9A-Z]{1,3}\z/
  ATC_PREFIX = /\A[A-HJ-Z]\d{2}[A-Z]{0,2}\z/
  INGREDIENT_ID = /\A\d{1,12}\z/
  RULE_INGREDIENT = /\AI(\d+)\z/

  class << self
    # 指定の和に当たる医薬品。どれも空なら nil(全件を返さない)。書式の違う値は捨てる。
    #   yj_prefixes     YJ コード(薬価基準コード)の先頭 2〜7 桁
    #   atc_prefixes    ATC 分類(2〜4 階層目。成分マスタで引く)
    #   ingredient_ids  成分の ID(成分マスタで引く。配合剤も当たる)
    def matching(yj_prefixes: [], atc_prefixes: [], ingredient_ids: [])
      scopes = [
        yj_scope(clean(yj_prefixes, YJ_PREFIX)),
        ingredient_scope(clean(atc_prefixes, ATC_PREFIX), clean(ingredient_ids, INGREDIENT_ID))
      ].compact
      scopes.reduce { |merged, scope| merged.or(scope) }
    end

    # 薬剤チェックの規則と同じ書き方のコード(`I` + 成分の ID・ATC 分類・YJ コードの先頭 4〜7 桁)の和。
    def matching_rule_codes(codes)
      ingredient_ids, rest = Array(codes).map(&:to_s).partition { |code| code.match?(RULE_INGREDIENT) }
      atc_prefixes, yj_prefixes = rest.partition { |code| code.match?(/\A[A-Z]/) }
      matching(yj_prefixes: yj_prefixes, atc_prefixes: atc_prefixes,
               ingredient_ids: ingredient_ids.map { |code| code[RULE_INGREDIENT, 1] })
    end

    # 薬剤群に入る医薬品(構成のどれかに当たり、除外のどれにも当たらない)。
    def drug_group(member_codes, exclude_codes)
      members = matching_rule_codes(member_codes)
      return Master::Medicine.none if members.nil?

      excludes = matching_rule_codes(exclude_codes)
      excludes ? members.where.not(id: excludes.select(:id)) : members
    end

    private

    def clean(values, pattern)
      Array(values).map { |value| value.to_s.strip }.select { |value| value.match?(pattern) }.uniq
    end

    def yj_scope(prefixes)
      return nil if prefixes.empty?

      Master::Medicine.where(prefixes.map { "master_medicines.yakka_code LIKE ?" }.join(" OR "), *prefixes.map { |p| "#{p}%" })
    end

    def ingredient_scope(atc_prefixes, ingredient_ids)
      return nil if atc_prefixes.empty? && ingredient_ids.empty?

      # atc_codes は空白区切りなので、先頭に空白を足して「空白 + 分類」で前方一致させる。
      rows = atc_prefixes.reduce(Master::MedicineIngredient.where(ingredient_id: ingredient_ids)) do |scope, prefix|
        scope.or(Master::MedicineIngredient.where("(' ' || atc_codes) LIKE ?", "% #{prefix}%"))
      end
      Master::Medicine.where("#{INGREDIENT_KEY_SQL} IN (?)", rows.select(:code_prefix))
    end
  end
end
