require "rails_helper"

# 同梱レイアウト(LabLabelReport::LAYOUT_PATH)で実際に PDF が組めることを見る。
# .tlf がイメージから落ちた・プレースホルダー ID がレンダラとずれた、という
# 「発行を押して初めて 500 になる」故障をここで捕まえる。
RSpec.describe Reports::LabLabelRenderer do
  let(:group) do
    LabLabelReport::LabelGroup.new(
      specimen_code: "212", specimen_name: "全血",
      container_code: "T03", container_name: "EDTA管", item_labels: %w[CBC AST]
    )
  end
  # 登録日時(authoredOn)と検査日(occurrenceDateTime)は別の日。刷るのは検査日。
  let(:order) { { "authoredOn" => "2026-08-19T17:30:00+09:00", "occurrenceDateTime" => "2026-08-20" } }
  let(:patient) do
    {
      "birthDate" => "1980-01-02",
      "gender" => "male",
      "name" => [{ "family" => "検査", "given" => ["太郎"] }],
      "identifier" => [{ "value" => "P0001" }]
    }
  end

  def label(number: "12345678901", label_order: order, label_patient: patient, label_group: group)
    { order: label_order, patient: label_patient, group: label_group, number: number }
  end

  def render(labels)
    described_class.new(layout_path: LabLabelReport::LAYOUT_PATH, labels: labels).render
  end

  it "produces a PDF from the bundled layout" do
    pdf = render([label])

    expect(pdf).to start_with("%PDF-")
  end

  it "prints the occurrence day as the order date, not the authoredOn day" do
    page = PDF::Inspector::Page.analyze(render([label])).pages[0][:strings].join

    expect(page).to include("2026/08/20")
    expect(page).not_to include("2026/08/19")
  end

  it "falls back to the authoredOn day when the order has no occurrenceDateTime" do
    pdf = render([label(label_order: { "authoredOn" => "2026-08-19T17:30:00+09:00" })])
    page = PDF::Inspector::Page.analyze(pdf).pages[0][:strings].join

    expect(page).to include("2026/08/19")
  end

  it "prints the kana name, or the kanji name when the patient has no kana" do
    kana = { "family" => "ケンサ", "given" => ["タロウ"],
             "extension" => [{ "url" => Reports::PatientMeta::KANA_REPRESENTATION_URL, "valueCode" => "SYL" }] }
    with_kana = patient.merge("name" => patient["name"] + [kana])
    pages = PDF::Inspector::Page.analyze(render([label, label(label_patient: with_kana)]))
                                .pages.map { |page| page[:strings].join }

    expect(pages[0]).to include("検査 太郎")
    expect(pages[1]).to include("ケンサ タロウ")
    expect(pages[1]).not_to include("検査 太郎")
  end

  it "prints one page per tube" do
    one = render([label])
    two = render([label, label(number: "12345678902")])

    expect(two.bytesize).to be > one.bytesize
  end

  it "prints each label with the patient and order of its own" do
    other_order = { "occurrenceDateTime" => "2026-08-21" }
    other_patient = patient.merge("identifier" => [{ "value" => "P0002" }])
    pdf = render([label, label(number: "12345678902", label_order: other_order, label_patient: other_patient)])

    pages = PDF::Inspector::Page.analyze(pdf).pages.map { |page| page[:strings].join }
    expect(pages.size).to eq(2)
    expect(pages[0]).to include("P0001").and include("2026/08/20")
    expect(pages[1]).to include("P0002").and include("2026/08/21")
  end

  it "shows the urgent mark only for urgent orders" do
    normal = render([label])
    urgent = render([label(label_order: order.merge("priority" => "urgent"))])

    expect(urgent.bytesize).not_to eq(normal.bytesize)
  end

  it "shows the outsourced mark and the destination only for outsourced tubes" do
    outsourced = group.dup.tap do |g|
      g.outsource_id = "lab1"
      g.outsource_name = "検査センター"
    end
    pages = PDF::Inspector::Page.analyze(render([label, label(label_group: outsourced)]))
                                .pages.map { |page| page[:strings].join }

    expect(pages[0]).not_to include("検査センター")
    expect(pages[1]).to include("［検査センター］CBC・AST")
    # 外注の印(固定の文字)は院内の管では隠す。
    unnamed = outsourced.dup.tap { |g| g.outsource_name = "" }
    expect(render([label(label_group: unnamed)]).bytesize).not_to eq(render([label]).bytesize)
  end
end
