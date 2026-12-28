require "csv"

module Master
  # 1:1 で派生させた結果項目(LabResultItemDerivation)のデータ型・単位・選択肢の初期値
  # (db/seed_data/lab_result_item_defaults.csv)。migration と db/seeds.rb の両方から呼ぶ。
  #
  # 派生は配布の共有項目JLACコードマスタから値を写すので、マスタを取り込んでいない環境や
  # JLAC の無い項目では、数値型で単位も選択肢も無い行ができる。そのままでは定性検査の
  # 「陽性」が登録できず、数値の単位も出ない。同梱の値は、JLAC のある項目は配布マスタと同じ、
  # 無い項目は一般的な報告の形にしてある。
  #
  # 入れるのは派生したままの行(数値型で単位も選択肢も無い)だけで、施設で直した行と
  # 配布マスタから写せた行には触らない。
  class LabResultItemDefaults
    Result = Struct.new(:filled, :kept, keyword_init: true)

    CSV_PATH = "db/seed_data/lab_result_item_defaults.csv".freeze
    VALUE_COLUMNS = %w[data_type display_unit ucum_unit code_value_list value_code_system].freeze
    # 派生のときにオーダー項目から入っていることがあるので、空のときだけ入れる。
    IDENTIFYING_COLUMNS = %w[jlac10_code method_name].freeze

    def self.fill!(path = Rails.root.join(CSV_PATH))
      rows = CSV.read(path, headers: true).index_by { |row| row["result_item_code"] }
      items = Master::LabResultItem.where(result_item_code: rows.keys).to_a
      targets = items.select { |item| untouched?(item) }
      ActiveRecord::Base.transaction do
        targets.each { |item| item.update!(attributes_for(item, rows.fetch(item.result_item_code))) }
      end
      Result.new(filled: targets.size, kept: items.size - targets.size)
    end

    def self.untouched?(item)
      item.data_type == "PQ" && item.display_unit.blank? && item.ucum_unit.blank? && item.code_value_list.blank?
    end
    private_class_method :untouched?

    def self.attributes_for(item, row)
      attrs = VALUE_COLUMNS.to_h { |column| [column, row[column].presence] }
      IDENTIFYING_COLUMNS.each { |column| attrs[column] = item[column].presence || row[column].presence }
      attrs
    end
    private_class_method :attributes_for
  end
end
