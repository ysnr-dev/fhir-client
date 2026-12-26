# 注射の帳票(注射箋・注射ラベル)のオーケストレータ(docs/injection-order-design.md §5.4)。
# 処方箋(PrescriptionReport)と同じ作りで、上流から注射オーダー(1 件か、一括発行の複数件)を
# 1 往復で取得し、RP ごとに畳んでレンダラへ渡す。
#   batch Bundle POST / -- オーダー検索(患者を _include、明細を _revinclude)+ 自院 Organization
#
# 副作用は無い(何度呼んでも読むだけ)。進捗 Task にも触らない -- 発行 = 受付の遷移は
# frontend の注射一覧が行い、再発行にもそのまま使う(処方箋と同じ設計判断)。
class InjectionReport
  include Reports::UpstreamBundle

  class NotFound < StandardError; end
  class NotInjectionOrder < StandardError; end
  class NoMedication < StandardError; end
  class UpstreamError < StandardError; end

  # 同梱レイアウト。処方箋と同じくマスタ(report_layouts)には登録しない。
  # lines_per_page / max_cols は注射箋の内容欄の寸法と対(docs/report-mappings/injection-01.md)。
  ORDER_LAYOUT = {
    path: Rails.root.join("lib/report_layouts/injection_order.tlf").freeze,
    lines_per_page: 23,
    max_cols: 82
  }.freeze
  LABEL_LAYOUT_PATH = Rails.root.join("lib/report_layouts/injection_label.tlf").freeze

  # frontend の fhir/injectionHelpers.ts / prescriptionHelpers.ts と同じ system 定義。
  INJECTION_CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/injection-category".freeze
  RP_NUMBER_SYSTEM = PrescriptionReport::RP_NUMBER_SYSTEM
  ORDER_IN_RP_SYSTEM = PrescriptionReport::ORDER_IN_RP_SYSTEM
  MEDICINE_CODE_SYSTEM = PrescriptionReport::MEDICINE_CODE_SYSTEM
  ORDER_DEPARTMENT_EXT_URL = PrescriptionReport::ORDER_DEPARTMENT_EXT_URL
  ORDER_WARD_EXT_URL = "http://fhir-client.local/StructureDefinition/order-ward".freeze
  USAGE_TYPE_EXT_URL = "http://fhir-client.local/StructureDefinition/injection-usage-type".freeze
  LINE_EXT_URL = "http://jpfhir.jp/fhir/core/Extension/StructureDefinition/JP_MedicationDosage_Line".freeze
  SERIES_START_EXT_URL = "http://fhir-client.local/StructureDefinition/injection-series-start".freeze
  SERIES_SCHEDULE_EXT_URL = "http://fhir-client.local/StructureDefinition/injection-series-schedule".freeze
  # 化学療法レジメンの日オーダーに焼いてある印(docs/chemo-regimen-design.md §7.1)。
  REGIMEN_ORDER_EXT_URL = "http://fhir-client.local/StructureDefinition/regimen-order".freeze
  INJECTION_CODE = "injection".freeze

  # RP 1 つぶん(混注のまとまり)。用法は RP 内で共通なので最初の明細から取る。
  RpGroup = Struct.new(
    :rp_number, :usage_type, :route, :site, :method, :line, :rate, :start_times, :usage_comment,
    :medicines, keyword_init: true
  )
  # potency: 量が力価(原薬量)。
  MedicineLine = Struct.new(:order_in_rp, :name, :dose, :unit, :potency, :comment, keyword_init: true)

  # 1 回の検索で引くオーダー数。
  SEARCH_SLICE = 100

  # order_ids は 1 件の id でも配列でもよい。
  def initialize(order_ids, gateway: FhirGateway.new)
    @order_ids = Array(order_ids).uniq
    @gateway = gateway
  end

  # 1 件でも刷れないオーダーがあれば全体を止める(一部だけ刷ると、受付済にしたオーダーと紙が食い違う)。

  # 注射箋(A5、1 オーダー 1 枚。内容が多ければ続紙)。
  def generate_order
    sheets = load.map do |order, patient, organization, rps|
      {
        layout_path: ORDER_LAYOUT[:path],
        order:, patient:, organization:, rps:,
        lines_per_page: ORDER_LAYOUT[:lines_per_page],
        max_cols: ORDER_LAYOUT[:max_cols]
      }
    end
    Reports::InjectionRenderer.render(sheets)
  end

  # 注射ラベル(1 ページ = RP 1 つ。混注したボトル・シリンジに貼る)。
  def generate_labels
    labels = load.map do |order, patient, _organization, rps|
      { layout_path: LABEL_LAYOUT_PATH, order:, patient:, rps: }
    end
    Reports::InjectionLabelRenderer.render(labels)
  end

  private

  attr_reader :order_ids, :gateway

  # オーダーごとの [オーダー, 患者, 自院, RP]。order_ids の順。
  def load
    resources, organization = fetch_resources
    order_ids.map do |order_id|
      order = resources.find { |r| r["resourceType"] == "ServiceRequest" && r["id"] == order_id }
      raise NotFound, "ServiceRequest/#{order_id} not found" unless order
      unless injection_order?(order)
        raise NotInjectionOrder, "ServiceRequest/#{order_id} is not an injection order"
      end

      medication_requests = resources.select do |r|
        r["resourceType"] == "MedicationRequest" &&
          Array(r["basedOn"]).any? { |ref| ref["reference"] == "ServiceRequest/#{order_id}" }
      end
      rps = build_rps(medication_requests)
      raise NoMedication, "order #{order_id} has no medication requests" if rps.empty?

      [order, included_patient(resources, order), organization, rps]
    end
  end

  # frontend の isInjectionServiceRequest と同じ判定(order-type|injection)。
  def injection_order?(order)
    Array(order["category"]).any? do |category|
      Array(category["coding"]).any? do |coding|
        coding["system"] == ORDER_TYPE_SYSTEM && coding["code"] == INJECTION_CODE
      end
    end
  end

  # オーダー・患者・明細・自院 Organization を 1 つの batch Bundle で取得する。
  # 患者はオーダーの subject を _include、明細は _revinclude で添えてもらう。
  def fetch_resources
    self_organization_id = FacilitySettings.self_organization_id
    searches = order_ids.each_slice(SEARCH_SLICE).map do |ids|
      { "request" => { "method" => "GET",
                       "url" => "ServiceRequest?_id=#{ids.map { |id| CGI.escape(id) }.join(',')}" \
                                "&_count=#{SEARCH_SLICE}" \
                                "&_include=ServiceRequest%3Asubject" \
                                "&_revinclude=MedicationRequest%3Abased-on" } }
    end
    entries = searches + [
      { "request" => { "method" => "GET", "url" => institution_url(self_organization_id) } }
    ]
    bundle = { "resourceType" => "Bundle", "type" => "batch", "entry" => entries }
    upstream = gateway.forward(
      method: :post, path: "/", body: bundle.to_json,
      headers: { "Content-Type" => "application/fhir+json" }
    )
    ensure_success!(upstream, "batch bundle")
    results = Array(JSON.parse(upstream.body)["entry"])

    resources = results.first(searches.size).flat_map do |entry|
      searchset_resources(entry, nil, "ServiceRequest?_id=#{order_ids.join(',')}")
    end
    [resources, find_institution(results[searches.size], self_organization_id)]
  end

  # ---- 明細のグルーピング(frontend の groupInjectionByRp と同じ規則) ----

  def build_rps(medication_requests)
    groups = {}
    medication_requests.each do |mr|
      rp_number = identifier_value(mr, RP_NUMBER_SYSTEM).to_i
      dosage = mr.dig("dosageInstruction", 0) || {}
      group = groups[rp_number] ||= RpGroup.new(
        rp_number: rp_number,
        usage_type: extension_display(dosage["extension"], USAGE_TYPE_EXT_URL),
        route: concept_display(dosage["route"]),
        site: concept_display(dosage["site"]),
        method: concept_display(dosage["method"]),
        line: extension_display(dosage["extension"], LINE_EXT_URL),
        rate: dosage.dig("doseAndRate", 0, "rateQuantity", "value"),
        start_times: Array(dosage.dig("timing", "event")).map { |t| t.to_s[11, 5] }.compact,
        usage_comment: dosage.dig("additionalInstruction", 0, "text").to_s,
        medicines: []
      )
      group.medicines << MedicineLine.new(
        order_in_rp: identifier_value(mr, ORDER_IN_RP_SYSTEM).to_i,
        name: medicine_name(mr, [MEDICINE_CODE_SYSTEM]),
        dose: dosage.dig("doseAndRate", 0, "doseQuantity", "value"),
        unit: dosage.dig("doseAndRate", 0, "doseQuantity", "unit").to_s,
        potency: PrescriptionReport.potency?(dosage),
        comment: mr.dig("note", 0, "text").to_s
      )
    end
    groups.values.sort_by(&:rp_number).each { |group| group.medicines.sort_by!(&:order_in_rp) }
  end

  def concept_display(concept)
    return "" unless concept

    concept.dig("coding", 0, "display").presence || concept["text"].to_s
  end

  def extension_display(extensions, url)
    ext = Array(extensions).find { |e| e["url"] == url }
    concept_display(ext&.dig("valueCodeableConcept"))
  end
end
