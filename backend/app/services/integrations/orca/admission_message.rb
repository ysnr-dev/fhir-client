module Integrations
  module Orca
    # 入退院登録(hsptinfmodv2)の電文の組み立て。
    #
    # 送るのはカルテが決める項目(入院日・病棟・病室・診療科・担当医・退院日)だけ。入院料・加算・室料差額・
    # 定期請求などは送らず、日レセの初期値か「変更なし」に任せる。Save_Request も送らない(オーダ確認画面に
    # 溜めず、失敗はカルテの画面に出す)。Force_Update も送らない(前回の異動日より前の移動を押し込むと後ろの
    # 履歴が消え、2 か月を超える退院請求は定期請求が先に要る)。
    module AdmissionMessage
      REGISTER = "01".freeze
      DISCHARGE = "02".freeze
      CHANGE = "03".freeze
      # 入院取消は診療会計の入力を残す。カルテの入院取消は入院の登録の誤りを指し、医事課が入れた会計まで
      # 消すかはカルテから決められない(一緒に取り消すのは 06)。
      CANCEL = "05".freeze
      CANCEL_DISCHARGE = "07".freeze
      MOVE = "08".freeze
      CANCEL_MOVE = "09".freeze
      CORRECT = "12".freeze

      # 担当医は 3 人まで。
      MAX_DOCTORS = 3

      module_function

      # coverage_set_key が無ければ仮の保険(999)で登録する。入院料は入退院登録画面の初期値と同じものを付ける。
      def register(patient_id:, admitted_on:, place:, physician_codes:, coverage_set_key:)
        base(REGISTER, patient_id, admitted_on).merge(place_fields(place)).merge(
          "Doctor_Code" => doctors(physician_codes),
          "HealthInsurance_Information" => coverage(coverage_set_key),
          "Hospital_Charge_Auto_Set" => "1"
        ).compact
      end

      # 入院登録の訂正。転科転棟転室を行っていない間だけ通る。保険は送らない(変更なし)。
      def correct(patient_id:, admitted_on:, place:, physician_codes:)
        base(CORRECT, patient_id, admitted_on).merge(place_fields(place))
                                              .merge("Doctor_Code" => doctors(physician_codes)).compact
      end

      # 担当医は送らなければ未設定で登録されるので、必ず付ける。
      def physicians(patient_id:, admitted_on:, physician_codes:)
        base(CHANGE, patient_id, admitted_on).merge("Doctor_Code" => doctors(physician_codes)).compact
      end

      # 転科転棟転室。保険組合せは必須で、担当医も送らなければ未設定になるので、今の値を付けて返す。
      def move(patient_id:, admitted_on:, date:, place:, physician_codes:, coverage_set_key:)
        base(MOVE, patient_id, admitted_on).merge("Update_Date" => date.to_s).merge(place_fields(place)).merge(
          "Doctor_Code" => doctors(physician_codes),
          "HealthInsurance_Information" => coverage_set_key.present? ? coverage(coverage_set_key) : nil
        ).compact
      end

      def discharge(patient_id:, admitted_on:, date:, reason_code:)
        base(DISCHARGE, patient_id, admitted_on).merge(
          "Discharge_Date" => date.to_s, "Discharge_Reason" => reason_code.presence
        ).compact
      end

      # 入院取消・退院取消・異動取消は入院を指すだけ。
      def simple(request_number, patient_id:, admitted_on:) = base(request_number, patient_id, admitted_on)

      def base(request_number, patient_id, admitted_on)
        { "Request_Number" => request_number, "Patient_ID" => patient_id.to_s, "Admission_Date" => admitted_on.to_s }
      end

      def place_fields(place)
        { "Ward_Number" => place.ward_code, "Room_Number" => place.room_code, "Department_Code" => place.department_code }
      end

      def doctors(codes) = Array(codes).compact_blank.first(MAX_DOCTORS).presence

      def coverage(coverage_set_key)
        return { "Insurance_Combination_Number_Temporary_Set" => "1" } if coverage_set_key.blank?

        { "Insurance_Combination_Number" => coverage_set_key }
      end
    end
  end
end
