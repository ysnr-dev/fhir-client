module Integrations
  module ReceiptComputer
    # 連携の中立な語彙。レセコンの電文の言葉(保険組合せ番号・Medical_Class など)は
    # アダプタの内側に閉じ、ここから外には出さない。
    module Records
      # レセコンが持つ患者基本情報。
      PatientRecord = Struct.new(
        :number, :family, :given, :family_kana, :given_kana,
        :birth_date, :gender, :postal_code, :address, :phone,
        keyword_init: true
      )

      # 1 つの保険または 1 つの公費。
      # kind は :insurance(医療保険)か :public(公費)。
      CoverageRecord = Struct.new(
        :external_key, :kind, :type_code, :type_name,
        :insurer_number, :insurer_name,
        :symbol, :number, :branch, :relationship, :recipient_number,
        :period_start, :period_end, :copay_percent,
        keyword_init: true
      )

      # 請求時に同時に適用する保険の組。レセコンが採番する不透明なキーを持つ。
      CoverageSet = Struct.new(:key, :label, :member_keys, :copay_percent, keyword_init: true)

      PatientSnapshot = Struct.new(:patient, :coverages, :coverage_sets, keyword_init: true)

      # 受付(来院)。レセコンで受付されたものをカルテへ取り込む。
      ReceptionEvent = Struct.new(
        :event_id, :action, :reception_key, :patient_number, :date, :time,
        :department_code, :physician_code, :coverage_set_key,
        keyword_init: true
      )

      # カルテ → レセコンへ送る 1 受診ぶんの会計。time は診療の開始時刻(HH:MM)。
      # admitted_on があれば入院中の 1 日ぶんで、その入院の入院日。
      BillingClaim = Struct.new(
        :patient_number, :date, :time, :department_code, :physician_code,
        :coverage_set_key, :items, :auto_basic_fee, :admitted_on,
        keyword_init: true
      )

      # 会計の 1 剤。category は :oral / :as_needed / :topical / :lab / :rad / :treatment など。
      #
      # - days は内服の投与日数、count は処置などの回数。どちらも無ければ 1 回。
      # - route / method / usage_type は注射の投与経路・手技・用法種別で、
      #   注射の剤区分を連携先が決めるときに使う。
      # - dispensing は処方の院内(:internal)/ 院外(:external)。無ければ施設の既定。
      # - performed_at は実施日時、source_ref は元になった記録("Procedure/xx" など)、
      #   order_ref はそのオーダー("ServiceRequest/xx")。
      BillingItem = Struct.new(
        :category, :name, :lines, :days, :count, :usage_code, :usage_name,
        :route, :method, :usage_type, :dispensing, :performed_at, :source_ref, :order_ref,
        keyword_init: true
      )

      # 剤に並ぶ 1 行。kind は :procedure(手技・加算)/ :medicine(薬剤)/ :material(材料)/
      # :comment(コメント)。section は手技の点数表の区分番号(章記号 + 3 桁、例 "K920")で、
      # 連携先が剤の区分を決める手がかりになる。generic は一般名処方の薬剤。
      BillingLine = Struct.new(:code, :name, :quantity, :unit, :kind, :section, :generic, keyword_init: true) do
        def kind = self[:kind] || :procedure
      end

      # 画面に見せる剤。連携先の区分(class_code / class_name)を添えた BillingItem で、
      # 実際に送る電文の剤の並びに合わせて分割・命名されている。
      PreviewItem = Struct.new(
        :category, :name, :class_code, :class_name, :count, :days, :usage_name, :performed_at, :lines,
        keyword_init: true
      )

      # 保険病名。main は主病名。
      Diagnosis = Struct.new(
        :name, :codes, :modifier_codes, :suspected, :start_date, :end_date, :outcome, :main,
        keyword_init: true
      )

      # レセコンに登録済みの病名 1 件。key はカルテの病名と同じ病名かを突き合わせるための
      # 不透明な値(アダプタの diagnosis_key と同じ形)。outcome は Diagnosis と同じ語に
      # :dead(死亡)を足したもの。source は書き戻すときにアダプタだけが使う元の値。
      RecordedDiagnosis = Struct.new(
        :key, :name, :start_date, :end_date, :outcome, :main, :department_code, :source,
        keyword_init: true
      )

      # レセコンで済んだ 1 件の会計(伝票)。金額は円の整数、points は点数。
      # charge = 請求額、paid = 入金額、unpaid = 未収額、self_pay = 自費分、copay_rate = 負担割合(%)。
      Settlement = Struct.new(
        :date, :department_code, :invoice_number, :issued_on,
        :charge, :paid, :unpaid, :self_pay, :copay_rate, :points,
        keyword_init: true
      )

      # その日のレセコン側にある受診ごとの状態(外来一覧に印を付けるためのもの)。
      # state は BillingStatus と同じ :sent / :opened / :settled。未送信の受診は並ばない。
      # 会計済みの受診に中途データが残っていると、同じ受診が :settled と :sent の 2 行で並ぶ。
      ReceptionState = Struct.new(:patient_number, :department_code, :state, keyword_init: true)

      # レセコン側での 1 受診の状態。
      # state は :none(未送信)/ :sent(カルテから送ってあり、送り直し・取消ができる)/
      # :opened(レセコン側で展開・編集されていて、カルテからは触れない)/ :settled(会計済み)。
      # message は :opened / :settled のときに画面へ出す理由。settlements は :settled のときの
      # 会計(伝票ごと)。registration_key はレセコンにある登録の不透明な識別子で、送ったときの
      # 控えと同じ登録かを確かめるのに使う(無ければ確かめられない)。
      BillingStatus = Struct.new(:state, :registration_key, :message, :settlements, keyword_init: true) do
        def sent? = state == :sent
        def locked? = %i[opened settled].include?(state)
      end

      # 病棟・病室。id はカルテの Location の id。
      Place = Struct.new(:id, :name, keyword_init: true)

      # 入院中のある時点の居場所。department_code はカルテの診療科コード。
      Stay = Struct.new(:ward, :room, :department_code, :department_name, keyword_init: true)

      # 移動(転科・転棟・転室)。date はその居場所に移った日。
      Move = Struct.new(:date, :stay, keyword_init: true)

      # 外出泊 1 回。start_on / end_on は日付(end_on は帰院前なら予定、無いこともある)。returned は帰院済みか。
      Leave = Struct.new(:start_on, :end_on, :returned, keyword_init: true)

      # カルテの入院 1 件の経過。status は :admitted / :discharged / :cancelled。
      # initial は入院した時点の居場所、moves は古い順、physician_ids は今の主治医、leaves は外出泊。
      AdmissionRecord = Struct.new(
        :encounter_id, :patient_fhir_id, :status, :admitted_on, :initial, :moves,
        :physician_ids, :discharged_on, :discharge_reason, :leaves,
        keyword_init: true
      ) do
        def initialize(*)
          super
          self.leaves ||= []
        end

        # その日の居場所。移動した日は移った先。
        def stay_on(date) = moves.select { |move| move.date <= date.to_s }.last&.stay || initial
      end

      # 入院中の 1 日の姿。away は 0 時から 24 時まで院外に居た日(外泊)。meals は朝・昼・夕の食事の区分
      # (:none 食止め / :general 一般食 / :special 特別食 / :liquid 流動食)で、食事オーダーの無い入院は nil。
      AdmissionDay = Struct.new(:away, :meals, keyword_init: true)

      # レセコンに渡す居場所。病棟・病室・診療科は連携先のコード。
      AdmissionPlace = Struct.new(:ward_code, :room_code, :department_code, keyword_init: true)

      # レセコンにある入院 1 件の今の姿。居場所は最後の移動の分。coverage_pending は保険が仮のまま。
      # coverage_set_key はレセコンが持つ請求セットの不透明なキー(移動を送るときにそのまま返す)。
      AdmissionSnapshot = Struct.new(
        :patient_number, :admitted_on, :discharged_on, :place, :physician_codes,
        :coverage_set_key, :coverage_pending,
        keyword_init: true
      )

      # 入院を揃えるために送る処理 1 つ。kind は :register / :correct / :move / :cancel_move /
      # :physicians / :discharge / :cancel_discharge / :cancel と、日ごとの姿の :leave / :meals。
      # :leave は date から to までを away(外泊か入院中か)にする。:meals の meals は
      # { 日付 => [朝, 昼, 夕] }(変えない食事は nil)。
      AdmissionStep = Struct.new(:kind, :date, :place, :label, :to, :away, :meals, keyword_init: true)

      # 連携 1 回の結果。outcome は :succeeded / :warning / :failed。registration_key は会計の登録が
      # できたときのレセコン側の識別子(BillingStatus#registration_key と同じもの)。
      Result = Struct.new(:outcome, :code, :message, :warnings, :skipped, :registration_key, keyword_init: true) do
        def initialize(*)
          super
          self.warnings ||= []
          self.skipped ||= []
        end

        def failed? = outcome == :failed
      end
    end
  end
end
