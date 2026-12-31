require "ttfunk"

module Reports
  # 帳票のフォントに字形が無い文字は、PDF では知らせなく空白になる(単位の「µ」、「≥」、「𠮷」など)。
  # 意味の変わらない字に置き換え、置き換えられない文字は呼び出し側に返す。
  class PrintableText
    # 正規化(NFKC)では同じ字にならないもの。
    SUBSTITUTES = {
      "≥" => "≧", "≤" => "≦", "☐" => "□", "☑" => "■", "✔" => "✓", "◯" => "○", "‑" => "-"
    }.freeze
    # 字形を持たない制御の文字。異体字の指定(variation selector)は外して標準の字形で出す。
    INVISIBLE = /[[:cntrl:]\p{Cf}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}&&[^\n]]/
    # Mac のファイル名などで分かれている濁点・半濁点。
    COMBINING_KANA_MARK = /[\u3099\u309A]/

    def initialize(font_path)
      @cmap = TTFunk::File.open(font_path.to_s).cmap.unicode.first
    end

    # [印字する文字列, 印字できない文字の配列(重複なし)]
    def convert(text)
      missing = []
      source = text.to_s.gsub(/\r\n?/, "\n").tr("\t", " ")
      converted = source.each_grapheme_cluster.map do |cluster|
        cluster = cluster.unicode_normalize(:nfc) if cluster.match?(COMBINING_KANA_MARK)
        printable(cluster) || begin
          missing << cluster
          cluster
        end
      end
      [ converted.join, missing.uniq ]
    end

    private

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
