module Integrations
  module ReceiptComputer
    # 入院の会計送信の一覧。期間に在院していた入院の、送る内容のある日を「患者 + 診療日」の行で返す。
    #
    # 行ごとに送信内容を組むと上流の検索が日数 × 患者数に増えるので、送る内容があるかは実施記録とオーダーを
    # 患者まとめて期間で引いて決める(組んでみると送れる項目が無い日も「未送信」に並ぶ。送ればその理由が返る)。
    #
    # 送ったかどうかは控え(ReceiptBillingSubmission)で決める。入院の中途終了データは医事課が入院会計に
    # 取り込むとレセコンの一覧から消え、レセコンに訊いても「送っていない」と区別が付かない。
    #
    # 送れない理由(problem)は、レセコンの入院を期間で 1 回引いて分かるものだけを付ける。担当医の対応付けは
    # 入院ごとの照会が要るので、送ったときの結果で返る。
    class InpatientBillingDays
      include Records

      ENCOUNTER_STATUSES = "in-progress,onleave,finished".freeze
      MAX_DAYS = 62
      # 患者のカンマ区切りを 1 回の検索に詰める数(URL の長さを抑える)。
      PATIENTS_PER_SEARCH = 50
      SEARCH_LIMIT = 5000
      NOT_REGISTERED = "医事会計に患者が登録されていません".freeze

      class InvalidPeriod < StandardError; end

      def initialize(adapter: nil, store: FhirStore.new)
        @adapter = adapter
        @store = store
      end

      # => { days: [{ encounter_id:, patient_id:, date:, state:, ... }], truncated: }
      # state は unsent(送っていない)/ changed(送信後に変更あり)/ sent(送信済)。
      # truncated は上流の読み込みが上限で欠けたこと(未送信の日が並んでいないことがある)。
      def call(from:, to:)
        from, to = period(from, to)
        @truncated = false
        encounters, patients = inpatients(from, to)
        records = timeline.many(encounters).reject { |record| record.status == :cancelled }
        patient_ids = records.map(&:patient_fhir_id).uniq
        active = active_days(patient_ids, from, to)
        submissions = submissions_by_day(patient_ids, from, to)
        snapshots = records.empty? ? [] : adapter.admissions_between(from: from, to: to)

        days = records.flat_map do |record|
          patient = patients[record.patient_fhir_id]
          next [] if patient.nil?

          problem = admission_problem(record, patient, snapshots)
          stay_days(record, from, to).filter_map do |date|
            day_row(record, patient, date, active, submissions[[record.patient_fhir_id, date]], problem)
          end
        end
        { days: days.sort_by { |row| [row[:date], row[:ward_name].to_s, row[:room_name].to_s, row[:patient_number].to_s] },
          truncated: @truncated }
      end

      private

      attr_reader :store

      def adapter = @adapter ||= ReceiptComputer.adapter!

      def mapper = @mapper ||= CodeMapper.new(adapter.system_type, adapter.code_kinds)

      def timeline = @timeline ||= AdmissionTimelineBuilder.new(store: store)

      def period(from, to)
        first = Date.iso8601(from.to_s)
        last = Date.iso8601(to.to_s)
        raise InvalidPeriod, "期間の終わりが始まりより前です" if last < first
        raise InvalidPeriod, "期間は #{MAX_DAYS} 日までです" if (last - first).to_i >= MAX_DAYS

        [first.iso8601, last.iso8601]
      rescue Date::Error
        raise InvalidPeriod, "期間の日付が正しくありません"
      end

      # 期間のどこかでベッドを使っていた入院と、その患者。
      def inpatients(from, to)
        resources = search("Encounter", { "class" => AdmissionTimelineBuilder::ADMISSION_CLASS,
                                          "status" => ENCOUNTER_STATUSES, "date" => ["ge#{from}", "le#{to}"],
                                          "_include" => "Encounter:subject", "_count" => "200" })
        encounters, others = resources.partition { |r| r["resourceType"] == "Encounter" }
        [encounters, others.select { |r| r["resourceType"] == "Patient" }.index_by { |p| p["id"] }]
      end

      # 期間のうち、その入院で在院していた日。
      def stay_days(record, from, to)
        first = [from, record.admitted_on].max
        last = [to, record.discharged_on].compact.min
        first > last ? [] : (Date.iso8601(first)..Date.iso8601(last)).map(&:iso8601)
      end

      def day_row(record, patient, date, active, rows, problem)
        stay = record.stay_on(date)
        # 同じ日に診療科の違う控えがあれば、その日の診療科の分を採る。
        row = rows&.find { |r| r.department_code == stay&.department_code.to_s } || rows&.first
        return nil if row.nil? && !active.include?([record.patient_fhir_id, date])

        {
          encounter_id: record.encounter_id, patient_id: record.patient_fhir_id,
          patient_number: PatientResource.number_of(patient), patient_name: patient_name(patient),
          admitted_on: record.admitted_on, discharged_on: record.discharged_on,
          ward_name: stay&.ward&.name, room_name: stay&.room&.name, department_name: stay&.department_name,
          date: date, state: state_of(row), sent_at: row&.sent_at&.iso8601,
          problem: problem || department_problem(stay)
        }.compact
      end

      def state_of(row)
        return "unsent" if row.nil?

        row.content_changed ? "changed" : "sent"
      end

      # 入院 1 件に付く、送れない理由。
      def admission_problem(record, patient, snapshots)
        number = PatientResource.number_of(patient)
        return NOT_REGISTERED if number.blank? || PatientRegistrar.provisional?(patient)

        snapshot = snapshots.find do |s|
          s.admitted_on == record.admitted_on && PatientResource.same_number?(s.patient_number, number)
        end
        return InpatientBillingVisit::NOT_ADMITTED if snapshot.nil?

        InpatientBillingVisit::COVERAGE_PENDING if snapshot.coverage_pending
      end

      def department_problem(stay)
        code = stay&.department_code
        @departments ||= {}
        @departments[code] = mapper.to_external("department", code).present? unless @departments.key?(code)
        InpatientBillingVisit::NO_DEPARTMENT unless @departments[code]
      end

      # 入院の控え。{ [患者, 日付] => [控え] }。送信後の変更は、最終更新が控えより後の患者だけ指紋を作り直す。
      def submissions_by_day(patient_ids, from, to)
        rows = ReceiptBillingSubmission.where(inpatient: true, patient_fhir_id: patient_ids, perform_date: from..to).to_a
        BillingChanges.new(store: store).refresh(rows).group_by { |row| [row.patient_fhir_id, row.perform_date.iso8601] }
      end

      # 送る内容がありそうな [患者, 日付] の集合。
      def active_days(patient_ids, from, to)
        patient_ids.each_slice(PATIENTS_PER_SEARCH).each_with_object(Set.new) do |slice, days|
          subjects = slice.map { |id| "Patient/#{id}" }.join(",")
          performed_days(subjects, from, to, days)
          ordered_days(subjects, from, to, days)
        end
      end

      # 実施記録のある日。会計の対象の種別の、完了したハブ(オーダー単位の Procedure)だけを数える。
      def performed_days(subjects, from, to, days)
        search("Procedure", { "subject" => subjects,
                              # 実施日時が開始だけの期間でも当たるよう「期間に始まった」で引く(LocalDate.starts_on と同じ)。
                              "date" => ["sa#{Date.iso8601(from) - 1}", "le#{to}"], "status" => "completed",
                              "_elements" => "subject,category,partOf,performedDateTime,performedPeriod",
                              "_count" => "500" }).each do |procedure|
          next if Array(procedure["partOf"]).any?
          next unless OrderCatalog.find(Coding.code_in_list(procedure["category"], Coding::ORDER_TYPE))

          date = LocalDate.of(procedure["performedDateTime"] || procedure.dig("performedPeriod", "start"))
          add_day(days, procedure, date, from, to)
        end
      end

      # オーダーから送る日。処方(持参を除く)と実施入力を持たない種別はオーダーの実施日、実施入力を持つ種別は
      # 部門が実施済にした(実施記録を作らない項目だけの)オーダーの実施日。
      def ordered_days(subjects, from, to, days)
        resources = search("ServiceRequest", { "subject" => subjects, "occurrence" => ["ge#{from}", "le#{to}"],
                                               "category" => ORDER_CATEGORIES,
                                               "_revinclude" => "Task:focus",
                                               "_elements" => "subject,category,basedOn,status,occurrenceDateTime,focus",
                                               "_count" => "500" })
        completed = resources.select { |r| r["resourceType"] == "Task" && r["status"] == "completed" }
                             .filter_map { |task| Coding.reference_id(task.dig("focus", "reference")) }.to_set
        resources.each do |header|
          next unless header["resourceType"] == "ServiceRequest" && Array(header["basedOn"]).empty?
          next if BillingClaimBuilder::DEAD_STATUSES.include?(header["status"])
          next unless billable_order?(header, completed)

          add_day(days, header, LocalDate.of(header["occurrenceDateTime"]), from, to)
        end
      end

      # 続く種別(リハビリなど)は実施記録の日で数えるので、オーダーの日では数えない。
      ORDER_TYPES = (["prescription"] + OrderCatalog::ALL.reject(&:continuous).map(&:order_type)).freeze
      ORDER_CATEGORIES = ORDER_TYPES.map { |type| "#{Coding::ORDER_TYPE}|#{type}" }.join(",").freeze

      def billable_order?(header, completed)
        order_type = Coding.code_in_list(header["category"], Coding::ORDER_TYPE)
        if order_type == "prescription"
          return Coding.code_in_list(header["category"], Coding::PRESCRIPTION_CATEGORY) != "brought"
        end

        definition = OrderCatalog.find(order_type)
        return false if definition.nil?

        !definition.performed? || completed.include?(header["id"])
      end

      def add_day(days, resource, date, from, to)
        patient_id = Coding.reference_id(resource.dig("subject", "reference"))
        days << [patient_id, date] if patient_id && date && date >= from && date <= to
      end

      def search(type, params)
        resources = store.search(type, params, limit: SEARCH_LIMIT)
        @truncated = true if resources.count { |r| r["resourceType"] == type } >= SEARCH_LIMIT
        resources
      end

      def patient_name(patient)
        name = Array(patient["name"]).first
        name&.dig("text").presence || [name&.dig("family"), *Array(name&.dig("given"))].compact.join(" ").presence
      end
    end
  end
end
