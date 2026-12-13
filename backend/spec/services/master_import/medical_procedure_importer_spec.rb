require "rails_helper"
require "csv"
require "zip"

RSpec.describe MasterImport::MedicalProcedureImporter do
  CODE = 2
  POINTS = 11
  CHANGED_ON = 86
  ABOLISHED_ON = 87

  FIRST_VISIT = "111000110".freeze
  XRAY = "170000410".freeze

  let(:dir) { Dir.mktmpdir }
  let(:sample_rows) do
    CSV.read(Rails.root.join("spec/fixtures/files/medical_procedures_sample.csv"), encoding: "CP932:UTF-8")
  end

  after { FileUtils.remove_entry(dir) }

  # 見本の 4 行を書き換えた全件ファイルを作る。ブロックには行の配列(コピー)を渡す。
  def full_file(name, rows = sample_rows)
    rows = rows.map(&:dup)
    if block_given?
      # 行を書き換えるだけのブロックと、行の配列を返すブロックの両方を受ける。
      result = yield(rows)
      rows = result if result.is_a?(Array) && result.all?(Array)
    end
    path = File.join(dir, name)
    File.write(path, rows.map { |row| CSV.generate_line(row, force_quotes: true) }.join.encode("CP932"), mode: "wb")
    File.open(path, "rb")
  end

  def import(name, rows = sample_rows, **options, &block)
    described_class.call(full_file(name, rows, &block), **options)
  end

  def row_of(rows, code) = rows.find { |row| row[CODE] == code }

  def generations(code) = Master::MedicalProcedure.where(procedure_code: code).order(:valid_from)

  it "declares exactly the 150 columns of the record layout" do
    expect(described_class.columns.size).to eq(150)
    expect(described_class.columns.uniq.size).to eq(described_class.columns.size)
  end

  describe "初回の取込" do
    it "全行を 1 世代目として入れ、列を対応づける" do
      result = import("s_ALL20260731.csv")

      expect(result.imported_count).to eq(4)
      expect(result.file_date).to eq(Date.new(2026, 7, 31))
      expect(result.edition).to eq(Date.new(2026, 6, 1))
      expect(result.counts).to include(created: 4, revised: 0, unchanged: 0)
      expect(Master::MedicalProcedure.count).to eq(4)

      first_visit = Master::MedicalProcedure.find_by(procedure_code: FIRST_VISIT)
      expect(first_visit.name).to eq("初診料")
      expect(first_visit.name_kana).to eq("ｼｮｼﾝﾘｮｳ")
      expect(first_visit.point_type).to eq("3")
      expect(first_visit.points).to eq(291.00)
      expect(first_visit.code_table_number_alpha).to eq("A")
      expect(first_visit.changed_on).to eq("20260601")
      expect(first_visit.abolished_on).to eq("99999999")
      expect(first_visit.publication_order).to eq("000230000")
      expect(first_visit.basic_name).to eq("初診料")
      expect(first_visit.valid_from).to eq(Date.new(2026, 6, 1))
      expect(first_visit.valid_to).to be_nil
    end

    it "繰り返し項目(施設基準・年齢加算)ときざみ値を番号つきの列に入れる" do
      import("s_ALL20260731.csv")

      # 初診料は年齢加算①に注加算診療行為コードを持つ(乳幼児加算)。
      first_visit = Master::MedicalProcedure.find_by(procedure_code: FIRST_VISIT)
      expect(first_visit.age_addition_procedure_code_1).to eq("111000370")
      expect(first_visit.age_addition_lower_age_1).to eq("00")
      expect(first_visit.age_addition_upper_age_1).to eq("06")
      expect(first_visit.facility_standard_code_1).to eq("0")

      # 単純撮影（イ）の写真診断は 2〜5 枚目が逓減(きざみ点数 42.50)。
      diagnosis = Master::MedicalProcedure.find_by(procedure_code: XRAY)
      expect(diagnosis.points).to eq(85.00)
      expect(diagnosis.increment_calc_type).to eq("1")
      expect(diagnosis.increment_upper_limit).to eq("5")
      expect(diagnosis.increment_points).to eq(42.50)
      expect(diagnosis.search_name).to be_present
      expect(diagnosis.search_kana).to be_present
    end

    it "取込の記録を残す" do
      import("s_ALL20260731.csv")

      record = Master::ImportFile.latest("medical_procedures")
      expect(record).to have_attributes(filename: "s_ALL20260731.csv", file_date: Date.new(2026, 7, 31),
                                        edition: Date.new(2026, 6, 1))
      expect(record.counts).to include("created" => 4)
    end

    it "ZIP は中の CSV を読む" do
      csv = full_file("s_ALL20260731.csv")
      zip_path = File.join(dir, "s_ALL20260731.zip")
      Zip::File.open(zip_path, create: true) { |zip| zip.add("s_ALL20260731.csv", csv.path) }

      result = described_class.call(File.open(zip_path, "rb"))

      expect(result.counts).to include(created: 4)
    end
  end

  describe "同じ年度版の取り込み直し" do
    before { import("s_ALL20260731.csv") }

    it "内容が同じなら何も変えない" do
      result = import("s_ALL20260901.csv")

      expect(result.counts).to include(unchanged: 4, created: 0, corrected: 0)
      expect(Master::MedicalProcedure.count).to eq(4)
    end

    it "直近の更新で動いた印(変更区分)だけの違いは内容の違いに数えない" do
      result = import("s_ALL20260901.csv") { |rows| row_of(rows, XRAY)[0] = "5" }

      expect(result.counts).to include(unchanged: 4, corrected: 0)
    end

    it "変更年月日が同じ変更は訂正として世代をその場で上書きする" do
      result = import("s_ALL20260901.csv") { |rows| row_of(rows, XRAY)[POINTS] = "90.00" }

      expect(result.counts).to include(corrected: 1, unchanged: 3)
      expect(generations(XRAY).pluck(:points, :valid_from)).to eq([[90, Date.new(2026, 6, 1)]])
    end

    it "年度の途中で変更年月日が進んだ行は、前の世代を前日で閉じて新しい世代にする" do
      result = import("s_ALL20270401.csv") do |rows|
        row_of(rows, XRAY)[POINTS] = "90.00"
        row_of(rows, XRAY)[CHANGED_ON] = "20270401"
      end

      expect(result.edition).to eq(Date.new(2026, 6, 1))
      expect(result.counts).to include(revised: 1, unchanged: 3)
      expect(generations(XRAY).pluck(:points, :valid_from, :valid_to)).to eq(
        [[85, Date.new(2026, 6, 1), Date.new(2027, 3, 31)], [90, Date.new(2027, 4, 1), nil]]
      )
    end

    it "全件から無くなったコードは配布日の前日で終わらせ、警告に載せる" do
      result = import("s_ALL20261201.csv") { |rows| rows.reject { |row| row[CODE] == XRAY } }

      expect(result.counts).to include(closed: 1, unchanged: 3)
      expect(generations(XRAY).pluck(:valid_to)).to eq([Date.new(2026, 11, 30)])
      expect(result.warnings).to contain_exactly(a_string_including(XRAY, "2026-11-30"))
    end

    it "廃止年月日の入った行は、その日を世代の最終日にする" do
      import("s_ALL20261201.csv") { |rows| row_of(rows, XRAY)[ABOLISHED_ON] = "20261231" }

      expect(generations(XRAY).pluck(:valid_to)).to eq([Date.new(2026, 12, 31)])
    end

    it "終わっていたコードが後の開始日でまた載ったら、間を空けて新しい世代にする" do
      import("s_ALL20261201.csv") { |rows| rows.reject { |row| row[CODE] == XRAY } }

      result = import("s_ALL20270301.csv") { |rows| row_of(rows, XRAY)[CHANGED_ON] = "20270301" }

      expect(result.counts).to include(created: 1)
      expect(generations(XRAY).pluck(:valid_from, :valid_to)).to eq(
        [[Date.new(2026, 6, 1), Date.new(2026, 11, 30)], [Date.new(2027, 3, 1), nil]]
      )
    end

    it "終わっていたコードが同じ開始日でまた載ったら、終わりを外す" do
      import("s_ALL20261201.csv") { |rows| rows.reject { |row| row[CODE] == XRAY } }

      import("s_ALL20270301.csv")

      expect(generations(XRAY).pluck(:valid_from, :valid_to)).to eq([[Date.new(2026, 6, 1), nil]])
    end
  end

  describe "年度版の切替(改定)" do
    before { import("s_ALL20260731.csv") }

    # 施行(2028-06-01)前に配られる次の年度版。全行の変更年月日が施行日になる。
    def next_edition(name, &block)
      import(name) do |rows|
        rows.each { |row| row[CHANGED_ON] = "20280601" }
        result = block&.call(rows)
        result.is_a?(Array) && result.all?(Array) ? result : rows
      end
    end

    it "全コードに施行日からの世代を足し、前の世代を施行日の前日で閉じる" do
      result = next_edition("s_ALL20280310.csv") { |rows| row_of(rows, XRAY)[POINTS] = "88.00" }

      expect(result.edition).to eq(Date.new(2028, 6, 1))
      expect(result.counts).to include(revised: 4, created: 0)
      expect(generations(XRAY).pluck(:points, :valid_from, :valid_to)).to eq(
        [[85, Date.new(2026, 6, 1), Date.new(2028, 5, 31)], [88, Date.new(2028, 6, 1), nil]]
      )
      expect(Master::MedicalProcedure.on(Date.new(2028, 5, 31)).find_by(procedure_code: XRAY).points).to eq(85)
      expect(Master::MedicalProcedure.on(Date.new(2028, 6, 1)).find_by(procedure_code: XRAY).points).to eq(88)
    end

    it "新しい年度版に無いコードは、施行日の前日で終わらせる(警告なし)" do
      result = next_edition("s_ALL20280310.csv") { |rows| rows.reject { |row| row[CODE] == XRAY } }

      expect(result.counts).to include(closed: 1, revised: 3)
      expect(generations(XRAY).pluck(:valid_to)).to eq([Date.new(2028, 5, 31)])
      expect(result.warnings).to be_empty
    end

    it "始まっていない世代は、変更年月日が動いたら開始日を付け替える" do
      next_edition("s_ALL20280310.csv")

      result = next_edition("s_ALL20280401.csv") { |rows| row_of(rows, XRAY)[CHANGED_ON] = "20290601" }

      expect(result.counts).to include(redated: 1, unchanged: 3)
      expect(generations(XRAY).pluck(:valid_from, :valid_to)).to eq(
        [[Date.new(2026, 6, 1), Date.new(2029, 5, 31)], [Date.new(2029, 6, 1), nil]]
      )
    end

    it "始まっていない世代が全件から無くなったら取り下げ、前の世代の終わりを外す" do
      next_edition("s_ALL20280310.csv")

      result = next_edition("s_ALL20280401.csv") { |rows| rows.reject { |row| row[CODE] == XRAY } }

      expect(result.counts).to include(erased: 1, unchanged: 3)
      expect(generations(XRAY).pluck(:valid_from, :valid_to)).to eq([[Date.new(2026, 6, 1), nil]])
    end

    it "新しい年度版を取り込んだあとは、前の年度版のファイルを受け付けない" do
      next_edition("s_ALL20280310.csv")

      expect { import("s_ALL20280501.csv") }.to raise_error(MasterImport::ImportError, /古い年度版/)
      expect(generations(XRAY).count).to eq(2)
    end
  end

  describe "受け付けないファイル" do
    it "同じ年度版の、取込済みより古い配布日のファイル" do
      import("s_ALL20261201.csv")

      expect { import("s_ALL20260731.csv") }.to raise_error(MasterImport::ImportError, /古い配布日/)
    end

    it "取込の記録が無くても、手元の世代より古い年度版は受け付けない" do
      Master::MedicalProcedure.create!(procedure_code: XRAY, name: "手元の行", changed_on: "20260601")

      expect do
        import("s_ALL20260501.csv") { |rows| rows.each { |row| row[CHANGED_ON] = "20240601" } }
      end.to raise_error(MasterImport::ImportError, /古い年度版/)
      expect(Master::MedicalProcedure.find_by(procedure_code: XRAY).name).to eq("手元の行")
    end

    it "改定分ファイル" do
      expect { import("s_20261201.csv") }.to raise_error(MasterImport::ImportError, /改定分ファイルは取り込めません/)
    end

    it "配布日を読めないファイル名" do
      expect { import("procedures.csv") }.to raise_error(MasterImport::ImportError, /配布日を読めません/)
    end

    it "列数の合わない行があれば全体を取り消す" do
      import("s_ALL20260731.csv")

      expect do
        import("s_ALL20260901.csv") do |rows|
          row_of(rows, XRAY)[POINTS] = "90.00"
          rows + [%w[a b c]]
        end
      end.to raise_error(MasterImport::ImportError, /expected 150 columns/)
      expect(generations(XRAY).pluck(:points)).to eq([85])
      expect(Master::ImportFile.count).to eq(1)
    end
  end

  describe "入れ直し(reset)" do
    it "全世代と取込の記録を消してから、古い年度版を取り込める" do
      import("s_ALL20260731.csv")

      result = import("s_ALL20260501.csv", reset: true) { |rows| rows.each { |row| row[CHANGED_ON] = "20240601" } }

      expect(result.counts).to include(created: 4)
      expect(Master::MedicalProcedure.pluck(:valid_from).uniq).to eq([Date.new(2024, 6, 1)])
      expect(Master::ImportFile.pluck(:filename)).to eq(["s_ALL20260501.csv"])

      import("s_ALL20260731.csv")
      expect(generations(XRAY).pluck(:valid_from, :valid_to)).to eq(
        [[Date.new(2024, 6, 1), Date.new(2026, 5, 31)], [Date.new(2026, 6, 1), nil]]
      )
    end
  end
end
