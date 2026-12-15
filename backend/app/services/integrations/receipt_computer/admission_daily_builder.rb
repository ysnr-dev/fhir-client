module Integrations
  module ReceiptComputer
    # 入院 1 件の日ごとの姿(外泊と、朝・昼・夕の食事の区分)を、外出泊と食事オーダーから組む
    # (docs/receipt-admission-design.md §6)。
    #
    # 外泊は 0 時から 24 時まで院外に居た日(出発の翌日から帰院の前日まで)。日帰りの外出と、出発・帰院の当日は
    # 入院中のまま。帰院していない外出泊は昨日までを外泊にする(今日は帰るかもしれない)。
    # 食事は、その食事に効いている食事オーダーの食種の医事区分。食止めの食種・欠食・オーダーの無い食事は食止め。
    # 食事オーダーが 1 件も無い入院は、食事を組まない(食事オーダーを使わない施設の医事会計を食止めで埋めない)。
    class AdmissionDailyBuilder
      include Records

      MEAL_TYPE_SYSTEM = "#{Coding::LOCAL}/CodeSystem/meal-type".freeze
      MEAL_ORDER_TYPE = "meal".freeze
      MEAL_END_URL = "#{Coding::LOCAL}/StructureDefinition/meal-order-end".freeze
      MEAL_SKIPPED_URL = "#{Coding::LOCAL}/StructureDefinition/meal-skipped-timing".freeze
      # 食事オーダーの開始・終了に焼き込まれている時刻(SS-MIX2 の朝・昼・夕)。
      MEALS = { "breakfast" => "08:00", "lunch" => "12:00", "dinner" => "18:00" }.freeze
      STATUSES = "active,completed".freeze
      # 医事会計の入院会計が作られる範囲(今月から 3 か月先まで)。これより先の日は組まない。
      MONTHS_AHEAD = 3

      Order = Struct.new(:from, :to, :type, :skipped, keyword_init: true)

      def initialize(store: FhirStore.new)
        @store = store
      end

      # => { "2026-12-01" => AdmissionDay }(入院日から、退院日か入院会計のある最後の日まで)
      def call(record, today: FacilityClock.today)
        return {} if record.status == :cancelled

        first = Date.parse(record.admitted_on)
        last = [record.discharged_on && Date.parse(record.discharged_on), (today >> MONTHS_AHEAD).end_of_month].compact.min
        away = away_days(record, today)
        orders = meal_orders(record)

        (first..last).to_h do |day|
          date = day.iso8601
          [date, AdmissionDay.new(away: away.include?(day), meals: orders.empty? ? nil : meals_on(orders, date))]
        end
      end

      private

      attr_reader :store

      def away_days(record, today)
        record.leaves.each_with_object(Set.new) do |leave, days|
          from = Date.parse(leave.start_on) + 1
          to = leave.returned && leave.end_on ? Date.parse(leave.end_on) - 1 : today - 1
          days.merge(from..to)
        end
      end

      def meals_on(orders, date)
        MEALS.map do |timing, time|
          point = "#{date}T#{time}"
          order = orders.select { |o| o.from <= point && (o.to.nil? || o.to >= point) }.max_by(&:from)
          order.nil? || order.skipped.include?(timing) ? :none : order.type
        end
      end

      # この入院の食事オーダー。入院に結び付いていないオーダー(結び付けを持つ前のもの)は患者のものとして拾う。
      def meal_orders(record)
        resources = store.search("ServiceRequest", { "subject" => "Patient/#{record.patient_fhir_id}",
                                                     "category" => "#{Coding::ORDER_TYPE}|#{MEAL_ORDER_TYPE}",
                                                     "status" => STATUSES, "_count" => "500" }, limit: 2000)
        resources = resources.select do |resource|
          encounter = Coding.reference_id(resource.dig("encounter", "reference"))
          resource["occurrenceDateTime"].present? && (encounter.nil? || encounter == record.encounter_id)
        end
        types = diet_types(resources)
        resources.map do |resource|
          extensions = Array(resource["extension"])
          Order.new(from: point_of(resource["occurrenceDateTime"]),
                    to: point_of(extensions.find { |e| e["url"] == MEAL_END_URL }&.dig("valueDateTime")),
                    type: types.fetch(Coding.code_of(resource["code"], MEAL_TYPE_SYSTEM), :general),
                    skipped: extensions.select { |e| e["url"] == MEAL_SKIPPED_URL }.filter_map { |e| e["valueCode"] })
        end
      end

      # 食種コード → 食事の区分。食止めの食種は :none。
      def diet_types(resources)
        codes = resources.filter_map { |resource| Coding.code_of(resource["code"], MEAL_TYPE_SYSTEM) }.uniq
        Master::MealDiet.where(item_code: codes).to_h do |diet|
          [diet.item_code, diet.is_fasting ? :none : diet.receipt_meal_class.to_sym]
        end
      end

      # "2026-12-01T08:00:00+09:00" → "2026-12-01T08:00"(日本時間。文字列の順がそのまま時間順)
      def point_of(value)
        return nil if value.blank?

        Time.iso8601(value).in_time_zone(LocalDate::ZONE).strftime("%FT%H:%M")
      rescue ArgumentError
        value.to_s[0, 16]
      end
    end
  end
end
