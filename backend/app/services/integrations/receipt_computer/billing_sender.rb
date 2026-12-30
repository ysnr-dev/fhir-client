module Integrations
  module ReceiptComputer
    # カルテ → レセコンへ 1 受診ぶんの会計を送る。
    #
    # encounter_id(入院の Encounter)を渡すと、入院中のその日の診療行為として送る。診療科・担当医・保険は
    # 引数ではなく入院から決める(InpatientBillingVisit)。初診・再診料の自動算定は付けない。
    #
    # 送信済みかどうかはレセコンに訊く。カルテ側に控えを持つと、医事課が
    # レセコン側で展開・取消したときに食い違い、送り直しの判断を誤る。
    # 例外は「最後に送った内容の指紋」(ReceiptBillingSubmission)で、送信後の変更を見つけるためだけに使う。
    class BillingSender
      include Records

      def initialize(adapter: nil, store: FhirStore.new, log: ReceiptComputer.log)
        @adapter = adapter
        @store = store
        @log = log
      end

      # 画面に出す送信内容。送る剤・病名・送れない項目を一度に返す。
      # 剤はレセコンが実際に送る並び(区分ごと)に分けて見せる。担当医を渡せば、レセコンの
      # 医師コードに対応付いているかも返す(無いまま送るとレセコンで弾かれるので、送る前に出す)。
      def preview(patient_fhir_id:, perform_date:, practitioner_id: nil, encounter_id: nil)
        patient = store.read_or_nil("Patient", patient_fhir_id)
        built = builder.call(patient_fhir_id: patient_fhir_id, perform_date: perform_date,
                             patient: patient, inpatient: encounter_id.present?)
        visit = inpatient_visit(encounter_id, patient, perform_date) if encounter_id.present? && patient
        diagnoses = collector.call(patient_fhir_id: patient_fhir_id, perform_date: perform_date)
        described, dropped = describe(built.items)
        fingerprint = ClaimFingerprint.of(items: built.items, diagnoses: diagnoses)
        ReceiptBillingSubmission.note_fingerprint(patient_fhir_id: patient_fhir_id, perform_date: perform_date,
                                                  fingerprint: fingerprint, inpatient: encounter_id.present?)

        {
          items: described.map { |i| item_json(i) },
          diagnoses: diagnoses.map { |d| diagnosis_json(d) },
          skipped: built.skipped.map(&:to_h) + dropped,
          physician: physician_json(practitioner_id),
          # 入院中の送信の宛先と、送れない理由。
          inpatient: visit && { admitted_on: visit.admitted_on, department_name: visit.department_name,
                                problem: visit.problem }.compact,
          # 今の送信内容の指紋。状態照会の sent_fingerprint と違えば、送信後にカルテが変わっている。
          fingerprint: fingerprint
        }.compact
      end

      # レセコン側の状態と、送ったときの指紋。指紋は控えの登録キーがレセコンの登録と一致したときだけ返す
      # (一致しなければ、控えの後にレセコン側で別の登録に変わっているので比べられない)。
      def status(patient_fhir_id:, perform_date:, department_code:, encounter_id: nil)
        patient = store.read("Patient", patient_fhir_id)
        return inpatient_status(patient, perform_date, encounter_id) if encounter_id.present?

        number = patient_number!(patient)
        status = adapter.billing_status(patient_number: number, date: perform_date,
                                        department_code: mapped_department(department_code))
        # 会計の診療科はレセコンのコードで返るので、カルテのコードに読み替える。
        Array(status.settlements).each { |s| s.department_code = mapper.to_local("department", s.department_code) }
        [status, sent_fingerprint(status, patient_fhir_id, perform_date, department_code)]
      end

      # その日の受診ごとの状態。外来一覧に「送信済」「会計済」を出し、送り忘れを見つけるためのもので、
      # 患者番号はカルテの形(数字だけならゼロ埋めを外す)に揃え、診療科はカルテのコードに読み替える。
      def reception_states(perform_date:)
        adapter.reception_states(date: perform_date).map do |row|
          ReceptionState.new(patient_number: normalize_number(row.patient_number),
                             department_code: mapper.to_local("department", row.department_code),
                             state: row.state)
        end
      end

      # 病名 → 診療行為の順で送る。病名が先でないとレセコン側で査定に使えない。
      def call(patient_fhir_id:, perform_date:, department_code: nil, practitioner_id: nil,
               coverage_set_key: nil, requested_by: nil, encounter_id: nil)
        patient = store.read("Patient", patient_fhir_id)
        if encounter_id.present?
          return send_inpatient(patient, perform_date, inpatient_visit(encounter_id, patient, perform_date), requested_by)
        end

        number = patient_number!(patient)
        department = mapped_department(department_code)
        physician = mapper.to_external("physician", practitioner_id)
        # 医師コードが無いとレセコンは受け付けない(日レセなら「ドクターが未設定です」)。
        # 短い文言だけでは対応付けの問題だと分からないので、送る前にこちらで理由を出す。
        if physician.blank?
          return { billing: Result.new(outcome: :failed, code: "physician_unmapped",
                                       message: physician_problem(practitioner_id)),
                   diagnoses: nil }
        end

        collected_at = Time.current
        diagnoses = collector.call(patient_fhir_id: patient_fhir_id, perform_date: perform_date)
        diagnosis_result = send_diagnoses(
          number, perform_date, department, coverage_set_key, diagnoses, patient_fhir_id, requested_by
        )

        built = builder.call(patient_fhir_id: patient_fhir_id, perform_date: perform_date, patient: patient)
        claim = BillingClaim.new(
          patient_number: number, date: perform_date,
          time: exam_start_time(patient_fhir_id, perform_date),
          department_code: department, physician_code: physician,
          coverage_set_key: coverage_set_key,
          items: built.items,
          auto_basic_fee: built.auto_basic_fee
        )

        result = adapter.send_billing(claim)
        result = merge_skipped(result, built.skipped)
        record("billing.send", result, patient_fhir_id: patient_fhir_id, patient_number: number,
                                       perform_date: perform_date, department_code: department,
                                       requested_by: requested_by)
        remember(result, diagnosis_result, patient_fhir_id, perform_date, department_code,
                 ClaimFingerprint.of(items: built.items, diagnoses: diagnoses), collected_at)

        { billing: result, diagnoses: diagnosis_result }
      end

      def cancel(patient_fhir_id:, perform_date:, department_code: nil, requested_by: nil, encounter_id: nil)
        patient = store.read("Patient", patient_fhir_id)
        number = patient_number!(patient)
        inpatient = encounter_id.present?
        if inpatient
          visit = inpatient_visit(encounter_id, patient, perform_date)
          return Result.new(outcome: :failed, code: "inpatient_unsendable", message: visit.problem) unless visit.sendable?

          department_code = visit.department_code
        end
        department = mapped_department(department_code)
        result = adapter.cancel_billing(patient_number: number, date: perform_date,
                                        department_code: department, inpatient: inpatient)
        record("billing.cancel", result, patient_fhir_id: patient_fhir_id, patient_number: number,
                                         perform_date: perform_date, department_code: department,
                                         requested_by: requested_by)
        unless result.failed?
          ReceiptBillingSubmission.forget(patient_fhir_id: patient_fhir_id, perform_date: perform_date,
                                          department_code: department_code)
        end
        result
      end

      private

      attr_reader :store, :log

      def adapter = @adapter ||= ReceiptComputer.adapter!

      # 接続設定が無くてもプレビューは出せるようにする(区分名が付かないだけ)。
      def describe(items)
        adapter.describe_billing(items)
      rescue NotConfigured
        [items.map { |i| PreviewItem.new(category: i.category, name: i.name, count: i.count, days: i.days,
                                         usage_name: i.usage_name, performed_at: i.performed_at,
                                         lines: i.lines) }, []]
      end

      def builder = @builder ||= BillingClaimBuilder.new(store: store)

      def collector = @collector ||= DiagnosisCollector.new(store: store)

      def mapper = @mapper ||= CodeMapper.new(adapter.system_type, adapter.code_kinds)

      def mapped_department(department_code)
        mapper.to_external("department", department_code)
      end

      def inpatient_visit(encounter_id, patient, perform_date)
        InpatientBillingVisit.new(adapter: adapter, mapper: mapper, store: store)
                             .call(encounter_id: encounter_id, patient: patient, perform_date: perform_date)
      end

      # 入院は受付を通らないので、会計済みは無い。宛先が決まらなければ未送信として返し、理由はプレビューが出す。
      def inpatient_status(patient, perform_date, encounter_id)
        visit = inpatient_visit(encounter_id, patient, perform_date)
        return [BillingStatus.new(state: :none), nil] unless visit.sendable?

        status = adapter.billing_status(patient_number: patient_number!(patient), date: perform_date,
                                        department_code: visit.external_department_code, inpatient: true)
        [status, sent_fingerprint(status, patient["id"], perform_date, visit.department_code)]
      end

      def send_inpatient(patient, perform_date, visit, requested_by)
        unless visit.sendable?
          return { billing: Result.new(outcome: :failed, code: "inpatient_unsendable", message: visit.problem),
                   diagnoses: nil }
        end

        number = patient_number!(patient)
        collected_at = Time.current
        diagnoses = collector.call(patient_fhir_id: patient["id"], perform_date: perform_date)
        diagnosis_result = send_diagnoses(number, perform_date, visit.external_department_code,
                                          visit.coverage_set_key, diagnoses, patient["id"], requested_by)

        built = builder.call(patient_fhir_id: patient["id"], perform_date: perform_date, patient: patient,
                             inpatient: true)
        claim = BillingClaim.new(
          patient_number: number, date: perform_date, admitted_on: visit.admitted_on,
          department_code: visit.external_department_code, physician_code: visit.physician_code,
          coverage_set_key: visit.coverage_set_key, items: built.items, auto_basic_fee: built.auto_basic_fee
        )

        result = merge_skipped(adapter.send_billing(claim), built.skipped)
        record("billing.send", result, patient_fhir_id: patient["id"], patient_number: number,
                                       perform_date: perform_date, department_code: visit.external_department_code,
                                       admitted_on: visit.admitted_on, requested_by: requested_by)
        remember(result, diagnosis_result, patient["id"], perform_date, visit.department_code,
                 ClaimFingerprint.of(items: built.items, diagnoses: diagnoses), collected_at, inpatient: true)

        { billing: result, diagnoses: diagnosis_result }
      end

      def send_diagnoses(number, perform_date, department, coverage_set_key, diagnoses, patient_fhir_id, requested_by)
        result = adapter.send_diagnoses(patient_number: number, date: perform_date,
                                        department_code: department,
                                        coverage_set_key: coverage_set_key,
                                        diagnoses: diagnoses)
        return nil if result.nil?

        record("diagnoses.send", result, patient_fhir_id: patient_fhir_id, patient_number: number,
                                         perform_date: perform_date, department_code: department,
                                         requested_by: requested_by)
        result
      end

      # レセプト電算コードが無くて送れなかった項目があれば、
      # レセコンが受理していても「そのまま成功」とは言わない。
      def merge_skipped(result, skipped)
        return result if skipped.empty?

        extra = skipped.map { |s| { kind: s.kind, name: s.name, reason: s.reason } }
        Result.new(
          outcome: result.outcome == :succeeded ? :warning : result.outcome,
          code: result.code, message: result.message,
          warnings: result.warnings, skipped: result.skipped + extra,
          registration_key: result.registration_key
        )
      end

      # 送れたら、送った内容の指紋を控える。登録キーが返らないレセコンでは同じ登録かを確かめられないので控えない。
      # 会計が失敗したときは前の控えを残す(登録キーが合わなくなれば使われない)。病名だけが落ちたときは、
      # 指紋に入れた病名がレセコンに届いていないので控えを消す(「変更なし」と言わず「判定できない」にする)。
      def remember(result, diagnosis_result, patient_fhir_id, perform_date, department_code, fingerprint, sent_at,
                   inpatient: false)
        return if result.failed? || result.registration_key.blank?

        if diagnosis_result&.failed?
          ReceiptBillingSubmission.forget(patient_fhir_id: patient_fhir_id, perform_date: perform_date,
                                          department_code: department_code)
          return
        end

        ReceiptBillingSubmission.record!(patient_fhir_id: patient_fhir_id, perform_date: perform_date,
                                         department_code: department_code, fingerprint: fingerprint,
                                         registration_key: result.registration_key, sent_at: sent_at,
                                         inpatient: inpatient)
      end

      def sent_fingerprint(status, patient_fhir_id, perform_date, department_code)
        return nil if status.state == :none || status.registration_key.blank?

        row = ReceiptBillingSubmission.for_visit(patient_fhir_id: patient_fhir_id, perform_date: perform_date,
                                                 department_code: department_code)
        row.fingerprint if row && row.registration_key == status.registration_key
      end

      # 診療の開始時刻。その日の外来の Encounter(診察開始で作られる)の period.start。
      # 時間外・休日・深夜の加算はレセコンがこの時刻で判定する。
      def exam_start_time(patient_fhir_id, perform_date)
        # 診察中(終了の無い period)も引けるよう、等価ではなく「その日に始まった」で検索する。
        encounters = store.search("Encounter", { "subject" => "Patient/#{patient_fhir_id}",
                                                 "class" => "AMB",
                                                 "date" => LocalDate.starts_on(perform_date),
                                                 "_count" => "50" }, limit: 50)
        starts = encounters.filter_map { |e| e.dig("period", "start") }
                           .select { |start| LocalDate.of(start) == perform_date.to_s }
        LocalDate.time_of(starts.min)
      end

      def physician_json(practitioner_id)
        return nil if practitioner_id.blank?

        mapped = mapper.to_external("physician", practitioner_id).present?
        { mapped: mapped, name: practitioner_name(practitioner_id),
          message: mapped ? nil : physician_problem(practitioner_id) }.compact
      end

      def physician_problem(practitioner_id)
        return "担当医が決まっていないため送れません。受付か診察で担当医を選んでください" if practitioner_id.blank?

        "担当医「#{practitioner_name(practitioner_id)}」が医事会計の医師コードに対応付けられていません。" \
          "管理 > 外部システム連携 > 医事会計 > コード変換設定で対応付けてください"
      end

      def practitioner_name(practitioner_id)
        practitioner = store.read_or_nil("Practitioner", practitioner_id)
        name = practitioner&.dig("name", 0)
        name&.dig("text").presence || [name&.dig("family"), *Array(name&.dig("given"))].compact.join(" ").presence ||
          practitioner_id
      end

      # 日レセは患者番号をゼロ埋めして返す("00002")。数字だけの番号はゼロ埋めを外して
      # カルテの番号("2")に揃える。数字以外を含む番号はそのまま。
      def normalize_number(number)
        text = number.to_s
        text.match?(/\A\d+\z/) ? text.sub(/\A0+(?=\d)/, "") : text
      end

      def patient_number!(patient) = PatientRegistrar.receipt_number!(patient)

      def record(action, result, **fields)
        log.write(direction: :out, action: action, outcome: result.outcome,
                  code: result.code, message: result.message,
                  warnings: result.warnings.presence, skipped: result.skipped.presence,
                  **fields)
      end

      def item_json(item)
        {
          category: item.category.to_s,
          name: item.name,
          class_code: item.class_code,
          class_name: item.class_name,
          count: item.count,
          days: item.days,
          usage_name: item.usage_name,
          performed_at: item.performed_at,
          lines: item.lines.map do |l|
            { code: l.code, name: l.name, quantity: l.quantity, unit: l.unit, kind: l.kind.to_s,
              section: l.section }.compact
          end
        }.compact
      end

      def diagnosis_json(diagnosis)
        {
          name: diagnosis.name,
          sendable: diagnosis.codes.any?,
          suspected: diagnosis.suspected,
          main: diagnosis.main.present?,
          start_date: diagnosis.start_date,
          end_date: diagnosis.end_date
        }
      end
    end
  end
end
