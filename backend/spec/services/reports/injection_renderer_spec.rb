require "rails_helper"
require "pdf/inspector"

# 同梱レイアウトで実際に PDF が組めること、続紙の境界(lines_per_page)が .tlf の
# 内容欄と合っていることを実 PDF で見る(処方箋の renderer spec と同じ理由)。
RSpec.describe Reports::InjectionRenderer do
  let(:order) do
    {
      # 登録日時(authoredOn)と注射日(occurrenceDateTime)は別の日。刷るのは注射日。
      "authoredOn" => "2026-08-31T16:20:45+09:00",
      "occurrenceDateTime" => "2026-09-01",
      "category" => [
        CareSetting.category("inpatient"),
        { "coding" => [{ "system" => InjectionReport::INJECTION_CATEGORY_SYSTEM, "code" => "regular", "display" => "定時" }] }
      ],
      "requester" => { "display" => "児玉 義憲" },
      "extension" => [
        { "url" => InjectionReport::ORDER_DEPARTMENT_EXT_URL, "valueReference" => { "display" => "内科" } },
        { "url" => InjectionReport::ORDER_WARD_EXT_URL, "valueReference" => { "display" => "東3階病棟" } },
        { "url" => InjectionReport::SERIES_START_EXT_URL, "valueDate" => "2026-08-30" }
      ],
      "note" => [{ "text" => "注射コメント" }]
    }
  end
  let(:patient) do
    { "birthDate" => "1990-01-01", "gender" => "male",
      "name" => [{ "family" => "テスト", "given" => ["太郎"] }], "identifier" => [{ "value" => "2" }] }
  end

  def rp(number, medicines:, times: [], rate: nil)
    InjectionReport::RpGroup.new(
      rp_number: number, usage_type: "点滴", route: "静脈内", site: "", method: "静脈注射", line: "",
      rate: rate, start_times: times, usage_comment: "",
      medicines: medicines.each_with_index.map do |(name, dose, unit, potency), index|
        InjectionReport::MedicineLine.new(order_in_rp: index + 1, name: name, dose: dose, unit: unit, potency: potency,
                                          comment: nil)
      end
    )
  end

  def render(rps)
    layout = InjectionReport::ORDER_LAYOUT
    described_class.render([sheet(layout, rps)])
  end

  def sheet(layout, rps, patient: self.patient)
    { layout_path: layout[:path], order: order, patient: patient, organization: { "name" => "テスト病院" }, rps: rps,
      lines_per_page: layout[:lines_per_page], max_cols: layout[:max_cols] }
  end

  def page_texts(pdf) = PDF::Inspector::Page.analyze(pdf).pages.map { |page| page[:strings] }

  it "produces a PDF with the order values filled in" do
    pdf = render([rp(1, medicines: [["生理食塩液", 1, "袋"]], times: %w[10:00 20:30], rate: 100)])
    expect(pdf).to start_with("%PDF-")
    texts = page_texts(pdf)[0].join
    # スペースは字送りとして消えることがあるので、スペースを含まない断片で照合する
    # (処方箋の renderer spec と同じ)。
    expect(texts).to include("太郎").and include("2026/09/01").and include("東3階病棟")
    expect(texts).to include("生理食塩液").and include("100mL/h").and include("10:00")
    # 連日 3 日目(9/1 は 8/30 開始の 3 日目)。登録日 8/31 基準なら 2 日目になってしまう。
    expect(texts).to include("3日目")
    expect(texts).not_to include("2026/08/31")
    expect(texts).not_to include("2日目")
    expect(page_texts(pdf).size).to eq(1)
  end

  it "writes (力価) after the unit when the dose is ordered in 力価" do
    pdf = render([rp(1, medicines: [["オキサリプラチン点滴静注", 148.75, "mg", true], ["ブドウ糖注", 250, "mL"]])])

    texts = page_texts(pdf)[0].join.gsub(/[[:space:]]/, "")
    expect(texts).to include("148.75mg(力価)")
    expect(texts).to include("250mL")
    expect(texts).not_to include("250mL(力価)")
  end

  it "prints the regimen, cycle and day in place of the series label for a regimen day order" do
    order["extension"] = order["extension"].reject { |e| e["url"] == InjectionReport::SERIES_START_EXT_URL }
    order["extension"] << { "url" => InjectionReport::REGIMEN_ORDER_EXT_URL, "extension" => [
      { "url" => "cycle", "valueInteger" => 3 }, { "url" => "day", "valueInteger" => 8 },
      { "url" => "name", "valueString" => "mFOLFOX6" }, { "url" => "reduction", "valueString" => "好中球減少" }
    ] }
    texts = page_texts(render([rp(1, medicines: [["生理食塩液", 1, "袋"]])]))[0].join
    expect(texts.delete(" \u00A0")).to include("化学療法:mFOLFOX6C3Day8｜減量")
    expect(texts).not_to include("休薬")
  end

  it "marks a regimen day order that withholds a drug on that day" do
    withheld = ->(days) { { "url" => "withheld", "extension" => [{ "url" => "days", "valueString" => days }] } }
    parts = [
      { "url" => "cycle", "valueInteger" => 3 }, { "url" => "day", "valueInteger" => 8 },
      { "url" => "name", "valueString" => "mFOLFOX6" }
    ]
    base = order["extension"].reject { |e| e["url"] == InjectionReport::SERIES_START_EXT_URL }
    lines = %w[1 1,8].map do |days|
      order["extension"] = base + [
        { "url" => InjectionReport::REGIMEN_ORDER_EXT_URL, "extension" => parts + [withheld.call(days)] }
      ]
      page_texts(render([rp(1, medicines: [["生理食塩液", 1, "袋"]])]))[0].join.delete(" \u00A0")
    end
    expect(lines[0]).not_to include("休薬")
    expect(lines[1]).to include("化学療法:mFOLFOX6C3Day8｜休薬")
  end

  it "falls back to the authoredOn day when the order has no occurrenceDateTime" do
    order.delete("occurrenceDateTime")
    pdf = render([rp(1, medicines: [["生理食塩液", 1, "袋"]])])
    texts = page_texts(pdf)[0].join
    expect(texts).to include("2026/08/31").and include("2日目")
    expect(texts).not_to include("2026/09/01")
  end

  it "starts a continuation page when the content exceeds lines_per_page" do
    lines = InjectionReport::ORDER_LAYOUT[:lines_per_page]
    # 1 RP = 見出し 1 行 + 薬剤 n 行。1 ページに収まる直前と直後で境界を見る。
    fits = render([rp(1, medicines: Array.new(lines - 1) { |i| ["薬剤#{i}", 1, "A"] })])
    overflow = render([rp(1, medicines: Array.new(lines) { |i| ["薬剤#{i}", 1, "A"] })])
    expect(page_texts(fits).size).to eq(1)
    expect(page_texts(overflow).size).to eq(2)
    expect(page_texts(overflow)[1].join).to include("薬剤#{lines - 1}")
  end

  it "puts several sheets in one PDF in order, numbering pages per sheet" do
    layout = InjectionReport::ORDER_LAYOUT
    other = patient.merge("name" => [{ "family" => "テスト", "given" => ["次郎"] }])
    long = Array.new(layout[:lines_per_page]) { |i| ["薬剤#{i}", 1, "A"] }
    pdf = described_class.render([
      sheet(layout, [rp(1, medicines: long)]),
      sheet(layout, [rp(1, medicines: [["セファゾリン", 1, "瓶"]])], patient: other)
    ])

    texts = page_texts(pdf).map { |strings| strings.join.gsub(/[[:space:]]/, "") }
    expect(texts.size).to eq(3)
    expect(texts[0]).to include("太郎").and include("1/2")
    expect(texts[1]).to include("太郎").and include("2/2")
    expect(texts[2]).to include("次郎").and include("セファゾリン").and include("1/1")
  end
end
