class FhirProxyController < ApplicationController
  # 上流 FHIR サーバーへの中継はログイン必須(ADMIN_TOKEN 未設定なら認証なし)。
  # ここで返す 401 はこのアプリ自身のセッション失効を意味する
  # (上流の 401 は FhirGateway 側で 502 に読み替えられる)。
  include UserAuthentication

  before_action :authorize_user!
  before_action :verify_user_csrf!

  # Task はオーダーの進捗(放射線検査の受付・実施など、部門ワークリストのステータス)を
  # 持つ。オーダー本体の ServiceRequest とは別リソースなので個別に許可する。
  # Procedure と MedicationAdministration は放射線検査の実施記録(実施した手技・
  # 使用した器材と造影剤)。実施登録は transaction Bundle で行うが、登録後の
  # 読み出しはリソース単位で来るのでここにも要る。
  # Location は診察室・撮影室のマスタで、予約枠(Schedule.actor)の主体になる。
  # Schedule / Slot は予約枠そのもの(枠表とその中の時間枠)、Appointment は
  # その枠を患者が押さえた予約。
  # Encounter は入院。入院患者一覧が status=in-progress / class=IMP で引き、
  # Encounter.location でベッドの Location を指す。
  # Provenance はオーダーの来歴(誰が代行入力し、誰の指示で、誰が承認したか)。読み出しは
  # オーダーと一緒の _revinclude=Provenance:target が主で、書き込みは登録の transaction に混ぜる。
  # 削除の来歴(誰が・なぜ消したか)と診療記録の登録・編集の来歴(誰が書いたか)は、中継自身が
  # transaction に足す(FhirDeleteProvenance・FhirEditProvenance)。
  # Flag は患者の診療上の注意(転倒リスク・体内金属・DNAR など)。患者帯のピクトグラムと
  # カルテのプロファイルタブが患者ごとに引く。
  # MedicationDispense は調剤・払出の結果。書き込みは登録の transaction に混ぜるが、
  # 処方・注射のオーダーから調剤内容を読み戻すので単独の検索も通す。
  # MedicationStatement は入院時の持参薬(docs/brought-medication-design.md)。1 剤 1 件で、
  # カルテの持参薬タブと薬剤部の鑑別一覧が入院(context)ごとに引く。
  # CarePlan / Goal はクリニカルパスの適用後データ(docs/clinical-pathway-design.md)。
  # 適用 1 件は CarePlan の木(適用 → 病日 → OAT ユニット → 観察項目)で、Goal が
  # アウトカムの達成・未達成(バリアンス)を持つ。
  # DocumentReference はカルテに取り込んだファイル(docs/patient-file-design.md)。
  # 本体は Binary に置き、この参照が診療日・カテゴリ・表示名を持つ。
  # ImagingStudy は取り込んだ DICOM のスタディ(docs/imaging-design.md)。実体は
  # backend の Active Storage にあり、書き込みも /imaging が行う。ここを通るのは
  # 「画像」タブの一覧・詳細の読み出し。
  # CareTeam はチーム医療のチーム(NST・ICT など。docs/care-team-design.md)。
  # Device は留置物の管の実体(docs/line-drain-design.md)。留置の Procedure が focalDevice で指し、
  # 編集フォームが読む。
  # Immunization は予防接種の記録(docs/immunization-design.md)。
  ALLOWED_RESOURCE_TYPES = %w[
    Patient MedicationRequest ServiceRequest DiagnosticReport Observation Specimen Condition
    AllergyIntolerance Questionnaire QuestionnaireResponse Binary Organization Practitioner
    PractitionerRole Composition Task Procedure MedicationAdministration MedicationDispense
    MedicationStatement Location Schedule Slot Appointment Encounter Provenance Flag CarePlan Goal
    DocumentReference ImagingStudy Coverage CareTeam Device Immunization
  ].freeze
  FHIR_CONTENT_TYPE = "application/fhir+json".freeze

  FORWARD_REQUEST_HEADERS = %w[Content-Type Accept If-Match If-None-Match Prefer].freeze
  FORWARD_RESPONSE_HEADERS = %w[content-type etag location last-modified].freeze

  def relay
    path = params[:fhir_path].to_s
    resource_type = path.split("/").first

    unless bundle_post?(path) || resource_type == "metadata" || ALLOWED_RESOURCE_TYPES.include?(resource_type)
      return render_outcome(:not_found, "not-supported", "Resource type not supported: #{resource_type}")
    end

    return relay_single_delete(path) if single_delete?(path)

    body = request.raw_post.presence
    recorded = single_write_transaction(path, body)
    return relay_single_write(recorded) if recorded

    body = bundle_with_provenance(body) if bundle_post?(path)
    upstream = FhirGateway.new.forward(
      method: request.method_symbol,
      path: "/#{path}",
      query: request.query_string,
      body: body,
      headers: forwarded_request_headers
    )

    record_for_ssmix2(path, upstream, request_body: body)
    forward_response_headers(upstream)
    render body: upstream.body, status: upstream.status,
           content_type: upstream.headers["content-type"] || FHIR_CONTENT_TYPE
  rescue Faraday::ConnectionFailed, Faraday::TimeoutError => e
    render_outcome(:bad_gateway, "transient", "FHIR server unreachable: #{e.class}")
  rescue FhirTokenProvider::TokenError
    # Do not leak token endpoint details to the browser.
    render_outcome(:bad_gateway, "security", "FHIR server token acquisition failed")
  end

  private

  # 診療記録の単体削除(DELETE /Type/id)。削除の来歴を同じ transaction で書くため、
  # 上流へは transaction として送り、成功なら単体削除と同じ 204 を返す。
  def single_delete?(path)
    request.delete? && request.query_string.blank? && FhirDeleteProvenance.recorded_reference?(path)
  end

  def relay_single_delete(path)
    bundle = delete_provenance.transaction_for(path, if_match: request.headers["If-Match"])
    upstream = FhirGateway.new.forward(
      method: :post, path: "/", body: bundle.to_json, headers: { "Content-Type" => FHIR_CONTENT_TYPE }
    )
    unless upstream.status.to_i.between?(200, 299)
      return render body: upstream.body, status: upstream.status,
                    content_type: upstream.headers["content-type"] || FHIR_CONTENT_TYPE
    end

    record_for_ssmix2(path, upstream, request_body: nil, status: 204)
    head :no_content
  end

  # 診療記録の単体の登録・更新(POST /Type・PUT /Type/id)を、来歴付きの transaction にしたもの。
  # 対象でないとき・本文が JSON でないときは nil(そのまま中継する)。
  def single_write_transaction(path, body)
    return nil if body.blank? || request.query_string.present?
    return nil unless FhirEditProvenance.recorded_write?(request.method, path)

    resource = JSON.parse(body)
    return nil unless resource.is_a?(Hash)

    edit_provenance.transaction_for(request.method, path, resource, if_match: request.headers["If-Match"])
  rescue JSON::ParserError
    nil
  end

  # transaction で書き、先頭の entry の結果を単体の書き込みと同じ形で返す。
  def relay_single_write(bundle)
    body = bundle.to_json
    upstream = FhirGateway.new.forward(
      method: :post, path: "/", body: body, headers: { "Content-Type" => FHIR_CONTENT_TYPE }
    )
    unless upstream.status.to_i.between?(200, 299)
      return render body: upstream.body, status: upstream.status,
                    content_type: upstream.headers["content-type"] || FHIR_CONTENT_TYPE
    end

    record_for_ssmix2("", upstream, request_body: body, method: :post)
    written = JSON.parse(upstream.body).dig("entry", 0) || {}
    result = written["response"] || {}
    response.set_header("ETag", result["etag"]) if result["etag"].present?
    response.set_header("Location", result["location"]) if result["location"].present?
    render json: written["resource"], status: result["status"].to_i, content_type: FHIR_CONTENT_TYPE
  end

  # transaction の削除と診療記録の登録・編集に来歴を添えた本文。JSON でない・対象が無いときは元のまま。
  def bundle_with_provenance(body)
    return body if body.blank?

    bundle = JSON.parse(body)
    with_delete = delete_provenance.bundle_with_provenance(bundle)
    with_edit = edit_provenance.bundle_with_provenance(with_delete || bundle)
    (with_edit || with_delete)&.to_json || body
  rescue JSON::ParserError
    body
  end

  def delete_provenance
    @delete_provenance ||= FhirDeleteProvenance.new(
      operator: operator_provenance, reason: request.headers[FhirDeleteProvenance::REASON_HEADER]
    )
  end

  def edit_provenance
    @edit_provenance ||= FhirEditProvenance.new(operator: operator_provenance)
  end

  def operator_provenance
    @operator_provenance ||= FhirOperatorProvenance.new(actor: current_user_payload)
  end

  # 上流へ書けた transaction を SS-MIX2 出力の控えに残す(docs/ssmix2-export-design.md §4)。
  # 施設設定で無効なら何もしない。記録に失敗しても中継の応答は変えない。
  def record_for_ssmix2(path, upstream, request_body:, status: upstream.status, method: request.method_symbol)
    return if request.get? || request.head?

    Ssmix2::Recorder.record(
      method: method,
      path: "/#{path}",
      status: status,
      request_body: request_body,
      response_body: upstream.body,
      actor: current_user_payload&.dig(:practitioner_id)
    )
  rescue StandardError => e
    Rails.logger.error("[ssmix2] 中継の記録に失敗しました: #{e.class}: #{e.message}")
  end

  # transaction/batch Bundle を root (/fhir) へ POST するリクエスト。
  def bundle_post?(path)
    path.blank? && request.post?
  end

  def forwarded_request_headers
    headers = FORWARD_REQUEST_HEADERS.each_with_object({}) do |name, acc|
      value = request.headers[name]
      acc[name] = value if value.present?
    end
    headers["Prefer"] = strict_handling_preference(headers["Prefer"]) if strict_handling?
    headers
  end

  # 上流は未知の検索パラメータ・修飾子・_include トークン・_sort キーを既定では
  # 黙って無視するため、綴り間違いや未対応パラメータが「絞り込み無しの全件取得」に
  # 化けて気づけない。開発環境では `Prefer: handling=strict` を付けて 400 で
  # すぐ分かるようにする。
  #
  # 本番の既定は lenient のまま(検索が 1 つ通らないだけで画面が壊れるより、
  # 動く方を優先する)。FHIR_STRICT_HANDLING=1/0 で明示的に上書きできる。
  def strict_handling?
    flag = ENV["FHIR_STRICT_HANDLING"]
    return ActiveModel::Type::Boolean.new.cast(flag) if flag.present?

    Rails.env.development?
  end

  # クライアントが送ってきた Prefer は捨てずに handling だけ差し替える
  # (return=minimal などが同居しうるため)。
  def strict_handling_preference(existing)
    preferences = existing.to_s.split(",").map(&:strip).reject(&:blank?)
    preferences.reject! { |preference| preference.start_with?("handling=") }
    (preferences + ["handling=strict"]).join(", ")
  end

  def forward_response_headers(upstream)
    FORWARD_RESPONSE_HEADERS.each do |name|
      value = upstream.headers[name]
      response.set_header(name.split("-").map(&:capitalize).join("-"), value) if value.present?
    end
  end

  def render_outcome(status, code, diagnostics)
    render json: {
      resourceType: "OperationOutcome",
      issue: [{ severity: "error", code: code, diagnostics: diagnostics }]
    }, status: status, content_type: FHIR_CONTENT_TYPE
  end
end
