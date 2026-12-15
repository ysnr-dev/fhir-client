module Integrations
  module ReceiptComputer
    # 入院中の 1 日ぶんの診療行為を送るときの宛先(どの入院の、どの診療科・担当医・保険か)。
    #
    # 外来は受付と画面が診療科・担当医・保険を渡すが、入院はカルテの入院の経過とレセコンの入院から決める。
    # - 診療科: その日の居場所の診療科(転科した日は移った先)。
    # - 担当医: 主治医。対応付けが無ければレセコンの入院の担当医。
    # - 保険: レセコンの入院の保険(入院の保険は医事会計システムで決める。docs/receipt-admission-design.md §3)。
    #
    # レセコンに入院が無い・保険が仮のままの間は診療行為を送れないので、理由を problem に入れて返す。
    class InpatientBillingVisit
      # department_code はカルテのコード、external_department_code はレセコンのコード。
      Visit = Struct.new(:encounter_id, :admitted_on, :department_code, :department_name,
                         :external_department_code, :physician_code, :coverage_set_key, :problem,
                         keyword_init: true) do
        def sendable? = problem.nil?
      end

      def initialize(adapter:, mapper:, store: FhirStore.new)
        @adapter = adapter
        @mapper = mapper
        @store = store
      end

      def call(encounter_id:, patient:, perform_date:)
        record = AdmissionTimelineBuilder.new(store: store).call(store.read("Encounter", encounter_id))
        visit = Visit.new(encounter_id: encounter_id)
        visit.problem = fill(visit, record, patient, perform_date.to_s)
        visit
      end

      private

      attr_reader :adapter, :mapper, :store

      # 宛先を埋め、送れない理由(無ければ nil)を返す。
      def fill(visit, record, patient, date)
        return "入院中の受診ではありません" if record.nil? || record.status == :cancelled || record.patient_fhir_id != patient["id"]

        visit.admitted_on = record.admitted_on
        return "診療日が入院期間の外です" if date < record.admitted_on || (record.discharged_on && date > record.discharged_on)

        stay = stay_on(record, date)
        visit.department_code = stay&.department_code
        visit.department_name = stay&.department_name
        visit.external_department_code = mapper.to_external("department", stay&.department_code)
        return "入院の診療科に診療科コードがありません" if visit.external_department_code.blank?

        snapshot = adapter.admission(patient_number: PatientRegistrar.receipt_number!(patient),
                                     admitted_on: record.admitted_on)
        if snapshot.nil?
          return "医事会計に入院が登録されていません。入院患者一覧の「医事送信」で入院情報を送ってから送信してください"
        end
        return "入院の保険が仮のままです。医事会計システムで保険を決めてから送信してください" if snapshot.coverage_pending

        visit.coverage_set_key = snapshot.coverage_set_key
        visit.physician_code = mapper.to_external("physician", record.physician_ids.first).presence ||
                               snapshot.physician_codes.first
        return nil if visit.physician_code.present?

        "主治医が医事会計の医師コードに対応付けられていません。" \
          "管理 > 外部システム連携 > 医事会計 > コード変換設定で対応付けてください"
      rescue NotFound => e
        # 仮番号の患者(医事会計に居ない)。
        e.message
      end

      # その日の居場所。移動した日は移った先。
      def stay_on(record, date)
        record.moves.select { |move| move.date <= date }.last&.stay || record.initial
      end
    end
  end
end
