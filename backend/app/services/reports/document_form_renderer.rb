require "prawn"
require "stringio"

module Reports
  # 様式テンプレート(DocumentTemplate kind=form)の表示用 PDF。ページ画像を敷き、その上に
  # フィールドの値を描く。値は画面が表示用に整形した文字列をそのまま受け取る
  # (選択肢の表示・チェックの印・和暦などの整形は frontend の fhir/documentFormLayout.ts に一元化)。
  #
  # 座標は layout の px をページ寸法(pt)との比で換算する。文字は箱に収まるよう縮める
  # (shrink_to_fit)ので、画面と PDF で折返し位置が多少違っても箱からはみ出さない。
  # いちばん小さくしても入り切らない文字と、字形の無い文字は紙から黙って抜けるので、PDF を作らずに知らせる。
  class DocumentFormRenderer
    class InvalidRequest < StandardError; end

    FONT_NAME = "IPAPGothic".freeze
    FONT_PATH = Pathname.new(Gem.loaded_specs["thinreports"].full_gem_path).join("fonts", "ipagp.ttf").freeze
    MIN_FONT_SIZE = 5
    # textarea は上揃え、1 行の項目は箱の縦中央に置く(紙の罫線の中に入るように)。
    MULTILINE_TYPES = %w[textarea].freeze
    MAX_TEXT_LENGTH = 5_000
    # 画像項目(歯式図など)。data URL か素の base64 で受け、PNG / JPEG だけ描く。
    MAX_IMAGE_BYTESIZE = 2.megabytes
    IMAGE_SIGNATURES = { "\x89PNG".b => :png, "\xFF\xD8\xFF".b => :jpeg }.freeze

    # 紙に出し切れない項目。overflow は入り切らない文字数(無ければ nil)、missing は印字できない文字。
    Problem = Struct.new(:link_id, :label, :overflow, :missing, keyword_init: true) do
      def messages
        [
          missing.any? ? "#{label}: 「#{missing.join('」「')}」は印字できません。別の文字にしてください。" : nil,
          overflow ? "#{label}: 枠に入り切りません(約 #{overflow} 文字超過)。" : nil
        ].compact
      end
    end

    # values: { field id => { "text" => 表示文字列, "image" => 画像の data URL } }
    def initialize(template:, values:)
      @template = template
      @values = values
      @printable = PrintableText.new(FONT_PATH)
    end

    # 値を描かずに測り、紙に出し切れない項目を項目の並び順に返す(ページ画像は読まない)。
    def problems
      pdf = new_document
      pdf.start_new_page
      pdf.font(FONT_NAME)
      scales = @template.pages.without_data.to_h { |page| [ page.page_number, page.width_pt.to_f / page.width_px ] }
      @template.fields.filter_map do |field|
        scale = scales[field["page"]]
        problem_of(pdf, field, scale) if scale && field["type"] != "image"
      end
    end

    def render
      found = problems
      raise InvalidRequest, found.flat_map(&:messages).join("\n") if found.any?

      pdf = new_document
      fields_by_page = @template.fields.group_by { |field| field["page"] }
      @template.pages.ordered.each do |page|
        width = page.width_pt.to_f
        height = page.height_pt.to_f
        pdf.start_new_page(size: [ width, height ], margin: 0)
        # フォントの切り替えはページが無いと例外になるので、最初のページを作ってから行う。
        pdf.font(FONT_NAME)
        pdf.image(StringIO.new(page.data), at: [ 0, height ], width: width, height: height)

        scale = width / page.width_px
        (fields_by_page[page.page_number] || []).each do |field|
          draw_field(pdf, field, scale, height)
        end
      end

      pdf.render
    end

    private

    def new_document
      pdf = Prawn::Document.new(skip_page_creation: true, margin: 0, compress: true)
      pdf.font_families.update(FONT_NAME => { normal: FONT_PATH.to_s })
      pdf
    end

    def problem_of(pdf, field, scale)
      text, missing = @printable.convert(@values.dig(field["id"], "text"))
      return if text.blank?

      overflow = overflow_of(pdf, field, text, scale)
      return if missing.empty? && overflow.zero?

      Problem.new(link_id: field["id"], label: field["label"].presence || field["id"],
                  overflow: overflow.zero? ? nil : overflow, missing: missing)
    end

    # 描かずに測り、入り切らない文字数を返す。
    def overflow_of(pdf, field, text, scale)
      # 桁違いに長い文章は、測るのに時間が掛かるので先頭だけを測り、残りは超過に数える。
      measured = text[0, MAX_TEXT_LENGTH]
      rest = text_box(pdf, field, measured, [ 0, 0 ], field["w"] * scale, field["h"] * scale).render(dry_run: true)
      (rest.blank? ? 0 : rest.length) + text.length - measured.length
    rescue Prawn::Errors::CannotFit
      text.length
    end

    def draw_field(pdf, field, scale, page_height)
      value = @values[field["id"]] || {}
      at = [ field["x"] * scale, page_height - field["y"] * scale ]
      width = field["w"] * scale
      height = field["h"] * scale
      # 塗りつぶしの項目は、値が空でも枠内の雛形の印字を隠す(入力画面と同じ見た目にする)。
      mask(pdf, at, width, height) if field["mask"]
      return draw_image(pdf, field, value["image"], at, width, height) if field["type"] == "image"

      text, = @printable.convert(value["text"])
      text_box(pdf, field, text, at, width, height).render if text.present?
    end

    def text_box(pdf, field, text, at, width, height)
      Prawn::Text::Box.new(
        text,
        document: pdf,
        at: at,
        width: width,
        height: height,
        size: field["font_size"].to_f,
        align: (field["align"] || "left").to_sym,
        valign: MULTILINE_TYPES.include?(field["type"]) ? :top : :center,
        overflow: :shrink_to_fit,
        min_font_size: MIN_FONT_SIZE
      )
    end

    # 画像は箱に収まるよう縮め(縦横比は保つ)、左上に寄せる(画面の object-fit: contain と同じ)。
    def draw_image(pdf, field, image, at, width, height)
      return if image.blank?

      bytes = decode_image(image, field["id"])
      pdf.image(StringIO.new(bytes), at: at, fit: [ width, height ])
    end

    def decode_image(image, id)
      payload = image.to_s.sub(/\Adata:[^,]*,/, "")
      bytes = Base64.decode64(payload)
      raise InvalidRequest, "画像が大きすぎます(#{id})" if bytes.bytesize > MAX_IMAGE_BYTESIZE
      raise InvalidRequest, "画像は PNG / JPEG にしてください(#{id})" unless IMAGE_SIGNATURES.keys.any? { |sig| bytes.start_with?(sig) }

      bytes
    end

    def mask(pdf, at, width, height)
      pdf.save_graphics_state do
        pdf.fill_color "FFFFFF"
        pdf.fill_rectangle at, width, height
      end
      pdf.fill_color "000000"
    end
  end
end
