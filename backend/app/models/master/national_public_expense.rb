module Master
  # 国公費マスタ(国の公費負担医療の制度)。配布ファイルそのままの参照表なので、
  # 画面からの編集は持たず、取込と検索だけを行う。日付は配布どおりの YYYYMMDD。
  class NationalPublicExpense < ApplicationRecord
    self.table_name = "master_national_public_expenses"

    scope :active_on, lambda { |date|
      day = date.strftime("%Y%m%d")
      where("program_started_on <= ? AND ends_on >= ?", day, day)
    }

    # 公費負担者番号(法別番号 2 桁・都道府県番号 2 桁・実施機関番号 3 桁・検証番号 1 桁)に当たる行。
    # 実施機関番号が国で決まっている事業は、その番号を持つ行だけにする。番号を持つ行が無ければ
    # 実施機関番号を決めていない行、それも無ければ法別番号の合う行すべてを返す。
    def self.for_payer(payer_number, on: FacilityClock.today)
      digits = payer_number.to_s.gsub(/\D/, "")
      return [] unless digits.length == 8

      rows = active_on(on).where(law_number: digits[0, 2]).order(:id).to_a
      agency = digits[4, 3]
      exact = rows.select { |row| row.agency_number_list.include?(agency) }
      return exact if exact.any?

      rows.select { |row| row.agency_number_list.empty? }.presence || rows
    end

    def agency_number_list
      agency_numbers.split(",").map(&:strip).reject(&:empty?)
    end
  end
end
