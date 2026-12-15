module Integrations
  module ReceiptComputer
    # 入院の経過の居場所(カルテの病棟・病室・診療科)を、連携先のコードに読み替える。
    #
    # 病棟は対応表が要る。病室は対応が無ければ名称をそのまま番号として使う(「301号室」→ 301)。
    # 診療科は対応が無ければ同じコードを使う(コード対応の種別の宣言どおり)。
    class AdmissionPlaces
      include Records

      # 読み替えた居場所 1 つ。place は連携先のコード(読み替えられなければ nil)、problem はその理由。
      Resolved = Struct.new(:date, :stay, :place, :problem, keyword_init: true)

      def initialize(mapper)
        @mapper = mapper
      end

      # 入院した時点 + 移動(古い順)。
      def timeline(record)
        [resolve(record.admitted_on, record.initial)] + record.moves.map { |move| resolve(move.date, move.stay) }
      end

      def resolve(date, stay)
        problem = problem_of(stay)
        place = problem ? nil : AdmissionPlace.new(ward_code: ward_code(stay), room_code: room_code(stay),
                                                   department_code: department_code(stay))
        Resolved.new(date: date, stay: stay, place: place, problem: problem)
      end

      private

      attr_reader :mapper

      def problem_of(stay)
        return "入院の病床が読めません" if stay.nil? || stay.ward.nil? || stay.room.nil?
        return "病棟「#{stay.ward.name}」が医事会計の病棟番号に対応付けられていません" if ward_code(stay).blank?
        return "病室「#{stay.room.name}」の病室番号が決まりません" if room_code(stay).blank?
        return "診療科#{stay.department_name ? "「#{stay.department_name}」" : ''}に診療科コードがありません" if department_code(stay).blank?

        nil
      end

      def ward_code(stay) = mapper.to_external("ward", stay.ward.id)

      def room_code(stay) = mapper.to_external("room", stay.room.id) || room_number(stay.room.name)

      def department_code(stay) = mapper.to_external("department", stay.department_code)

      # 病室の名称から病室番号。全角を半角にし、末尾の「号室」「号」を外す。
      def room_number(name)
        name.to_s.unicode_normalize(:nfkc).strip.sub(/号室?\z/, "").strip.presence
      end
    end
  end
end
