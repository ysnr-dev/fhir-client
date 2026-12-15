module Integrations
  module Orca
    # 日レセ(WebORCA)用のレセコンアダプタ。
    #
    # 日レセの語彙(保険組合せ番号・Medical_Class・Api_Result・電文の項目名)は
    # このクラスとその下で完結させ、外へは中立の値オブジェクトだけを返す。
    class Adapter
      include ReceiptComputer::Records

      SYSTEM_TYPE = "orca".freeze

      # 対応表に持つ種別。診療科は SS-MIX2 統一診療科コードの 01〜39 がレセ電算
      # 「別表10」と同値なので、対応が無ければそのまま使う。医師は日レセの
      # ドクターコード(5桁)に当たる識別子がカルテに無いので対応付けが要る。
      CODE_KINDS = [
        { key: "department", label: "診療科", local: "ssmix2_department", fallback: :identity },
        { key: "physician", label: "医師", local: "practitioner", fallback: nil },
        # 入院情報の送信で使う。病室は対応が無ければ名称をそのまま病室番号にする(「301号室」→ 301)。
        # 退院事由(システム管理 5013)は日レセから引けないので手で入れる。対応が無ければ付けずに送る。
        { key: "ward", label: "病棟", local: "ward", fallback: nil },
        { key: "room", label: "病室", local: "room", fallback: :name },
        { key: "discharge_reason", label: "退院の理由", local: "discharge_disposition", fallback: nil, input: :text }
      ].freeze

      # 仮の保険で入院登録したときに日レセが付ける保険組合せ番号。
      PROVISIONAL_COVERAGE = "0999".freeze

      OPTION_FIELDS = [
        { key: "api_prefix", label: "API パス接頭辞", default: "/api" }
      ].freeze

      class << self
        def system_type = SYSTEM_TYPE
        def code_kinds = CODE_KINDS
        def option_fields = OPTION_FIELDS
      end

      def initialize(config)
        @config = config
        @gateway = Gateway.new(config)
      end

      def system_type = SYSTEM_TYPE
      def code_kinds = CODE_KINDS

      def test_connection
        info = system_api.institution
        { ok: true, facility_name: info[:name], facility_number: info[:institution_number] }
      rescue Gateway::NotConfigured => e
        raise ReceiptComputer::NotConfigured, e.message
      rescue Gateway::InvalidResponse => e
        { ok: false, message: e.message }
      end

      def code_candidates(kind)
        case kind.to_s
        when "department"
          system_api.departments.map { |d| { code: d.code, label: d.name } }
        when "physician"
          system_api.physicians.map { |p| { code: p.code, label: p.name } }
        when "ward"
          admission_api.wards(date: FacilityClock.today).map { |w| { code: w[:number], label: w[:name] } }
        when "room"
          admission_api.wards(date: FacilityClock.today)
                       .flat_map { |w| w[:rooms].map { |room| { code: room, label: w[:name] } } }.uniq { |c| c[:code] }
        else
          []
        end
      end

      def fetch_patient(patient_number)
        translate { patient_api.fetch(patient_number) }
      end

      # 氏名・生年月日(・性別)が同じ患者。登録の前の重複確認に使う。
      def find_patients(record)
        translate { patient_api.search(record) }
      end

      # 患者を登録し、レセコンが採番した番号の入った PatientRecord を返す。
      def register_patient(record)
        translate { patient_api.register(record) }
      end

      # 会計済み → 日レセ側で展開・編集済み → カルテから送ってある → 未送信 の順に見る。
      # 会計が済んだ後や医事課が画面で触った後に送り直すと、失敗するか確定した会計と
      # 食い違う中途データを作るので、その状態を画面に伝えて送信を止める。
      #
      # 入院(inpatient)の診療行為は受付を通らないので、会計済みは見ない(入院の会計は退院時・定期請求で、
      # 日ごとには締まらない)。中途終了データも入院の分だけを見る。
      def billing_status(patient_number:, date:, department_code:, inpatient: false)
        translate do
          entry = medical_api.find_entry(patient_id: patient_number, perform_date: date,
                                         department_code: department_code, inpatient: inpatient)
          if !inpatient && accept_api.settled?(patient_id: patient_number, date: date, department_code: department_code)
            return BillingStatus.new(state: :settled, registration_key: entry&.uid,
                                     message: "医事会計で会計済みです。変更は医事会計側で行ってください",
                                     settlements: income_api.settlements(patient_id: patient_number, date: date))
          end

          if entry.nil?
            BillingStatus.new(state: :none)
          elsif entry.controllable?
            BillingStatus.new(state: :sent, registration_key: entry.uid)
          else
            BillingStatus.new(state: :opened, registration_key: entry.uid,
                              message: "医事会計側で展開・編集された診療データがあり、カルテからは送り直し・取消ができません")
          end
        end
      end

      # 画面に見せる剤。日レセの剤(診療種別区分ごと)に分けた並びを、区分名つきで返す。
      def describe_billing(items)
        groups, dropped = MedicalMessage.split(items)
        described = groups.map do |group|
          PreviewItem.new(
            category: group.item.category, name: group.item.name,
            class_code: group.medical_class, class_name: MedicalMessage.class_name(group.medical_class),
            count: group.item.count, days: group.item.days, usage_name: group.item.usage_name,
            performed_at: group.item.performed_at, lines: group.lines
          )
        end
        [described, dropped]
      end

      # その日の受診ごとの状態。会計済みは受付一覧、送信済み・展開済みは中途終了データ一覧から
      # それぞれ日付だけで 1 回ずつ引く(患者ごとに訊くと一覧の行数だけ往復する)。
      # 患者番号は日レセの形(ゼロ埋め)のまま返し、読み替えは呼び側。
      def reception_states(date:)
        translate do
          settled = accept_api.settled_receptions(date: date).map do |row|
            ReceptionState.new(patient_number: row["Patient_ID"].to_s,
                               department_code: row["Department_Code"].presence, state: :settled)
          end
          sent = medical_api.entries(perform_date: date).map do |entry|
            ReceptionState.new(patient_number: entry.patient_id, department_code: entry.department_code.presence,
                               state: entry.controllable? ? :sent : :opened)
          end
          settled + sent
        end
      end

      def send_billing(claim)
        classes, dropped = MedicalMessage.build(claim.items)
        if classes.empty?
          return Result.new(outcome: :failed, code: "no_items",
                            message: "医事会計へ送れる診療行為がありません",
                            skipped: dropped)
        end

        result = translate do
          medical_api.register(classes,
                               patient_id: claim.patient_number,
                               perform_date: claim.date,
                               perform_time: claim.time,
                               department_code: claim.department_code,
                               physician_code: claim.physician_code,
                               coverage_set_key: claim.coverage_set_key,
                               medical_fee_auto: claim.auto_basic_fee != false,
                               admitted_on: claim.admitted_on)
        end

        sent = to_result(result, skipped: dropped)
        # 最初の登録(class=01)の Medical_Uid。続けて送った分があっても、中途終了データ一覧には
        # この値で並び続ける(実機で確認)。
        sent.registration_key = result.body["Medical_Uid"].presence unless sent.failed?
        sent
      end

      def cancel_billing(patient_number:, date:, department_code:, inpatient: false)
        result = translate do
          medical_api.cancel(patient_id: patient_number, perform_date: date,
                             department_code: department_code, inpatient: inpatient)
        end
        if result.nil?
          return Result.new(outcome: :failed, code: "not_found",
                            message: "医事会計に送った診療行為が見つかりません")
        end

        to_result(result)
      end

      def send_diagnoses(patient_number:, date:, department_code:, coverage_set_key:, diagnoses:)
        children, skipped = DiseaseMessage.build(diagnoses, coverage_set_key)
        # 送れる病名が 1 件も無ければ日レセを叩かない(空配列を送るとエラーになる)。
        return nil if children.empty?

        result = translate do
          disease_api.register(children, patient_id: patient_number, perform_date: date,
                                         department_code: department_code)
        end

        # E40 は「廃止・移行先のある病名が混ざっている」。登録はされるので警告扱い。
        outcome = result.api_result.code == DiseaseApi::WARNING_RESULT ? :warning : nil
        to_result(result, skipped: skipped, outcome: outcome)
      end

      # 日レセに登録済みの病名。overflow は 200 件を超えて欠けていること。
      def recorded_diagnoses(patient_number:)
        rows, overflow = translate { disease_api.list(patient_id: patient_number) }
        records = rows.map do |row|
          RecordedDiagnosis.new(
            key: DiseaseMessage.key(DiseaseMessage.recorded_codes(row), row["Disease_StartDate"].presence),
            name: row["Disease_Name"].presence,
            start_date: row["Disease_StartDate"].presence,
            end_date: row["Disease_EndDate"].presence,
            outcome: DiseaseMessage.outcome_of(row["Disease_OutCome"]),
            main: row["Disease_Category"].to_s == DiseaseMessage::MAIN,
            department_code: row["Department_Code"].presence,
            source: row
          )
        end
        [records, overflow]
      end

      # カルテの病名を recorded_diagnoses の key と同じ形にしたもの。コードが無ければ nil。
      def diagnosis_key(diagnosis)
        DiseaseMessage.key(DiseaseMessage.single_codes(diagnosis), diagnosis.start_date) if diagnosis.codes.any?
      end

      # 病名だけを書く。updates は [カルテの病名, 登録済みの同じ病名 or nil] の組、deletions は
      # 削除する登録済みの病名。登録済みの病名を直すときは、その病名の診療科・保険組合せのまま
      # 送る(選んだ保険で上書きしない)。新しい病名は診療科を付けない(日レセの既定に任せる)。
      # 診療科は電文 1 本に 1 つなので、診療科ごと・50 件ごとに分けて送る。
      def write_diagnoses(patient_number:, date:, coverage_set_key:, updates:, deletions:)
        entries = updates.map do |diagnosis, recorded|
          source = recorded&.source || {}
          coverage = recorded ? source["Insurance_Combination_Number"].presence : coverage_set_key
          [source["Department_Code"].presence, DiseaseMessage.child(diagnosis, coverage)]
        end
        entries += deletions.map { |record| [record.source["Department_Code"].presence, DiseaseMessage.deletion(record.source)] }
        return nil if entries.empty?

        results = entries.group_by(&:first).flat_map do |department, rows|
          rows.map(&:last).each_slice(DiseaseApi::MAX_DISEASES).map do |children|
            result = translate do
              disease_api.register(children, patient_id: patient_number, perform_date: date,
                                             department_code: department)
            end
            outcome = result.api_result.code == DiseaseApi::WARNING_RESULT ? :warning : nil
            to_result(result, outcome: outcome)
          end
        end
        merge_results(results)
      end

      # レセコンにある入院 1 件(患者番号 + 入院日で指す)。無ければ nil。
      def admission(patient_number:, admitted_on:)
        row = translate { admission_api.stay(patient_id: patient_number, admitted_on: admitted_on) }
        return nil if row.nil?

        admission_snapshot(
          patient_number: patient_number, admitted_on: row["Admission_Date"], discharged_on: row["Discharge_Date"],
          ward: row.dig("Ward_Number", "Data"), room: row.dig("Room_Number", "Data"),
          department: row.dig("Department_Code", "Data"),
          physicians: Array.wrap(row["Doctor"]).filter_map { |d| d.is_a?(Hash) ? d["Data"].presence : nil },
          coverage: row.dig("HealthInsurance_Information", "Insurance_Combination_Number")
        )
      end

      # その日に在院していた入院。担当医は返らない(検索の応答に無い)。患者番号は日レセの形(ゼロ埋め)のまま。
      def admissions(date:) = admissions_between(from: date, to: date)

      # 期間のどこかで在院していた入院。返る形は admissions と同じ。
      def admissions_between(from:, to:)
        translate { admission_api.stays_between(from, to) }.map do |row|
          admission_snapshot(
            patient_number: row["Patient_ID"], admitted_on: row["Admission_Date"], discharged_on: row["Discharge_Date"],
            ward: row["Ward_Number"], room: row["Room_Number"], department: row["Department_Code"], physicians: [],
            coverage: row.dig("HealthInsurance_Information", "Insurance_Combination_Number")
          )
        end
      end

      def register_admission(patient_number:, admitted_on:, place:, physician_codes:, coverage_set_key:)
        modify_admission(AdmissionMessage.register(patient_id: patient_number, admitted_on: admitted_on, place: place,
                                                   physician_codes: physician_codes, coverage_set_key: coverage_set_key))
      end

      # 移動の前の内容の直し。
      def correct_admission(patient_number:, admitted_on:, place:, physician_codes:)
        modify_admission(AdmissionMessage.correct(patient_id: patient_number, admitted_on: admitted_on, place: place,
                                                  physician_codes: physician_codes))
      end

      def change_admission_physicians(patient_number:, admitted_on:, physician_codes:)
        modify_admission(AdmissionMessage.physicians(patient_id: patient_number, admitted_on: admitted_on,
                                                     physician_codes: physician_codes))
      end

      # coverage_set_key は照会で得た今の値をそのまま返す(カルテから保険は変えない)。
      def move_admission(patient_number:, admitted_on:, date:, place:, physician_codes:, coverage_set_key:)
        modify_admission(AdmissionMessage.move(patient_id: patient_number, admitted_on: admitted_on, date: date,
                                               place: place, physician_codes: physician_codes,
                                               coverage_set_key: coverage_set_key))
      end

      # 最後の移動 1 件を取り消す。
      def cancel_admission_move(patient_number:, admitted_on:)
        modify_admission(AdmissionMessage.simple(AdmissionMessage::CANCEL_MOVE, patient_id: patient_number,
                                                                                admitted_on: admitted_on))
      end

      def discharge(patient_number:, admitted_on:, date:, reason_code:)
        modify_admission(AdmissionMessage.discharge(patient_id: patient_number, admitted_on: admitted_on, date: date,
                                                    reason_code: reason_code))
      end

      def cancel_discharge(patient_number:, admitted_on:)
        modify_admission(AdmissionMessage.simple(AdmissionMessage::CANCEL_DISCHARGE, patient_id: patient_number,
                                                                                     admitted_on: admitted_on))
      end

      def cancel_admission(patient_number:, admitted_on:)
        modify_admission(AdmissionMessage.simple(AdmissionMessage::CANCEL, patient_id: patient_number,
                                                                           admitted_on: admitted_on))
      end

      # 今月の 3 か月先までの入院会計を作る(作ってあれば何もしない)。
      def extend_admission_calendar(patient_number:, admitted_on:)
        account_admission([AdmissionAccountMessage.create(patient_id: patient_number, admitted_on: admitted_on)])
      end

      # from から to までの日を外泊(away)か入院中にする。
      def set_admission_leave(patient_number:, admitted_on:, from:, to:, away:)
        account_admission(AdmissionAccountMessage.leave(patient_id: patient_number, admitted_on: admitted_on,
                                                        from: from, to: to, away: away))
      end

      # meals は { 日付 => [朝, 昼, 夕] }。区分は :none / :general / :special / :liquid で、nil の食事は変えない。
      def set_admission_meals(patient_number:, admitted_on:, meals:)
        account_admission(AdmissionAccountMessage.meals(patient_id: patient_number, admitted_on: admitted_on, meals: meals))
      end

      private

      attr_reader :config, :gateway

      def modify_admission(attributes)
        admission_result(translate { admission_api.modify(attributes) })
      end

      # 電文を順に送り、失敗したところで止める。
      def account_admission(messages)
        result = nil
        messages.each do |attributes|
          result = admission_result(translate { admission_api.account(attributes) })
          break if result.failed?
        end
        result
      end

      def admission_result(result)
        api_result = result.api_result
        Result.new(outcome: api_result.ok? ? :succeeded : :failed, code: api_result.code, message: api_result.message)
      end

      def admission_snapshot(patient_number:, admitted_on:, discharged_on:, ward:, room:, department:, physicians:, coverage:)
        AdmissionSnapshot.new(
          patient_number: patient_number.to_s, admitted_on: admitted_on.to_s,
          discharged_on: discharged_on.presence == AdmissionApi::OPEN_END ? nil : discharged_on.presence,
          place: AdmissionPlace.new(ward_code: ward.to_s, room_code: room.to_s, department_code: department.to_s),
          physician_codes: physicians, coverage_set_key: coverage.presence,
          coverage_pending: coverage.to_s == PROVISIONAL_COVERAGE
        )
      end

      # 何本かに分けて送った結果を 1 つにまとめる。1 本でも失敗なら失敗、警告があれば警告。
      def merge_results(results)
        return results.first if results.one?

        failed = results.find(&:failed?)
        outcome = if failed then :failed
                  elsif results.any? { |r| r.outcome == :warning } then :warning
                  else :succeeded
                  end
        first = failed || results.first
        Result.new(outcome: outcome, code: first.code, message: first.message,
                   warnings: results.flat_map(&:warnings), skipped: results.flat_map(&:skipped))
      end

      def system_api = @system_api ||= SystemApi.new(gateway)
      def patient_api = @patient_api ||= PatientApi.new(gateway)
      def medical_api = @medical_api ||= MedicalApi.new(gateway)
      def disease_api = @disease_api ||= DiseaseApi.new(gateway)
      def accept_api = @accept_api ||= AcceptApi.new(gateway)
      def income_api = @income_api ||= IncomeApi.new(gateway)
      def admission_api = @admission_api ||= AdmissionApi.new(gateway)

      # 日レセ側の例外を、連携先に依らない意味の例外へ読み替える。
      def translate
        yield
      rescue Gateway::NotConfigured => e
        raise ReceiptComputer::NotConfigured, e.message
      rescue Gateway::InvalidResponse => e
        raise ReceiptComputer::Rejected, e.message
      rescue Faraday::ConnectionFailed, Faraday::TimeoutError => e
        raise ReceiptComputer::Unreachable, "医事会計システムに接続できません: #{e.message}"
      end

      # Api_Result は成功でも部分的に落ちていることがあるので、
      # 送れなかった項目があれば警告に落として「そのまま成功」とは言わない。
      # 日レセが黙って落とした明細(M01 など)は、カルテ側で送れなかった項目と同じ器に入れる。
      def to_result(result, skipped: [], outcome: nil)
        api_result = result.api_result
        dropped = api_result.dropped_line_warnings.map do |w|
          { kind: "医事会計", name: w["target_name"] || w["target_code"] || "明細 #{w['position']}",
            reason: "#{w['message']}(日レセに取り込まれませんでした)" }
        end
        warnings = api_result.warnings - api_result.dropped_line_warnings
        all_skipped = skipped + dropped

        decided = outcome || begin
          if !api_result.ok? then :failed
          elsif all_skipped.any? || warnings.any? then :warning
          else :succeeded
          end
        end

        Result.new(
          outcome: decided,
          code: api_result.code,
          message: failure_message(api_result),
          warnings: warnings,
          skipped: all_skipped
        )
      end

      # 実質エラーの警告は Api_Result のメッセージ(処理終了)より警告の文言を前に出す。
      # 失敗のときは層ごとの結果(E31「同名の病名が存在します」など)を添える。Api_Result の
      # メッセージだけでは「登録出来ない病名が存在します」で、どの病名が何故かが分からない。
      def failure_message(api_result)
        fatal = api_result.fatal_warnings.first
        return "#{fatal['message']}(#{fatal['code']})。#{api_result.message}" if fatal

        return api_result.message if api_result.ok?

        detail = api_result.warnings.find { |w| w["message"].present? }
        return api_result.message if detail.nil?

        target = detail["target_name"] || detail["target_code"]
        "#{api_result.message} #{target ? "#{target}: " : ''}#{detail['message']}"
      end
    end
  end
end
