require "stringio"
require "barby/barcode/code_128"
require "barby/outputter/png_outputter"

module Reports
  # 注射ラベルを ThinReports レイアウトへ流し込んで PDF を生成する。
  # 1 ページ = ラベル 1 枚 = RP 1 つ(混注したボトル・シリンジに貼る)。薬剤欄に入りきらない RP は
  # 続きのラベルに分ける(バーコードは同じ。どれを読んでも照合できる)。
  # 検体ラベル(LabLabelRenderer)と同じ用紙・同じ患者欄。バーコードは患者番号と RP
  # (ラベル番号の採番は持たない。RP はオーダー内の連番なので台帳が要らない)。
  #
  # プレースホルダー規約(docs/report-mappings/injection-01.md):
  #   pt_id / pt_name / pt_kana / pt_gender / pt_birthdate ... 患者
  #   order_date / rp_label / medicines / usage ... text-block
  #   barcode_img ... 患者番号のバーコード(image-block)
  #   rp_barcode_img / rp_barcode_text ... RP のバーコードとその文字列(3点認証で読む)
  #   urgent ... 緊急注射区分の表示(id 付きの text。通常は hide)
  class InjectionLabelRenderer
    EMERGENCY_CODE = "emergency".freeze
    # 薬剤欄の行数(レイアウトの medicines の高さ ÷ 行送り)と、1 行に入る桁数(半角換算。幅 ÷ 文字の大きさ)。
    MEDICINE_LINES = 4
    MEDICINE_COLS = 50
    # rp_barcode_img の枠の横縦比(200×20)。
    RP_BARCODE_RATIO = 10
    BARCODE_XDIM = 2

    # ラベルを渡された順に 1 つの PDF へ並べる。orders の各要素は new の引数。
    def self.render(orders)
      report = Thinreports::Report.new
      orders.each { |order| new(**order).draw(report) }
      report.generate
    end

    def initialize(layout_path:, order:, patient:, rps:)
      @layout_path = layout_path
      @order = order
      @patient = patient
      @rps = rps
    end

    # このオーダーのラベルを report に足す。
    def draw(report)
      text_ids, image_ids, all_ids = ReportText.layout_item_ids(@layout_path)

      @rps.flat_map { |rp| medicine_blocks(rp).map { |block| [rp, block] } }.each do |rp, block|
        report.start_new_page(layout: @layout_path.to_s) do |page|
          page_values(rp, block).each { |id, value| page.item(id).value(value) if text_ids.include?(id) }
          if image_ids.include?("barcode_img") && barcode_value.present?
            page.item("barcode_img").src(StringIO.new(barcode_png(barcode_value, height: 26)))
          end
          rp_code = InjectionMeta.rp_barcode(@order, rp.rp_number)
          if image_ids.include?("rp_barcode_img") && rp_code.present?
            page.item("rp_barcode_img").src(StringIO.new(barcode_png(rp_code, ratio: RP_BARCODE_RATIO)))
          end
          if all_ids.include?("urgent")
            urgent? ? page.item("urgent").show : page.item("urgent").hide
          end
        end
      end
    end

    private

    def page_values(rp, medicines)
      {
        "pt_id" => PatientMeta.identifier(@patient),
        "pt_name" => PatientMeta.display_name(@patient),
        "pt_kana" => PatientMeta.display_kana(@patient),
        "pt_gender" => PatientMeta.gender_label(@patient),
        "pt_birthdate" => PatientMeta.format_date(@patient["birthDate"]),
        # 注射日(オーダー開始日 = occurrenceDateTime)。
        "order_date" => PatientMeta.format_date(OrderDates.order_day(@order)),
        "rp_label" => rp_label(rp),
        "rp_barcode_text" => InjectionMeta.rp_barcode(@order, rp.rp_number),
        "medicines" => medicines,
        "usage" => InjectionMeta.usage_summary(rp),
        # 化学療法はレジメンとクールが分かると調製・監査の手順が決まる(§7.6 E-6)。
        "regimen" => regimen_line
      }
    end

    # 「RP1 / 2　10:00、20:30」。RP の総数を出すのは、貼り忘れに気付けるようにするため。
    def rp_label(rp)
      times = rp.start_times.any? ? "　#{rp.start_times.join('、')}" : ""
      "RP#{rp.rp_number} / #{@rps.size}#{times}"
    end

    # ラベル 1 枚ごとの薬剤欄。長い薬剤名は折り返して 2 行以上を使うので、折り返した後の行数で数える。
    # 1 枚に収まらなければ、各ラベルの最後の行を「1/2枚 全5剤」に充てて分ける(続きがあることと、
    # 貼り忘れに気付けるように)。
    def medicine_blocks(rp)
      medicines = rp.medicines.map { |m| wrap(medicine_line(m)) }
      comment = comment_lines(rp)
      if medicines.sum(&:size) + [comment.size, 1].min <= MEDICINE_LINES
        return [(medicines.flatten + comment).first(MEDICINE_LINES).join("\n")]
      end

      pages = pack(medicines, comment, MEDICINE_LINES - 1)
      pages.each_with_index.map do |page, i|
        [*page, "【#{i + 1}/#{pages.size}枚 全#{rp.medicines.size}剤】"].join("\n")
      end
    end

    # 薬剤を途中で切らずに、順に 1 枚ずつへ詰める。用法コメントは最後のラベルの残りの行に入れる。
    def pack(medicines, comment, capacity)
      pages = [[]]
      medicines.flat_map { |lines| lines.each_slice(capacity).to_a }.each do |lines|
        pages << [] if pages.last.size + lines.size > capacity
        pages.last.concat(lines)
      end
      return pages if comment.empty?

      pages << [] if pages.last.size >= capacity
      pages.last.concat(comment.first(capacity - pages.last.size))
      pages
    end

    # 化学療法のときだけ、最後に用法コメント(ステップ名 / 器材 / 投与時注意)を足す ——
    # ボトルを混ぜる人が「血管外漏出注意」に気付けるように。ラベルは 80×60mm しか無いので
    # 残りの行に入らない分は切れる(全文は注射箋にある)。
    def comment_lines(rp)
      regimen_line.present? && rp.usage_comment.present? ? wrap(rp.usage_comment) : []
    end

    def wrap(line)
      ReportText.wrap(line, MEDICINE_COLS, indent: false)
    end

    # 「mFOLFOX6 C1 Day1 ｜ 減量」。化学療法でなければ空(ラベルの行が空になるだけ)。
    def regimen_line
      label = InjectionMeta.regimen_label(@order)
      return "" if label.blank?

      InjectionMeta.regimen_reduction(@order).present? ? "#{label} ｜ 減量" : label
    end

    def medicine_line(medicine)
      dose = medicine.dose.present? ? " #{medicine.dose}#{medicine.unit}#{'(力価)' if medicine.potency}" : ""
      "#{medicine.name}#{dose}"
    end

    # 緊急(注射区分)は取り違えの余地なく急ぐものとして目立たせる。
    def urgent?
      Array(@order["category"]).any? do |category|
        Array(category["coding"]).any? do |coding|
          coding["system"] == InjectionReport::INJECTION_CATEGORY_SYSTEM && coding["code"] == EMERGENCY_CODE
        end
      end
    end

    # 患者番号。CODE128 は ASCII のみなので、それ以外の文字を含む番号は刷らない。
    def barcode_value
      value = PatientMeta.identifier(@patient).to_s
      value.ascii_only? ? value : ""
    end

    # image-block は縦横比を保って枠に収めるので、高さは枠の比率に合わせる(高すぎると幅が縮んで読めない)。
    # 桁数が変わる値は、枠の横縦比(ratio)を渡してバーコードの幅から高さを決める。
    def barcode_png(value, height: nil, ratio: nil)
      barcode = Barby::Code128B.new(value)
      height ||= barcode.encoding.length * BARCODE_XDIM / ratio
      barcode.to_png(xdim: BARCODE_XDIM, height: height, margin: 0)
    end
  end
end
