require "rails_helper"
require "pdf/inspector"

RSpec.describe Reports::InjectionLabelRenderer do
  let(:order) do
    { "id" => "3f2a9c01-b7d4-4e5f-8a90-123456789abc",
      "meta" => { "versionId" => "5" },
      "authoredOn" => "2026-08-29T17:05:10+09:00",
      "occurrenceDateTime" => "2026-08-30",
      "category" => [{ "coding" => [{ "system" => InjectionReport::INJECTION_CATEGORY_SYSTEM, "code" => "emergency" }] }] }
  end
  let(:patient) do
    { "birthDate" => "1990-01-01", "gender" => "male",
      "name" => [{ "family" => "テスト", "given" => ["太郎"] }], "identifier" => [{ "value" => "2" }] }
  end

  def rp(number, names, times: [])
    InjectionReport::RpGroup.new(
      rp_number: number, usage_type: "点滴", route: "静脈内", site: "", method: "", line: "", rate: 100,
      start_times: times, usage_comment: "",
      medicines: names.each_with_index.map do |name, i|
        InjectionReport::MedicineLine.new(order_in_rp: i + 1, name: name, dose: 1, unit: "袋", comment: nil)
      end
    )
  end

  it "prints one label page per RP" do
    pdf = described_class.render([{ layout_path: InjectionReport::LABEL_LAYOUT_PATH, order: order, patient: patient,
                                    rps: [rp(1, %w[生理食塩液 KCL], times: ["10:00"]), rp(2, ["セファゾリン"])] }])
    pages = PDF::Inspector::Page.analyze(pdf).pages.map { |p| p[:strings].join }
    expect(pages.size).to eq(2)
    # スペースを含まない断片で照合する(字送りとして消えることがある)。
    expect(pages[0]).to include("RP1").and include("生理食塩液").and include("KCL").and include("10:00")
    expect(pages[1]).to include("RP2").and include("セファゾリン")
    expect(pages[0]).to include("太郎")
    # RP バーコードの文字列(オーダー id の先頭 12 桁 + RP 番号 + オーダーの版)。
    expect(pages[0]).to include("INJ-3F2A9C01B7D4-1-5")
    expect(pages[1]).to include("INJ-3F2A9C01B7D4-2-5")
    # 注射日は occurrenceDateTime。登録日時(authoredOn)の日付ではない。
    expect(pages[0]).to include("2026/08/30")
    expect(pages[0]).not_to include("2026/08/29")
  end

  it "splits an RP that does not fit the medicine lines into numbered labels" do
    names = %w[ブドウ糖液 アミノ酸液 ビタミン剤 微量元素 塩化ナトリウム]
    pdf = described_class.render([{ layout_path: InjectionReport::LABEL_LAYOUT_PATH, order: order, patient: patient,
                                    rps: [rp(1, names), rp(2, names.first(4))] }])
    pages = PDF::Inspector::Page.analyze(pdf).pages.map { |p| p[:strings].join }
    expect(pages.size).to eq(3)
    expect(pages[0]).to include("ブドウ糖液").and include("ビタミン剤").and include("1/2枚").and include("全5剤")
    expect(pages[0]).not_to include("微量元素")
    expect(pages[1]).to include("微量元素").and include("塩化ナトリウム").and include("2/2枚")
    # 続きのラベルも同じ RP のバーコードで照合できる。
    expect(pages.first(2)).to all(include("INJ-3F2A9C01B7D4-1-5"))
    # 4 剤までは 1 枚に収まる。
    expect(pages[2]).to include("微量元素").and include("INJ-3F2A9C01B7D4-2-5")
    expect(pages[2]).not_to include("枚 全")
  end

  it "counts the wrapped lines of long medicine names when splitting" do
    long = "オキサリプラチン点滴静注１００ｍｇ「トーワ」　２０ｍＬ"
    pdf = described_class.render([{ layout_path: InjectionReport::LABEL_LAYOUT_PATH, order: order, patient: patient,
                                    rps: [rp(1, [long, "生理食塩液", long, "ビタミン剤"]), rp(2, [long, long])] }])
    pages = PDF::Inspector::Page.analyze(pdf).pages.map { |p| p[:strings].join }
    expect(pages.size).to eq(3)
    expect(pages[0]).to include("オキサリプラチン").and include("生理食塩液").and include("1/2枚")
    expect(pages[1]).to include("オキサリプラチン").and include("ビタミン剤").and include("2/2枚")
    # 折り返して 4 行ちょうどなら 1 枚。
    expect(pages[2].scan("オキサリプラチン").size).to eq(2)
    expect(pages[2]).not_to include("2枚")
  end

  it "prints the regimen, the reduction mark and the usage comment for a chemotherapy order" do
    order["extension"] = [
      { "url" => InjectionReport::REGIMEN_ORDER_EXT_URL,
        "extension" => [
          { "url" => "regimen", "valueReference" => { "reference" => "ServiceRequest/abc" } },
          { "url" => "cycle", "valueInteger" => 1 },
          { "url" => "day", "valueInteger" => 8 },
          { "url" => "name", "valueString" => "mFOLFOX6" },
          { "url" => "reduction", "valueString" => "Grade 2 の末梢神経障害" }
        ] }
    ]
    step = rp(1, %w[オキサリプラチン])
    step.usage_comment = "オキサリプラチン / 器材: 遮光カバー / 血管外漏出注意"
    pdf = described_class.render([{ layout_path: InjectionReport::LABEL_LAYOUT_PATH, order: order, patient: patient,
                                    rps: [step] }])
    page = PDF::Inspector::Page.analyze(pdf).pages[0][:strings].join
    expect(page).to include("mFOLFOX6").and include("Day8").and include("減量")
    # 用法コメント(ステップ名・器材・投与時注意)は薬剤欄の最後の行に入る。
    expect(page).to include("器材")
  end

  it "keeps the RP barcode in the frame ratio however long it gets" do
    order["meta"]["versionId"] = "123"
    renderer = described_class.new(layout_path: InjectionReport::LABEL_LAYOUT_PATH, order: order, patient: patient, rps: [])
    png = renderer.send(:barcode_png, Reports::InjectionMeta.rp_barcode(order, 12), ratio: described_class::RP_BARCODE_RATIO)
    width, height = png[16, 8].unpack("NN")
    expect(width.to_f / height).to be_between(10, 10.5)
  end

  it "leaves the regimen line empty for an ordinary injection" do
    pdf = described_class.render([{ layout_path: InjectionReport::LABEL_LAYOUT_PATH, order: order, patient: patient,
                                    rps: [rp(1, %w[生理食塩液])] }])
    page = PDF::Inspector::Page.analyze(pdf).pages[0][:strings].join
    expect(page).not_to include("Day")
  end

  it "falls back to the authoredOn day when the order has no occurrenceDateTime" do
    order.delete("occurrenceDateTime")
    pdf = described_class.render([{ layout_path: InjectionReport::LABEL_LAYOUT_PATH, order: order, patient: patient,
                                    rps: [rp(1, %w[生理食塩液])] }])
    page = PDF::Inspector::Page.analyze(pdf).pages[0][:strings].join
    expect(page).to include("2026/08/29")
  end
end
