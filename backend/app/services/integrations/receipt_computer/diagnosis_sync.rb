module Integrations
  module ReceiptComputer
    # 病名だけをレセコンへ送る(会計の無い日の病名の追加・転帰・主病名と、カルテで消した病名の削除)。
    #
    # 送った控えは持たず、そのつどレセコンの病名と突き合わせる。カルテの病名の削除は物理削除で
    # 跡が残らないので、「レセコンにだけある病名」として並べ、消すかどうかは利用者が選ぶ
    # (医事課がレセコンで付けた病名も同じ形で並ぶため、黙って消さない)。
    class DiagnosisSync
      include Records

      # カルテの病名 1 件の状態。
      #   new        レセコンに無い → 送る
      #   changed    レセコンにあるが終了日・転帰・主病名が違う → 送る
      #   same       同じ → 送らない
      #   ended      レセコンに無く、カルテでは終了済み → 送らない(請求に関わらない。コードの有無も問わない)
      #   unsendable 継続中だがレセプト電算コードが無い → 送れない
      SEND_STATES = %i[new changed].freeze

      Plan = Struct.new(:entries, :record_only, :overflow, keyword_init: true)
      Entry = Struct.new(:diagnosis, :key, :state, :changes, :recorded, keyword_init: true)

      def initialize(adapter: nil, store: FhirStore.new, log: ReceiptComputer.log)
        @adapter = adapter
        @store = store
        @log = log
      end

      def preview(patient_fhir_id:)
        plan = plan_for(patient_number!(patient_fhir_id), patient_fhir_id)
        {
          diagnoses: plan.entries.map { |e| entry_json(e) },
          record_only: plan.record_only.map { |r| record_json(r) },
          overflow: plan.overflow
        }
      end

      # delete_keys は「レセコンにだけある病名」のうち消すものの key。
      def call(patient_fhir_id:, coverage_set_key: nil, delete_keys: [], requested_by: nil)
        number = patient_number!(patient_fhir_id)
        plan = plan_for(number, patient_fhir_id)
        updates = plan.entries.select { |e| SEND_STATES.include?(e.state) }.map { |e| [e.diagnosis, e.recorded] }
        keys = Array(delete_keys).map(&:to_s)
        deletions = plan.record_only.select { |r| keys.include?(r.key) }
        skipped = plan.entries.select { |e| e.state == :unsendable }.map do |e|
          { kind: "病名", name: e.diagnosis.name, reason: "レセプト電算コードが無いため送れません" }
        end

        result = adapter.write_diagnoses(patient_number: number, date: FacilityClock.today,
                                         coverage_set_key: coverage_set_key,
                                         updates: updates, deletions: deletions)
        result ||= Result.new(outcome: :succeeded, code: "no_changes", message: "送る病名はありません")
        result = with_skipped(result, skipped)
        log.write(direction: :out, action: "diagnoses.sync", outcome: result.outcome,
                  code: result.code, message: result.message,
                  warnings: result.warnings.presence, skipped: result.skipped.presence,
                  patient_fhir_id: patient_fhir_id, patient_number: number,
                  sent: updates.size, deleted: deletions.size, requested_by: requested_by)
        result
      end

      private

      attr_reader :store, :log

      def adapter = @adapter ||= ReceiptComputer.adapter!

      def collector = @collector ||= DiagnosisCollector.new(store: store)

      def plan_for(number, patient_fhir_id)
        records, overflow = adapter.recorded_diagnoses(patient_number: number)
        by_key = records.group_by(&:key)
        diagnoses = collector.all(patient_fhir_id: patient_fhir_id)

        entries = diagnoses.map do |diagnosis|
          key = adapter.diagnosis_key(diagnosis)
          recorded = key && by_key[key]&.first
          changes = recorded ? changes_of(diagnosis, recorded) : []
          Entry.new(diagnosis: diagnosis, key: key, recorded: recorded, changes: changes,
                    state: state_of(diagnosis, key, recorded, changes))
        end

        matched = entries.filter_map(&:key).to_set
        record_only = records.reject { |r| matched.include?(r.key) }
        Plan.new(entries: entries, record_only: record_only, overflow: overflow)
      end

      def state_of(diagnosis, key, recorded, changes)
        return changes.any? ? :changed : :same if recorded
        return :ended if diagnosis.end_date.present?
        return :unsendable if key.nil?

        :new
      end

      # 何が違うか(画面に出す)。死亡はカルテに無い転帰なので、中止・治ゆと同じく「閉じた」として見る。
      def changes_of(diagnosis, recorded)
        changes = []
        changes << "終了日" if diagnosis.end_date != recorded.end_date
        changes << "転帰" unless same_outcome?(diagnosis.outcome, recorded.outcome)
        changes << "主病名" if diagnosis.main.present? != recorded.main.present?
        changes
      end

      def same_outcome?(local, recorded)
        return local.present? if recorded == :dead

        local == recorded
      end

      def with_skipped(result, skipped)
        return result if skipped.empty?

        Result.new(outcome: result.outcome == :succeeded ? :warning : result.outcome,
                   code: result.code, message: result.message,
                   warnings: result.warnings, skipped: result.skipped + skipped)
      end

      def patient_number!(patient_fhir_id)
        number = PatientResource.number_of(store.read("Patient", patient_fhir_id))
        raise NotFound, "患者番号が登録されていません" if number.blank?

        number
      end

      def entry_json(entry)
        d = entry.diagnosis
        {
          key: entry.key, name: d.name, start_date: d.start_date, end_date: d.end_date,
          outcome: d.outcome&.to_s, main: d.main.present?, state: entry.state.to_s, changes: entry.changes
        }
      end

      def record_json(record)
        {
          key: record.key, name: record.name, start_date: record.start_date, end_date: record.end_date,
          outcome: record.outcome&.to_s, main: record.main.present?
        }
      end
    end
  end
end
