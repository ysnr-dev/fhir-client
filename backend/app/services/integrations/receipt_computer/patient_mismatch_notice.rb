module Integrations
  module ReceiptComputer
    # 取り込みで見つかった「同じ患者番号の別人」を通知(Task)で知らせる。
    #
    # レセコンからの通知による取り込みは画面を持たないので、ログだけでは誰も気づかない。
    # 宛先は医事課のチーム(CareTeam、種別 medical-office)。登録されていなければ宛先なしで作り、
    # 通知一覧の「すべて」に出す。同じ患者の未対応の通知があれば、それを出し直す(積み重ねない)。
    # 見せ方は frontend の fhir/receiptPatientMismatchHelpers.ts。
    class PatientMismatchNotice
      TASK_CODE_SYSTEM = "http://fhir-client.local/CodeSystem/task-code".freeze
      CODE = "receipt-patient-mismatch".freeze
      DISPLAY = "医事の患者と不一致".freeze
      CARE_TEAM_KIND_SYSTEM = "http://fhir-client.local/CodeSystem/care-team-kind".freeze
      TEAM_KIND = "medical-office".freeze

      RECEIPT_PATIENT_INPUT = "医事会計の患者".freeze
      DIFFERENCES_INPUT = "違う項目".freeze

      def initialize(store: FhirStore.new)
        @store = store
      end

      def call(error)
        patient_reference = "Patient/#{error.patient_fhir_id}"
        existing = store.search("Task", {
                                  "code" => "#{TASK_CODE_SYSTEM}|#{CODE}",
                                  "subject" => patient_reference,
                                  "status" => "requested",
                                  "_count" => "1"
                                }, limit: 1).first
        task = build(error, patient_reference, existing)
        existing ? store.put("Task", existing["id"], task) : store.create("Task", task)
      end

      private

      attr_reader :store

      def build(error, patient_reference, existing)
        now = Time.current.in_time_zone("Asia/Tokyo").iso8601
        receipt_patient = "#{error.record.number} #{PatientMismatch.describe(error.record)}"
        task = {
          "resourceType" => "Task",
          "status" => "requested",
          "intent" => "filler-order",
          "priority" => "urgent",
          "code" => {
            "coding" => [{ "system" => TASK_CODE_SYSTEM, "code" => CODE, "display" => DISPLAY }],
            "text" => DISPLAY
          },
          "focus" => { "reference" => patient_reference },
          "for" => { "reference" => patient_reference },
          "description" => error.message,
          "authoredOn" => existing&.dig("authoredOn") || now,
          "lastModified" => now,
          "input" => [
            text_input(RECEIPT_PATIENT_INPUT, receipt_patient),
            text_input(DIFFERENCES_INPUT, error.differences.join("・"))
          ]
        }
        task["id"] = existing["id"] if existing
        team = medical_office
        task["owner"] = team if team
        task
      end

      def text_input(label, value)
        { "type" => { "text" => label }, "valueString" => value }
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
