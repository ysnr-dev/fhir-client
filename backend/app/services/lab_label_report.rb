# 検体ラベル PDF 生成のオーケストレータ(docs/lab-label-design.md)。
# 上流 FHIR サーバーから検体検査オーダー一式を取得し、検体・採取管ごとの
# グループ(採取管 1 本 = ラベル 1 枚)に畳んで PDF を組む。同じ検体でも採取管や行き先(院内 / 外注先)が
# 違えば別の管にする(docs/lab-label-design.md §2、docs/lab-outsource-design.md §6)。
#   1. GET /ServiceRequest?_id={ids} -- オーダー + 患者(_include)+ 明細・発行済み Specimen(_revinclude)
#   2. batch Bundle POST /           -- まだ発行していない管の Specimen 作成(再発行では走らない)
# オーダーは 1 件でも複数でもよく(一括発行)、複数なら渡された順に 1 つの PDF へ並べる。
#
# 採取管 1 本の台帳は上流の Specimen リソース(docs/lab-arrival-design.md §6-1)。
# 発行 = そのオーダー(request)と検体(type)・採取管(container)・行き先の Specimen を作ること。外注に出す
# 管は行き先を identifier(TUBE_DESTINATION_SYSTEM)に持ち、院内の管は持たない。番号は
# accessionIdentifier に持たせ、再発行では既存の Specimen の番号をそのまま刷る。
# 採番も上流が行う(Fhir::AccessionAssigner。LABEL_NUMBER_SYSTEM の
# accessionIdentifier を値なしで POST すると、作成時に連番 10 桁 + M10W3 の
# チェックデジット 1 桁が払い出される)。backend は番号を持たない。
class LabLabelReport
  include Reports::UpstreamBundle

  # オーダーが上流に存在しない
  class NotFound < StandardError; end
  # 指定されたオーダーが検体検査ではない(URL 直叩きなど)
  class NotLabOrder < StandardError; end
  # 明細が 1 件もなく、刷るラベルがない
  class NoLabelTarget < StandardError; end
  # 上流が想定外の応答を返した
  class UpstreamError < StandardError; end

  # ラベルのレイアウト(.tlf)。院内で書き換える帳票ではない(様式はバーコードの
  # 読み取りに合わせて固定)ので、report_layouts への登録ではなくリポジトリ同梱の
  # ファイルを直接読む。環境ごとの登録作業が要らず、コードと様式の版が揃う。
  LAYOUT_PATH = Rails.root.join("lib/report_layouts/lab_label.tlf").freeze

  # frontend の fhir/labOrderHelpers.ts・labResultHelpers.ts と同じ system 定義。
  # LABEL_NUMBER_SYSTEM は上流の SPECIMEN_ACCESSION_SYSTEM(採番のトリガ)と同じ値。
  LABEL_NUMBER_SYSTEM = "http://fhir-client.local/IdSystem/lab-label-number".freeze
  LAB_ORDER_CODE = "lab".freeze
  ORDER_ITEM_SYSTEM = "http://fhir-client.local/CodeSystem/lab-order-item".freeze
  ABBREVIATION_SYSTEM = "http://fhir-client.local/CodeSystem/lab-item-abbreviation".freeze
  JLAC11_SPECIMEN_SYSTEM = "http://fhir-client.local/CodeSystem/jlac11-specimen".freeze
  CONTAINER_SYSTEM = "http://fhir-client.local/CodeSystem/lab-container".freeze
  ITEM_NUMBER_SYSTEM = "http://fhir-client.local/IdSystem/lab-order-item-number".freeze
  # 管の行き先(外注先の Organization.id)。frontend の fhir/labSpecimenHelpers.ts と同じ値。
  TUBE_DESTINATION_SYSTEM = "http://fhir-client.local/IdSystem/lab-tube-destination".freeze
  # 管の鍵(オーダー・検体・採取管・行き先)。同じ管を 2 つ作らないための合流の条件に使う
  # (上流は Specimen を採取管で検索できないため、鍵を identifier に持たせる)。
  TUBE_KEY_SYSTEM = "http://fhir-client.local/IdSystem/lab-tube-key".freeze
  # 検体・採取管を拡張に持つ明細の読み出し用(書き込みは contained の Specimen)。
  SPECIMEN_EXT_URL = "http://fhir-client.local/StructureDefinition/lab-order-specimen".freeze
  CONTAINER_EXT_URL = "http://fhir-client.local/StructureDefinition/lab-order-container".freeze

  # ラベル 1 枚ぶん。オーダー内の検体・採取管・行き先が同じ(= 同じ採取管に採る)項目をまとめたもの。
  # outsource_id は外注先の Organization.id で、院内で測る管は空。
  # whole は、単独で選んだ項目(パネルを含む)が丸ごと入っているか。複数の管にまたがるセットの
  # 一部だけなら false。any_container は管を突き合わせるときに採取管を問わないグループ。
  LabelGroup = Struct.new(
    :specimen_code, :specimen_name, :container_code, :container_name, :item_labels,
    :outsource_id, :outsource_name, :whole, :any_container,
    keyword_init: true
  ) do
    def same_specimen?(other) = specimen_code == other.specimen_code && outsource_id == other.outsource_id
  end

  # 同じ管に採る項目のまとまり(単独の項目か、中身が 1 本の管に収まるパネル)。
  # tube は検体・採取管・行き先。
  TubeUnit = Struct.new(:item, :tube, keyword_init: true)

  # パネルをたどる深さの上限。
  MAX_PANEL_DEPTH = 10

  # 採取管 1 本。specimen は発行済みの台帳(未発行なら nil)。
  Tube = Struct.new(:order, :patient, :group, :specimen, keyword_init: true)

  # 一括発行で刷る管の範囲。指定が無ければオーダーの全部の管を刷る。
  #   unissued ... まだ発行していない管
  #   issued   ... 発行済みで、まだ検査室に届いていない管
  SCOPES = %w[unissued issued].freeze

  # 1 回の検索で引くオーダー数。_id のカンマ OR が URL に収まる長さに抑える。
  SEARCH_SLICE = 100

  # order_ids は 1 件の id でも配列でもよい。
  def initialize(order_ids, scope: nil, gateway: FhirGateway.new)
    @order_ids = Array(order_ids).uniq
    @scope = scope
    @gateway = gateway
  end

  # PDF のバイト列を返す。
  def generate
    tubes = fetch_tubes.select { |tube| target?(tube) }
    raise NoLabelTarget, "no label target in #{order_ids.join(',')}" if tubes.empty?

    Reports::LabLabelRenderer.new(layout_path: LAYOUT_PATH, labels: build_labels(tubes)).render
  end

  private

  attr_reader :order_ids, :scope, :gateway

  def target?(tube)
    case scope
    when "unissued" then tube.specimen.nil?
    when "issued" then tube.specimen.present? && tube.specimen["receivedTime"].blank?
    else true
    end
  end

  # 渡されたオーダーの順に、検体グループの順で管を並べる。
  def fetch_tubes
    resources = order_ids.each_slice(SEARCH_SLICE).flat_map { |ids| search_orders(ids) }
    items_by_order = resources_by_reference(resources, "ServiceRequest", "basedOn")
    specimens_by_order = resources_by_reference(resources, "Specimen", "request")

    order_ids.flat_map do |order_id|
      order = resources.find { |r| r["resourceType"] == "ServiceRequest" && r["id"] == order_id }
      raise NotFound, "ServiceRequest/#{order_id} not found" unless order
      raise NotLabOrder, "ServiceRequest/#{order_id} is not a lab order" unless lab_order?(order)

      patient = included_patient(resources, order)
      order_reference = "ServiceRequest/#{order_id}"
      specimens = specimens_by_order.fetch(order_reference, []).select { |s| label_specimen?(s) }
      tube_groups(items_by_order.fetch(order_reference, []), items_by_order, specimens).map do |group|
        Tube.new(order:, patient:, group:, specimen: specimens.find { |s| tube_matches?(s, group) })
      end
    end
  end

  # オーダー・患者・明細・発行済み Specimen を 1 回の検索で取得する。
  # 管は構成項目の検体で決まるので、明細はパネルの構成項目まで :iterate で辿る。
  def search_orders(ids)
    query = "_id=#{ids.map { |id| CGI.escape(id) }.join(',')}" \
            "&_count=#{SEARCH_SLICE}" \
            "&_include=ServiceRequest%3Asubject" \
            "&_revinclude%3Aiterate=ServiceRequest%3Abased-on" \
            "&_revinclude=Specimen%3Arequest"
    upstream = gateway.forward(method: :get, path: "/ServiceRequest", query: query)
    ensure_success!(upstream, "ServiceRequest?_id=#{ids.join(',')}")
    Array(JSON.parse(upstream.body)["entry"]).filter_map { |e| e["resource"] }
  end

  # 参照先("ServiceRequest/{id}")→ それを key の要素で指すリソースの一覧。
  def resources_by_reference(resources, resource_type, key)
    resources.each_with_object(Hash.new { |hash, reference| hash[reference] = [] }) do |resource, by_reference|
      next unless resource["resourceType"] == resource_type

      Array(resource[key]).each { |target| by_reference[target["reference"]] << resource }
    end
  end

  def lab_order?(order)
    Array(order["category"]).any? do |category|
      Array(category["coding"]).any? do |coding|
        coding["system"] == ORDER_TYPE_SYSTEM && coding["code"] == LAB_ORDER_CODE
      end
    end
  end

  # ---- 番号の確保(台帳 = 上流の Specimen) ----

  # 管ごとのラベル。発行済みの Specimen があればその番号(再発行)、無い管の分は
  # オーダーをまたいでまとめて 1 つの batch Bundle で Specimen を作り、採番された番号を使う。
  def build_labels(tubes)
    created = create_label_specimens(tubes.reject(&:specimen)).each

    tubes.map do |tube|
      { order: tube.order, patient: tube.patient, group: tube.group,
        number: accession_number(tube.specimen || created.next) }
    end
  end

  # ラベル発行で作った Specimen(番号を持つ)。結果登録が作る Specimen は request を
  # 持たないので request の _revinclude には掛からないが、番号の有無でも判定して取り違えを防ぐ。
  def label_specimen?(specimen)
    specimen.dig("accessionIdentifier", "system") == LABEL_NUMBER_SYSTEM
  end

  def specimen_type_code(specimen)
    coding_by_system(specimen.dig("type", "coding"), JLAC11_SPECIMEN_SYSTEM)&.dig("code").to_s
  end

  # 管の行き先(外注先の Organization.id)。院内の管は空。
  def tube_destination(specimen)
    identifier_value(specimen, TUBE_DESTINATION_SYSTEM).to_s
  end

  def accession_number(specimen)
    number = specimen.dig("accessionIdentifier", "value").to_s
    # 番号の無い Specimen に番号を刷ることはできない(刷ってもスキャンで引けない)。
    raise UpstreamError, "Specimen/#{specimen['id']} has no label number" if number.blank?

    number
  end

  # 作成した Specimen を tubes と同じ順で返す(batch の応答 entry はリクエストと同順)。
  # batch は entry ごとに独立して処理されるので、途中で失敗しても作成できた分は残る。
  # 再発行すれば残った分は発行済みとして引かれ、足りない分だけが作られる。
  def create_label_specimens(tubes)
    return [] if tubes.empty?

    entries = tubes.map do |tube|
      group = tube.group
      request = { "method" => "POST", "url" => "Specimen" }
      # 二重発行(同時クリック)で同じ管の Specimen が 2 つできないよう、管の鍵を条件にした
      # conditional create にする。採番は上流が作成時に行うので、合流(200)でも新規(201)でも
      # 応答の番号を使えばよく、番号が無駄に消費されることもない。
      request["ifNoneExist"] = "identifier=#{CGI.escape("#{TUBE_KEY_SYSTEM}|#{tube_key(group, tube.order)}")}"
      { "resource" => build_label_specimen(group, tube.order), "request" => request }
    end

    bundle = { "resourceType" => "Bundle", "type" => "batch", "entry" => entries }
    upstream = gateway.forward(
      method: :post, path: "/", body: bundle.to_json,
      headers: { "Content-Type" => "application/fhir+json" }
    )
    ensure_success!(upstream, "Specimen batch create")
    results = Array(JSON.parse(upstream.body)["entry"])

    tubes.each_index.map { |index| entry_resource!(results[index], "Specimen create") }
  end

  def tube_key(group, order)
    [order["id"], group.specimen_code, group.container_code, group.outsource_id].join("/")
  end

  # 発行時点の Specimen。まだ採取していないので status は付けない
  # (到着確認が receivedTime と status: available を書き込む)。
  # accessionIdentifier は system だけを送り、番号は上流が作成時に採番して埋める。
  def build_label_specimen(group, order)
    resource = {
      "resourceType" => "Specimen",
      "accessionIdentifier" => { "system" => LABEL_NUMBER_SYSTEM },
      "subject" => { "reference" => order.dig("subject", "reference") },
      "request" => [{ "reference" => "ServiceRequest/#{order['id']}" }]
    }
    if group.specimen_code.present?
      coding = { "system" => JLAC11_SPECIMEN_SYSTEM, "code" => group.specimen_code }
      coding["display"] = group.specimen_name if group.specimen_name.present?
      resource["type"] = { "coding" => [coding] }
      resource["type"]["text"] = group.specimen_name if group.specimen_name.present?
    end
    if group.container_code.present?
      coding = { "system" => CONTAINER_SYSTEM, "code" => group.container_code }
      coding["display"] = group.container_name if group.container_name.present?
      resource["container"] = [{ "type" => { "coding" => [coding] } }]
    end
    resource["identifier"] = [{ "system" => TUBE_KEY_SYSTEM, "value" => tube_key(group, order) }]
    if group.outsource_id.present?
      resource["identifier"] << { "system" => TUBE_DESTINATION_SYSTEM, "value" => group.outsource_id }
    end
    resource
  end

  # ---- 明細のグルーピング ----

  # frontend の labTubeGroups(fhir/labSpecimenHelpers.ts)・groupBySpecimen(fhir/labOrderHelpers.ts)と
  # 同じ規則。片方を直すときは両方を直す。

  # オーダーの管。ふだんは項目ごとの検体でまとめた build_groups。セットを 1 本の管にまとめて
  # ラベルを発行してあるオーダーは、刷ったラベルと合うよう build_panel_groups のまとめ方で扱う。
  def tube_groups(items, children, specimens)
    groups = build_groups(items, children)
    panel_groups = build_panel_groups(items)
    split_only = groups.reject { |group| panel_groups.any? { |panel| panel.same_specimen?(group) } }
    return groups if split_only.empty?
    return groups if split_only.any? { |group| specimens.any? { |s| tube_matches?(s, group) } }

    issued_by_panel = specimens.any? do |specimen|
      panel_groups.any? { |group| tube_matches?(specimen, group) } &&
        groups.none? { |group| group.whole && tube_matches?(specimen, group) }
    end
    issued_by_panel ? panel_groups : groups
  end

  # 管がグループのものか。採取管は、どちらかに無ければ問わない。
  def tube_matches?(specimen, group)
    return false unless specimen_type_code(specimen) == group.specimen_code &&
                        tube_destination(specimen) == group.outsource_id

    container = specimen_container_code(specimen)
    group.any_container || container.blank? || group.container_code.blank? || container == group.container_code
  end

  def specimen_container_code(specimen)
    coding_by_system(specimen.dig("container", 0, "type", "coding"), CONTAINER_SYSTEM)&.dig("code").to_s
  end

  # 項目ごとの検体・採取管・行き先でまとめる。1 本の管に収まるパネルはパネル名で、またがる
  # セットは中身をその管のぶんだけ並べる。並びは伝票の順(明細番号)で、同じ検体は院内の管を
  # 先に、検体未設定のグループは最後に置く。
  def build_groups(items, children)
    groups = {}
    sort_items(items).each do |item|
      units = tube_units(item, children)
      units.each do |unit|
        group = groups[unit.tube.values_at(:specimen_code, :container_code, :outsource_id)] ||=
          LabelGroup.new(**unit.tube, item_labels: [], whole: false, any_container: false)
        group.item_labels << item_label(unit.item)
        group.whole ||= unit.item.equal?(item)
      end
    end
    sort_groups(merge_missing_containers(groups.values))
  end

  # 中身が 1 本の管に収まるならそれ自身、またがるなら構成項目ごとのまとまりに分ける。
  # 検体の無い項目は親の検体に従う。
  def tube_units(item, children, inherited = nil, depth = 0)
    own = specimen_of(item)
    tube = (own[:specimen_code].blank? && inherited ? inherited : own).merge(outsource_of(item))
    members = depth < MAX_PANEL_DEPTH ? sort_items(children.fetch("ServiceRequest/#{item['id']}", [])) : []
    return [TubeUnit.new(item: item, tube: tube)] if members.empty?

    units = members.flat_map { |member| tube_units(member, children, tube, depth + 1) }
    keys = units.map { |unit| unit.tube.values_at(:specimen_code, :container_code, :outsource_id) }.uniq
    keys.one? ? [TubeUnit.new(item: item, tube: units.first.tube)] : units
  end

  # 採取管の決まっていない項目は、同じ検体・行き先の管に入れる。
  def merge_missing_containers(groups)
    missing, settled = groups.partition { |group| group.container_code.blank? }
    missing.each do |group|
      target = settled.find { |other| other.same_specimen?(group) }
      next settled << group unless target

      target.item_labels.concat(group.item_labels)
      target.whole ||= group.whole
    end
    settled
  end

  # 単独で選んだ項目(パネルならパネル自身)の検体と行き先でまとめる。
  def build_panel_groups(items)
    groups = {}
    sort_items(items).each do |item|
      tube = specimen_of(item).merge(outsource_of(item))
      group = groups[tube.values_at(:specimen_code, :outsource_id)] ||=
        LabelGroup.new(**tube, item_labels: [], whole: true, any_container: true)
      group.item_labels << item_label(item)
      if group.container_code.blank?
        group.container_code = tube[:container_code]
        group.container_name = tube[:container_name]
      end
    end
    sort_groups(groups.values)
  end

  def sort_items(items)
    items.sort_by { |item| item_number(item) }
  end

  def sort_groups(groups)
    groups.sort_by do |group|
      [group.specimen_code.present? ? 0 : 1, group.specimen_code, group.outsource_id, group.container_code]
    end
  end

  # 明細の外注先(ServiceRequest.performer の Organization)。院内で測る明細は空。
  def outsource_of(item)
    performer = Array(item["performer"]).find { |p| p["reference"].to_s.start_with?("Organization/") }
    { outsource_id: performer.to_h["reference"].to_s.delete_prefix("Organization/"),
      outsource_name: performer.to_h["display"].to_s }
  end

  def item_number(item)
    identifier_value(item, ITEM_NUMBER_SYSTEM).to_i
  end

  # ラベルに刷る項目名。狭いので略称(WBC など)を優先する。
  def item_label(item)
    codings = item.dig("code", "coding")
    abbreviation = coding_by_system(codings, ABBREVIATION_SYSTEM)&.dig("code")
    name = coding_by_system(codings, ORDER_ITEM_SYSTEM)&.dig("display") || item.dig("code", "text")
    abbreviation.presence || name.to_s
  end

  # 明細の検体・採取管。contained Specimen から読み、無ければ拡張を読む。
  def specimen_of(item)
    specimen = contained_specimen_of(item)
    type = coding_by_system(specimen&.dig("type", "coding"), JLAC11_SPECIMEN_SYSTEM) ||
           extension_coding(item, SPECIMEN_EXT_URL)
    container = coding_by_system(specimen&.dig("container", 0, "type", "coding"), CONTAINER_SYSTEM) ||
                extension_coding(item, CONTAINER_EXT_URL)

    {
      specimen_code: type&.dig("code").to_s,
      specimen_name: type&.dig("display").to_s,
      container_code: container&.dig("code").to_s,
      container_name: container&.dig("display").to_s
    }
  end

  def contained_specimen_of(item)
    reference = item.dig("specimen", 0, "reference").to_s
    return nil unless reference.start_with?("#")

    id = reference.delete_prefix("#")
    Array(item["contained"]).find { |r| r["resourceType"] == "Specimen" && r["id"] == id }
  end

  def extension_coding(item, url)
    Array(item["extension"]).find { |ext| ext["url"] == url }&.dig("valueCodeableConcept", "coding", 0)
  end
end
