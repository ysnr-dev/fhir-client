module Integrations
  module ReceiptComputer
    # 入院患者一覧の「医事」の印。その日の入院をレセコンに訊いて、カルテの入院と突き合わせる。
    #
    # 行ごとにレセコンへ訊くと一覧の行数だけ往復するので、日付で 1 回引いた結果と比べる。担当医はここでは
    # 比べない(レセコンの一覧に担当医が無い。行の「医事送信」を開けば比べる)。
    class AdmissionStates
      include Records

      STATUSES = "in-progress,finished".freeze
      PAGE = 200
      # レセコンにだけある入院のうち、カルテを探しに行く数。
      RECORD_ONLY_LIMIT = 20

      def initialize(adapter: nil, store: FhirStore.new)
        @adapter = adapter
        @store = store
      end

      # => { states: [{ encounter_id:, state: }], record_only: [{ patient_number:, admitted_on:, ... }] }
      # state は unregistered / unsent / different / coverage_pending / synced。
      def call(date:)
        encounters, patients = inpatients(date)
        records = builder.many(encounters)
        snapshots = adapter.admissions(date: date)
        matched = Set.new

        states = records.map do |record|
          patient = patients[record.patient_fhir_id]
          snapshot = patient && find_snapshot(snapshots, patient, record)
          matched << snapshot if snapshot
          { encounter_id: record.encounter_id, state: state_of(record, patient, snapshot).to_s }
        end
        { states: states, record_only: record_only(snapshots.reject { |s| matched.include?(s) }) }
      end

      private

      attr_reader :store

      def adapter = @adapter ||= ReceiptComputer.adapter!

      def mapper = @mapper ||= CodeMapper.new(adapter.system_type, adapter.code_kinds)

      def builder = @builder ||= AdmissionTimelineBuilder.new(store: store)

      def resolver = @resolver ||= AdmissionPlaces.new(mapper)

      # その日にベッドを使っていた入院(入院患者一覧と同じ条件)と、その患者。
      def inpatients(date)
        resources = store.search("Encounter", { "class" => AdmissionTimelineBuilder::ADMISSION_CLASS,
                                                "status" => STATUSES, "date" => ["ge#{date}", "le#{date}"],
                                                "_include" => "Encounter:subject", "_count" => PAGE.to_s },
                                 limit: 5000)
        encounters, others = resources.partition { |r| r["resourceType"] == "Encounter" }
        [encounters, others.select { |r| r["resourceType"] == "Patient" }.index_by { |p| p["id"] }]
      end

      def find_snapshot(snapshots, patient, record)
        number = PatientResource.number_of(patient)
        return nil if number.blank?

        snapshots.find do |snapshot|
          snapshot.admitted_on == record.admitted_on && PatientResource.same_number?(snapshot.patient_number, number)
        end
      end

      def state_of(record, patient, snapshot)
        return :unregistered if patient.nil? || PatientResource.number_of(patient).blank? ||
                                PatientRegistrar.provisional?(patient)
        return :unsent if snapshot.nil?

        last = resolver.timeline(record).last
        return :different if last.place.nil? || last.place != snapshot.place
        return :different if record.discharged_on != snapshot.discharged_on
        return :coverage_pending if snapshot.coverage_pending

        :synced
      end

      # レセコンにだけある入院。カルテの一覧に出ていないだけ(退院日が違うなど)の入院は除く。
      def record_only(snapshots)
        snapshots.first(RECORD_ONLY_LIMIT).reject { |snapshot| chart_admission?(snapshot) }.map do |snapshot|
          { patient_number: snapshot.patient_number, admitted_on: snapshot.admitted_on,
            discharged_on: snapshot.discharged_on, ward_code: snapshot.place.ward_code,
            room_code: snapshot.place.room_code }.compact
        end
      end

      def chart_admission?(snapshot)
        candidates = PatientResource.candidate_numbers(snapshot.patient_number)
        patients = store.search("Patient", { "identifier" => candidates.map { |c| PatientResource.identifier_query(c) }.join(","),
                                             "_count" => "10" }, limit: 10)
        patients.any? do |patient|
          store.search("Encounter", { "subject" => "Patient/#{patient['id']}",
                                      "class" => AdmissionTimelineBuilder::ADMISSION_CLASS, "status" => STATUSES,
                                      "date" => LocalDate.starts_on(snapshot.admitted_on), "_count" => "20" }, limit: 20)
               .any? { |encounter| LocalDate.of(encounter.dig("period", "start")) == snapshot.admitted_on }
        end
      end
    end
  end
end
