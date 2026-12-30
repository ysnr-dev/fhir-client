module Master
  # 内服の用量表(master_regimen_drugs.dose_table)の読み取り。体表面積の区分ごとの 1 回量を、減量の段階ごとに持つ。
  # 添付文書では標準量と減量段階で体表面積の区切りが違う(カペシタビンなど)ので、区分は段階ごとに持つ。
  # 形は frontend の fhir/regimenDoseTable.ts と同じ。設計は docs/chemo-regimen-design.md §8.35。
  class RegimenDoseTable
    Level = Struct.new(:name, :rows, keyword_init: true)
    Row = Struct.new(:under, :dose, keyword_init: true)

    # 下書きでも通さない形の崩れ(読み取りが落ちるもの)か。値の抜けや順序は problems で見る。
    def self.malformed?(raw)
      levels = raw.is_a?(Hash) ? raw["levels"] : nil
      return true unless levels.is_a?(Array)

      levels.any? do |level|
        !level.is_a?(Hash) || !level["name"].is_a?(String) || !level["rows"].is_a?(Array) ||
          level["rows"].any? { |row| !row.is_a?(Hash) || [row["under"], row["dose"]].any? { |v| !v.nil? && !v.is_a?(Numeric) } }
      end
    end

    attr_reader :levels

    def initialize(raw)
      @levels = Array(raw&.dig("levels")).map do |level|
        Level.new(name: level["name"].to_s.strip,
                  rows: Array(level["rows"]).map { |row| Row.new(under: row["under"], dose: row["dose"]) })
      end
    end

    def level_names
      levels.map(&:name)
    end

    # 段階(添字)と体表面積から 1 回量。
    def dose_at(level_index, bsa)
      levels[level_index]&.rows&.find { |row| row.under.nil? || bsa < row.under }&.dose
    end

    # 区分の境目(全段階)。
    def bounds
      levels.flat_map { |level| level.rows.filter_map(&:under) }.uniq.sort
    end

    # 表としておかしい所。空なら使える。
    def problems
      return ["用量表がありません"] if levels.empty?

      messages = []
      messages << "用量表の段階の名称がありません" if level_names.any?(&:blank?)
      messages << "用量表の段階の名称が重複しています" if level_names.uniq.size != level_names.size
      messages + levels.flat_map { |level| level_problems(level) }.uniq
    end

    # 帳票に刷る 1 段階 1 行の文。「標準: 1.36 m² 未満 1200 mg、1.36〜1.66 m² 1500 mg、1.66 m² 以上 1800 mg」
    def lines(unit)
      levels.map do |level|
        cells = level.rows.each_with_index.map do |row, index|
          lower = index.zero? ? nil : level.rows[index - 1].under
          [range_label(lower, row.under), "#{Reports::RegimenNumber.format(row.dose)} #{unit}".strip].compact_blank.join(" ")
        end
        "#{level.name}: #{cells.join('、')}"
      end
    end

    private

    def level_problems(level)
      label = "用量表の「#{level.name}」"
      return ["#{label}に区分がありません"] if level.rows.empty?

      unders = level.rows.map(&:under)
      upper = unders[0...-1]
      messages = []
      messages << "#{label}の最後の区分に体表面積の上限があります" unless unders.last.nil?
      if upper.any?(&:nil?)
        messages << "#{label}に体表面積の無い区分があります"
      elsif upper.any? { |v| v <= 0 } || upper.each_cons(2).any? { |a, b| a >= b }
        messages << "#{label}の体表面積が小さい順になっていません"
      end
      messages << "#{label}に 1 回量の無い区分があります" if level.rows.any? { |row| row.dose.nil? || row.dose.negative? }
      messages
    end

    def range_label(lower, upper)
      low = Reports::RegimenNumber.format(lower)
      high = Reports::RegimenNumber.format(upper)
      return "#{low}〜#{high} m²" if low.present? && high.present?
      return "#{high} m² 未満" if high.present?

      low.present? ? "#{low} m² 以上" : ""
    end
  end
end
