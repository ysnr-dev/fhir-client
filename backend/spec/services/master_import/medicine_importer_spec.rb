require "rails_helper"
require "csv"

RSpec.describe MasterImport::MedicineImporter do
  # 配布の列の位置(describe のブロックの定数は他の spec と共有されるので、ここでは let で持つ)。
  let(:price_column) { 11 }
  let(:changed_on_column) { 29 }
  let(:abolished_on_column) { 30 }
  let(:gaster) { "610406079" }
  let(:tenma) { "610406193" }

  let(:dir) { Dir.mktmpdir }
  let(:sample_rows) { CSV.read(Rails.root.join("spec/fixtures/files/medicines_sample.csv"), encoding: "CP932:UTF-8") }

  after { FileUtils.remove_entry(dir) }

  # 見本の 3 行(変更年月日 2025-04-01)を書き換えた全件ファイルを作る。
  def import(name, rows = sample_rows, **options)
    rows = rows.map(&:dup)
    yield(rows) if block_given?
    path = File.join(dir, name)
    File.write(path, rows.map { |row| CSV.generate_line(row, force_quotes: true) }.join.encode("CP932"), mode: "wb")
    described_class.call(File.open(path, "rb"), **options)
  end

  def row_of(rows, code) = rows.find { |row| row[2] == code }

  def generations(code) = Master::Medicine.where(medicine_code: code).order(:valid_from)

  it "全行を 1 世代目として入れ、列を対応づける" do
    result = import("y_r07_ALL20260317.csv")

    expect(result.imported_count).to eq(3)
    expect(result.file_date).to eq(Date.new(2026, 3, 17))
    expect(result.edition).to eq(Date.new(2025, 4, 1))
    expect(result.counts).to include(created: 3)

    record = Master::Medicine.find_by(medicine_code: gaster)
    expect(record.name).to eq("ガスター散２％")
    expect(record.name_kana).to eq("ｶﾞｽﾀｰｻﾝ2%")
    expect(record.price).to eq(15.10)
    expect(record.generic_flag).to eq("0")
    expect(record.dosage_form).to eq("1")
    expect(record.basic_name).to eq("ガスター散２％")
    expect(record.yakka_code).to eq("2325003B2029")
    expect(record.search_name).to be_present
    expect(record.valid_from).to eq(Date.new(2025, 4, 1))
    expect(record.valid_to).to be_nil
    expect(Master::ImportFile.latest("medicines").filename).to eq("y_r07_ALL20260317.csv")
  end

  it "検索用の名称は、数字にはさまれた空白だけを残して詰める" do
    import("y_r07_ALL20260317.csv") { |rows| row_of(rows, gaster)[4] = "ガスター　錠１０　１０ｍｇ" }

    expect(Master::Medicine.find_by(medicine_code: gaster).search_name).to eq("ガスター錠10 10mg")
  end

  it "薬価改定の全件ファイルで、前の世代を閉じて新しい世代を作る" do
    import("y_r07_ALL20260317.csv")
    result = import("y_ALL20261203.csv") do |rows|
      rows.each { |row| row[changed_on_column] = "20260401" }
      row_of(rows, gaster)[price_column] = "9.50"
    end

    expect(result.edition).to eq(Date.new(2026, 4, 1))
    expect(result.counts).to include(revised: 3, created: 0)
    expect(generations(gaster).map { |g| [g.valid_from, g.valid_to, g.price] }).to eq(
      [[Date.new(2025, 4, 1), Date.new(2026, 3, 31), 15.10], [Date.new(2026, 4, 1), nil, 9.50]]
    )
    expect(Master::Medicine.resolve_one(gaster, on: Date.new(2026, 1, 10)).price).to eq(15.10)
    expect(Master::Medicine.resolve_one(gaster, on: Date.new(2026, 12, 1)).price).to eq(9.50)
  end

  it "改定前の全件ファイルに載る廃止の行は、手元の世代を廃止年月日で終わらせる" do
    import("y_r07_ALL20260317.csv")
    result = import("y_ALL20260305.csv") do |rows|
      rows.each { |row| row[changed_on_column] = "20260401" }
      row_of(rows, tenma)[abolished_on_column] = "20260331"
    end

    expect(result.counts).to include(revised: 2, closed: 1)
    closed = generations(tenma)
    expect(closed.size).to eq(1)
    expect(closed.first.valid_to).to eq(Date.new(2026, 3, 31))
    expect(closed.first.last_available_on).to eq(Date.new(2026, 3, 31))
    expect(Master::Medicine.on(Date.new(2026, 4, 1)).where(medicine_code: tenma)).not_to exist
  end

  it "手元に世代の無いコードの廃止の行は取り込まない" do
    import("y_ALL20260305.csv") do |rows|
      rows.each { |row| row[changed_on_column] = "20260401" }
      row_of(rows, tenma)[abolished_on_column] = "20260331"
    end

    expect(Master::Medicine.where(medicine_code: tenma)).not_to exist
    expect(Master::Medicine.count).to eq(2)
  end

  it "同じ年度版の途中で無くなったコードは配布日の前日で終わらせ、まとめて警告に載せる" do
    import("y_ALL20260319.csv")
    result = import("y_ALL20261203.csv") { |rows| rows.reject! { |row| row[2] == tenma } }

    expect(result.counts).to include(closed: 1, unchanged: 2)
    expect(generations(tenma).first.valid_to).to eq(Date.new(2026, 12, 2))
    expect(generations(tenma).first.abolished_on).to eq("20261202")
    expect(result.warnings.size).to eq(1)
    expect(result.warnings.first).to include("1 件", tenma)
  end

  it "改定分ファイルと、配布日の読めない名前は断る" do
    expect { import("y_20261203.csv") }.to raise_error(MasterImport::ImportError, /改定分ファイル/)
    expect { import("medicines.csv") }.to raise_error(MasterImport::ImportError, /配布日/)
  end

  it "reset は全世代を消して入れ直す" do
    import("y_ALL20261203.csv") { |rows| rows.each { |row| row[changed_on_column] = "20260401" } }
    expect { import("y_r07_ALL20260317.csv") }.to raise_error(MasterImport::ImportError, /古い年度版/)

    import("y_r07_ALL20260317.csv", reset: true)

    expect(Master::Medicine.pluck(:valid_from).uniq).to eq([Date.new(2025, 4, 1)])
    expect(Master::ImportFile.of("medicines").count).to eq(1)
  end

  it "列数の合わない行があれば全体を取り消す" do
    Master::Medicine.create!(medicine_code: "kept")

    expect { import("y_ALL20261203.csv", [%w[a b c]]) }.to raise_error(MasterImport::ImportError)
    expect(Master::Medicine.count).to eq(1)
  end
end
