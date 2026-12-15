module Integrations
  module Orca
    # 入院会計(hsacctmodv2)の電文の組み立て。入院会計は月ごとの日の表で、外泊等区分と朝・昼・夕の食事を持つ。
    #
    # 外泊の期間も食事の日の並びも月をまたげないので、月ごとの電文に分ける。食事は 1 本に 3 件まで。
    # Save_Request は送らない(オーダ確認画面に溜めず、失敗はカルテの画面に出す)。
    module AdmissionAccountMessage
      LEAVE = "2".freeze
      MEAL = "4".freeze
      # 入院会計の作成。作成済みの翌月から、システム日付の月の 3 か月後まで。
      CREATE = "9".freeze

      IN_HOSPITAL = "00".freeze
      AWAY = "01".freeze
      MEAL_TIMES = %w[01 02 03].freeze
      MEAL_TYPES = { none: "0", general: "1", special: "2", liquid: "3" }.freeze
      MEALS_PER_MESSAGE = 3

      module_function

      def create(patient_id:, admitted_on:) = base(CREATE, patient_id, admitted_on)

      # from から to までの日を外泊(away)か入院中にする。
      def leave(patient_id:, admitted_on:, from:, to:, away:)
        (Date.parse(from.to_s)..Date.parse(to.to_s)).chunk_while { |a, b| a.month == b.month }.map do |days|
          base(LEAVE, patient_id, admitted_on).merge(
            "Perform_Date" => days.first.iso8601, "End_Date" => days.last.iso8601,
            "Patient_Status" => away ? AWAY : IN_HOSPITAL
          )
        end
      end

      # meals は { 日付 => [朝, 昼, 夕] }。nil の食事は送らない(日レセは送らなかった食事を変えない)。
      def meals(patient_id:, admitted_on:, meals:)
        meals.group_by { |date, _| date.to_s[0, 7] }.flat_map do |_month, rows|
          first = rows.map(&:first).min
          meal_groups(rows).each_slice(MEALS_PER_MESSAGE).map do |groups|
            base(MEAL, patient_id, admitted_on).merge("Perform_Date" => first.to_s, "Meal_Information" => groups)
          end
        end
      end

      # 同じ食事・同じ区分の日を 1 件にまとめる。
      def meal_groups(rows)
        MEAL_TIMES.each_with_index.flat_map do |time, index|
          rows.select { |_, slots| slots[index] }.group_by { |_, slots| slots[index] }.map do |type, same|
            { "Meal_Time" => time, "Meal_Type" => MEAL_TYPES.fetch(type.to_sym),
              "Meal_Dates" => dates(same.map { |date, _| date.to_s[8, 2].to_i }) }
          end
        end
      end

      # [1, 2, 3, 5] → "*/1-3,5"
      def dates(days)
        "*/" + days.sort.slice_when { |a, b| a + 1 != b }
                   .map { |run| run.one? ? run.first.to_s : "#{run.first}-#{run.last}" }.join(",")
      end

      def base(request_number, patient_id, admitted_on)
        { "Request_Number" => request_number, "Patient_ID" => patient_id.to_s, "Admission_Date" => admitted_on.to_s }
      end
    end
  end
end
