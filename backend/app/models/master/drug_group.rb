module Master
  # 薬剤群(複数の成分に名前を付けたもの)。docs/drug-group-design.md
  class DrugGroup < ApplicationRecord
    self.table_name = "master_drug_groups"

    CODE_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
    MAX_ENTRIES = 50

    # 構成・除外の 1 件。code は薬剤チェックの規則と同じ書き方、name は画面に出すための控え。
    ENTRY_SHAPE = {
      fields: {
        "code" => { pattern: Master::DrugInteraction::CODE_FORMAT, strict: true,
                    label: " YJ コードの先頭 4〜7 桁・成分の ID・ATC 分類のいずれか" },
        "name" => :text
      },
      required: %w[code name]
    }.freeze
    MEMBERS_SHAPE = { list: ENTRY_SHAPE, min: 1, max: MAX_ENTRIES, unique: "code" }.freeze
    EXCLUDES_SHAPE = { list: ENTRY_SHAPE, max: MAX_ENTRIES, unique: "code" }.freeze

    before_validation :normalize

    validate :code_valid
    validate :name_present
    validate :entries_shape

    # 一覧の並び。表示順の無い群は後ろ。
    scope :ordered, -> { order(Arel.sql("display_order IS NULL, display_order, code")) }

    # この群を指しているもの(画面に出す言い方の並び)。あれば消させない。
    # 群は式の中で文字列として書かれる(groups contains 'code'・%activeMedicationGroups)ので、
    # 「groups」と群のコードの文字列の両方を含む式を、指しているものとみなす。
    def references
      pattern = "%'#{self.class.sanitize_sql_like(code)}'%"
      referring = ->(scope) { scope.where("expression ILIKE '%groups%' AND expression LIKE ?", pattern).order(:id) }
      referring.call(Master::AdvisoryRule).map { |rule| "警告の規則「#{rule.name}」" } +
        referring.call(Master::PopulateVariable).map { |variable| "変数「#{variable.name}」" } +
        chart_definitions.map { |chart| "チャート「#{chart.name}」" } +
        drug_check_references +
        extract_queries.map { |query| "データ抽出の条件「#{query.name}」" }
    end

    # 薬のコードにこの群を書いている薬剤チェックの規則(相互作用・用量・病名)。
    def drug_check_references
      rule_code = DrugRuleCode.for_group(code)
      interactions = Master::DrugInteraction.where(code_a: rule_code).or(Master::DrugInteraction.where(code_b: rule_code))
      interactions.order(:id).map { |rule| "薬剤チェックの相互作用「#{rule.name_a} × #{rule.name_b}」" } +
        Master::DrugDoseRule.where(code: rule_code).order(:id).map { |rule| "薬剤チェックの用量規則「#{rule.name}」" } +
        Master::DrugDiseaseRule.where(code: rule_code).order(:id).map { |rule| "薬剤チェックの病名の規則「#{rule.name} × #{rule.disease_name}」" }
    end

    # 薬の群(drug_classes)にこの群を置いているデータ抽出の条件(タブ・持ち主は問わない)。
    def extract_queries
      ExtractQuery.where("jsonb_path_exists(definition, CAST(:path AS jsonpath), CAST(:vars AS jsonb))",
                         path: "$.**.drug_classes[*] ? (@.code == $code)",
                         vars: { code: DrugRuleCode.for_group(code) }.to_json).order(:id)
    end

    # 薬剤の行にこの群を置いているチャート定義(持ち主は問わない)。
    def chart_definitions
      ChartDefinition.where("definition -> 'drugs' @> ?", [{ group: code }].to_json).order(:id)
    end

    def member_codes = entry_codes(members)
    def exclude_codes = entry_codes(excludes)

    # 構成・除外の形だけを検証したエラー文言(保存前の内容で当たる医薬品を引くとき)。
    def entry_errors
      normalize
      JsonShape.errors(MEMBERS_SHAPE, members, "構成") + JsonShape.errors(EXCLUDES_SHAPE, excludes, "除外")
    end

    private

    def entry_codes(entries)
      Array(entries).filter_map { |entry| entry["code"] if entry.is_a?(Hash) }
    end

    def normalize
      self.code = code.to_s.strip
      self.members = normalize_entries(members)
      self.excludes = normalize_entries(excludes)
    end

    # コードは大文字にそろえる(成分の I・ATC 分類の英字)。形の違うものはそのまま通し、検証で弾く。
    def normalize_entries(entries)
      return entries unless entries.is_a?(Array)

      entries.map do |entry|
        next entry unless entry.is_a?(Hash)

        entry = entry.stringify_keys
        entry["code"] = entry["code"].strip.upcase if entry["code"].is_a?(String)
        entry["name"] = entry["name"].strip if entry["name"].is_a?(String)
        entry
      end
    end

    # 文言は画面にそのまま出るので、項目名ごと日本語で書く。
    def code_valid
      if persisted? && code_changed?
        errors.add(:base, "コードは変更できません")
      elsif code.blank?
        errors.add(:base, "コードを入力してください")
      elsif !code.match?(CODE_FORMAT)
        errors.add(:base, "コードは英小文字・数字・ハイフンで入力してください")
      elsif self.class.where(code: code).where.not(id: id).exists?
        errors.add(:base, "コード #{code} は登録済みです")
      end
    end

    def name_present
      errors.add(:base, "名称を入力してください") if name.blank?
    end

    def entries_shape
      entry_errors.each { |message| errors.add(:base, message) }
    end
  end
end
