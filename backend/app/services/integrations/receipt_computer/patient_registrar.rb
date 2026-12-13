module Integrations
  module ReceiptComputer
    # カルテで登録する患者を、レセコンが採番した番号で作る(連携が有効なときだけ使う)。
    #
    # カルテとレセコンの採番は互いを知らないので、連携中はレセコンを採番の正本にする。
    # レセコンに繋がらないときは、画面がカルテ側で仮番号(数字でない番号)を付けて登録し、
    # あとで register でレセコンに登録して番号を付け替える。
    #
    #   create   フォームで組んだ Patient(番号なし)をレセコンに登録し、返った番号で作る
    #   register 仮番号の患者をレセコンに登録し、返った番号に付け替える
    #   adopt    重複の候補から選んだレセコンの患者を取り込む(仮番号の患者はその番号に付け替える)
    #
    # レセコンは同じ氏名・生年月日の患者でも弾かずに別の番号で登録するので、登録の前に探し、
    # 居れば登録せずに候補を返す(DuplicatePatients)。画面が候補を選ぶか、別人として force で登録する。
    class PatientRegistrar
      PROVISIONAL_IDENTIFIER_SYSTEM = "http://fhir-client.local/identifier/provisional-patient-number".freeze
      PATIENT_TAG_SYSTEM = "http://fhir-client.local/CodeSystem/patient-tag".freeze
      UNIDENTIFIED_TAG = "unidentified".freeze

      def initialize(adapter: nil, store: FhirStore.new, log: ReceiptComputer.log)
        @adapter = adapter
        @store = store
        @log = log
      end

      def create(patient, force: false)
        record = PatientResource.record_of(patient)
        check_duplicates!(record) unless force
        register_with(record) do |number|
          store.create("Patient", with_number(patient.except("id", "meta"), number))
        end
      end

      def register(patient_fhir_id, force: false)
        patient = provisional_patient(patient_fhir_id)
        record = PatientResource.record_of(patient)
        check_duplicates!(record) unless force
        register_with(record) do |number|
          store.put("Patient", patient["id"], with_number(patient.except("meta"), number))
        end
      end

      def adopt(number, patient_fhir_id: nil)
        if patient_fhir_id
          patient = provisional_patient(patient_fhir_id)
          receipt_patient = adapter.fetch_patient(number).patient
          differences = PatientResource.identity_differences(patient, receipt_patient)
          if differences.any?
            raise PatientMismatch.new(patient_fhir_id: patient["id"], record: receipt_patient, differences: differences)
          end

          ApplicationRecord.transaction do
            ReceiptComputer.lock_registration!(shared: false)
            taken = importer.find(number)
            raise NumberTaken, number if taken && taken["id"] != patient["id"]

            store.put("Patient", patient["id"], with_number(patient.except("meta"), number))
          end
        end

        result = EventHandler.new(adapter: adapter, store: store, log: log).import_patient(number)
        store.read("Patient", result[:patient_fhir_id])
      end

      def self.provisional?(patient)
        number = PatientResource.number_of(patient)
        number.present? && Array(patient["identifier"]).any? do |i|
          i["system"] == PROVISIONAL_IDENTIFIER_SYSTEM && i["value"] == number
        end
      end

      # レセコンに送るときの患者番号。仮番号の患者はレセコンに居ないので送らせない。
      def self.receipt_number!(patient)
        number = PatientResource.number_of(patient)
        raise NotFound, "患者番号が登録されていません" if number.blank?
        if provisional?(patient)
          raise NotFound, "医事会計に登録されていない患者です(仮番号 #{number})。「保険・公費」の「医事へ登録」で登録してください"
        end

        number
      end

      private

      attr_reader :store, :log

      def adapter = @adapter ||= ReceiptComputer.adapter!

      def importer = @importer ||= PatientImporter.new(store: store)

      def check_duplicates!(record)
        candidates = adapter.find_patients(record)
        raise DuplicatePatients, candidates if candidates.any?
      end

      # 採番からカルテへの書き込みまでを、通知からの取り込みと排他にする。
      def register_with(record)
        ApplicationRecord.transaction do
          ReceiptComputer.lock_registration!(shared: false)
          number = adapter.register_patient(record).number
          if importer.find(number)
            log.write(direction: :out, action: "patient.register", outcome: "failed", patient_number: number,
                      code: NumberTaken.name, message: "カルテの別の患者が同じ番号を使っています")
            raise NumberTaken, number
          end

          patient = yield(number)
          log.write(direction: :out, action: "patient.register", outcome: "succeeded", patient_number: number,
                    patient_fhir_id: patient["id"])
          patient
        end
      end

      def provisional_patient(patient_fhir_id)
        patient = store.read("Patient", patient_fhir_id)
        raise Rejected, "医事会計に登録済みの患者です" unless self.class.provisional?(patient)

        unidentified = Array(patient.dig("meta", "tag")).any? do |t|
          t["system"] == PATIENT_TAG_SYSTEM && t["code"] == UNIDENTIFIED_TAG
        end
        raise Rejected, "身元不明の患者は医事会計に登録できません" if unidentified

        patient
      end

      # 患者番号をレセコンの番号にする。仮番号は仮番号の identifier に残る(旧番号で引ける)。
      def with_number(patient, number)
        patient.merge("identifier" => PatientResource.merged_identifiers(patient, number))
      end
    end
  end
end
