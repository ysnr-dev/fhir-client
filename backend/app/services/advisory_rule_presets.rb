require "csv"

# 施設の規則の記入例(docs/advisory-design.md §3.6)を、同梱の CSV から投入する。記入例なので無効で入る。
# 出す場所は「|」区切り、定期項目(maintenance)は JSON。同じコードの規則があれば触らない
# (施設で直した内容を戻さない)。only を渡すと、そのコードの行だけを入れる。
class AdvisoryRulePresets
  Result = Struct.new(:created, :kept, keyword_init: true)

  def self.load!(path, only: nil)
    result = Result.new(created: 0, kept: 0)
    CSV.foreach(path, headers: true) do |row|
      code = row["code"].to_s.strip
      next if code.blank? || (only && !only.include?(code))

      if Master::AdvisoryRule.exists?(code: code)
        result.kept += 1
        next
      end
      Master::AdvisoryRule.create!(
        code: code,
        name: row["name"],
        enabled: row["enabled"].to_s.strip == "true",
        display_order: row["display_order"].to_s.strip.presence&.to_i,
        severity: row["severity"],
        contexts: row["contexts"].to_s.split("|").map(&:strip).reject(&:empty?),
        expression: row["expression"],
        message: row["message"],
        detail: row["detail"].to_s.strip.presence,
        basis: row["basis"].to_s.strip.presence,
        maintenance: row["maintenance"].to_s.strip.presence && JSON.parse(row["maintenance"])
      )
      result.created += 1
    end
    result
  end
end
