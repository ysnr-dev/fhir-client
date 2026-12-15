module Integrations
  module Orca
    # 入院の登録・照会。
    #
    #   hsptinfmodv2  入退院登録(入院・訂正・変更・転科転棟転室・異動取消・退院・退院取消・入院取消)
    #   hsacctmodv2   入院会計(月ごとの日の表)の作成と、外泊・食事の登録
    #   hsptinfv2     患者の入院歴(1 件 = 1 回の入院。期間中の異動は最後の分だけが返る)
    #   hsfindv3      入院患者の検索(200 件ずつ)
    #   hsconfwardv2  病棟と病室の一覧
    #
    # hsptinfmodv2 と hsacctmodv2 は結果を最上位ではなく Api_Results の配列で返す(hsptinfmodv2 の結果コードは
    # 4 桁、hsacctmodv2 は成功が 2 桁で失敗が 4 桁)。hsfindv3 は 5 桁で、該当なしは E0106。
    class AdmissionApi
      MODIFY_PATH = "/orca31/hsptinfmodv2".freeze
      ACCOUNT_PATH = "/orca31/hsacctmodv2".freeze
      HISTORY_PATH = "/api01rv2/hsptinfv2".freeze
      FIND_PATH = "/orca36/hsfindv3".freeze
      WARD_PATH = "/api01rv2/hsconfwardv2".freeze

      # 入院中の入院歴の退院日。
      OPEN_END = "9999-12-31".freeze
      # hsptinfv2 で、指定した入院日の入院が無い。
      NO_STAY = "04".freeze
      FIND_REQUEST = "01".freeze
      FIND_NONE = "E0106".freeze
      FIND_PAGE = 200
      # 検索の State。
      IN_HOSPITAL = "1".freeze
      WARDS = "1".freeze

      def initialize(gateway)
        @gateway = gateway
      end

      # 入退院登録。
      def modify(attributes) = post_results(MODIFY_PATH, attributes)

      # 入院会計の作成、外泊・食事の登録。
      def account(attributes) = post_results(ACCOUNT_PATH, attributes)

      # 入院日で指した入院歴。無ければ nil。
      def stay(patient_id:, admitted_on:)
        result = gateway.post(HISTORY_PATH, "private_objects",
                              { "Patient_ID" => patient_id.to_s, "Admission_Date" => admitted_on.to_s })
        return nil if result.api_result.code == NO_STAY
        raise Gateway::InvalidResponse, "入院歴を取得できませんでした: #{result.api_result.message}" unless result.ok?

        Array.wrap(result.body["Hospital_Stay_Infomation"]).select { |row| row.is_a?(Hash) }
             .find { |row| row["Admission_Date"].to_s == admitted_on.to_s }
      end

      # その日に在院していた入院(今も入院中のものと、その日以降に退院したもの)。検索の応答の行をそのまま返す。
      def stays_on(date) = stays_between(date, date)

      # 期間のどこかで在院していた入院(終わりの日までに入院し、今も入院中か、始まりの日以降に退院したもの)。
      def stays_between(from, to)
        admitted = { "Admission_Date" => { "Last" => to.to_s } }
        find(admitted.merge("State" => IN_HOSPITAL)) + find(admitted.merge("Discharge_Date" => { "First" => from.to_s }))
      end

      # 病棟番号・名称・病室番号の一覧。
      def wards(date:)
        result = gateway.post(WARD_PATH, "private_objects", { "Request_Number" => WARDS, "Base_Date" => date.to_s })
        raise Gateway::InvalidResponse, "病棟の一覧を取得できませんでした: #{result.api_result.message}" unless result.ok?

        Array.wrap(result.body["Ward_Configuration"]).select { |row| row.is_a?(Hash) }.map do |row|
          { number: row.dig("Ward_Number", "Data").to_s, name: row.dig("Ward_Name", "Data").to_s,
            rooms: Array.wrap(row["Room_Number"]).filter_map { |room| room.is_a?(Hash) ? room["Data"].presence : nil } }
        end
      end

      private

      attr_reader :gateway

      # 成否は Api_Results の先頭の失敗(無ければ先頭)で決める。
      def post_results(path, attributes)
        result = gateway.post(path, "private_objects", attributes)
        rows = Array.wrap(result.body["Api_Results"]).select { |row| row.is_a?(Hash) }
        return result if rows.empty?

        row = rows.find { |r| !ApiResult.zero?(r["Api_Result"]) } || rows.first
        Gateway::Result.new(api_result: ApiResult.new(code: row["Api_Result"], message: row["Api_Result_Message"]),
                            body: result.body, request_xml: result.request_xml, response_body: result.response_body)
      end

      def find(conditions)
        rows = []
        first = 1
        loop do
          result = gateway.post(FIND_PATH, "hsfindv3req",
                                { "Request_Number" => FIND_REQUEST,
                                  "Selection" => { "First" => first.to_s, "Last" => (first + FIND_PAGE - 1).to_s },
                                  "Patient_Information" => conditions })
          break if result.api_result.code == FIND_NONE
          raise Gateway::InvalidResponse, "入院患者を検索できませんでした: #{result.api_result.message}" unless result.ok?

          page = Array.wrap(result.body["Result"]).select { |row| row.is_a?(Hash) }
          rows.concat(page)
          first += FIND_PAGE
          break if page.empty? || rows.size >= result.body["Count"].to_i
        end
        rows
      end
    end
  end
end
