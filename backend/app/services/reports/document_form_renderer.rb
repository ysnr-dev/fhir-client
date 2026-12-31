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

    # values: { field id => { "text" => 表示文字列, "image" => 画像の data URL } }
    def initialize(template:, values:)
      @template = template
      @values = values
      @printable = PrintableText.new(FONT_PATH)
      @problems = []
    end

    def render
      pdf = Prawn::Document.new(skip_page_creation: true, margin: 0, compress: true)
      pdf.font_families.update(FONT_NAME => { normal: FONT_PATH.to_s })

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
      raise InvalidRequest, @problems.join("\n") if @problems.any?

      pdf.render
    end

    private

    def draw_field(pdf, field, scale, page_height)
      value = @values[field["id"]] || {}
      at = [ field["x"] * scale, page_height - field["y"] * scale ]
      width = field["w"] * scale
      height = field["h"] * scale
      # 塗りつぶしの項目は、値が空でも枠内の雛形の印字を隠す(入力画面と同じ見た目にする)。
      mask(pdf, at, width, height) if field["mask"]
      return draw_image(pdf, field, value["image"], at, width, height) if field["type"] == "image"

      text, missing = @printable.convert(value["text"])
      return if text.empty?

      raise InvalidRequest, "値が長すぎます(#{label_of(field)})" if text.length > MAX_TEXT_LENGTH

      if missing.any?
        @problems << "#{label_of(field)}: 「#{missing.join('」「')}」は印字できません。別の文字にしてください。"
        return
      end
      rest = draw_text(pdf, field, text, at, width, height)
      @problems << "#{label_of(field)}: 枠に入り切りません(約 #{rest.length} 文字超過)。" if rest.present?
    end

    # 描き切れなかった文字を返す。
    def draw_text(pdf, field, text, at, width, height)
      pdf.text_box(
        text,
        at: at,
        width: width,
        height: height,
        size: field["font_size"].to_f,
        align: (field["align"] || "left").to_sym,
        valign: MULTILINE_TYPES.include?(field["type"]) ? :top : :center,
        overflow: :shrink_to_fit,
        min_font_size: MIN_FONT_SIZE
      )
    rescue Prawn::Errors::CannotFit
      text
    end

    def label_of(field)
      field["label"].presence || field["id"]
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
