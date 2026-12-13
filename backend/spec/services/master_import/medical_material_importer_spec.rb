require "rails_helper"
require "csv"

RSpec.describe MasterImport::MedicalMaterialImporter do
  let(:film_code) { "700010000" }
  let(:catheter_code) { "710010004" }

  let(:dir) { Dir.mktmpdir }
  let(:sample_rows) do
    CSV.read(Rails.root.join("spec/fixtures/files/medical_materials_sample.csv"), encoding: "CP932:UTF-8")
  end

  after { FileUtils.remove_entry(dir) }

  # 見本の 4 行(変更年月日 2024-06-01)を書き換えた全件ファイルを作る。
  def import(name, rows = sample_rows, **options)
    rows = rows.map(&:dup)
    yield(rows) if block_given?
    path = File.join(dir, name)
    File.write(path, rows.map { |row| CSV.generate_line(row, force_quotes: true) }.join.encode("CP932"), mode: "wb")
    described_class.call(File.open(path, "rb"), **options)
  end

  def row_of(rows, code) = rows.find { |row| row[2] == code }

  def generations(code) = Master::MedicalMaterial.where(material_code: code).order(:valid_from)

  it "全行を 1 世代目として入れ、列を対応づける" do
    result = import("t_ALL20260227.csv")

    expect(result.imported_count).to eq(4)
    expect(result.edition).to eq(Date.new(2024, 6, 1))
    expect(result.counts).to include(created: 4)

    film = Master::MedicalMaterial.find_by(material_code: film_code)
    expect(film.name).to eq("半切")
    expect(film.name_kana).to eq("ﾊﾝｾﾂ")
    expect(film.unit_code).to eq("6")
    expect(film.unit_name).to eq("枚")
    expect(film.price).to eq(120.00)
    expect(film.basic_name).to eq("フィルム・半切")
    expect(film.publication_order).to eq("982000")
    expect(film.changed_on).to eq("20240601")
    expect(film.abolished_on).to eq("99999999")
    expect(film.notification_table_number).to eq("3")
    expect(film.valid_from).to eq(Date.new(2024, 6, 1))
    expect(film.valid_to).to be_nil
  end

  it "単位コードが 0 の器材も取り込み、検索用の列を埋める" do
    import("t_ALL20260227.csv")

    catheter = Master::MedicalMaterial.find_by(material_code: catheter_code)
    expect(catheter.name).to eq("中心静脈用カテーテル（標準・シングルルーメン）")
    expect(catheter.unit_name).to be_blank
    expect(catheter.price).to eq(1790.00)
    expect(catheter.search_name).to be_present
    expect(catheter.search_kana).to be_present
  end

  it "改定の全件ファイルで、前の世代を閉じて新しい世代を作る" do
    import("t_ALL20260227.csv")
    result = import("t_ALL20261130.csv") do |rows|
      rows.each { |row| row[27] = "20260601" }
      row_of(rows, catheter_code)[11] = "1650.00"
    end

    expect(result.edition).to eq(Date.new(2026, 6, 1))
    expect(result.counts).to include(revised: 4)
    expect(generations(catheter_code).map { |g| [g.valid_from, g.valid_to, g.price] }).to eq(
      [[Date.new(2024, 6, 1), Date.new(2026, 5, 31), 1790.00], [Date.new(2026, 6, 1), nil, 1650.00]]
    )
  end

  it "新しい年度版で無くなったコードは施行日の前日で終わらせる" do
    import("t_ALL20260227.csv")
    result = import("t_ALL20261130.csv") do |rows|
      rows.reject! { |row| row[2] == film_code }
      rows.each { |row| row[27] = "20260601" }
    end

    expect(result.counts).to include(closed: 1)
    expect(result.warnings).to be_empty
    expect(generations(film_code).first.valid_to).to eq(Date.new(2026, 5, 31))
    expect(Master::MedicalMaterial.on(Date.new(2026, 6, 1)).where(material_code: film_code)).not_to exist
    expect(Master::MedicalMaterial.resolve_one(film_code, on: Date.new(2026, 12, 1)).name).to eq("半切")
  end

  it "改定分ファイルは断る" do
    expect { import("t_20261130.csv") }.to raise_error(MasterImport::ImportError, /改定分ファイル/)
  end

  it "列数の合わない行があれば全体を取り消す" do
    Master::MedicalMaterial.create!(material_code: "kept")

    expect { import("t_ALL20261130.csv", [%w[a b c]]) }.to raise_error(MasterImport::ImportError)
    expect(Master::MedicalMaterial.count).to eq(1)
  end
end
