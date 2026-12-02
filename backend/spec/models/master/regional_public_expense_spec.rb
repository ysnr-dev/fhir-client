require "rails_helper"

RSpec.describe Master::RegionalPublicExpense do
  def expense(**attrs)
    described_class.new(valid_from: "19000101", valid_to: "99991231", **attrs)
  end

  describe "#age_eligible?" do
    let(:birth_date) { Date.new(2010, 6, 15) }

    it "年齢の条件が無ければいつでも対象" do
      row = expense(age_from_basis: "0", age_until_basis: "0")

      expect(row.age_eligible?(birth_date, Date.new(2090, 1, 1))).to be(true)
    end

    it "未満の基準 7 は、その年齢に達する日(誕生日の前日)の属する年度の末日まで対象" do
      row = expense(age_from_basis: "0", age_until_basis: "7", age_until: "18")

      expect(row.age_eligible?(birth_date, Date.new(2029, 3, 31))).to be(true)
      expect(row.age_eligible?(birth_date, Date.new(2029, 4, 1))).to be(false)
    end

    it "4 月 1 日生まれは前日が前の年度に属する" do
      row = expense(age_from_basis: "0", age_until_basis: "7", age_until: "18")
      april_first = Date.new(2010, 4, 1)

      expect(row.age_eligible?(april_first, Date.new(2028, 3, 31))).to be(true)
      expect(row.age_eligible?(april_first, Date.new(2028, 4, 1))).to be(false)
    end

    it "未満の基準 5 は誕生日の前日まで、基準 2 は前日の属する月の末日まで対象" do
      eve = expense(age_from_basis: "0", age_until_basis: "5", age_until: "3")
      month_end = expense(age_from_basis: "0", age_until_basis: "2", age_until: "3")

      expect(eve.age_eligible?(birth_date, Date.new(2013, 6, 14))).to be(true)
      expect(eve.age_eligible?(birth_date, Date.new(2013, 6, 15))).to be(false)
      expect(month_end.age_eligible?(birth_date, Date.new(2013, 6, 30))).to be(true)
      expect(month_end.age_eligible?(birth_date, Date.new(2013, 7, 1))).to be(false)
    end

    it "以上の基準 4 は、その年齢に達する日の属する年度の初日から対象" do
      row = expense(age_from_basis: "4", age_from: "7", age_until_basis: "7", age_until: "12")

      expect(row.age_eligible?(birth_date, Date.new(2017, 3, 31))).to be(false)
      expect(row.age_eligible?(birth_date, Date.new(2017, 4, 1))).to be(true)
      expect(row.age_eligible?(birth_date, Date.new(2023, 3, 31))).to be(true)
      expect(row.age_eligible?(birth_date, Date.new(2023, 4, 1))).to be(false)
    end

    it "以上の基準 8 は、誕生日の前日の属する月の翌月初日から対象" do
      row = expense(age_from_basis: "8", age_from: "3", age_until_basis: "0")

      expect(row.age_eligible?(birth_date, Date.new(2013, 6, 30))).to be(false)
      expect(row.age_eligible?(birth_date, Date.new(2013, 7, 1))).to be(true)
    end

    it "2 月 29 日生まれは、うるう年でない年は 2 月 28 日にその年齢に達する" do
      row = expense(age_from_basis: "5", age_from: "1", age_until_basis: "0")
      leap_day = Date.new(2024, 2, 29)

      expect(row.age_eligible?(leap_day, Date.new(2025, 2, 27))).to be(false)
      expect(row.age_eligible?(leap_day, Date.new(2025, 2, 28))).to be(true)
    end
  end
end
