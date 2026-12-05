module Master
  class Medicine < ApplicationRecord
    self.table_name = "master_medicines"

    validates :medicine_code, presence: true, uniqueness: true

    before_save :set_search_columns

    # その薬を使える最後の日(廃止年月日と経過措置年月日の早いほう)。期限が無ければ nil。
    # どちらも YYYYMMDD で、8 桁でない値("0"・空)と日付にならない値(99999999)は期限なしを表す。
    def last_available_on
      [abolished_on, transitional_measure_on].filter_map { |value| parse_last_day(value) }.min
    end

    private

    def parse_last_day(value)
      Date.strptime(value, "%Y%m%d") if value.to_s.match?(/\A\d{8}\z/)
    rescue Date::Error
      nil
    end

    def set_search_columns
      self.search_name = SearchNormalizer.normalize(name)
      self.search_kana = SearchNormalizer.normalize(name_kana)
      self.search_generic = SearchNormalizer.normalize(generic_name_description)
    end
  end
end
