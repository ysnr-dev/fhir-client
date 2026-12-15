module Integrations
  module ReceiptComputer
    # 一覧の「送信後に変更あり」。控えのある受診(入院は 1 日)について、送信後にカルテが変わったかを返す。
    #
    # 行ごとに送信内容を組み直すと上流の検索が行数 × 種別に増えるので、2 段で絞る。まず送信内容の
    # 材料になる型を、控えのある患者まとめて「最終更新が控えより後」で 1 回ずつ引き、当たった患者だけ
    # 指紋を作り直す。作り直した結果は控えに書き(checked_at)、次からはその時刻より後の更新だけを見る。
    # 物理削除は最終更新の検索に出ないので、ここでは拾えない(送信モーダルを開けば指紋で拾う)。
    class BillingChanges
      # 送信内容の材料になる型と、患者を指す要素(_elements に渡す実キー名)。
      WATCHED = {
        "ServiceRequest" => "subject",
        "MedicationRequest" => "subject",
        "Procedure" => "subject",
        "MedicationAdministration" => "subject",
        "Task" => "for",
        "Condition" => "subject"
      }.freeze
      # 患者のカンマ区切りを 1 回の検索に詰める数(URL の長さを抑える)。
      PATIENTS_PER_SEARCH = 50

      def initialize(store: FhirStore.new)
        @store = store
      end

      # => [{ patient_id:, department_code:, changed: }]
      def call(perform_date:)
        refresh(ReceiptBillingSubmission.where(perform_date: perform_date).to_a).map do |row|
          { patient_id: row.patient_fhir_id, department_code: row.department_code.presence,
            changed: row.content_changed }
        end
      end

      # 渡した控え(診療日は混ざっていてよい)の content_changed を今のカルテに合わせて、同じ控えを返す。
      def refresh(rows)
        return rows if rows.empty?

        touched = last_updated_by_patient(rows)
        stale = rows.select { |row| (touched[row.patient_fhir_id] || Time.at(0)) > baseline(row) }
        stale.group_by { |row| [row.patient_fhir_id, row.perform_date, row.inpatient] }
             .each { |(patient_fhir_id, perform_date, inpatient), group| recheck(patient_fhir_id, perform_date, inpatient, group) }
        rows
      end

      private

      attr_reader :store

      def baseline(row) = row.checked_at || row.sent_at

      # 患者ごとの、送信内容の材料の最終更新(控えより後のものだけ)。
      def last_updated_by_patient(rows)
        since = rows.map { |row| baseline(row) }.min.in_time_zone(LocalDate::ZONE).iso8601(3)
        latest = {}
        rows.map(&:patient_fhir_id).uniq.each_slice(PATIENTS_PER_SEARCH) do |patient_ids|
          subjects = patient_ids.map { |id| "Patient/#{id}" }.join(",")
          WATCHED.each do |type, element|
            store.search(type, { "subject" => subjects, "_lastUpdated" => "gt#{since}",
                                 "_elements" => element, "_count" => "500" }, limit: 5000).each do |resource|
              patient_id = Coding.reference_id(resource.dig(element, "reference"))
              updated = parse_time(resource.dig("meta", "lastUpdated"))
              next if patient_id.nil? || updated.nil?

              latest[patient_id] = [latest[patient_id], updated].compact.max
            end
          end
        end
        latest
      end

      # 指紋は患者 + 診療日 + 外来か入院かで決まる(送信内容は診療科で分けていない)ので、その組ごとに 1 回だけ組む。
      def recheck(patient_fhir_id, perform_date, inpatient, rows)
        checked_at = Time.current
        built = BillingClaimBuilder.new(store: store)
                                   .call(patient_fhir_id: patient_fhir_id, perform_date: perform_date.to_s,
                                         patient: store.read_or_nil("Patient", patient_fhir_id), inpatient: inpatient)
        diagnoses = DiagnosisCollector.new(store: store).call(patient_fhir_id: patient_fhir_id,
                                                              perform_date: perform_date.to_s)
        fingerprint = ClaimFingerprint.of(items: built.items, diagnoses: diagnoses)
        rows.each do |row|
          row.update!(content_changed: row.fingerprint != fingerprint, checked_at: checked_at)
        end
      end

      def parse_time(value)
        value.present? ? Time.iso8601(value) : nil
      rescue ArgumentError
        nil
      end
    end
  end
end
