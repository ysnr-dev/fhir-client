require "csv"

module MasterImport
  # 院内採用薬の一括取込(薬剤付加情報の adopted)。CSV はヘッダあり・先頭の列が医薬品コード(ほかの列は読まない)。
  # 文字コードは UTF-8(BOM 可)か Shift_JIS。載っている薬を院内採用にし、ほかの項目と載っていない薬には触れない。
  class MedicineAdoptionImporter
    Result = Struct.new(:imported_count, :skipped_count, keyword_init: true)

    def self.call(file)
      new(file).call
    end

    def initialize(file)
      @file = file
    end

    def call
      codes = parse
      raise ImportError, "医薬品コードの行がありません" if codes.empty?

      targets = Master::Medicine.where(medicine_code: codes).pluck(:medicine_code)
      records = Master::MedicineAttribute.where(medicine_code: targets).index_by(&:medicine_code)

      ActiveRecord::Base.transaction do
        targets.each do |code|
          record = records[code] || Master::MedicineAttribute.new(medicine_code: code)
          record.settings = (record.settings || {}).merge("adopted" => true)
          record.save!
        end
      end

      Result.new(imported_count: targets.size, skipped_count: codes.size - targets.size)
    end

    private

    def parse
      CSV.parse(read_text, headers: true).each_with_index.map { |row, index|
        code = row.fields.first.to_s.strip
        raise ImportError, "row #{index + 2}: 医薬品コードがありません" if code.blank?

        code
      }.uniq
    end

    def read_text
      raw = @file.read
      utf8 = raw.dup.force_encoding("UTF-8")
      text = utf8.valid_encoding? ? utf8 : raw.force_encoding("CP932").encode("UTF-8")
      text.delete_prefix("\uFEFF")
    rescue Encoding::UndefinedConversionError, Encoding::InvalidByteSequenceError
      raise ImportError, "UTF-8 か Shift_JIS の CSV ではありません"
    end
  end
end
