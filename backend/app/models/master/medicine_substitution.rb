module Master
  # 使えなくなった薬を、薬剤付加情報の代替薬に置き換える(docs/lot-number-design.md §1.5)。
  # 使えないのは、医薬品マスタの廃止年月日・経過措置年月日を過ぎた薬と、院内で調剤するオーダーでは
  # 採用中止日を迎えた院内採用薬(院内採用でない薬の採用中止日は見ない。画面の警告と同じ)。代替薬も使えなければその代替薬へたどり、使える薬に行き着かなければ置き換えない。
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

      settings = attribute(code)&.settings || {}
      discontinued_on = settings["discontinued_on"]
      "discontinued" if @internal && settings["adopted"] == true && discontinued_on.present? && discontinued_on <= @day
    end

    def abolished?(medicine)
      last_day = medicine&.last_available_on
      last_day.present? && last_day.iso8601 < @day
    end

    def medicine(code)
      @medicines.fetch(code) { @medicines[code] = Master::Medicine.resolve_one(code, on: Date.iso8601(@day)) }
    end

    def attribute(code)
      @attributes.fetch(code) { @attributes[code] = Master::MedicineAttribute.find_by(medicine_code: code) }
    end
  end
end
