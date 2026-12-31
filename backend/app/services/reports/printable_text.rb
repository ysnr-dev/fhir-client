require "ttfunk"

module Reports
  # 帳票のフォントに字形が無い文字は、PDF では知らせなく空白になる(単位の「µ」、「≥」、「𠮷」など)。
  # 意味の変わらない字に置き換え、置き換えられない文字は呼び出し側に返す(様式の PDF は作成を止める)か、
  # 欠けたと分かる「〓」で出す(ThinReports の帳票。処方箋やラベルは止めると診療が止まる)。
  class PrintableText
    # 正規化(NFKC)では同じ字にならないもの。
    SUBSTITUTES = {
      "≥" => "≧", "≤" => "≦", "☐" => "□", "☑" => "■", "✔" => "✓", "◯" => "○", "⭕" => "○", "‑" => "-",
      "✕" => "×", "✖" => "×", "✗" => "×", "❌" => "×", "⌀" => "φ", "⁄" => "/", "∕" => "/"
    }.freeze
    MISSING_MARK = "〓"
    # 上付き・下付きの数字は、普通の数字にすると前後の数字とつながって別の値に読める(10⁶ → 106、SpO₂98 → SpO298)。
    SUPERSCRIPTS = /[⁰¹²³⁴-⁹⁺⁻⁼⁽⁾ⁿ]+/
    SUBSCRIPTS_BEFORE_DIGIT = /[₀-₉]+(?=[0-9０-９])/
    # 平方・立方の単位の 1 文字(㎠・㎥ など)。
    POWER_UNITS = /[㍸㍹㎟-㎦]/
    # 字形を持たない制御の文字。異体字の指定(variation selector)は外して標準の字形で出す。
    INVISIBLE = /[[:cntrl:]\p{Cf}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}&&[^\n]]/
    # Mac のファイル名などで分かれている濁点・半濁点。
    COMBINING_KANA_MARK = /[\u3099\u309A]/

    # ThinReports の帳票に刷る文字列。同梱の IPA フォント 4 種は字形のある文字が同じ。
    def self.for_report(text)
      @report ||= new(Thinreports::BasicReport::Generator::PDF::Font::BUILTIN_FONTS.fetch("IPAMincho"))
      @report.fill(text)
    end

    def initialize(font_path)
      @cmap = TTFunk::File.open(font_path.to_s).cmap.unicode.first
    end

    # [印字する文字列, 印字できない文字の配列(重複なし)]
    def convert(text)
      missing = []
      source = spell_out_digits(text.to_s.gsub(/\r\n?/, "\n").tr("\t", " "))
      converted = source.each_grapheme_cluster.map do |cluster|
        cluster = cluster.unicode_normalize(:nfc) if cluster.match?(COMBINING_KANA_MARK)
        printable(cluster) || begin
          missing << cluster
          block_given? ? yield(cluster) : cluster
        end
      end
      [ converted.join, missing.uniq ]
    end

    # 置き換えられない文字を「〓」にした文字列。
    def fill(text)
      convert(text) { MISSING_MARK }.first
    end

    private

    def spell_out_digits(text)
      text
        .gsub(SUPERSCRIPTS) { |run| drawable?(run) ? run : superscript(run) }
        .gsub(SUBSCRIPTS_BEFORE_DIGIT) { |run| drawable?(run) ? run : "#{run.unicode_normalize(:nfkc)} " }
        .gsub(POWER_UNITS) { |unit| drawable?(unit) ? unit : unit.unicode_normalize(:nfkc).tr("23", "²³") }
    end

    def superscript(run)
      plain = run.unicode_normalize(:nfkc).tr("−", "-")
      plain.match?(/[\dn]/) ? "^#{plain}" : plain
    end

    def printable(cluster)
      return cluster if drawable?(cluster)

      plain = cluster.gsub(INVISIBLE, "")
      candidates = [ plain, plain.gsub(/./) { |char| SUBSTITUTES.fetch(char, char) }, plain.unicode_normalize(:nfkc) ]
      candidates.find { |candidate| drawable?(candidate) }
    end

    def drawable?(string)
      string.each_char.all? { |char| char == "\n" || @cmap[char.ord].to_i.positive? }
    end
  end
end
