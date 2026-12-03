module Master
  # 国公費マスタ(国の公費負担医療の制度)。配布ファイルそのままの参照表なので、
  # 画面からの編集は持たず、取込と検索だけを行う。日付は配布どおりの YYYYMMDD。
  class NationalPublicExpense < ApplicationRecord
    self.table_name = "master_national_public_expenses"

    scope :active_on, lambda { |date|
      day = date.strftime("%Y%m%d")
      where("program_started_on <= ? AND ends_on >= ?", day, day)
    }

    # 実施機関番号を自治体が決める事業。同じ法別番号を自治体の単独事業も使う(地単公費マスタにある)。
    LOCALLY_NUMBERED = "自治体で固有番号を指定".freeze

    # 公費負担者番号(法別番号 2 桁・都道府県番号 2 桁・実施機関番号 3 桁・検証番号 1 桁)に当たる行。
    # 実施機関番号が国で決まっている事業は、その番号を持つ行だけにする。番号を持つ行が無ければ
    # 実施機関番号を決めていない行を返す。それも無いときは、法別番号の合う行が 1 つの事業だけなら
    # その行すべてを返し、複数の事業にまたがるなら何も返さない(どの事業か決められない)。
    # 地単公費マスタにある番号は、実施機関番号を自治体が決める事業の行に当てない。
    def self.for_payer(payer_number, on: FacilityClock.today)
      digits = payer_number.to_s.gsub(/\D/, "")
      return [] unless digits.length == 8

      rows = active_on(on).where(law_number: digits[0, 2]).order(:id).to_a
      rows = rows.reject(&:locally_numbered?) if Master::RegionalPublicExpense.exists?(payer_number: digits)
      agency = digits[4, 3]
      exact = rows.select { |row| row.agency_number_list.include?(agency) }
      return exact if exact.any?

      unnumbered = rows.select { |row| row.agency_number_list.empty? }
      return unnumbered if unnumbered.any?

      rows.map(&:name).uniq.one? ? rows : []
    end

    def locally_numbered?
      agency_unit == LOCALLY_NUMBERED
    end

    def agency_number_list
      agency_numbers.split(",").map(&:strip).reject(&:empty?)
    end
  end
end
