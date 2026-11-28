# 標準テンプレート(db/seed_data/templates)。テンプレート(Questionnaire)と帳票レイアウト、
# 文書テンプレートの様式・Word を、施設が画面から取り込めるように配る(docs/features/templates.md
# 「標準テンプレートの取込」)。
#
# 取り込みは画面のインポートと同じ処理で行うので、ここは manifest.json に並べたファイルを
# 一覧と本体に読み分けるだけ。本体の形は画面のインポートが受け付けるものにそろえる:
#   - questionnaire: { questionnaire:, reportLayout: { name:, tlf:, mapping: } }(テンプレートのエクスポートと同じ)
#   - form:          document-form-template(様式のエクスポートと同じ)
#   - office:        文書テンプレートの登録に渡す名前・ファイル名・本体(base64)・ファイルカテゴリ
module StandardTemplates
  DIR = Rails.root.join("db/seed_data/templates")
  MANIFEST_PATH = DIR.join("manifest.json")
  CATEGORY_URL = "http://fhir-client.local/StructureDefinition/questionnaire-template-category".freeze

  Entry = Struct.new(:key, :kind, :spec, keyword_init: true)

  class NotFound < StandardError; end

  module_function

  def entries
    manifest = JSON.parse(MANIFEST_PATH.read)
    {
      "questionnaire" => manifest.fetch("questionnaires"),
      "form" => manifest.fetch("document_forms"),
      "office" => manifest.fetch("office_documents")
    }.flat_map do |kind, specs|
      specs.map { |spec| Entry.new(key: key_of(spec.fetch("file")), kind: kind, spec: spec) }
    end
  end

  # 一覧。取込済みかどうかは画面が上流のテンプレート・文書テンプレートと突き合わせて決める
  # (標準側は施設で直した版を知らない)。
  def summaries
    entries.map { |entry| summary(entry) }
  end

  def payload(key)
    entry = entries.find { |e| e.key == key } or raise NotFound, key
    case entry.kind
    when "questionnaire" then questionnaire_payload(entry)
    when "form" then { kind: "form", form: read_json(entry.spec["file"]) }
    else office_payload(entry)
    end
  end

  def summary(entry)
    base = { key: entry.key, kind: entry.kind }
    case entry.kind
    when "questionnaire"
      questionnaire = read_json(entry.spec["file"])
      category = Array(questionnaire["extension"]).find { |e| e["url"] == CATEGORY_URL }&.dig("valueCoding")
      base.merge(
        title: questionnaire["title"].presence || questionnaire["name"],
        url: questionnaire["url"],
        version: questionnaire["version"],
        category: category && { code: category["code"], name: category["display"] },
        report_layout: entry.spec["tlf"].present?
      )
    when "form"
      template = read_json(entry.spec["file"]).fetch("template")
      base.merge(title: template["name"], category: file_category(template["file_category"]))
    else
      base.merge(title: entry.spec.fetch("name"), category: file_category(entry.spec["file_category"]))
    end
  end

  def questionnaire_payload(entry)
    questionnaire = read_json(entry.spec["file"])
    layout = if entry.spec["tlf"].present?
      {
        name: questionnaire["title"].presence || questionnaire["name"],
        tlf: DIR.join(entry.spec["tlf"]).read,
        mapping: entry.spec["mapping"].present? ? DIR.join(entry.spec["mapping"]).read : ""
      }
    end
    { kind: "questionnaire", questionnaire: questionnaire, reportLayout: layout }.compact
  end

  def office_payload(entry)
    spec = entry.spec
    {
      kind: "office",
      name: spec.fetch("name"),
      file_name: spec.fetch("file"),
      content_type: spec.fetch("content_type"),
      file_data: Base64.strict_encode64(DIR.join(spec.fetch("file")).binread),
      category: file_category(spec["file_category"])
    }
  end

  def file_category(raw)
    raw && { code: raw["code"], name: raw["name"] }
  end

  def read_json(file)
    JSON.parse(DIR.join(file).read)
  end

  def key_of(file)
    File.basename(file).sub(/\.questionnaire\.json\z|\.json\z|\.docx\z/, "")
  end
end
