module Integrations
  module Orca
    # 中途終了データ(medicalmodv2)の送信・再送・取消。
    #
    # 送信は同じ患者・同じ日・同じ診療科の中途終了データの置き換え。外来の送り直しは仕様上
    # 「削除のみ可能」なので、class=02 で消してから class=01 で登録する。
    # 日レセが 2 度目の登録を弾く(Api_Result=80)のは保険組合せまで同じときだけで、組合せを
    # 変えた送り直し(保険の選び直し、W02 でゼロのまま登録された後)は別のデータとして並んでしまう。
    # そのため弾かれるのを待たず、登録の前に同日の分を消し切る。要る Medical_Uid は
    # カルテ側に持たず、そのつど日レセへ照会する。持つと二重管理になり、
    # 医事課が日レセの画面で触ったときに食い違う。
    #
    # 入院(admitted_on を渡す)は InOut=I と入院日を付ける。中途終了データは外来とは別に並び、
    # 照会も入院だけを引く。入院は同じ日の 2 度目の登録が弾かれずに重なるので、外来と同じく
    # 先に消し切ってから登録する(置換 class=03 は 1 件しか置き換えず、重なった分が残る)。
    class MedicalApi
      PATH = "/api21/medicalmodv2".freeze
      # 中途終了患者情報一覧。同日のデータの Medical_Uid と展開状態を引く。
      LIST_PATH = "/api01rv2/tmedicalgetv2".freeze

      REGISTER = "01".freeze
      CANCEL = "02".freeze
      # 外来追加。1 回に送れる剤は 40 までなので、超える分はこれで続けて送る。
      # 一致条件は患者・診療日・診療科・保険組合せで、ドクターコードが違うと 41 で弾かれる。
      # 入院には使えない(40)ので、入院の超える分は登録(class=01)を重ねる。
      APPEND = "04".freeze
      MAX_CLASSES = 40

      # 中途終了データ一覧の入外区分(medicalmodv2 の I とは値が違う)。
      LIST_INPATIENT = "1".freeze
      INPATIENT = "I".freeze

      # 続けて送った分(外来追加、入院の重ねた登録)は日レセの中で別の中途終了データになり、別の Medical_Uid を持つ。
      # tmedicalgetv2 は 1 患者・1 診療科につき 1 件しか返さず、先頭を消すと次の分が現れる。
      # 消し切るまで引いては消すので、その回数の上限(40 剤 × 20 = 800 剤ぶん)。
      MAX_DELETES = 20

      # 同日の中途終了データ。uid が無いのは「日レセ画面で一度展開して再度中途終了した」もので、
      # 仕様上 API からは削除も変更もできない。opened は展開中(Medical_Mode=1)または
      # 日レセ画面で登録された分(Medical_Mode2=1)。
      # patient_id は日レセが 1009 の連番桁数でゼロ埋めした形のまま。
      Entry = Struct.new(:patient_id, :department_code, :uid, :opened, keyword_init: true) do
        def controllable? = uid.present? && !opened
      end

      def initialize(gateway)
        @gateway = gateway
      end

      # 同じ患者・同じ日・同じ診療科の中途終了データ。
      # 日レセは 患者 + 日 + 診療科 で 1 件しか持てないので、合致したものを採る。
      #
      # 応答の Patient_ID はゼロ埋めした形で返るので、カルテの番号(ゼロ埋めなし)とは
      # そのままでは一致しない。
      def find_entry(patient_id:, perform_date:, department_code:, inpatient: false)
        entries(perform_date: perform_date, patient_id: patient_id, department_code: department_code,
                inpatient: inpatient).find do |entry|
          ReceiptComputer::PatientResource.same_number?(entry.patient_id, patient_id) &&
            (department_code.blank? || entry.department_code == department_code.to_s)
        end
      end

      # その日に中途終了データを持つ受診すべて。患者を指定しなければ日付だけで引ける。
      # inpatient なら入院の分だけ、そうでなければ外来の分だけが返る。
      def entries(perform_date:, patient_id: nil, department_code: nil, inpatient: false)
        attributes = {
          "Perform_Date" => perform_date.to_s,
          "InOut" => inpatient ? LIST_INPATIENT : nil,
          "Patient_ID" => patient_id,
          "Department_Code" => department_code
        }.compact_blank

        result = gateway.post(LIST_PATH, "tmedicalgetreq", attributes)
        return [] unless result.ok?

        Array(result.body["Tmedical_List_Information"]).filter_map do |row|
          next unless row.is_a?(Hash)

          Entry.new(patient_id: row.dig("Patient_Information", "Patient_ID").to_s,
                    department_code: row["Department_Code"].to_s,
                    uid: row["Medical_Uid"].presence,
                    opened: row["Medical_Mode"].to_s == "1" || row["Medical_Mode2"].to_s == "1")
        end
      rescue Gateway::InvalidResponse
        []
      end

      # admitted_on を渡すと入院の診療行為として登録する。
      def register(classes, patient_id:, perform_date:, perform_time: nil, department_code:, physician_code:,
                   coverage_set_key:, medical_fee_auto: true, admitted_on: nil)
        inpatient = admitted_on.present?
        request = {
          patient_id: patient_id, perform_date: perform_date, perform_time: perform_time,
          department_code: department_code, physician_code: physician_code,
          coverage_set_key: coverage_set_key, medical_fee_auto: medical_fee_auto, admitted_on: admitted_on
        }
        first, *rest = classes.each_slice(MAX_CLASSES).to_a
        cleared = clear_day(patient_id: patient_id, perform_date: perform_date, department_code: department_code,
                            inpatient: inpatient)
        return cleared if cleared && !cleared.ok?

        result = post(REGISTER, first, **request)
        unless result.ok?
          # W02 のように登録されたうえで失敗になることもある。消したのに登録されなかったときだけそれを伝える。
          return cleared && result.body["Medical_Uid"].blank? ? failed_after_delete(result) : result
        end

        # 40 剤を超える分を続けて送る。途中で落ちたら、どこまで登録されたかを伝える。
        rest.each_with_index do |chunk, index|
          appended = post(inpatient ? REGISTER : APPEND, chunk, **request)
          next if appended.ok?

          sent = MAX_CLASSES * (index + 1)
          return with_result(appended, code: appended.api_result.code,
                                       message: "#{sent + 1} 剤目以降の追記に失敗しました(#{sent} 剤までは登録済み)。" \
                                                "#{appended.api_result.message}")
        end

        verify_insurance(result, coverage_set_key)
      end

      # 消すものが無ければ nil。
      def cancel(patient_id:, perform_date:, department_code:, inpatient: false)
        delete_all(patient_id: patient_id, perform_date: perform_date, department_code: department_code,
                   inpatient: inpatient)
      end

      private

      attr_reader :gateway

      # 登録の前に同日・同じ診療科の中途終了データを消し切る。消したら最後の削除の結果、無ければ nil。
      # 日レセの画面で展開・再保存された分(Medical_Uid が無い)は API から消せないので、
      # その横に別の登録を並べないよう失敗を返す。
      def clear_day(patient_id:, perform_date:, department_code:, inpatient:)
        entry = find_entry(patient_id: patient_id, perform_date: perform_date, department_code: department_code,
                           inpatient: inpatient)
        return nil if entry.nil?
        return screen_saved if entry.uid.blank?

        delete_all(patient_id: patient_id, perform_date: perform_date, department_code: department_code,
                   inpatient: inpatient)
      end

      def screen_saved
        Gateway::Result.new(
          api_result: ApiResult.new(code: "screen_saved",
                                    message: "日レセの画面で開かれた同日の中途終了データがあるため送れません。" \
                                             "日レセの画面で確かめてください"),
          body: {}, request_xml: nil, response_body: nil
        )
      end

      # 同日・同じ診療科の中途終了データを、追記した分まで消し切る。最初から消せるものが無ければ nil。
      # 途中で止まったら、一部だけ消えたことを伝える(消した分は戻せない)。
      def delete_all(patient_id:, perform_date:, department_code:, inpatient:)
        last = nil
        MAX_DELETES.times do
          entry = find_entry(patient_id: patient_id, perform_date: perform_date, department_code: department_code,
                             inpatient: inpatient)
          return last if entry.nil?
          # 日レセの画面で展開・再保存された分は Medical_Uid が消え、API からは消せない。
          return last && partially_deleted(last, "日レセの画面で開かれた分が残っています") if entry.uid.blank?

          deleted = delete(entry.uid, patient_id: patient_id, perform_date: perform_date,
                                      department_code: department_code, inpatient: inpatient)
          unless deleted.ok?
            return last ? partially_deleted(deleted, deleted.api_result.message) : deleted
          end

          last = deleted
        end
        partially_deleted(last, "消す回数の上限に達しました")
      end

      def partially_deleted(result, reason)
        with_result(result, code: result.api_result.ok? ? "partially_deleted" : result.api_result.code,
                            message: "医事会計側のデータは一部だけ消えています。日レセの画面で確かめてください(#{reason})")
      end

      def delete(uid, patient_id:, perform_date:, department_code:, inpatient:)
        attributes = {
          "Request_Number" => CANCEL,
          "InOut" => inpatient ? INPATIENT : nil,
          "Patient_ID" => patient_id,
          "Perform_Date" => perform_date.to_s,
          "Medical_Uid" => uid,
          # 取消でも診療科を送らないと「診療科が未設定です」で弾かれる。
          "Diagnosis_Information" => { "Department_Code" => department_code }.compact_blank
        }.compact_blank

        gateway.post(PATH, "medicalreq", attributes, params: { "class" => CANCEL })
      end

      def post(request_number, classes, patient_id:, perform_date:, perform_time:, department_code:,
               physician_code:, coverage_set_key:, medical_fee_auto:, admitted_on:)
        insurance = { "Insurance_Combination_Number" => coverage_set_key } if coverage_set_key.present?

        attributes = {
          "Request_Number" => request_number,
          # 外来は空欄。
          "InOut" => admitted_on.present? ? INPATIENT : "",
          "Patient_ID" => patient_id,
          "Perform_Date" => perform_date.to_s,
          # 入院日。その入院のものでなければ日レセが 24 で弾く。
          "Admission_Date" => admitted_on.presence&.to_s,
          # 診療時刻。時間外・休日・深夜の判定は日レセがこれで行う(専用の項目は無い)。
          "Perform_Time" => perform_time.present? ? "#{perform_time}:00" : nil,
          "Diagnosis_Information" => {
            "Department_Code" => department_code,
            "Physician_Code" => physician_code,
            "HealthInsurance_Information" => insurance,
            "Medical_Information" => classes
          }.compact,
          # 初診・再診料はカルテがオーダーとして持っていないので、日レセに算定させる。
          "Medical_Fee_Auto" => medical_fee_auto ? "Yes" : "No"
        }.compact

        gateway.post(PATH, "medicalreq", attributes, params: { "class" => request_number })
      end

      # 保険組合せ番号が不正でも日レセはエラーにせず、ゼロ(未確定)で登録して W02 を返す。
      # 応答に載る番号を送った番号と突き合わせ、食い違っていたら失敗にする(登録は済んでいるが、
      # 保険が付かない中途データが残る状態を「成功」とは言わない)。
      def verify_insurance(result, coverage_set_key)
        return result unless result.ok? && coverage_set_key.present?

        registered = result.body.dig("Patient_Information", "HealthInsurance_Information",
                                     "Insurance_Combination_Number").to_s
        return result if registered.blank? || registered.to_i == coverage_set_key.to_i

        with_result(result, code: "insurance_mismatch",
                            message: "保険組合せが日レセ側で変わっています(送信 #{coverage_set_key}、登録 #{registered})。" \
                                     "保険を選び直して送り直してください")
      end

      # 削除は通ったが再登録が落ちた。医事側のデータが消えたことを利用者に伝えないと、
      # 「送信に失敗した」だけでは前のデータが残っていると思われる。
      def failed_after_delete(result)
        with_result(result, code: result.api_result.code,
                            message: "送り直しに失敗し、医事会計側のデータは消えています。もう一度送ってください" \
                                     "(#{result.api_result.message})")
      end

      def with_result(result, code:, message:)
        Gateway::Result.new(
          api_result: ApiResult.new(code: code, message: message, warnings: result.api_result.warnings),
          body: result.body, request_xml: result.request_xml, response_body: result.response_body
        )
      end
    end
  end
end
