require "rails_helper"

RSpec.describe Reports::ReportText do
  describe ".wrap" do
    it "counts columns after replacing characters the font cannot draw" do
      expect(described_class.wrap("㈪㈪", 6, indent: false)).to eq([ "(月)(", "月)" ])
      expect(described_class.wrap("葛\u{E0100}城市", 6)).to eq([ "葛城市" ])
    end

    it "indents continued lines unless told otherwise" do
      expect(described_class.wrap("あいうえ", 6)).to eq([ "あいう", "　え" ])
      expect(described_class.wrap("あいうえ", 6, indent: false)).to eq([ "あいう", "え" ])
    end
  end

  # 見出しの欠字は値と違って誰も入力し直せないので、同梱のレイアウトは置き換えなしで刷れる文字だけにする。
  it "ships layouts whose captions the font can draw" do
    paths = Dir[Rails.root.join("lib/report_layouts/*.tlf"), Rails.root.join("db/seed_data/templates/*.tlf")]
    captions = paths.flat_map { |path| JSON.parse(File.read(path)).fetch("items").flat_map { |item| Array(item["texts"]) } }

    expect(captions).to be_present
    expect(captions.reject { |text| Reports::PrintableText.for_report(text) == text }).to be_empty
  end
end
