# 「自院」がどの Organization かと、施設ごとの業務設定を持つ単一行モデル。
#
# 本アプリはマルチテナントではなく、スタッフ・診療科・診察室は自院のものしか
# 登録しない。一方で診療情報提供書の送付先候補として他院の医療機関・医師も
# Organization / Practitioner として登録するため、「どれが自院か」を宣言する
# 場所が要る。ここがその唯一の宣言で、backend(処方箋 PDF の医療機関欄)と
# frontend(各マスタの所属既定値・帳票の自院欄)が同じ値を参照する。
#
# 接続設定(FhirConnectionSettings)とは分けている。あちらは「どのサーバーに
# 繋ぐか」というインフラ設定で秘密情報を持ち管理者しか読めないが、こちらは
# 業務設定でログイン済みユーザー全員が読む。
#
# ## 設定項目の持ち方
#
# 自院の Organization 以外の設定は、すべて settings(jsonb)1 列にまとめて入れる。
# backend はこれらを検索にも集計にも使わず(読むのは frontend と、会計送信のコード引き当て
# だけ)、列に分けても索引も WHERE も使わないため。**項目を足すときに書くのは下の SETTINGS だけ**で、
# 検証・既定値の穴埋め・読み書きのメソッド・管理 API の受け取りと応答は
# JsonShape が項目表から回す(migration も要らない)。
#
# どの設定も「登録時の初期値」か「表示時の判定」のどちらかで、**登録済みの
# リソースは動かさない**(オーダーや Task には値が焼き付いている)。
class FacilitySettings < ApplicationRecord
  # 単一行の強制: ガード列は常に 0。一意インデックス(migration)と合わせて 2 行目を弾く。
  attribute :singleton_guard, :integer, default: 0
  validates :singleton_guard, inclusion: { in: [0] }, uniqueness: true

  # MEDIS の管理番号は 8 桁の数字。
  MANAGE_NO_PATTERN = /\A\d{8}\z/

  MANAGE_NO = { pattern: MANAGE_NO_PATTERN, label: "管理番号" }.freeze
  MINUTES = { integer: { min: 0, unit: "分" } }.freeze
  DAYS = { integer: { min: 0, unit: "日数" } }.freeze

  # 看護指示の既定時刻。"daily" は「1日N回」の N ごとの時刻、"interval_start" は
  # 「N時間毎」の起点。指示を登録するときの初期値に使うだけで、登録済みの指示には
  # 時刻が焼き付いている(ここを変えても過去の指示は動かない)。
  DEFAULT_NURSING_SCHEDULE = {
    "daily" => {
      "1" => ["10:00"],
      "2" => ["10:00", "18:00"],
      "3" => ["09:00", "14:00", "20:00"],
      "4" => ["06:00", "10:00", "14:00", "18:00"]
    },
    "interval_start" => "06:00"
  }.freeze

  # 食事の提供時刻。退院・外出泊の日時から「その時刻までに出た最後の食事」「その時刻以降の
  # 最初の食事」を決めるのに使う。食事オーダーの occurrenceDateTime に焼く 08/12/18 は
  # SS-MIX2 のコードで、ここの時刻とは別物(この設定を変えてもオーダーの時刻は動かない)。
  DEFAULT_MEAL_SCHEDULE = {
    "breakfast" => "08:00",
    "lunch" => "12:00",
    "dinner" => "18:00"
  }.freeze

  # 経過表でバイタルを異常値として強調するしきい値。キーは LOINC コード、値は下限(low)と
  # 上限(high)で、下限以下を L・上限以上を H とする。どちらかを省けばその側は判定しない。
  # 判定は表示時に行う(Observation.interpretation には書かない)ので、ここを変えれば
  # 過去の測定にもそのまま効く。
  DEFAULT_VITAL_THRESHOLDS = {
    "8480-6" => { "low" => 90, "high" => 180 }, # 収縮期血圧
    "8462-4" => { "high" => 110 },              # 拡張期血圧
    "8310-5" => { "high" => 37.5 },             # 体温
    "8867-4" => { "low" => 50, "high" => 100 }, # 脈拍
    "2708-6" => { "low" => 90 },                # SpO2
    "9279-1" => { "low" => 10, "high" => 25 },  # 呼吸数
    "41653-7" => { "low" => 70, "high" => 300 } # 血糖(簡易血糖測定)
  }.freeze

  # 内服の与薬の予定時刻。処方は「1 日 3 回・食後」までしか持たないので、食事の時刻
  # (meal_schedule)からのずらしと、就寝前・起床時の時刻を持つ。経過表の内服欄が
  # 用法コードを展開して予定の印を置くのに使う(表示時に計算するので、ここを変えれば
  # 過去の処方の予定にも効く)。
  DEFAULT_MEDICATION_SCHEDULE = {
    "before_meal_minutes" => 30,
    "after_meal_minutes" => 30,
    "bedtime" => "21:00",
    "wake_time" => "06:00"
  }.freeze

  # 経過表の水分出納(In/Out)に数える看護観察の項目(MEDIS の管理番号)。
  # 何を数えるかは施設の運用で違うので既定は空にし、施設設定で選ばせる
  # (尿量だけで 29 件、ドレーン排液は 200 件超あり、汎用の既定値は作れない)。
  # 空のままだと経過表に欄が出ないので、代表的な項目は db:seed で入れる
  # (db/seed_data/water_balance_items.csv。選んである施設は上書きしない)。
  DEFAULT_WATER_BALANCE = { "in" => [], "out" => [] }.freeze
  WATER_BALANCE_KEYS = DEFAULT_WATER_BALANCE.keys.freeze

  # 文書作成の督促。退院時サマリーは退院日からこの日数を期限にして、退院の時点で
  # 主治医あての通知 Task を作る(期限は Task に焼き付くので、ここを変えても
  # 作成済みの通知は動かない)。指導・管理料の要件の文書は、算定日からの日数を期限にして
  # 登録の時点で指示医師あての通知を作る。
  DEFAULT_DOCUMENT_REMINDER = {
    "discharge_summary_days" => 14,
    "management_fee_days" => 7
  }.freeze

  # 処方区分の初期値。処方フォームを開いたときと、入外区分を選び直したときの値に使う。
  # 既定は空(「選択してください」のまま開く)。
  DEFAULT_PRESCRIPTION_CATEGORY = {
    "inpatient" => "",
    "outpatient" => ""
  }.freeze

  # 処方の用量の入力区分(1 回量 single / 1 日量 daily)の初期値。新規の処方フォームが開く区分で、
  # 登録済みの処方は入力したときの区分で開く。
  DEFAULT_PRESCRIPTION_DOSE = { "basis" => "daily" }.freeze

  # 処方箋の印刷。external_qr は院外処方箋(様式第2号)に JAHIS 院外処方箋2次元シンボル記録条件規約の
  # QR コードを添えるか(A4 横のレイアウトに切り替わる。docs/prescription-report-design.md §7)。
  DEFAULT_PRESCRIPTION_PRINT = { "external_qr" => false }.freeze

  # 処方のチェック。days_limits は処方区分ごとの投与日数の上限(0 は上限なし)。
  # check_adoption は、院内で調剤するオーダーに院内採用薬(薬剤付加情報)でない薬を使ったときに警告するか。
  DEFAULT_PRESCRIPTION_CHECK = {
    "days_limits" => %w[regular continuous temporary discharge emergency external internal].index_with(0),
    "check_adoption" => false
  }.freeze

  # 入外区分ごとに選べる処方区分のコード。表示名は画面側(frontend の CATEGORY_OPTIONS)が
  # 持ち、こちらは初期値として妥当なコードかを見るためだけに並べる。
  PRESCRIPTION_CATEGORY_CODES = {
    "inpatient" => %w[regular continuous temporary discharge emergency],
    "outpatient" => %w[external internal]
  }.freeze

  # 他科依頼の依頼目的テンプレートの既定(依頼先の診療科ごと)。キーは診療科の
  # Organization.id、値はテンプレート(Questionnaire)の canonical。依頼先を選んだときに
  # テンプレート選択の初期値に使う。診療科は上流のリソースなので、キーは環境ごとに違う。
  DEFAULT_CONSULT_DEFAULT_TEMPLATES = {}.freeze
  CANONICAL = { pattern: %r{\Ahttps?://\S+\z}, label: "テンプレートの canonical" }.freeze

  # 放射線治療の治療中の診察(週次レビュー)。最後の診察から interval_days を超えたコースを
  # 部門一覧で強調し、template を決めておくと記入欄が選択済みで開く。
  #
  # 既定の 7 日は診療報酬の外来放射線照射診療料(B001-2-8)に合わせてある —— 同点数は
  # 「7 日間に 1 回に限り算定」し、算定日に放射線治療医が診察することを要件にしている。
  # ただしこれは**外来の患者**の算定要件で、入院患者や施設ごとの運用まで縛るものでは
  # ないので設定で変えられるようにしている。
  # 空も受ける canonical(既定テンプレート未設定)。
  CANONICAL_OR_BLANK = {
    pattern: %r{\A(https?://\S+)?\z}, label: "テンプレートの canonical(空可)"
  }.freeze

  DEFAULT_RADIOTHERAPY_REVIEW = {
    "interval_days" => 7,
    "template" => ""
  }.freeze

  # 看護プロファイルの区画(docs/nursing-profile-design.md)。並べた順がタブと右ペインの区画の順で、
  # 値はテンプレート(Questionnaire)の url。版を持たせないのは、テンプレートの版を上げても区画の
  # 設定を直さずに済ませるため(新しく書く回答は有効な版を使い、書いた回答は書いた版で読む)。
  DEFAULT_NURSING_PROFILE = { "templates" => [] }.freeze
  # Web 問診(docs/web-intake-design.md)。questionnaires は既定の質問票(canonical)、by_department は
  # 診療科(SS-MIX2 のコード)ごとの質問票、expires_hours は予約の無いリンクの有効時間。
  DEFAULT_INTAKE = { "questionnaires" => [], "by_department" => {}, "expires_hours" => 24 }.freeze

  # 経過表一括入力(病棟の複数患者にまとめて入れる画面)に出す列。並べた順が列の順。
  # 列の中身(LOINC・MEDIS のコード、単位)は frontend が持ち、ここはどれを出すかだけを決める。
  BULK_VITAL_ITEMS = %w[blood_pressure temperature pulse spo2 oxygen_flow respiration jcs weight meal].freeze
  DEFAULT_BULK_VITAL_ENTRY = { "items" => %w[blood_pressure temperature pulse spo2 respiration weight meal] }.freeze
  # 早期警告スコア(NEWS2)。enabled で算出と通知を始める。notify_band は主治医に通知する区分の下限、
  # show_qsofa は入力フォームに qSOFA を併記するか(docs/early-warning-design.md)。
  EARLY_WARNING_NOTIFY_BANDS = %w[low-medium medium high].freeze
  DEFAULT_EARLY_WARNING = { "enabled" => false, "notify_band" => "medium", "show_qsofa" => true }.freeze
  # 輸血オーダー。不規則抗体スクリーニングの有効日数(投与予定日を含む)。輸血療法の実施に関する
  # 指針は 3 日以内の検体を求める。
  # verification_enabled は実施入力の前に患者とバッグの照合(リストバンド・製剤ラベル)を出すか。
  # autologous_hb_min は自己血の採血前の Hb の下限(g/dL。指針の採血基準は 11 g/dL 以上)。
  DEFAULT_TRANSFUSION = { "antibody_screen_valid_days" => 3, "verification_enabled" => false, "autologous_hb_min" => 11 }.freeze
  # 警告(判断支援)の種別ごとの重さの調整(docs/advisory-design.md §3.4)。種別 → default(実装の既定)/
  # info(表示のみに下げる)/ off(出さない)。上げることはできない。種別の一覧は frontend(ADVISORY_KINDS)が持つ。
  ADVISORY_SEVERITY_OVERRIDES = %w[default info off].freeze
  ADVISORY_KIND_PATTERN = /\A[a-z][a-z-]*\z/
  DEFAULT_ADVISORY_SEVERITY = {}.freeze
  # 処方監査(docs/rx-verification-design.md §2.4)。block_dispense_before_verified で、監査済になるまで
  # 処方一覧の「調剤登録」・注射一覧の「払出登録」を出さない。
  DEFAULT_RX_VERIFICATION = { "block_dispense_before_verified" => false }.freeze
  # 注射の3点認証(docs/injection-order-design.md §6.5)。enabled で、注射の実施入力の前に患者番号と注射ラベルの
  # RP バーコードを読む照合を出す。RP バーコード付きの注射ラベルを刷る運用が前提なので既定は出さない。
  DEFAULT_INJECTION_VERIFICATION = { "enabled" => false }.freeze
  # 注射のダブルチェック(docs/injection-order-design.md §6.7)。対象の薬を施用する実施入力では確認者を必須にする。
  # high_risk はハイリスク薬(frontend の HIGH_RISK_CODE_PREFIXES)すべて、medicines は薬剤チェックの規則と同じ
  # 書き方(成分・YJ コードの先頭 4〜7 桁・ATC 分類・薬剤群)で足す薬。どちらも無ければ求めない。
  DEFAULT_INJECTION_DOUBLE_CHECK = { "high_risk" => false, "medicines" => [] }.freeze
  DRUG_RULE_CODE = { pattern: Master::DrugRuleCode::FORMAT, label: "薬のコード" }.freeze
  # カルテのカードの同じ日の中での並び。mode は time(日時の順)か kind(種別の順。同じ種別の中は日時の順)、
  # kinds は種別のコードを並べた順。種別の一覧と表示名は frontend(KARTE_KIND_LABELS)が持ち、ここに無い種別は
  # 既定の順で後ろに付く(種別を足しても backend は触らない)。表示時の並べ替えだけなので、過去の日にも効く。
  KARTE_CARD_ORDER_MODES = %w[time kind].freeze
  KARTE_CARD_KIND = { pattern: /\A[a-z][a-z-]*\z/, label: "種別のコード" }.freeze
  DEFAULT_KARTE_CARD_ORDER = { "mode" => "time", "kinds" => [] }.freeze
  # DPC の医療機関別係数(基礎係数・機能評価係数Ⅰ・Ⅱ・救急補正係数などを合わせた値)。年度の途中でも
  # 変わるので { 適用開始日(YYYY-MM-DD) => 係数 } で持ち、診断群分類の推定包括額
  # (点数 × 係数 × 10 円)に使う。
  DEFAULT_DPC_COEFFICIENTS = {}.freeze
  DPC_COEFFICIENT = { pattern: /\A\d\.\d{1,4}\z/, label: "係数(1.2345 の形)" }.freeze
  DATE_KEY_PATTERN = /\A\d{4}-\d{2}-\d{2}\z/

  QUESTIONNAIRE_URL = { pattern: %r{\Ahttps?://[^\s|]+\z}, label: "テンプレートの url" }.freeze
  QUESTIONNAIRE_URL_OR_BLANK = { pattern: %r{\A(https?://[^\s|]+)?\z}, label: "テンプレートの url(空可)" }.freeze

  # 入退院文書の作成状況(docs/bed-management-design.md §4)。入院診療計画書は入院日から
  # admission_plan_days 日以内、看護サマリー(退院)は退院日から nursing_summary_days 日以内を期限にして、
  # 一覧で未作成・期限超過を出す。入院診療計画書はテンプレートの url(版を問わない)で数え、空なら対象にしない
  # (施設がどのテンプレートを入院診療計画書に使うかは決め打てないので、既定は空)。
  # 退院時サマリーの期限は document_reminder の日数を使う(督促の通知と同じ値)。表示時の判定だけなので、
  # ここを変えれば過去の入院の判定にも効く。
  # 重症度、医療・看護必要度(docs/nursing-acuity-design.md)。form は評価票の版(frontend の
  # NURSING_ACUITY_FORMS のコード)、ratio1 / ratio2 は一般病棟用の該当患者の基準で、項目の組の OR。
  # 1 つの組は "A3"(A 得点 3 点以上)、"A2+B3"(A 2 点以上かつ B 3 点以上)、"#A2"(項目 A2 に該当)の形。
  # ratio2 を空にすると割合2を出さない。既定は令和8年度改定(割合1 = A3点以上又はC1点以上、割合2 = A2点以上又はC1点以上)。
  # units は届出単位(病棟か病室の Location id → 届出区分・評価方式・届出病床数・基準値(%))。配列にせず
  # id をキーにするのは、JsonShape の list が要素を文字列にしてしまうため(§8)。
  # emergency_years は救急患者応需係数の年度(4 月始まり)ごとの件数の上書き(§9)。
  # どれも表示時の判定だけなので、変えれば過去の評価の集計にも効く。
  NURSING_ACUITY_FORMS = %w[general-2026 icu-2026 hcu-2026].freeze
  ACUITY_TERM_PART = /(?:#[AC]\d{1,2}(?:-\d{1,2})?|[ABC]\d{1,2})/
  ACUITY_TERM = {
    pattern: /\A#{ACUITY_TERM_PART}(\+#{ACUITY_TERM_PART}){0,2}\z/, label: "基準の組(A3、A2+B3、#A2 など)", strict: true
  }.freeze
  ACUITY_CATEGORIES = %w[
    none acute-hospital-a acute-hospital-b acute-1 acute-2 acute-3 acute-4 acute-5 acute-6 regional-1
    specific-7to1 specialty-7to1 er-1 er-2 icu-1 icu-2 icu-3 hcu-1 hcu-2 hcu-note5
  ].freeze
  COUNT = { integer: { min: 0, unit: "件" } }.freeze
  ACUITY_UNIT_SHAPE = {
    fields: {
      "kind" => { enum: %w[ward room] },
      "category" => { enum: ACUITY_CATEGORIES, blank: true },
      "method" => { enum: %w[I II] },
      "beds" => { integer: { min: 0, unit: "床" } },
      "ratio1" => :number,
      "ratio2" => :number
    },
    required: %w[kind method]
  }.freeze
  ACUITY_YEAR_SHAPE = {
    fields: {
      "transports" => COUNT,
      "admissions" => { map: COUNT, keys: :any }
    }
  }.freeze
  FISCAL_YEAR_PATTERN = /\A\d{4}\z/
  DEFAULT_NURSING_ACUITY = {
    "form" => "general-2026",
    "ratio1" => %w[A3 C1],
    "ratio2" => %w[A2 C1],
    "units" => {},
    "emergency_years" => {}
  }.freeze

  # 褥瘡管理(docs/care-team-design.md §6)。template は DESIGN-R 評価のテンプレートの url(版を問わない)。
  # 褥瘡管理の保有患者・発生率はこのテンプレートの回答から数える。既定は標準テンプレートの PU_DESIGNR_01。
  DEFAULT_PRESSURE_ULCER = {
    "template" => "http://fhir-client.local/Questionnaire/pressure-ulcer-designr-01"
  }.freeze

  # 院内がん登録(docs/cancer-registry-design.md)。template は登録(標準登録様式)のテンプレートの url(版を問わない)。
  # 登録対象の一覧はこのテンプレートの回答で登録の状況を出す。既定は標準テンプレートの HBCR_01。
  DEFAULT_CANCER_REGISTRY = {
    "template" => "http://fhir-client.local/Questionnaire/hbcr-01"
  }.freeze

  # 感染症の発生届(docs/infectious-disease-report-design.md)。template は発生届のテンプレートの url(版を問わない)。
  DEFAULT_INFECTIOUS_DISEASE_REPORT = {
    "template" => "http://fhir-client.local/Questionnaire/idsc-notify-01"
  }.freeze

  # NCD の症例登録(docs/ncd-registration-design.md)。template は症例登録のテンプレートの url(版を問わない)。
  DEFAULT_NCD_REGISTRATION = {
    "template" => "http://fhir-client.local/Questionnaire/ncd-case-01"
  }.freeze

  # 医薬品の安全性情報報告(docs/safety-report-design.md)。template は報告書のテンプレートの url(版を問わない)。
  # vaccine_template は予防接種後副反応疑い報告書のテンプレート(docs/immunization-design.md §6)、
  # device_template は医療機器安全性情報報告書のテンプレート(docs/implant-device-design.md §2)。
  DEFAULT_SAFETY_REPORT = {
    "template" => "http://fhir-client.local/Questionnaire/pmda-adr-01",
    "vaccine_template" => "http://fhir-client.local/Questionnaire/vaccine-aefi-01",
    "device_template" => "http://fhir-client.local/Questionnaire/pmda-device-01"
  }.freeze

  # 麻酔科術前診察(docs/anesthesia-preop-design.md)。template は術前診察のテンプレートの url(版を問わない)。
  DEFAULT_ANESTHESIA_PREOP = {
    "template" => "http://fhir-client.local/Questionnaire/sur-anes-preop-01"
  }.freeze

  # 予防接種(docs/immunization-design.md §5.1)。screening_template は予診票のテンプレートの url(版を問わない)。
  DEFAULT_IMMUNIZATION = {
    "screening_template" => "http://fhir-client.local/Questionnaire/immunization-screening-01"
  }.freeze

  # 入退院文書の作成状況(docs/bed-management-design.md §4、docs/nutrition-care-plan-design.md、
  # docs/pressure-ulcer-plan-design.md)。
  # *_template はテンプレートの url(版を問わない。空なら対象にしない)、*_days は入院日(看護サマリーは退院日)からの期限。
  DEFAULT_ADMISSION_DOCUMENTS = {
    "admission_plan_template" => "",
    "admission_plan_days" => 7,
    "nursing_summary_days" => 7,
    "nutrition_screening_template" => "",
    "nutrition_screening_days" => 3,
    "nutrition_plan_template" => "",
    "nutrition_plan_days" => 7,
    "pressure_ulcer_risk_template" => "",
    "pressure_ulcer_risk_days" => 1,
    "pressure_ulcer_plan_template" => "",
    "pressure_ulcer_plan_days" => 7
  }.freeze

  # 医事会計へ送るレセプト電算コードのうち、施設基準や届出で決まる「1 施設 1 値」のもの
  # (docs/receipt-billing-design.md §5)。マスタを持たない種別(病理・リハビリ・栄養指導)の
  # 診療行為コードと、送信時にルールで足す加算。空なら送らず、送れない項目として報告する。
  # 製品・技法ごとに違うコード(輸血製剤・放射線治療の照射技法)はマスタの列に持つ。
  RECEIPT_CODE = { pattern: /\A(\d{9})?\z/, label: "レセプト電算コード(9 桁、空可)" }.freeze
  # 疾患別リハビリテーション料の区分(H000〜H003 の並び)と療法の担い手。コードは区分 × 担い手
  # (2024 年改定で「理学療法士による場合」などに分かれた)× 施設基準で決まる。
  REHAB_CATEGORIES = %w[cardiovascular cerebrovascular disuse musculoskeletal respiratory].freeze
  REHAB_THERAPIES = %w[pt ot st].freeze
  # 疾患別リハに添えるコメント(区分ごとにコードが違う): 疾患名(830 系)と発症年月日(850 系)。
  REHAB_COMMENTS = %w[disease_name_comment onset_date_comment].freeze
  # 人工腎臓(J038)の慢性維持透析は浄化方法 × 時間区分(4 時間未満 / 4〜5 時間 / 5 時間以上)で
  # コードが分かれる。急性血液浄化(持続緩徐式血液濾過・血漿交換・吸着)は浄化方法ごとに 1 つ。
  DIALYSIS_MAINTENANCE = %w[hd hdf i-hdf].freeze
  DIALYSIS_DURATIONS = %w[under4 from4to5 over5].freeze
  DIALYSIS_ACUTE = %w[chdf chd pe dfpp dhp].freeze
  DIALYSIS_RECEIPT_CODES = DIALYSIS_MAINTENANCE.index_with { DIALYSIS_DURATIONS.index_with("") }
                                               .merge(DIALYSIS_ACUTE.index_with { { "single" => "" } }).freeze
  ONCOLOGY_FEE_LEVELS = %w[1 2 3].freeze
  DEFAULT_RECEIPT_CODES = {
    "pathology" => { "N000" => "", "N004" => "", "N003" => "" },
    "rehab" => REHAB_CATEGORIES.index_with { (REHAB_THERAPIES + REHAB_COMMENTS).index_with("") },
    # 放射線治療管理料に添える照射部位のコメント(830 系)。
    "radiotherapy" => { "site_comment" => "" },
    "nutrition_guidance" => { "initial" => "", "follow-up" => "", "group" => "" },
    "lab" => { "blood_draw" => "" },
    # 細菌検査。細菌培養同定検査の加算(嫌気性培養・真菌培養)、細菌薬剤感受性検査の菌種の数
    # (1 / 2 / 3 以上)、抗酸菌塗抹に足す集菌塗抹法加算(行う施設だけ設定する)。
    "micro" => {
      "anaerobic_addition" => "160058970",
      "fungal_addition" => "160244770",
      "susceptibility_1" => "160146210",
      "susceptibility_2" => "160146310",
      "susceptibility_3" => "160146410",
      "concentration_smear_addition" => ""
    },
    # 保存血液輸血の手技(K920)。1 回目は最初の 200mL、2 回目以降は 200mL ごと。
    # 交差適合試験の加算(注 8)。間接クームス検査加算は交差適合試験に間接抗グロブリン法を含める施設だけ設定する。
    "transfusion" => {
      "first" => "",
      "subsequent" => "",
      "crossmatch_addition" => "150225510",
      "indirect_coombs_addition" => "",
      "computer_crossmatch_addition" => "150404970"
    },
    "dialysis" => DIALYSIS_RECEIPT_CODES,
    # 外来腫瘍化学療法診療料の届出の区分(診療料 1・2・3。空は届出なし)。コードは区分から決まる。
    "oncology_fee" => { "level" => "" },
    "injection" => {
      "outpatient_chemo_addition" => "",
      "outpatient_chemo_addition_child" => "",
      "aseptic_preparation" => ""
    }
  }.freeze
  RECEIPT_CODES_SHAPE = {
    fields: {
      "pathology" => { fields: DEFAULT_RECEIPT_CODES["pathology"].keys.index_with(RECEIPT_CODE) },
      "rehab" => { fields: REHAB_CATEGORIES.index_with({ fields: (REHAB_THERAPIES + REHAB_COMMENTS).index_with(RECEIPT_CODE) }) },
      "radiotherapy" => { fields: DEFAULT_RECEIPT_CODES["radiotherapy"].keys.index_with(RECEIPT_CODE) },
      "nutrition_guidance" => { fields: DEFAULT_RECEIPT_CODES["nutrition_guidance"].keys.index_with(RECEIPT_CODE) },
      "lab" => { fields: DEFAULT_RECEIPT_CODES["lab"].keys.index_with(RECEIPT_CODE) },
      "micro" => { fields: DEFAULT_RECEIPT_CODES["micro"].keys.index_with(RECEIPT_CODE) },
      "transfusion" => { fields: DEFAULT_RECEIPT_CODES["transfusion"].keys.index_with(RECEIPT_CODE) },
      "dialysis" => { fields: DIALYSIS_RECEIPT_CODES.transform_values { |row| { fields: row.keys.index_with(RECEIPT_CODE) } } },
      "oncology_fee" => { fields: { "level" => { enum: ONCOLOGY_FEE_LEVELS, blank: true } } },
      "injection" => { fields: DEFAULT_RECEIPT_CODES["injection"].keys.index_with(RECEIPT_CODE) }
    }
  }.freeze

  # 検体検査の外注(docs/lab-outsource-design.md)。default_organization_id は既定の外注先
  # (連携先のうち検査委託先の Organization.id)。項目マスタで外注先を決めていない外注項目の行き先になる。
  # オーダーには登録時の行き先が焼き付くので、ここを変えても登録済みのオーダーは動かない。
  DEFAULT_LAB_OUTSOURCE = { "default_organization_id" => "" }.freeze
  FHIR_ID_OR_BLANK = { pattern: /\A[A-Za-z0-9\-.]{0,64}\z/, label: "Organization の id(空可)" }.freeze

  # SS-MIX2 標準化ストレージへの出力(docs/ssmix2-export-design.md)。enabled で中継の書き込みを記録し始め、
  # 院内エージェントが取りに来て root_path(エージェントが解釈する絶対パス)の下に HL7 ファイルを置く。
  # facility_id は医療施設 ID 10 桁(SS-MIX ヘッダー用)、patient_id_digits は患者 ID の前ゼロの桁数、
  # sending_application は MSH-3。出力先と施設 ID は有効にするときだけ必須。
  # extended_root_path は拡張ストレージ(診療記録の HL7 CDA R2)のルート。空なら診療記録は出さない。
  DEFAULT_SSMIX2 = {
    "enabled" => false,
    "root_path" => "",
    "extended_root_path" => "",
    "facility_id" => "",
    "patient_id_digits" => 6,
    "sending_application" => "fhir-client"
  }.freeze
  SSMIX2_FACILITY_ID = { pattern: /\A(\d{10})?\z/, label: "医療施設 ID(10 桁、空可)" }.freeze
  SSMIX2_ROOT_PATH = { pattern: /\A[^\r\n]{0,500}\z/, label: "出力先のパス" }.freeze
  SSMIX2_APPLICATION = { pattern: /\A[ -~]{1,40}\z/, label: "送信アプリケーション名(半角英数 40 文字以内)" }.freeze
  # JANIS 検査部門の提出ファイル(docs/janis-lab-export-design.md)。facility_code は JANIS が割り当てた
  # 医療機関コード 5 桁、id_key は患者 ID を JANIS 用の ID に置き換える鍵(64 桁の 16 進。画面で作る)。
  # 鍵を変えると同じ患者が JANIS で別人として数えられるので、一度決めたら変えない。
  DEFAULT_JANIS = { "facility_code" => "", "id_key" => "" }.freeze
  JANIS_FACILITY_CODE = { pattern: /\A(\d{5})?\z/, label: "医療機関コード(5 桁、空可)" }.freeze
  JANIS_ID_KEY = { pattern: /\A([0-9a-f]{32,64})?\z/, label: "患者 ID の鍵(16 進 32〜64 桁、空可)" }.freeze
  # 透析室の 1 日の区切り(シフト)。ベッドの枠・オーダーの曜日 × シフト・ボードの列に使う。
  # 消したシフトが既定値から戻らないよう、map ではなく並びで持つ。長さの違うシフトを作れるよう
  # 枠表の SlotPattern には置かない(docs/dialysis-order-design.md §3.2)。
  DEFAULT_DIALYSIS_SHIFTS = {
    "shifts" => [
      { "code" => "am", "label" => "午前", "start" => "09:00", "end" => "13:30" },
      { "code" => "pm", "label" => "午後", "start" => "14:00", "end" => "18:30" }
    ]
  }.freeze
  DIALYSIS_SHIFT_CODE = { pattern: /\A[a-z0-9-]{1,16}\z/, label: "シフトコード(半角英小文字・数字・ハイフン 16 文字以内)", strict: true }.freeze
  # 透析患者一覧に並べる採血の項目(結果項目コードと列の見出し)。上流のコード検索は完全一致なので
  # 結果項目コード(同梱の検体検査マスタ = レセ電算の検査コード)で引く(docs/dialysis-order-design.md §6.2)。
  DEFAULT_DIALYSIS_LAB_ITEMS = {
    "items" => [
      { "code" => "160008010-03", "label" => "Hb" },
      { "code" => "160018910", "label" => "Alb" },
      { "code" => "160021410", "label" => "K" },
      { "code" => "160021810", "label" => "P" },
      { "code" => "160021510", "label" => "Ca" }
    ]
  }.freeze
  DIALYSIS_LAB_ITEMS_MAX = 10
  # 設定項目の表。ここに 1 項目足せば、検証・既定値・読み書き・管理 API がすべて付く。
  #
  #   default: 保存されていないときに返す値
  #   shape:   構造(節の書き方は JsonShape のコメント)
  #   check:   構造では書けない決まりごと(任意。エラー文言の配列を返す)
  SETTINGS = {
    "nursing_schedule" => {
      default: DEFAULT_NURSING_SCHEDULE,
      # 「1日N回」の N は施設が増やせるようにキーを縛らない。
      shape: { fields: { "daily" => { map: { list: :time }, keys: :any }, "interval_start" => :time } }
    },
    "meal_schedule" => {
      default: DEFAULT_MEAL_SCHEDULE,
      shape: { fields: DEFAULT_MEAL_SCHEDULE.keys.index_with(:time) }
    },
    "vital_thresholds" => {
      default: DEFAULT_VITAL_THRESHOLDS,
      shape: {
        map: { fields: { "low" => :number, "high" => :number } },
        keys: DEFAULT_VITAL_THRESHOLDS.keys
      },
      check: lambda { |value|
        (value.is_a?(Hash) ? value : {}).filter_map do |code, bounds|
          next unless bounds.is_a?(Hash)

          low = bounds["low"]
          high = bounds["high"]
          "#{code} は下限 < 上限にしてください" if low.is_a?(Numeric) && high.is_a?(Numeric) && low >= high
        end
      }
    },
    "water_balance" => {
      default: DEFAULT_WATER_BALANCE,
      shape: { fields: WATER_BALANCE_KEYS.index_with({ list: MANAGE_NO }) }
    },
    "medication_schedule" => {
      default: DEFAULT_MEDICATION_SCHEDULE,
      shape: {
        fields: {
          "before_meal_minutes" => MINUTES,
          "after_meal_minutes" => MINUTES,
          "bedtime" => :time,
          "wake_time" => :time
        }
      }
    },
    "document_reminder" => {
      default: DEFAULT_DOCUMENT_REMINDER,
      shape: { fields: { "discharge_summary_days" => DAYS, "management_fee_days" => DAYS } }
    },
    "prescription_category" => {
      default: DEFAULT_PRESCRIPTION_CATEGORY,
      shape: {
        fields: PRESCRIPTION_CATEGORY_CODES.transform_values { |codes| { enum: codes, blank: true } }
      }
    },
    "prescription_dose" => {
      default: DEFAULT_PRESCRIPTION_DOSE,
      shape: { fields: { "basis" => { enum: %w[single daily] } } }
    },
    "prescription_check" => {
      default: DEFAULT_PRESCRIPTION_CHECK,
      shape: {
        fields: {
          "days_limits" => { fields: DEFAULT_PRESCRIPTION_CHECK["days_limits"].transform_values { DAYS } },
          "check_adoption" => :boolean
        }
      }
    },
    "prescription_print" => {
      default: DEFAULT_PRESCRIPTION_PRINT,
      shape: { fields: { "external_qr" => :boolean } }
    },
    "consult_default_templates" => {
      default: DEFAULT_CONSULT_DEFAULT_TEMPLATES,
      shape: { map: CANONICAL, keys: :any }
    },
    "receipt_codes" => {
      default: DEFAULT_RECEIPT_CODES,
      shape: RECEIPT_CODES_SHAPE
    },
    "radiotherapy_review" => {
      default: DEFAULT_RADIOTHERAPY_REVIEW,
      shape: { fields: { "interval_days" => DAYS, "template" => CANONICAL_OR_BLANK } },
      check: lambda { |value|
        days = value.is_a?(Hash) ? value["interval_days"] : nil
        ["診察の間隔は 1 日以上にしてください"] if days.is_a?(Integer) && days < 1
      }
    },
    "nursing_profile" => {
      default: DEFAULT_NURSING_PROFILE,
      shape: { fields: { "templates" => { list: QUESTIONNAIRE_URL, unique: true } } }
    },
    "intake" => {
      default: DEFAULT_INTAKE,
      shape: {
        fields: {
          "questionnaires" => { list: QUESTIONNAIRE_URL, unique: true },
          "by_department" => { map: { list: QUESTIONNAIRE_URL, unique: true }, keys: :any },
          "expires_hours" => { integer: { min: 1, unit: "時間" } }
        }
      }
    },
    "bulk_vital_entry" => {
      default: DEFAULT_BULK_VITAL_ENTRY,
      shape: { fields: { "items" => { list: { enum: BULK_VITAL_ITEMS }, min: 1, unique: true } } }
    },
    "nursing_acuity" => {
      default: DEFAULT_NURSING_ACUITY,
      shape: {
        fields: {
          "form" => { enum: NURSING_ACUITY_FORMS },
          "ratio1" => { list: ACUITY_TERM, min: 1, unique: true },
          "ratio2" => { list: ACUITY_TERM, unique: true },
          "units" => { map: ACUITY_UNIT_SHAPE, keys: :any },
          "emergency_years" => { map: ACUITY_YEAR_SHAPE, keys: :any }
        }
      },
      check: lambda { |value|
        years = value.is_a?(Hash) && value["emergency_years"].is_a?(Hash) ? value["emergency_years"].keys : []
        bad_years = years.reject { |key| key.to_s.match?(FISCAL_YEAR_PATTERN) }
        units = value.is_a?(Hash) && value["units"].is_a?(Hash) ? value["units"] : {}
        bad_percent = units.flat_map do |id, unit|
          next [] unless unit.is_a?(Hash)

          %w[ratio1 ratio2].filter_map do |key|
            ratio = unit[key]
            "units.#{id}.#{key} は 0〜100 で指定してください" if ratio.is_a?(Numeric) && (ratio.negative? || ratio > 100)
          end
        end
        bad_years.map { |key| "emergency_years の年度「#{key}」は西暦 4 桁で指定してください" } + bad_percent
      }
    },
    "admission_documents" => {
      default: DEFAULT_ADMISSION_DOCUMENTS,
      shape: {
        fields: {
          "admission_plan_template" => QUESTIONNAIRE_URL_OR_BLANK,
          "admission_plan_days" => DAYS,
          "nursing_summary_days" => DAYS,
          "nutrition_screening_template" => QUESTIONNAIRE_URL_OR_BLANK,
          "nutrition_screening_days" => DAYS,
          "nutrition_plan_template" => QUESTIONNAIRE_URL_OR_BLANK,
          "nutrition_plan_days" => DAYS,
          "pressure_ulcer_risk_template" => QUESTIONNAIRE_URL_OR_BLANK,
          "pressure_ulcer_risk_days" => DAYS,
          "pressure_ulcer_plan_template" => QUESTIONNAIRE_URL_OR_BLANK,
          "pressure_ulcer_plan_days" => DAYS
        }
      }
    },
    "pressure_ulcer" => {
      default: DEFAULT_PRESSURE_ULCER,
      shape: { fields: { "template" => QUESTIONNAIRE_URL } }
    },
    "cancer_registry" => {
      default: DEFAULT_CANCER_REGISTRY,
      shape: { fields: { "template" => QUESTIONNAIRE_URL } }
    },
    "infectious_disease_report" => {
      default: DEFAULT_INFECTIOUS_DISEASE_REPORT,
      shape: { fields: { "template" => QUESTIONNAIRE_URL } }
    },
    "ncd_registration" => {
      default: DEFAULT_NCD_REGISTRATION,
      shape: { fields: { "template" => QUESTIONNAIRE_URL } }
    },
    "safety_report" => {
      default: DEFAULT_SAFETY_REPORT,
      shape: {
        fields: {
          "template" => QUESTIONNAIRE_URL,
          "vaccine_template" => QUESTIONNAIRE_URL,
          "device_template" => QUESTIONNAIRE_URL
        }
      }
    },
    "anesthesia_preop" => {
      default: DEFAULT_ANESTHESIA_PREOP,
      shape: { fields: { "template" => QUESTIONNAIRE_URL } }
    },
    "immunization" => {
      default: DEFAULT_IMMUNIZATION,
      shape: { fields: { "screening_template" => QUESTIONNAIRE_URL } }
    },
    "early_warning" => {
      default: DEFAULT_EARLY_WARNING,
      shape: {
        fields: {
          "enabled" => :boolean,
          "notify_band" => { enum: EARLY_WARNING_NOTIFY_BANDS },
          "show_qsofa" => :boolean
        }
      }
    },
    "advisory_severity" => {
      default: DEFAULT_ADVISORY_SEVERITY,
      shape: { map: { enum: ADVISORY_SEVERITY_OVERRIDES }, keys: :any },
      check: lambda { |value|
        bad = value.is_a?(Hash) ? value.keys.reject { |key| key.to_s.match?(ADVISORY_KIND_PATTERN) } : []
        bad.map { |key| "advisory_severity の種別「#{key}」が不正です" }
      }
    },
    "rx_verification" => {
      default: DEFAULT_RX_VERIFICATION,
      shape: { fields: { "block_dispense_before_verified" => :boolean } }
    },
    "injection_verification" => {
      default: DEFAULT_INJECTION_VERIFICATION,
      shape: { fields: { "enabled" => :boolean } }
    },
    "injection_double_check" => {
      default: DEFAULT_INJECTION_DOUBLE_CHECK,
      shape: {
        fields: {
          "high_risk" => :boolean,
          "medicines" => {
            list: { fields: { "code" => DRUG_RULE_CODE, "name" => :text }, required: %w[code name] },
            unique: "code"
          }
        }
      }
    },
    "transfusion" => {
      default: DEFAULT_TRANSFUSION,
      shape: { fields: { "antibody_screen_valid_days" => DAYS, "verification_enabled" => :boolean, "autologous_hb_min" => :number } }
    },
    "karte_card_order" => {
      default: DEFAULT_KARTE_CARD_ORDER,
      shape: {
        fields: {
          "mode" => { enum: KARTE_CARD_ORDER_MODES },
          "kinds" => { list: KARTE_CARD_KIND, unique: true }
        }
      }
    },
    "lab_outsource" => {
      default: DEFAULT_LAB_OUTSOURCE,
      shape: { fields: { "default_organization_id" => FHIR_ID_OR_BLANK } }
    },
    "janis" => {
      default: DEFAULT_JANIS,
      shape: { fields: { "facility_code" => JANIS_FACILITY_CODE, "id_key" => JANIS_ID_KEY } }
    },
    "ssmix2" => {
      default: DEFAULT_SSMIX2,
      shape: {
        fields: {
          "enabled" => :boolean,
          "root_path" => SSMIX2_ROOT_PATH,
          "extended_root_path" => SSMIX2_ROOT_PATH,
          "facility_id" => SSMIX2_FACILITY_ID,
          "patient_id_digits" => { integer: { min: 1, max: 15, unit: "桁" } },
          "sending_application" => SSMIX2_APPLICATION
        }
      },
      check: lambda { |value|
        next unless value.is_a?(Hash) && value["enabled"] == true

        messages = []
        messages << "出力先を指定してください" if value["root_path"].to_s.strip.empty?
        messages << "医療施設 ID を指定してください" if value["facility_id"].to_s.empty?
        messages
      }
    },
    "dialysis_shifts" => {
      default: DEFAULT_DIALYSIS_SHIFTS,
      shape: {
        fields: {
          "shifts" => {
            list: {
              fields: { "code" => DIALYSIS_SHIFT_CODE, "label" => :text, "start" => :time, "end" => :time },
              required: %w[code label start end]
            },
            min: 1,
            unique: "code"
          }
        }
      },
      check: lambda { |value|
        shifts = value.is_a?(Hash) && value["shifts"].is_a?(Array) ? value["shifts"] : []
        timed = shifts.select { |shift| shift.is_a?(Hash) && shift["start"].is_a?(String) && shift["end"].is_a?(String) }
        reversed = timed.reject { |shift| shift["start"] < shift["end"] }
                        .map { |shift| "シフト「#{shift['label']}」の終了は開始より後にしてください" }
        overlapping = timed.sort_by { |shift| shift["start"] }.each_cons(2).filter_map do |earlier, later|
          "シフト「#{earlier['label']}」と「#{later['label']}」の時間帯が重なっています" if later["start"] < earlier["end"]
        end
        reversed + overlapping
      }
    },
    "dialysis_lab_items" => {
      default: DEFAULT_DIALYSIS_LAB_ITEMS,
      shape: {
        fields: {
          "items" => {
            list: { fields: { "code" => :text, "label" => :text }, required: %w[code label] },
            max: DIALYSIS_LAB_ITEMS_MAX,
            unique: "code"
          }
        }
      }
    },
    "dpc_coefficients" => {
      default: DEFAULT_DPC_COEFFICIENTS,
      shape: { map: DPC_COEFFICIENT, keys: :any },
      check: lambda { |value|
        bad = value.is_a?(Hash) ? value.keys.reject { |key| key.to_s.match?(DATE_KEY_PATTERN) } : []
        bad.map { |key| "dpc_coefficients の適用開始日「#{key}」は YYYY-MM-DD で指定してください" }
      }
    }
  }.freeze

  validate :settings_shape
  # SS-MIX2 出力はプロセス内に設定を短く持つので、保存したら読み直させる。
  after_commit { Ssmix2::Settings.reset_cache! }

  # 項目ごとの読み書き。保存値そのもの(nursing_schedule)、既定値で埋めた読み出し用
  # (nursing_schedule_with_defaults)、単一行を引く近道(FacilitySettings.nursing_schedule)。
  SETTINGS.each do |key, spec|
    define_method(key) { stored_settings[key] }

    define_method("#{key}=") { |value| self.settings = stored_settings.merge(key => value) }

    define_method("#{key}_with_defaults") { JsonShape.fill(spec[:shape], spec[:default], stored_settings[key]) }

    singleton_class.define_method(key) { current.public_send("#{key}_with_defaults") }
  end

  # 自院の Organization.id。未設定なら nil(呼び出し側は推測に倒す)。
  def self_organization_id
    self_organization_fhir_id.presence
  end

  # 全項目を既定値で埋めたもの。API の応答はこれをそのまま返す。
  def settings_with_defaults
    SETTINGS.keys.index_with { |key| public_send("#{key}_with_defaults") }
  end

  # 管理 API から来た設定を重ねる。**渡された項目だけ**を差し替える(看護指示の既定時刻
  # だけを保存できるように)。文字列で来た数値はここで数値に寄せ、妥当性は検証に任せる。
  def apply_settings(incoming)
    merged = (incoming || {}).to_h do |key, value|
      spec = SETTINGS[key.to_s]
      [key.to_s, spec ? JsonShape.coerce(spec[:shape], value) : value]
    end
    self.settings = stored_settings.merge(merged)
  end

  class << self
    # 単一行を遅延生成して返す。
    def current
      first_or_create!
    end

    def self_organization_id
      current.self_organization_id
    end
  end

  private

  def stored_settings
    settings.is_a?(Hash) ? settings : {}
  end

  def settings_shape
    return errors.add(:settings, "は連想配列で指定してください") unless settings.is_a?(Hash)

    settings.each do |key, value|
      spec = SETTINGS[key.to_s]
      next errors.add(:settings, "#{key} は対象外の項目です") if spec.nil?

      messages = JsonShape.errors(spec[:shape], value) + Array(spec[:check]&.call(value))
      messages.each { |message| errors.add(key.to_sym, message) }
    end
  end
end
