module Integrations
  module ReceiptComputer
    # 入院の Encounter から、医事会計へ渡す入院 1 件の経過(入院 → 移動の列 → 退院)を組む。
    #
    # レセコンの居場所は病棟・病室・診療科までなので、ベッドだけの移動(転床)は捨てる。同じ日の移動は
    # 最後の 1 つにまとめ、入院日のうちの移動は入院した時点の居場所にする(docs/receipt-admission-design.md §4-2)。
    class AdmissionTimelineBuilder
      include Records

      ADMISSION_CLASS = "IMP".freeze
      STATUSES = { "in-progress" => :admitted, "onleave" => :admitted, "finished" => :discharged,
                   "entered-in-error" => :cancelled }.freeze
      PHYSICAL_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/location-physical-type".freeze
      WARD = "wa".freeze
      ROOM = "ro".freeze
      PARTICIPATION_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/v3-ParticipationType".freeze
      ATTENDING = "ATND".freeze
      DISCHARGE_DISPOSITION_SYSTEM = "http://terminology.hl7.org/CodeSystem/discharge-disposition".freeze
      PRIOR_DEPARTMENT_URL = "http://fhir-client.local/StructureDefinition/encounter-location-prior-department".freeze
      LEAVE_URL = "http://fhir-client.local/StructureDefinition/encounter-leave".freeze
      # _id のカンマ区切りを 1 回の検索に詰める数(URL の長さを抑える)。
      IDS_PER_SEARCH = 50

      def initialize(store: FhirStore.new)
        @store = store
      end

      # 入院予定・入院予定取消・入院以外の Encounter は nil。
      def call(encounter) = many([encounter]).first

      # 何件かまとめて組む。病床と診療科は全件ぶんを先に引く(1 件ずつ引くと一覧の行数だけ往復する)。
      # 対象外の Encounter は結果に入らない。
      def many(encounters)
        targets = encounters.select { |e| target?(e) }
        beds = bed_index(targets)
        departments = department_index(targets)
        targets.map { |encounter| build(encounter, beds, departments) }
      end

      private

      attr_reader :store

      def target?(encounter)
        encounter.dig("class", "code") == ADMISSION_CLASS && STATUSES.key?(encounter["status"]) &&
          encounter.dig("period", "start").present?
      end

      def build(encounter, beds, departments)
        admitted_on = LocalDate.of(encounter.dig("period", "start"))
        initial, moves = timeline(encounter, admitted_on, beds, departments)
        status = STATUSES.fetch(encounter["status"])

        AdmissionRecord.new(
          encounter_id: encounter["id"],
          patient_fhir_id: Coding.reference_id(encounter.dig("subject", "reference")),
          status: status, admitted_on: admitted_on, initial: initial, moves: moves,
          physician_ids: attending_ids(encounter),
          discharged_on: status == :discharged ? LocalDate.of(encounter.dig("period", "end")) : nil,
          discharge_reason: Coding.code_of(encounter.dig("hospitalization", "dischargeDisposition"),
                                           DISCHARGE_DISPOSITION_SYSTEM),
          leaves: leaves(encounter)
        )
      end

      # 外出泊(開始の古い順)。開始の無いものは捨てる。
      def leaves(encounter)
        Array(encounter["extension"]).select { |e| e["url"] == LEAVE_URL }.filter_map do |extension|
          children = Array(extension["extension"]).index_by { |child| child["url"] }
          start_on = LocalDate.of(children.dig("start", "valueDateTime") || children.dig("start", "valueDate"))
          next if start_on.nil?

          Leave.new(start_on: start_on,
                    end_on: LocalDate.of(children.dig("end", "valueDateTime") || children.dig("end", "valueDate")),
                    returned: children.dig("returned", "valueBoolean") == true)
        end.sort_by(&:start_on)
      end

      # => [入院した時点の Stay, [Move]]
      def timeline(encounter, admitted_on, beds, departments)
        points = dated_stays(encounter, admitted_on, beds, departments)
        initial = points.select { |date, _| date <= admitted_on }.last&.last || points.first&.last
        later = points.select { |date, _| date > admitted_on }

        moves = []
        previous = initial
        # 同じ日の移動は最後の 1 つ。
        later.chunk_while { |a, b| a.first == b.first }.each do |same_day|
          date, stay = same_day.last
          next if stay == previous

          moves << Move.new(date: date, stay: stay)
          previous = stay
        end
        [initial, moves]
      end

      # location を古い順に読んだ [日付, Stay] の列。location は先頭が今のベッドで、移動で診療科も変えた
      # 要素には移る前の科が残っているので、新しい方から遡って各時点の科を決める。
      def dated_stays(encounter, admitted_on, beds, departments)
        department = Coding.reference_id(encounter.dig("serviceProvider", "reference"))
        points = Array(encounter["location"]).map do |entry|
          bed = beds[Coding.reference_id(entry.dig("location", "reference"))] || {}
          code, name = departments[department]
          stay = Stay.new(ward: bed[:ward], room: bed[:room], department_code: code, department_name: name)
          prior = Array(entry["extension"]).find { |e| e["url"] == PRIOR_DEPARTMENT_URL }
          department = Coding.reference_id(prior.dig("valueReference", "reference")) if prior
          [LocalDate.of(entry.dig("period", "start")), stay]
        end.reverse

        date = admitted_on
        points.each_with_index.map do |(start, stay), index|
          date = [start, date].compact.max unless index.zero?
          [date, stay]
        end
      end

      def attending_ids(encounter)
        Array(encounter["participant"]).select do |participant|
          Array(participant["type"]).any? { |type| Coding.code_of(type, PARTICIPATION_TYPE_SYSTEM) == ATTENDING }
        end.filter_map { |participant| Coding.reference_id(participant.dig("individual", "reference")) }
      end

      # ベッドの id → { ward: Place, room: Place }。
      def bed_index(encounters)
        ids = encounters.flat_map { |e| Array(e["location"]) }
                        .filter_map { |entry| Coding.reference_id(entry.dig("location", "reference")) }.uniq
        locations = ids.each_slice(IDS_PER_SEARCH).flat_map do |slice|
          store.search("Location", { "_id" => slice.join(","), "_include:iterate" => "Location:partof",
                                     "_count" => "500" })
        end.index_by { |location| location["id"] }

        ids.to_h { |id| [id, { ward: ancestor(locations, id, WARD), room: ancestor(locations, id, ROOM) }] }
      end

      # id から partOf を辿って、物理種別が type の最初の場所。
      def ancestor(locations, id, type)
        seen = Set.new
        while id && seen.add?(id)
          location = locations[id]
          return nil if location.nil?
          if Coding.code_of(location["physicalType"], PHYSICAL_TYPE_SYSTEM) == type
            return Place.new(id: location["id"], name: location["name"])
          end

          id = Coding.reference_id(location.dig("partOf", "reference"))
        end
        nil
      end

      # 診療科の Organization の id → [カルテの診療科コード, 名称]。
      def department_index(encounters)
        ids = encounters.flat_map do |encounter|
          priors = Array(encounter["location"]).flat_map { |entry| Array(entry["extension"]) }
                                               .select { |e| e["url"] == PRIOR_DEPARTMENT_URL }
                                               .map { |e| e.dig("valueReference", "reference") }
          [encounter.dig("serviceProvider", "reference"), *priors]
        end.filter_map { |reference| Coding.reference_id(reference) }.uniq

        ids.each_slice(IDS_PER_SEARCH).flat_map do |slice|
          store.search("Organization", { "_id" => slice.join(","), "_count" => "500" })
        end.to_h do |organization|
          code = Array(organization["identifier"]).find { |i| i["system"] == Coding::SSMIX2_DEPARTMENT }&.dig("value")
          [organization["id"], [code.presence, organization["name"]]]
        end
      end
    end
  end
end
