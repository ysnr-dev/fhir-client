module Master
  # 使えなくなった薬を、薬剤付加情報の代替薬に置き換える(docs/lot-number-design.md §1.5)。
  # 使えないのは、医薬品マスタの廃止年月日・経過措置年月日を過ぎた薬と、院内で調剤するオーダーでは
  # 採用中止日を迎えた薬。代替薬も使えなければその代替薬へたどり、使える薬に行き着かなければ置き換えない。
  class MedicineSubstitution
    MAX_HOPS = 5

    def initialize(day:, internal:)
      @day = day
      @internal = internal
      @medicines = {}
      @attributes = {}
    end

    # 医薬品コード → { code: 代替薬のコード, reason: "discontinued" | "abolished" }。置き換える薬だけを返す。
    def resolve(codes)
      codes.uniq.each_with_object({}) do |code, result|
        reason = unusable_reason(code)
        substitute = reason && usable_substitute(code)
        result[code] = { code: substitute, reason: reason } if substitute
      end
    end

    private

    def usable_substitute(code)
      seen = [code]
      MAX_HOPS.times do
        code = attribute(code)&.settings&.dig("substitute_code")
        return nil if code.blank? || seen.include?(code) || medicine(code).nil?
        return code unless unusable_reason(code)

        seen << code
      end
      nil
    end

    def unusable_reason(code)
      return "abolished" if abolished?(medicine(code))

      discontinued_on = attribute(code)&.settings&.dig("discontinued_on")
      "discontinued" if @internal && discontinued_on.present? && discontinued_on <= @day
    end

    # 廃止年月日・経過措置年月日はその薬を使える最後の日(YYYYMMDD)。8 桁でない値は期限なし。
    def abolished?(medicine)
      return false if medicine.nil?

      [medicine.abolished_on, medicine.transitional_measure_on].any? do |last_day|
        last_day.to_s.match?(/\A\d{8}\z/) && last_day < @day.delete("-")
      end
    end

    def medicine(code)
      @medicines.fetch(code) { @medicines[code] = Master::Medicine.find_by(medicine_code: code) }
    end

    def attribute(code)
      @attributes.fetch(code) { @attributes[code] = Master::MedicineAttribute.find_by(medicine_code: code) }
    end
  end
end
