module Master
  # 国公費マスタ・地単公費マスタを公費負担者番号で引くときの共通部分。
  # 1 つの番号に当たる行は多くないので、ページに分けずにすべて返す。
  module PublicExpenseLookup
    private

    # 制度が有効かを見る日。受給者証の有効開始日を渡す。無ければ今日。
    def lookup_date
      parse_date(params[:on]) || FacilityClock.today
    end

    def parse_date(value)
      Date.iso8601(value.to_s)
    rescue Date::Error
      nil
    end

    def lookup_result(rows)
      { total: rows.size, page: 1, per: rows.size, items: rows }
    end
  end
end
