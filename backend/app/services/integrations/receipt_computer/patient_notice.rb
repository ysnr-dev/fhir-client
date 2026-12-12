module Integrations
  module ReceiptComputer
    # レセコンの患者について、取り込みでは片付けられず人の判断が要ることを通知(Task)で知らせる。
    #
    #   mismatch  患者番号で見つけたカルテの患者が別人に見えて、取り込みを止めた
    #   deleted   レセコンで患者が削除された。同じ番号のカルテの患者が同じ人かは確かめられない
    #             (削除された患者はレセコンから読めない)ので、カルテの患者には触らない
    #
    # レセコンからの通知による取り込みは画面を持たないので、ログだけでは誰も気づかない。
    # 宛先は医事課のチーム(CareTeam、種別 medical-office)。登録されていなければ宛先なしで作り、
    # 通知一覧の「すべて」に出す。同じ種別・同じ患者の未対応の通知があれば、それを出し直す(積み重ねない)。
    # 見せ方は frontend の fhir/receiptPatientNoticeHelpers.ts。
    class PatientNotice
      TASK_CODE_SYSTEM = "http://fhir-client.local/CodeSystem/task-code".freeze
      MISMATCH = { "code" => "receipt-patient-mismatch", "display" => "医事の患者と不一致" }.freeze
      DELETED = { "code" => "receipt-patient-deleted", "display" => "医事の患者削除" }.freeze
      CARE_TEAM_KIND_SYSTEM = "http://fhir-client.local/CodeSystem/care-team-kind".freeze
      TEAM_KIND = "medical-office".freeze

      RECEIPT_PATIENT_INPUT = "医事会計の患者".freeze
      DIFFERENCES_INPUT = "違う項目".freeze

      def initialize(store: FhirStore.new)
        @store = store
      end

      def mismatch(error)
        receipt_patient = "#{error.record.number} #{PatientMismatch.describe(error.record)}"
        write(MISMATCH, patient_fhir_id: error.patient_fhir_id, priority: "urgent", description: error.message,
                        inputs: [[RECEIPT_PATIENT_INPUT, receipt_patient],
                                 [DIFFERENCES_INPUT, error.differences.join("・")]])
      end

      def deleted(patient_fhir_id:, patient_number:)
        write(DELETED, patient_fhir_id: patient_fhir_id, priority: "routine",
                       description: "医事会計で患者 #{patient_number} が削除されました。同じ番号のカルテの患者はそのままです",
                       inputs: [[RECEIPT_PATIENT_INPUT, patient_number]])
      end

      private

      attr_reader :store

      def write(kind, patient_fhir_id:, priority:, description:, inputs:)
        patient_reference = "Patient/#{patient_fhir_id}"
        existing = store.search("Task", {
                                  "code" => "#{TASK_CODE_SYSTEM}|#{kind["code"]}",
                                  "subject" => patient_reference,
                                  "status" => "requested",
                                  "_count" => "1"
                                }, limit: 1).first
        now = Time.current.in_time_zone("Asia/Tokyo").iso8601
        task = {
          "resourceType" => "Task",
          "status" => "requested",
          "intent" => "filler-order",
          "priority" => priority,
          "code" => { "coding" => [kind.merge("system" => TASK_CODE_SYSTEM)], "text" => kind["display"] },
          "focus" => { "reference" => patient_reference },
          "for" => { "reference" => patient_reference },
          "description" => description,
          "authoredOn" => existing&.dig("authoredOn") || now,
          "lastModified" => now,
          "input" => inputs.map { |label, value| { "type" => { "text" => label }, "valueString" => value } }
        }
        team = medical_office
        task["owner"] = team if team
        return store.create("Task", task) unless existing

        store.put("Task", existing["id"], task.merge("id" => existing["id"]))
      end

      def medical_office
        team = store.search("CareTeam", {
                              "category" => "#{CARE_TEAM_KIND_SYSTEM}|#{TEAM_KIND}",
                              "status" => "active",
                              "_count" => "1"
                            }, limit: 1).first
        team && { "reference" => "CareTeam/#{team["id"]}", "display" => team["name"] }.compact
      end
    end
  end
end
