# 中継が書き込みに添える来歴(Provenance)の、操作した人と entry の組み立て。
# FhirDeleteProvenance(削除)と FhirEditProvenance(登録・編集)が使う。
#
# 上流には backend のトークンしか届かず、ログイン本人を知っているのは中継だけなので、ここで付ける。
class FhirOperatorProvenance
  ACTIVITY_SYSTEM = "http://terminology.hl7.org/CodeSystem/v3-DataOperation".freeze
  AGENT_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/provenance-participant-type".freeze
  ENTERER = "enterer".freeze
  NAME_REPRESENTATION_URL = "http://hl7.org/fhir/StructureDefinition/iso21090-EN-representation".freeze
  CONTAINED_ID = "operator".freeze

  # actor は current_user_payload({ login_id:, practitioner_id: })。ログイン無しの環境では nil。
  def initialize(actor:, store: Integrations::FhirStore.new)
    @actor = actor
    @store = store
  end

  # ログイン本人の Practitioner 参照。医療従事者に紐付かなければ nil。
  def practitioner_reference
    id = actor&.dig(:practitioner_id).presence
    id && "Practitioner/#{id}"
  end

  # attributes は reason・entity など、来歴に足す要素。
  def entry(targets:, activity:, attributes: {})
    provenance = {
      "resourceType" => "Provenance",
      "contained" => contained,
      "target" => targets.map { |reference| { "reference" => reference } },
      "recorded" => FacilityClock.now.iso8601(3),
      "activity" => { "coding" => [{ "system" => ACTIVITY_SYSTEM, "code" => activity }] },
      "agent" => [{
        "type" => { "coding" => [{ "system" => AGENT_TYPE_SYSTEM, "code" => ENTERER }] },
        "who" => who
      }]
    }.compact.merge(attributes)
    {
      "fullUrl" => "urn:uuid:#{SecureRandom.uuid}",
      "resource" => provenance,
      "request" => { "method" => "POST", "url" => "Provenance" }
    }
  end

  private

  attr_reader :actor, :store

  # 上流は agent.who に参照を求める。医療従事者に紐付かない人(管理者・ログイン無し)は
  # 指す先が無いので、ログイン名だけの Practitioner を来歴の中に持たせて指す。
  def contained
    return nil if practitioner_reference

    [{ "resourceType" => "Practitioner", "id" => CONTAINED_ID, "name" => [{ "text" => login_name }] }]
  end

  def who
    @who ||= if practitioner_reference
               { "reference" => practitioner_reference, "display" => practitioner_name }.compact
             else
               { "reference" => "##{CONTAINED_ID}", "display" => login_name }
             end
  end

  def login_name
    actor&.dig(:login_id).presence || "不明"
  end

  # 画面の表示名(fhir/humanName.ts の displayJapaneseName)と同じく、漢字表記を姓 名で。
  def practitioner_name
    names = Array(store.read_or_nil("Practitioner", actor[:practitioner_id])&.dig("name"))
    name = names.find { |n| representation(n) == "IDE" } || names.find { |n| representation(n).nil? } || names.first
    return actor[:login_id] if name.nil?

    [name["family"], Array(name["given"]).first].compact_blank.join(" ").presence || actor[:login_id]
  rescue StandardError => e
    Rails.logger.warn("[operator-provenance] 医療従事者の氏名を読めませんでした: #{e.class}: #{e.message}")
    actor[:login_id]
  end

  def representation(name)
    Array(name["extension"]).find { |ext| ext["url"] == NAME_REPRESENTATION_URL }&.dig("valueCode")
  end
end
