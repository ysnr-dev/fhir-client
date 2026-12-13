module Integrations
  module Receipt
    # 患者・保険をレセコンから取り直す(refresh)。通知を取りこぼしたときの回復手段で、通知経由と同じ道を通す。
    # カルテで登録する患者のレセコンへの登録(create / register / adopt)は PatientRegistrar。
    class PatientsController < BaseController
      def refresh
        patient = store.read("Patient", params.require(:patient_id))
        number = ReceiptComputer::PatientResource.number_of(patient)
        raise ReceiptComputer::NotFound, "患者番号が登録されていません" if number.blank?

        result = handler.import_patient(number)
        ReceiptComputer.log.write(direction: :in, action: "patient.refresh", outcome: "succeeded",
                                  patient_number: number, requested_by: requested_by, **result)

        render json: result
      end

      # カルテで登録する患者をレセコンに登録し、レセコンの番号で作る。
      def create
        patient = registrar.create(patient_param, force: force?)
        render json: { patient: patient }, status: :created
      end

      # 仮番号の患者をレセコンに登録し、番号を付け替える。
      def register
        patient = registrar.register(params.require(:patient_id), force: force?)
        render json: { patient: patient }
      end

      # 重複の候補から選んだレセコンの患者を取り込む(patient_id は付け替える仮番号の患者)。
      def adopt
        patient = registrar.adopt(params.require(:number), patient_fhir_id: params[:patient_id].presence)
        render json: { patient: patient }
      end

      private

      def registrar = @registrar ||= ReceiptComputer::PatientRegistrar.new(store: store)

      def force? = ActiveModel::Type::Boolean.new.cast(params[:force]) || false

      def patient_param
        patient = params.require(:patient).to_unsafe_h.to_h
        raise ActionController::BadRequest, "Patient を渡してください" unless patient["resourceType"] == "Patient"

        patient
      end

      def store = @store ||= FhirStore.new

      def handler = @handler ||= ReceiptComputer::EventHandler.new(store: store)
    end
  end
end
