# 帳票の文字(値もレイアウトの見出しも)はすべて text_box を通る。字形の無い文字は知らせなく空白になるので、
# ここで置き換える(Reports::PrintableText)。
module ThinreportsPrintableText
  def text_box(content, x, y, w, h, attrs = {}, &block)
    text = Reports::PrintableText.for_report(content)
    # 1 行の枠は最初の改行までしか描かれない。
    text = text.tr("\n", " ") if attrs[:single]
    super(text, x, y, w, h, attrs, &block)
  end
end

Thinreports::BasicReport::Generator::PDF::Document.prepend(ThinreportsPrintableText)
