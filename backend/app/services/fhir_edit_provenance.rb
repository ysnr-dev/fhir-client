# 診療記録の登録・編集の来歴(docs/features/karte.md「確定(署名)と変更履歴」)。中継を通る
# Composition の書き込みに、誰が書いたかの Provenance を同じ transaction で添える。
#
# 記録の中の作成者(author)と確定者(attester)は、書いた人と同じとは限らない(ほかの医師の下書きへの
# 書き足し、医療従事者に紐付かないアカウントの修正)。変更履歴はこの来歴から版ごとの編集者を出す。
class FhirEditProvenance
  RECORDED_TYPES = %w[Composition].freeze

  def initialize(operator:)
    @operator = operator
  end

  def self.recorded_type?(type)
    RECORDED_TYPES.include?(type)
  end

  # "Composition"(登録)か "Composition/abc"(更新)か。_history や検索条件付きの PUT は対象外。
  def self.recorded_write?(method, path)
    type, id, *rest = path.to_s.split("/")
    return false unless recorded_type?(type) && rest.empty?

    case method.to_s.upcase
    when "POST" then id.nil?
    when "PUT" then id.present? && id.match?(/\A[A-Za-z0-9\-.]{1,64}\z/)
    else false
    end
  end

  # transaction Bundle(Hash)に来歴の entry を足したもの。足すものが無ければ nil。
  def bundle_with_provenance(bundle)
    return nil unless bundle.is_a?(Hash) && bundle["resourceType"] == "Bundle" && bundle["type"] == "transaction"

    entries = Array(bundle["entry"]).map { |entry| recorded_entry?(entry) ? with_full_url(entry) : entry }
    provenances = entries.filter_map do |entry|
      provenance_entry(entry) if recorded_entry?(entry) && !already_recorded?(entries, target_of(entry))
    end
    return nil if provenances.empty?

    bundle.merge("entry" => entries + provenances)
  end

  # 単体の POST / PUT を、来歴付きの transaction に組み直す。対象の書き込みが先頭の entry。
  def transaction_for(method, path, resource, if_match: nil)
    request = { "method" => method.to_s.upcase, "url" => path }
    request["ifMatch"] = if_match if if_match.present?
    bundle_with_provenance(
      "resourceType" => "Bundle",
      "type" => "transaction",
      "entry" => [{ "resource" => resource, "request" => request }]
    )
  end

  private

  attr_reader :operator

  def recorded_entry?(entry)
    entry.is_a?(Hash) && entry["resource"].is_a?(Hash) &&
      self.class.recorded_write?(entry.dig("request", "method"), entry.dig("request", "url"))
  end

  def update?(entry)
    entry.dig("request", "method").to_s.upcase == "PUT"
  end

  # 登録は id が決まる前なので、来歴は fullUrl(urn:uuid)で指す。
  def with_full_url(entry)
    return entry if update?(entry) || entry["fullUrl"].present?

    entry.merge("fullUrl" => "urn:uuid:#{SecureRandom.uuid}")
  end

  def target_of(entry)
    update?(entry) ? entry.dig("request", "url") : entry["fullUrl"]
  end

  # 画面が本人の来歴を同じ transaction に入れているとき(代行入力)は足さない。
  def already_recorded?(entries, target)
    entries.any? do |entry|
      provenance = entry.is_a?(Hash) ? entry["resource"] : nil
      next false unless provenance.is_a?(Hash) && provenance["resourceType"] == "Provenance"
      next false unless Array(provenance["target"]).any? { |t| t["reference"] == target }

      Array(provenance["agent"]).any? { |agent| own_enterer?(agent) }
    end
  end

  def own_enterer?(agent)
    reference = agent.dig("who", "reference")
    reference.present? && reference == operator.practitioner_reference &&
      Array(agent.dig("type", "coding")).any? { |coding| coding["code"] == FhirOperatorProvenance::ENTERER }
  end

  def provenance_entry(entry)
    target = target_of(entry)
    return operator.entry(targets: [target], activity: "CREATE") unless update?(entry)

    operator.entry(targets: [target], activity: "UPDATE", attributes: revision_of(target, entry.dig("request", "ifMatch")))
  end

  # どの版をもとに直したか。変更履歴は「この版の次の版」の編集者として読む。
  def revision_of(target, if_match)
    version = if_match.to_s[/\A(?:W\/)?"?([A-Za-z0-9\-.]+)"?\z/, 1]
    return {} if version.nil?

    { "entity" => [{ "role" => "revision", "what" => { "reference" => "#{target}/_history/#{version}" } }] }
  end
end
