module Integrations
  module ReceiptComputer
    # 入院 1 件をレセコンと揃える(入院・移動・担当医・退院と、それぞれの取消、日ごとの外泊と食事)。
    #
    # カルテの操作 1 つを電文 1 つに対応させず、Encounter から入院 1 件の経過を組み、レセコンの今の姿と比べて
    # 足りない処理を古い順に送る。送れなかった操作を覚えておく台帳が要らず、次に流したときに追いつく。
    # 医事課がレセコンで先に入院登録していれば違いだけを送り、二度流しても結果は変わらない
    # (docs/receipt-admission-design.md §4)。
    #
    # 外泊と食事(日ごとの姿)はレセコンから読めないので、送った控えと比べて変わった日だけを送る(§6)。
    class AdmissionSync
      include Records

      # レセコンの今の居場所がカルテのどの時点か決められないときに、最後の居場所だけを送る指定。
      CURRENT_ONLY = "current".freeze
      # 居場所を動かす処理。保険が仮のままではレセコンが受け付けない。
      COVERAGE_BOUND = %i[move discharge].freeze
      # 担当医を一緒に送る処理(このどれかを送るなら、担当医だけの変更は要らない)。
      WITH_PHYSICIANS = %i[register correct move].freeze
      # 入院会計を作り直す処理。レセコンの日ごとの姿が初めの状態に戻る。
      RESETS_DAYS = %i[register correct].freeze
      # 送る日の月の入院会計が要る処理。
      NEEDS_CALENDAR = %i[move leave meals].freeze

      # state は :none(対象外)/ :unregistered / :unsent / :different / :coverage_pending / :synced。
      # sent はレセコンに入っているとみなす居場所の列、days は同じく日ごとの姿(どちらも控えに残す)。
      Plan = Struct.new(:record, :number, :snapshot, :places, :steps, :problems, :state, :ambiguous,
                        :coverage_sets, :coverage_set_key, :physician_codes, :sent, :days,
                        keyword_init: true) do
        def register? = steps.any? { |step| step.kind == :register }
      end

      def initialize(adapter: nil, store: FhirStore.new, log: ReceiptComputer.log)
        @adapter = adapter
        @store = store
        @log = log
      end

      # これから送る処理の列と、止まっている理由。
      def preview(encounter_id:)
        plan = plan_for(store.read("Encounter", encounter_id))
        plan_json(plan).merge(
          needs_coverage: plan.register? && plan.coverage_sets.size != 1,
          coverage_sets: plan.register? ? plan.coverage_sets : []
        )
      end

      # 揃える。処理は 1 つずつ送り、失敗したところで止める。
      def call(encounter_id:, coverage_set_key: nil, mode: nil, requested_by: nil)
        encounter = store.read("Encounter", encounter_id)
        probe = plan_for(encounter, probe: true)
        return result_json(probe, []) if probe.number.nil?

        with_patient_lock(probe.number) do
          plan = plan_for(encounter, coverage_set_key: coverage_set_key, mode: mode)
          executed = run(plan)
          remember(plan, executed)
          record_log(plan, executed, requested_by)
          after = executed.empty? ? plan : plan_for(encounter)
          result_json(after, executed)
        end
      end

      private

      attr_reader :store, :log

      def adapter = @adapter ||= ReceiptComputer.adapter!

      def mapper = @mapper ||= CodeMapper.new(adapter.system_type, adapter.code_kinds)

      def builder = @builder ||= AdmissionTimelineBuilder.new(store: store)

      def daily = @daily ||= AdmissionDailyBuilder.new(store: store)

      def resolver = @resolver ||= AdmissionPlaces.new(mapper)

      # probe は患者番号までを確かめるだけ(レセコンに訊かない)。
      def plan_for(encounter, coverage_set_key: nil, mode: nil, probe: false)
        record = builder.call(encounter)
        plan = Plan.new(record: record, steps: [], problems: [], coverage_sets: [], sent: nil, state: :none)
        return plan if record.nil?

        patient = store.read("Patient", record.patient_fhir_id)
        if PatientRegistrar.provisional?(patient)
          plan.state = :unregistered
          plan.problems << "医事会計に登録されていない患者です。「保険・公費」の「医事へ登録」で登録してください"
          return plan
        end
        plan.number = PatientRegistrar.receipt_number!(patient)
        return plan if probe

        plan.places = resolver.timeline(record)
        plan.physician_codes = physician_codes(record, plan)
        plan.snapshot = adapter.admission(patient_number: plan.number, admitted_on: record.admitted_on)
        submission = ReceiptAdmissionSubmission.find_by(encounter_id: record.encounter_id)

        if plan.snapshot.nil?
          plan_without_snapshot(plan, submission, coverage_set_key)
        else
          plan_with_snapshot(plan, submission, mode)
        end
        plan
      end

      def plan_without_snapshot(plan, submission, coverage_set_key)
        record = plan.record
        if record.status == :cancelled
          plan.state = :synced
          return
        end
        return if moved_admission_date?(plan, submission)

        plan.state = :unsent
        return if place_problems?(plan, plan.places)

        plan.coverage_sets = coverage_sets(record)
        plan.coverage_set_key = coverage_set_key.presence ||
                                (plan.coverage_sets.one? ? plan.coverage_sets.first[:key] : nil)
        plan.sent = []
        plan.steps << step(:register, plan.places.first)
        plan.steps.concat(plan.places.drop(1).map { |place| step(:move, place) })
        plan.steps.concat(daily_steps(plan, submission))
        plan.steps << discharge_step(record) if record.status == :discharged
        hold_for_coverage(plan) if plan.coverage_set_key.nil?
      end

      # 控えの入院日でレセコンに入院があれば、カルテの入院日を後から直している。日レセは入院日を直せず、
      # 入院取消と登録し直しになる(外泊・食事・診療会計に響く)ので、自動では直さない。
      def moved_admission_date?(plan, submission)
        return false if submission.nil? || submission.admitted_on.to_s == plan.record.admitted_on
        return false if adapter.admission(patient_number: plan.number, admitted_on: submission.admitted_on.to_s).nil?

        plan.state = :different
        plan.problems << "医事会計の入院日(#{submission.admitted_on})とカルテの入院日(#{plan.record.admitted_on})が違います。" \
                         "医事会計システムで入院日を直してください"
        true
      end

      def plan_with_snapshot(plan, submission, mode)
        record = plan.record
        snapshot = plan.snapshot
        plan.coverage_set_key = snapshot.coverage_set_key
        if record.status == :cancelled
          plan.steps << AdmissionStep.new(kind: :cancel, label: "入院取消")
          plan.state = :different
          return
        end

        plan.state = :different
        return if place_problems?(plan, plan.places)

        moves = location_steps(plan, submission, mode)
        return if plan.ambiguous

        discharged = record.status == :discharged
        reopen = snapshot.discharged_on.present? &&
                 (!discharged || snapshot.discharged_on != record.discharged_on || moves.any?)
        plan.steps << AdmissionStep.new(kind: :cancel_discharge, label: "退院取消") if reopen
        plan.steps.concat(moves)
        plan.steps << physician_step(plan) if physician_change?(plan)
        plan.steps.concat(daily_steps(plan, submission))
        plan.steps << discharge_step(record) if discharged && (snapshot.discharged_on.blank? || reopen)
        hold_for_coverage(plan) if snapshot.coverage_pending
        return if plan.steps.any?

        plan.state = snapshot.coverage_pending ? :coverage_pending : :synced
      end

      # 居場所を揃える処理。レセコンは移動の履歴を返さないので、どこまで送ったかは控えとレセコンの今の居場所で決める。
      def location_steps(plan, submission, mode)
        places = plan.places
        current = plan.snapshot.place
        sent = submission&.places

        if sent.present? && same_place?(sent.last, current)
          plan.sent = sent.dup
          kept = common_prefix(sent, places)
          cancels = Array.new(sent.size - [kept, 1].max) { AdmissionStep.new(kind: :cancel_move, label: "移動取消") }
          return cancels + [step(:correct, places.first)] + places.drop(1).map { |place| step(:move, place) } if kept.zero?

          return cancels + places.drop(kept).map { |place| step(:move, place) }
        end

        matches = places.each_index.select { |index| places[index].place == current }
        if matches.one?
          plan.sent = places.first(matches.first + 1).map { |place| place_json(place) }
          return places.drop(matches.first + 1).map { |place| step(:move, place) }
        end

        if mode == CURRENT_ONLY
          plan.sent = places.first(places.size - 1).map { |place| place_json(place) }
          return [places.one? ? step(:correct, places.first) : step(:move, places.last)]
        end

        plan.ambiguous = true
        plan.problems << "医事会計の入院と合いません(医事会計の居場所: 病棟 #{current.ward_code}・病室 #{current.room_code}・" \
                         "診療科 #{current.department_code})。医事会計システムで入院の内容を確かめてください"
        []
      end

      # 日ごとの姿(外泊・食事)を揃える処理。レセコンから読めないので、控えと比べて変わった日だけを送る。
      # 控えが無い日は、外泊なし・食事は不明(全部送る)とみなす。
      def daily_steps(plan, submission)
        reset = plan.snapshot.nil? || plan.steps.any? { |s| RESETS_DAYS.include?(s.kind) }
        plan.days = reset ? {} : (submission&.days || {}).deep_dup
        wanted = daily.call(plan.record)
        leave_steps(plan.days, wanted) + meal_steps(plan.days, wanted)
      end

      # 外泊か入院中かが控えと違う日を、続いた日ごとにまとめる。
      def leave_steps(days, wanted)
        changed = wanted.select { |date, day| day.away != (days.dig(date, "away") == true) }
        changed.keys.slice_when { |a, b| Date.parse(a) + 1 != Date.parse(b) || wanted[a].away != wanted[b].away }.map do |run|
          away = wanted[run.first].away
          AdmissionStep.new(kind: :leave, date: run.first, to: run.last, away: away,
                            label: "#{away ? '外泊' : '外泊なし'} #{date_range(run.first, run.last)}")
        end
      end

      # 食事の区分が控えと違う食事を 1 つの処理にまとめる。
      def meal_steps(days, wanted)
        meals = wanted.each_with_object({}) do |(date, day), changes|
          next if day.meals.nil?

          before = Array(days.dig(date, "meals"))
          slots = day.meals.each_with_index.map { |type, index| type.to_s == before[index] ? nil : type }
          changes[date] = slots if slots.any?
        end
        return [] if meals.empty?

        [AdmissionStep.new(kind: :meals, date: meals.keys.first, to: meals.keys.last, meals: meals,
                           label: "食事 #{date_range(meals.keys.first, meals.keys.last)}")]
      end

      def date_range(from, to) = from == to ? short_date(from) : "#{short_date(from)}〜#{short_date(to)}"

      # 控えとカルテの経過が先頭から何個同じか。先頭(入院した時点)は日付を見ない。
      def common_prefix(sent, places)
        count = 0
        sent.zip(places).each_with_index do |(left, right), index|
          break if right.nil? || !same_place?(left, right.place)
          break if index.positive? && left["date"] != right.date

          count += 1
        end
        count
      end

      def same_place?(json, place)
        json["ward"] == place.ward_code && json["room"] == place.room_code && json["department"] == place.department_code
      end

      def place_json(resolved)
        { "date" => resolved.date, "ward" => resolved.place.ward_code, "room" => resolved.place.room_code,
          "department" => resolved.place.department_code }
      end

      def place_problems?(plan, places)
        problems = places.filter_map(&:problem).uniq
        plan.problems.concat(problems)
        problems.any?
      end

      # 保険が仮のままでは、日レセは移動も退院も受け付けない。送らずに理由を出す。
      def hold_for_coverage(plan)
        held = plan.steps.select { |s| COVERAGE_BOUND.include?(s.kind) }
        return if held.empty?

        plan.steps -= held
        plan.steps.reject! { |s| s.kind == :cancel_discharge }
        plan.problems << "保険が仮のため、移動と退院は送れません。医事会計システムで保険を決めてから送ってください"
      end

      def physician_codes(record, plan)
        id = record.physician_ids.first
        return [] if id.blank?

        code = mapper.to_external("physician", id)
        if code.blank?
          plan.problems << "主治医が医事会計の医師コードに対応付けられていません。" \
                           "管理 > 外部システム連携 > 医事会計 > コード変換設定で対応付けてください"
          return []
        end
        [code]
      end

      def physician_change?(plan)
        plan.physician_codes.any? && plan.snapshot.physician_codes.first != plan.physician_codes.first &&
          plan.steps.none? { |s| WITH_PHYSICIANS.include?(s.kind) }
      end

      def physician_step(_plan) = AdmissionStep.new(kind: :physicians, label: "担当医の変更")

      def step(kind, resolved)
        stay = resolved.stay
        where = [stay.ward&.name, stay.room&.name, stay.department_name].compact.join(" ")
        name = { register: "入院登録", correct: "入院登録の訂正", move: "転科・転棟・転室" }.fetch(kind)
        AdmissionStep.new(kind: kind, date: resolved.date, place: resolved.place,
                          label: "#{name} #{short_date(resolved.date)} #{where}".strip)
      end

      def discharge_step(record)
        AdmissionStep.new(kind: :discharge, date: record.discharged_on, label: "退院 #{short_date(record.discharged_on)}")
      end

      def short_date(date) = date.to_s[5, 5].to_s.tr("-", "/")

      # 入院日に有効な請求セット。1 つならそれで入院登録し、決まらなければ仮で登録する。
      def coverage_sets(record)
        coverages = store.search("Coverage", { "beneficiary" => "Patient/#{record.patient_fhir_id}",
                                               "status" => "active", "_count" => "200" }, limit: 200)
        sets = {}
        coverages.each do |coverage|
          next unless covers?(coverage, record.admitted_on)

          Array(coverage["class"]).each do |entry|
            next unless Coding.code_of(entry["type"], ReceiptComputer::COVERAGE_CLASS_SYSTEM) == ReceiptComputer::BILLING_SET_CODE
            next if entry["value"].blank?

            sets[entry["value"]] ||= { key: entry["value"], label: entry["name"].presence || entry["value"] }
          end
        end
        sets.values.sort_by { |set| set[:key] }
      end

      def covers?(coverage, date)
        start = LocalDate.of(coverage.dig("period", "start"))
        finish = LocalDate.of(coverage.dig("period", "end"))
        (start.nil? || start <= date) && (finish.nil? || finish >= date)
      end

      # 送った処理ごとの [AdmissionStep, Result]。失敗したら後ろは送らない。
      def run(plan)
        executed = []
        calendar_ready = false
        plan.steps.each do |step|
          calendar_ready ||= prepare_calendar(plan) if NEEDS_CALENDAR.include?(step.kind)
          result = perform(plan, step)
          executed << [step, result]
          break if result.failed?

          track(plan, step)
        end
        executed
      end

      # 入院会計は入院月から先の数か月ぶんしか作られていない。その先の月へ送る前に、今月の 3 か月先までを作る
      # (作れなければ、続く処理がレセコンの理由で落ちる)。
      def prepare_calendar(plan)
        adapter.extend_admission_calendar(patient_number: plan.number, admitted_on: plan.record.admitted_on)
        true
      end

      def perform(plan, step)
        key = { patient_number: plan.number, admitted_on: plan.record.admitted_on }
        physicians = plan.physician_codes.presence || plan.snapshot&.physician_codes || []
        case step.kind
        when :register
          adapter.register_admission(**key, place: step.place, physician_codes: physicians,
                                            coverage_set_key: plan.coverage_set_key)
        when :correct then adapter.correct_admission(**key, place: step.place, physician_codes: physicians)
        when :move
          adapter.move_admission(**key, date: step.date, place: step.place, physician_codes: physicians,
                                        coverage_set_key: plan.coverage_set_key)
        when :cancel_move then adapter.cancel_admission_move(**key)
        when :physicians then adapter.change_admission_physicians(**key, physician_codes: physicians)
        when :discharge
          adapter.discharge(**key, date: step.date,
                                   reason_code: mapper.to_external("discharge_reason", plan.record.discharge_reason))
        when :cancel_discharge then adapter.cancel_discharge(**key)
        when :cancel then adapter.cancel_admission(**key)
        when :leave then adapter.set_admission_leave(**key, from: step.date, to: step.to, away: step.away)
        when :meals then adapter.set_admission_meals(**key, meals: step.meals)
        end
      end

      # 通った処理を、レセコンに入っているとみなす居場所の列に反映する。
      def track(plan, step)
        track_days(plan, step)
        return if plan.sent.nil?

        entry = step.place && { "date" => step.date, "ward" => step.place.ward_code, "room" => step.place.room_code,
                                "department" => step.place.department_code }
        case step.kind
        when :register, :correct then plan.sent = [entry]
        when :move then plan.sent << entry
        when :cancel_move then plan.sent.pop
        end
      end

      def track_days(plan, step)
        case step.kind
        when :leave
          (Date.parse(step.date)..Date.parse(step.to)).each { |day| (plan.days[day.iso8601] ||= {})["away"] = step.away }
        when :meals
          step.meals.each do |date, slots|
            day = plan.days[date] ||= {}
            before = Array(day["meals"])
            day["meals"] = slots.each_with_index.map { |type, index| type ? type.to_s : before[index] }
          end
        end
      end

      def remember(plan, executed)
        record = plan.record
        return if record.nil?

        if executed.any? { |step, result| step.kind == :cancel && !result.failed? }
          ReceiptAdmissionSubmission.forget(encounter_id: record.encounter_id)
        elsif plan.sent.present?
          discharged = executed.any? { |step, result| step.kind == :discharge && !result.failed? } ||
                       (executed.empty? && plan.snapshot&.discharged_on.present?)
          ReceiptAdmissionSubmission.record!(encounter_id: record.encounter_id, patient_fhir_id: record.patient_fhir_id,
                                             admitted_on: record.admitted_on, places: plan.sent, days: plan.days || {},
                                             discharged_on: discharged ? record.discharged_on : nil)
        end
      end

      def record_log(plan, executed, requested_by)
        executed.each do |step, result|
          log.write(direction: :out, action: "admission.#{step.kind}", outcome: result.outcome,
                    code: result.code, message: result.message, warnings: result.warnings.presence,
                    encounter_id: plan.record.encounter_id, patient_fhir_id: plan.record.patient_fhir_id,
                    patient_number: plan.number, admitted_on: plan.record.admitted_on, date: step.date,
                    requested_by: requested_by)
        end
      end

      # 同じ入院の同期が同時に走ると、移動を二重に送る。通知の取り込みと同じ鍵で患者ごとに並べる。
      def with_patient_lock(patient_number)
        ApplicationRecord.transaction do
          ApplicationRecord.connection.execute(
            ApplicationRecord.sanitize_sql_array(
              ["SELECT pg_advisory_xact_lock(hashtext(?))", "receipt:#{patient_number}"]
            )
          )
          yield
        end
      end

      def plan_json(plan)
        {
          state: plan.state.to_s,
          steps: plan.steps.map { |s| { kind: s.kind.to_s, label: s.label, date: s.date }.compact },
          problems: plan.problems,
          ambiguous: plan.ambiguous == true
        }
      end

      # outcome は none(送るものなし)/ succeeded / failed。message は失敗した処理の理由。
      def result_json(plan, executed)
        failed = executed.find { |_, result| result.failed? }
        outcome = if failed then "failed"
                  elsif executed.any? then "succeeded"
                  else "none"
                  end
        plan_json(plan).merge(
          outcome: outcome,
          message: failed && "#{failed.first.label}: #{failed.last.message}",
          sent: executed.map do |step, result|
            { kind: step.kind.to_s, label: step.label, outcome: result.outcome.to_s, message: result.message }
          end
        ).compact
      end
    end
  end
end
