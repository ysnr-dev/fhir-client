module Master
  # 診療記録のタイトル。選んだときに記載形式(テンプレートなら既定のテンプレート)を
  # フォームへ当て、職種(role_code)がログイン中の医療従事者と一致するものを
  # 新規記録の初期値にする。職種のコード表はフロントエンドが持つ
  # (frontend/src/fhir/practitionerRoleHelpers.ts。backend は職種を知らない)。
  class ClinicalNoteTitle < ApplicationRecord
    self.table_name = "master_clinical_note_titles"

    MODES = %w[soap free template].freeze
    # 本文のセクションの種別(frontend の clinicalNoteHelpers.ts SECTION_OPTIONS と同じ)。
    SECTION_CODES = %w[61150-9 61149-1 51848-0 18776-5 51847-2 77599-9].freeze
    FREE_TEXT_CODE = "77599-9".freeze
    MAX_SECTIONS = 20
    # セクションの並び。title が空なら種別の既定の見出し、initial_text は書式なしの初期文。
    SECTIONS_SHAPE = {
      list: {
        fields: { "code" => { enum: SECTION_CODES }, "title" => :string, "initial_text" => :string },
        required: %w[code]
      },
      max: MAX_SECTIONS
    }.freeze

    validates :title, presence: true
    validates :mode, inclusion: { in: MODES }
    validates :template_canonical, presence: true, if: -> { mode == "template" }
    validate :sections_shape

    # テンプレート以外の記載形式では既定テンプレートを持たない。画面の「(職種を問わない)」は
    # 空文字で送られてくるので NULL に寄せる。
    before_validation :normalize_blanks
    before_validation :normalize_sections

    private

    def normalize_blanks
      self.template_canonical = nil if mode != "template" || template_canonical.blank?
      self.role_code = nil if role_code.blank?
    end

    # 自由記載は 1 つの本文に当てる初期文だけを持ち、テンプレートは持たない。
    def normalize_sections
      self.sections = [] if sections.nil? || mode == "template"
      return unless sections.is_a?(Array) && sections.all?(Hash)

      rows = sections.map do |row|
        row = row.stringify_keys
        row.merge("title" => row["title"] || "", "initial_text" => row["initial_text"] || "")
      end
      rows.each { |row| row["title"] = row["title"].strip if row["title"].is_a?(String) }
      if mode == "free"
        text = rows.first&.dig("initial_text")
        rows = text.present? ? [{ "code" => FREE_TEXT_CODE, "title" => "", "initial_text" => text }] : []
      end
      self.sections = rows
    end

    def sections_shape
      JsonShape.errors(SECTIONS_SHAPE, sections, "セクション").each { |message| errors.add(:base, message) }
    end
  end
end
