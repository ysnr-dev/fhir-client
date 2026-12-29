module Reports
  # 注射オーダー(ServiceRequest)から帳票に刷る表示値を取り出す共通処理。
  # 注射箋と注射ラベルで同じ規約を使う。
  module InjectionMeta
    module_function

    # 注射ラベルの RP バーコード「INJ-3F2A9C01B7D4-2-5」(オーダー・RP 番号・オーダーの版)。3点認証で
    # 実施入力の前に読み、開いているオーダーと RP を照合する(読む側は frontend の parseScannedCode)。
    # 版は、変更・中止の前に刷ったラベルを見分けるため。オーダー id(UUID)を丸ごと入れると
    # ラベルの幅で読める太さにならないので先頭 12 桁に縮める。キーボードウェッジは US 配列のキーを送るため、
    # JIS 配列で化ける記号を避けて英大文字・数字・ハイフンだけにする。
    ORDER_KEY_LENGTH = 12

    def order_key(order)
      order["id"].to_s.delete("-").upcase[0, ORDER_KEY_LENGTH]
    end

    def rp_barcode(order, rp_number)
      key = order_key(order)
      return "" if key.blank?

      ["INJ", key, rp_number, order.dig("meta", "versionId").presence].compact.join("-")
    end

    # 「入院 臨時」のような区分表示(入外区分 + 注射区分)。
    def category_display(order)
      category = Array(order["category"]).flat_map { |c| Array(c["coding"]) }
                                         .find { |coding| coding["system"] == InjectionReport::INJECTION_CATEGORY_SYSTEM }
      [CareSetting.label(order), category&.dig("display")].compact_blank.join(" ")
    end

    def department_name(order)
      extension_reference_display(order, InjectionReport::ORDER_DEPARTMENT_EXT_URL)
    end

    def ward_name(order)
      extension_reference_display(order, InjectionReport::ORDER_WARD_EXT_URL)
    end

    # 化学療法の日オーダーなら「mFOLFOX6 C1 Day1」。レジメンから出ていなければ空
    # (frontend の regimenOrderLabel と同じ組み立て)。
    def regimen_label(order)
      ext = regimen_extension(order)
      return "" if ext.nil?

      name = part_value(ext, "name", "valueString")
      cycle = part_value(ext, "cycle", "valueInteger")
      day = part_value(ext, "day", "valueInteger")
      return "" if name.blank? || cycle.blank? || day.blank?

      "#{name} C#{cycle} Day#{day}"
    end

    # そのクールの減量理由。減量していなければ空(拡張自体が焼かれていない)。
    def regimen_reduction(order)
      ext = regimen_extension(order)
      ext.nil? ? "" : part_value(ext, "reduction", "valueString").to_s
    end

    # レジメン名の後ろに添える「 ｜ 減量 ｜ 休薬」。休薬は、この日に投与しない薬剤があるとき。
    def regimen_marks(order)
      marks = []
      marks << "減量" if regimen_reduction(order).present?
      marks << "休薬" if regimen_withheld?(order)
      marks.map { |mark| " ｜ #{mark}" }.join
    end

    def regimen_withheld?(order)
      ext = regimen_extension(order)
      return false if ext.nil?

      day = part_value(ext, "day", "valueInteger")
      Array(ext["extension"]).any? do |item|
        item["url"] == "withheld" && part_value(item, "days", "valueString").split(",").include?(day)
      end
    end

    def regimen_extension(order)
      Array(order["extension"]).find { |e| e["url"] == InjectionReport::REGIMEN_ORDER_EXT_URL }
    end

    def part_value(ext, url, key)
      Array(ext["extension"]).find { |e| e["url"] == url }&.dig(key).to_s
    end

    def extension_reference_display(order, url)
      ext = Array(order["extension"]).find { |e| e["url"] == url }
      ext&.dig("valueReference", "display").to_s
    end

    # 連日オーダーの「連日 3日目(8/30〜)」「隔日(8/30〜)」。frontend の injectionSeriesLabel と
    # 同じ規則: 毎日は開始日からの日数で「N日目」、間引きのあるパターンはパターン名だけ。
    # 開始日そのもの(毎日)は単日と見分けが付かないので空。
    # 「N日目」の起点はこのオーダーの注射日(occurrenceDateTime)であって登録日時ではない。
    def series_label(order)
      start = Array(order["extension"]).find { |e| e["url"] == InjectionReport::SERIES_START_EXT_URL }
                                       &.dig("valueDate")
      date = OrderDates.order_day(order)
      return "" if start.blank? || date.blank?

      from = "#{Date.parse(start).month}/#{Date.parse(start).day}〜"
      repeat = Array(order["extension"]).find { |e| e["url"] == InjectionReport::SERIES_SCHEDULE_EXT_URL }
                                        &.dig("valueTiming", "repeat")
      if repeat.nil?
        day = (Date.parse(date) - Date.parse(start)).to_i + 1
        return day == 1 ? "" : "連日 #{day}日目(#{from})"
      end
      "#{schedule_label(repeat)}(#{from})"
    rescue ArgumentError
      ""
    end

    DAY_LABELS = { "mon" => "月", "tue" => "火", "wed" => "水", "thu" => "木",
                   "fri" => "金", "sat" => "土", "sun" => "日" }.freeze

    def schedule_label(repeat)
      days = Array(repeat["dayOfWeek"])
      if days.any?
        labels = DAY_LABELS.keys.select { |k| days.include?(k) }.map { |k| DAY_LABELS[k] }
        return "毎週 #{labels.join('・')}"
      end
      period = repeat["period"].to_i
      return "隔日" if period == 2

      period > 1 ? "#{period}日ごと" : "毎日"
    end

    # 用法 1 行(「点滴 | 静脈注射 | 静脈内 | 左前腕 | 末梢ルート | 100mL/h」)。
    # frontend の injectionUsageSummary と同じ並び。
    def usage_summary(rp)
      [rp.usage_type, rp.method, rp.route, rp.site, rp.line,
       rp.rate.present? ? "#{rp.rate}mL/h" : nil].compact_blank.join(" | ")
    end
  end
end
