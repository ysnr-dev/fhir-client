module Master
  # 地単公費マスタ(自治体の医療費助成の制度)。配布ファイルそのままの参照表なので、
  # 画面からの編集は持たず、取込と検索だけを行う。日付は配布どおりの YYYYMMDD。
  #
  # 1 つの公費負担者番号が、対象者の条件(年齢・所得区分など)と助成内容ごとに複数行になる。
  class RegionalPublicExpense < ApplicationRecord
    self.table_name = "master_regional_public_expenses"

    # 年度の初日(4 月 1 日)。
    FISCAL_YEAR_START_MONTH = 4

    scope :active_on, lambda { |date|
      day = date.strftime("%Y%m%d")
      where("valid_from <= ? AND valid_to >= ?", day, day)
    }

    # 公費負担者番号に当たり、その日に有効な行。生年月日を渡すと、対象者の年齢の条件に合う行だけにする。
    def self.for_payer(payer_number, on: FacilityClock.today, birth_date: nil)
      digits = payer_number.to_s.gsub(/\D/, "")
      return [] unless digits.length == 8

      rows = latest_versions(active_on(on).where(payer_number: digits).order(:id).to_a)
      rows = rows.select { |row| row.age_eligible?(birth_date, on) } if birth_date
      # 1 つの番号を複数の事業が使うことがあるので、事業ごとにまとめて事業内区分コードの順に並べる。
      first_ids = rows.group_by(&:name).transform_values { |group| group.first.id }
      rows.sort_by { |row| [first_ids[row.name], row.subdivision_code.to_i, row.id] }
    end

    # 同じ事業・事業内区分コードの行で有効期間が重なるものは、有効開始日の新しい版だけを残す。
    def self.latest_versions(rows)
      rows.group_by { |row| [row.name, row.subdivision_code] }.values.flat_map do |group|
        newest = group.map(&:valid_from).max
        group.select { |row| row.valid_from == newest }
      end
    end

    # 対象者の年齢の条件(項番 12〜15)に合うか。年齢そのものではなく、その年齢の誕生日から
    # 基準ごとに決まる日(対象になる最初の日・対象である最後の日)と比べる。
    def age_eligible?(birth_date, on)
      first_day = first_eligible_day(birth_date)
      last_day = last_eligible_day(birth_date)
      (first_day.nil? || on >= first_day) && (last_day.nil? || on <= last_day)
    end

    private

    # 「○歳以上」で対象になる最初の日。
    def first_eligible_day(birth_date)
      return nil if age_from_basis.blank? || age_from_basis == "0" || age_from.blank?

      birthday = birthday_at(birth_date, age_from.to_i)
      eve = birthday - 1
      case age_from_basis
      when "1" then birthday
      when "2" then eve.beginning_of_month
      when "3" then birthday.beginning_of_month
      when "4" then fiscal_year_start(eve)
      when "5" then eve
      when "6" then birthday + 1
      when "7" then birthday.next_month.beginning_of_month
      when "8" then eve.next_month.beginning_of_month
      end
    end

    # 「○歳未満」で対象である最後の日。
    def last_eligible_day(birth_date)
      return nil if age_until_basis.blank? || age_until_basis == "0" || age_until.blank?

      birthday = birthday_at(birth_date, age_until.to_i)
      eve = birthday - 1
      case age_until_basis
      when "1" then birthday
      when "2" then eve.end_of_month
      when "3" then birthday.end_of_month
      when "4" then fiscal_year_end(birthday)
      when "5" then eve
      when "6" then birthday - 2
      when "7" then fiscal_year_end(eve)
      end
    end

    # その年齢の誕生日。2 月 29 日生まれは、うるう年でない年は 3 月 1 日(前日が 2 月 28 日になる)。
    def birthday_at(birth_date, age)
      birthday = birth_date.next_year(age)
      birthday.day == birth_date.day ? birthday : birthday + 1
    end

    def fiscal_year_start(date)
      year = date.month >= FISCAL_YEAR_START_MONTH ? date.year : date.year - 1
      Date.new(year, FISCAL_YEAR_START_MONTH, 1)
    end

    def fiscal_year_end(date)
      fiscal_year_start(date).next_year - 1
    end
  end
end
