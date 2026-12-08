module MasterImport
  # MEDIS-DC「医療機器標準コードマスタ」(CodeMaster_List1.csv / CodeMaster_List2.csv。Shift_JIS、ヘッダーあり、12 列)の取込。
  # 配布の ZIP のままでも、展開した CSV でも受ける。
  #
  # 表 1 は特定保険医療材料名が 1 つに決まる製品、表 2 は複数ある製品で、行 No. の先頭の 1 桁が表の番号。
  # 取り込んだ表だけを入れ替えるので、2 つのファイルを順に取り込めば両方が揃う。
  #
  # 取り込むのは医科の材料(機能区分コード B002…)と機能区分の無いもの(手技料に含まれる眼内レンズなど)のうち、
  # 入数 1 の行。患者に使う 1 個を引くための表なので、箱の GTIN と在宅・歯科・調剤の区分は要らない。
  # 表 2 は同じ GTIN が特定保険医療材料名の数だけ並ぶので、1 行に畳んで医事コードをまとめる。
  class MedicalDeviceCodeImporter < CsvImporter
    self.model = Master::MedicalDeviceCode
    self.headers = true
    self.columns = %i[
      row_number jan_code remanufactured name gtin quantity jmdn_code material_code
      function_code manufacturer confirmed_on material_name
    ].freeze

    MEDICAL_FUNCTION_PREFIX = "B002".freeze
    NO_CODE = "ー".freeze

    # 名称・製造販売業者・JMDN は確認日の新しい行のものを残し、医事コードは足し合わせる。
    MERGE_SQL = Arel.sql(<<~SQL.squish)
      name = CASE WHEN excluded.confirmed_on > master_medical_device_codes.confirmed_on
                  THEN excluded.name ELSE master_medical_device_codes.name END,
      manufacturer = CASE WHEN excluded.confirmed_on > master_medical_device_codes.confirmed_on
                          THEN excluded.manufacturer ELSE master_medical_device_codes.manufacturer END,
      jmdn_code = CASE WHEN excluded.confirmed_on > master_medical_device_codes.confirmed_on
                       THEN excluded.jmdn_code ELSE master_medical_device_codes.jmdn_code END,
      confirmed_on = GREATEST(excluded.confirmed_on, master_medical_device_codes.confirmed_on),
      material_codes = ARRAY(SELECT DISTINCT unnest(master_medical_device_codes.material_codes || excluded.material_codes) ORDER BY 1)
    SQL

    def call
      with_csv_file do
        ActiveRecord::Base.transaction do
          list_number = nil
          each_row.each_slice(BATCH_SIZE) do |slice|
            list_number ||= slice.first[:list_number].tap { |list| Master::MedicalDeviceCode.where(list_number: list).delete_all }
            raise ImportError, "表 1 と表 2 の行が混ざっています" if slice.any? { |row| row[:list_number] != list_number }

            rows = slice.select { |row| row.delete(:target) }
            next if rows.empty?

            Master::MedicalDeviceCode.upsert_all(merge(rows), unique_by: %i[gtin list_number], on_duplicate: MERGE_SQL)
          end
          raise ImportError, "取り込む行がありません" unless list_number

          Result.new(imported_count: Master::MedicalDeviceCode.where(list_number: list_number).count)
        end
      end
    end

    private

    def row_attrs(attrs, _now)
      list_number = attrs[:row_number].to_s[/\A[12](?=\d{7}\z)/]
      raise ImportError, "行No. #{attrs[:row_number].inspect} は医療機器標準コードマスタの形ではありません" unless list_number

      function_code = attrs[:function_code].to_s
      medical = function_code.start_with?(MEDICAL_FUNCTION_PREFIX)
      {
        target: attrs[:quantity] == "1" && (medical || function_code == NO_CODE) && attrs[:gtin].to_s.match?(/\A\d{14}\z/),
        gtin: attrs[:gtin],
        list_number: list_number.to_i,
        name: normalize_text(attrs[:name]),
        manufacturer: normalize_text(attrs[:manufacturer]).presence,
        jmdn_code: attrs[:jmdn_code].to_s[/\A\d{8}\z/],
        material_codes: [attrs[:material_code].to_s[/\A\d{9}\z/]].compact,
        confirmed_on: parse_date(attrs[:confirmed_on])
      }
    end

    # 1 回の upsert に同じキーの行があると PostgreSQL が拒むので、先に畳む。
    def merge(rows)
      rows.group_by { |row| row[:gtin] }.map do |_gtin, group|
        group.max_by { |row| row[:confirmed_on] }.merge(material_codes: group.flat_map { |row| row[:material_codes] }.uniq.sort)
      end
    end

    # 登録した会社によって全角・半角が混ざるので、英数字・記号・空白は半角、カナは全角にそろえる。
    # 全体を NFKC にすると「゜」「Ⅲ」などまで崩れるので、そろえる文字を限る。
    def normalize_text(value)
      value.to_s.tr("！-～　", "!-~ ").gsub(/[｡-ﾟ]+/) { |kana| kana.unicode_normalize(:nfkc) }.squish
    end

    def parse_date(value)
      Date.strptime(value.to_s, "%Y/%m/%d")
    rescue Date::Error
      Date.new(2000, 1, 1)
    end

    # ZIP なら中の CSV を一時ファイルに展開して読む。
    def with_csv_file
      path = file.try(:path)
      return yield unless path && File.binread(path, 4) == "PK\x03\x04".b

      Tempfile.create(["medical_device_codes", ".csv"], binmode: true) do |csv|
        Zip::File.open(path) do |zip|
          entry = zip.entries.find { |e| e.name.downcase.end_with?(".csv") } or raise ImportError, "ZIP に CSV がありません"
          IO.copy_stream(entry.get_input_stream, csv)
        end
        csv.flush
        @file = csv
        yield
      end
    end
  end
end
