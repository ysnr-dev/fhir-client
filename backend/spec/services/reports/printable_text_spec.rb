require "rails_helper"

RSpec.describe Reports::PrintableText do
  subject(:printable) { described_class.new(Reports::DocumentFormRenderer::FONT_PATH) }

  it "keeps text the font can draw" do
    text = "髙﨑 太郎\n①㎎㎡℃ ｶﾞ ✓ 〜"
    expect(printable.convert(text)).to eq([ text, [] ])
  end

  it "replaces characters with an equivalent the font has" do
    expect(printable.convert("5 µg ≥3 ≤4 10㎖ SpO₂ ☑☐").first).to eq("5 μg ≧3 ≦4 10ml SpO2 ■□")
  end

  it "drops invisible characters and composes separated voicing marks" do
    expect(printable.convert("葛\u{E0100}城\u200B\tか\u3099ん\r\n次")).to eq([ "葛城 がん\n次", [] ])
  end

  it "reports characters it cannot replace" do
    expect(printable.convert("𠮷田と𠮷川 👍").last).to eq([ "𠮷", "👍" ])
  end

  it "keeps superscript and subscript digits from running into other digits" do
    expect(printable.convert("5×10⁶/L 10¹⁰ 10⁻³ 10³ Na⁺ Ca²⁺").first).to eq("5×10^6/L 10^10 10^-3 10³ Na+ Ca^2+")
    expect(printable.convert("SpO₂98% SpO₂ 98%").first).to eq("SpO2 98% SpO2 98%")
    expect(printable.convert("5㎥ 3㎠ 2⅛")).to eq([ "5m³ 3cm² 2⅛", [ "⅛" ] ])
  end

  it "marks characters it cannot replace in reports" do
    expect(described_class.for_report("𠮷田 5µg\n👨‍👩‍👧")).to eq("〓田 5μg\n〓")
  end
end
