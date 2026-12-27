# 削除の来歴(docs/features/karte.md「削除の記録」)。中継を通る診療記録の削除に、
# 誰が・いつ・なぜ消したかの Provenance を同じ transaction で添える。
#
# 上流は論理削除で、削除の版に直前の内容と日時は残すが、操作した人は残さない。
# 理由は画面が X-Delete-Reason ヘッダ(encodeURIComponent した文字列)で渡す。
class FhirDeleteProvenance
  REASON_HEADER = "X-Delete-Reason".freeze
  REASON_MAX_LENGTH = 200

  # 来歴を残す型。患者の診療の記録になるもの(留置物・植込み機器の Device を含む)。進捗・通知の Task、マスタ、来歴そのものは対象外。
  RECORDED_TYPES = %w[
    Patient Composition ServiceRequest MedicationRequest MedicationAdministration MedicationDispense
    MedicationStatement QuestionnaireResponse Observation DiagnosticReport Specimen Procedure Condition
    AllergyIntolerance DocumentReference Flag CarePlan Goal Encounter Appointment ImagingStudy
    Immunization Device
  ].freeze

  # "Composition/abc" の形(条件付き削除の "Type?criteria" は対象が分からないので外す)。
  REFERENCE_PATTERN = %r{\A([A-Za-z]+)/([A-Za-z0-9\-.]{1,64})\z}

  def initialize(operator:, reason: nil)
    @operator = operator
    @reason = normalize_reason(reason)
  end

  def self.recorded_reference?(reference)
    match = REFERENCE_PATTERN.match(reference.to_s)
    match.present? && RECORDED_TYPES.include?(match[1])
  end

  # transaction Bundle(Hash)に来歴の entry を足したもの。対象の削除が無ければ nil。
  def bundle_with_provenance(bundle)
    return nil unless bundle.is_a?(Hash) && bundle["resourceType"] == "Bundle" && bundle["type"] == "transaction"

    targets = Array(bundle["entry"]).filter_map do |entry|
      next unless entry.is_a?(Hash) && entry.dig("request", "method").to_s.upcase == "DELETE"

      url = entry.dig("request", "url").to_s
      url if self.class.recorded_reference?(url)
    end.uniq
    return nil if targets.empty?

    bundle.merge("entry" => Array(bundle["entry"]) + [provenance_entry(targets)])
  end

  # 単体の DELETE(/Type/id)を、来歴付きの transaction に組み直す。
  def transaction_for(reference, if_match: nil)
    request = { "method" => "DELETE", "url" => reference }
    request["ifMatch"] = if_match if if_match.present?
    {
      "resourceType" => "Bundle",
      "type" => "transaction",
      "entry" => [{ "request" => request }, provenance_entry([reference])]
    }
  end

  private

  attr_reader :operator, :reason

  def provenance_entry(targets)
    attributes = reason.present? ? { "reason" => [{ "text" => reason }] } : {}
    operator.entry(targets: targets, activity: "DELETE", attributes: attributes)
  end

  def normalize_reason(raw)
    return nil if raw.blank?

    text = URI.decode_www_form_component(raw.to_s).strip
    text.presence&.slice(0, REASON_MAX_LENGTH)
  rescue ArgumentError
    nil
  end
end
