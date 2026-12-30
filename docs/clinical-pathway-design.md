# クリニカルパスの設計

**状態: 第 1 段階(施設パス定義マスタ)・第 2 段階(患者への適用・パスシート・日次評価・終了中止・予定外)実装済(2026-09-13)。ePath 形式の入出力(第 3 段階)は未実装(§8)。不足機能の洗い出しは `docs/clinical-pathway-backlog.md`(JAHIS ePath 実装ガイドとの突合は同 §H。2026-11-03 に標準パスコード・版・病日の総合評価・バリアンスの記載の促しを足した。§7.12)。**
本文中の区別は他の設計書と同じ(［事実］/［導出］/［決定］/［提案］)。

基本仕様は JAMI・JSCP 合同委員会の ePath(ePath R4 実装ガイド v1.0.1、https://e-path.jp/fhir/ePath/260219/)の概念に準ずる。
本書の §2 に IG から読み取った概念モデルの要約を置き、§3 以降で本システムでの持ち方を決める。

---

## 1. クリニカルパスとは何か = レジメン・オーダーセットとの違い

| | オーダーセット | レジメンマスタ | クリニカルパス定義 |
|---|---|---|---|
| 何を表すか | 医師が育てる「いつも出す組み合わせ」 | 化学療法の治療計画の雛形 | 疾患・術式ごとの入院診療の標準計画(病日 × アウトカム・観察項目・タスク) |
| 保存先 | backend DB(jsonb のフォーム値) | backend DB(正規化テーブル) | backend DB(正規化テーブル + タスクのオーダー雛形は jsonb) |
| 持ち主 | 院内共通 / 診療科 / 医師 | 院内共通(承認制) | 院内共通(承認制) |
| 時間軸 | 無い(適用日だけ) | 相対日(Day 1, 8, 15) | **病日**(入院日 = 1、入院前日 = -1) |
| 評価 | 無い | 投与前チェック | **アウトカムの達成 / 未達成(バリアンス)**(第 2 段階) |

- ［事実］ePath は「パス = 病日・イベントの並び」「病日 = OAT ユニットの束」「OAT ユニット = 1 つのアウトカム(O)と、それを判定する
  観察項目(A)と、実施するタスク(T)」という 3 階層で定義される。適用後は病日ごとにアウトカムの達成・未達成(= バリアンス)を評価する。
- ［決定］定義はレジメンと同じ**承認制の施設共通マスタ**として backend に持つ。承認済は内容を凍結し、直すときは複製する(レジメン §8.17 と同じ)。
  ［決定］**承認の取り消し(下書きへ戻す)は、患者に 1 件も適用していない承認済だけ**(`unapproval_blockers`)。保存時に上流へ
  `CarePlan?instantiates-uri=…/pathway/{code}&_summary=count`(strict)を問い合わせ、1 件でもあれば 422、上流に確認できないときも 422。
  適用の CarePlan は定義をコードで指し、進行中の適用は次のフェーズを定義から展開する(§7.11)ので、適用済みの定義を直すと食い違う。
  戻したら承認日・承認者は消す。廃止は承認して使った記録として残し、下書きには戻さない。レジメンも同じ仕組み(ヘッダの code で数える)。
- ［決定］タスクには任意で**オーダーの雛形**(オーダーセットのエントリと同じ形)を持たせる。第 2 段階の適用で
  入院日 + (病日 − 1) の日付に展開して一括登録するため。雛形を持たないタスクはチェックリスト項目。
- ［決定］適用後のデータ(第 2 段階)は上流 FHIR に ePath 準拠の CarePlan / Goal / Observation / Procedure で置く方針。
  そのため定義側の識別子(OAT ユニット・観察項目・タスクの uuid、病日キー)を適用後まで持ち越せる構造にする(§3)。

### 1.1 命名

- **パス / パス定義**(`pathway`)… 本ドキュメントの主題。ePath の「施設パス」。画面表記はメニュー「クリニカルパス > パス定義」。
- **病日**(`event`、`elapsed_days`)… ePath の「病日・イベント」。入院日を 1、入院前日を -1 とし 0 は使わない。
- **OAT ユニット**(`oat_unit`)… アウトカム名を見出しに、観察項目とタスクを束ねる最小単位。
- **観察項目**(`assessment`)… アウトカムを判定するための観察・アセスメント。適正値(評価基準)を持つ。
- **タスク**(`task`)… その病日に行う処方・検査・処置・ケア・説明など。ePath のタスク分類(大 / 中)を持つ。
- **オーダー雛形**(`order_template`)… タスクに付ける `order_type` + フォーム値(`order_values`)。オーダーセットのエントリと同じ。
- **BOM**(Basic Outcome Master®)… 日本クリニカルパス学会のアウトカム・観察項目の標準マスタ。学会の知財で IG には一部しか載っていない。

---

## 2. ePath の概念モデル(IG から抽出)

### 2.1 三層のデータ

| 層 | 意味 | FHIR | Bundle |
|---|---|---|---|
| ひな型パス | 学会等が配布する疾患別ミニマム要件 | PlanDefinition(EP01)+ Event PlanDefinition | EP01 |
| 施設パス | ひな型を施設用に調整した、患者適用前の定義 | PlanDefinition(EP02)+ Event PlanDefinition + Questionnaire | EP02 |
| 適用後パスデータ | 患者に適用した後の実施・結果・評価 | CarePlan / Goal / Observation / Procedure | EP12(EP22 は患者入力フォーム回答) |

### 2.2 施設パス定義(PlanDefinition EP02)

```text
PlanDefinition EP02(施設パス)
  identifier: facility-path-id(施設パスコード), url: .../PlanDefinition/EP02.{施設コード}.{パスコード}
  title: 施設パス名称, version X.Y, status draft|active|retired
  ext: AdaptiveCriteriaText(1..1 適応基準), ScheduledDays(パス予定日数), ClinicalDepartment(0..*), ProtocolBase(元ひな型)
  goal.addresses: 対象病名(MEDIS 病名管理番号 / ICD10-2013-full)
  action[]: 病日・イベント  id = "病日[-パスステップ]"  title = 入院日 など  definitionCanonical → Event PlanDefinition
      └ PlanDefinition Event(EVT.{施設コード}.{パスコード}.{病日})
          ext: EventElapsedDays(入院日 = 1), PathStep / PathStepName, InpatientOutpatientType(I/O),
               AllowableElapsedDaysCondition{Type(1 前回イベント / 2 適用開始日 / 3 指定日付), Days, RangeLow, RangeHigh}
          action[] = OAT ユニット(id = OAT ユニット識別子)
              title = アウトカム名
              code: BOM 大分類(G 患者目標 / H 患者状態)・中分類・BOM アウトカムコード(O00470 …)or ローカル分類 / コード
              ext: OATUnitIdentifier, CriticalIndicator(Y/N 重要アウトカム), UnplannedKind
              action[] = 観察項目(id)
                  code: BOM 観察項目分類(19 バイタルサイン / 34 呼吸 / 37 出血 …)・BOM 観察項目コード(10 桁)or ローカル / 空コード ZZZZZZZZZZ(タスクのみ)
                  ext: ProperValue(適正値 = 評価基準)
                  relatedAction[] = タスク
                      ext TaskExtensions: Category(タスク分類 Lv1 / Lv2), Code(施設ローカルのタスクコード・名称)
```

- タスク分類 Lv1: TP 治療 / EX 検査 / ML 食事 / NO 観察項目 / NC ケア項目 / EG 教育・指導・説明 / AL 活動・安静度 / MD 医療文書
- タスク分類 Lv2: TPPR 処方 TPIN 注射 TPRE レジメン TPTR 処置 TPOP 手術 TPBT 輸血 TPRH リハビリ TPDI 透析 TPRT 放射線治療 TPCI 条件付き指示 /
  EXSP 検体 EXMB 細菌 EXPH 生理 EXEN 内視鏡 EXIM 画像 EXPA 病理 / MLBR 朝 MLLU 昼 MLSU 夕 / NC01〜NC17 ケア / EGNC 栄養指導 EGMG 服薬指導(このアプリで足した分類) EGCS 指導 EGIC IC EGEP 看護 E プラン
- 「タスクのみ」の OAT ユニットも、空の観察項目(コード ZZZZZZZZZZ)で包む。
- BOM コードは学会の知財で IG には一部しか同梱されない。ローカルコード体系が正式に許容されている。

### 2.3 適用後パスデータ(EP12)の 5 階層(第 2 段階の対象)

| Lv | リソース | identifier | 内容 |
|---|---|---|---|
| 1 パス適用 | CarePlan EPathApply + Goal | apply-id | title, period, status active / completed / revoked, instantiatesCanonical → EP02, encounter, ext 適応基準確認区分・予定日数。Goal: パス終了区分(1 終了 / 2 中止)と中止理由、総合評価 |
| 2 病日 | CarePlan Event + Goal | event-id = 適用 ID.病日[-ステップ] | title, status, ext EventElapsedDays ほか。Goal: 病日の総合評価(自由文 / SOAP) |
| 3 OAT ユニット | CarePlan OATUnit + Goal Outcome | oat-unit-id = ….OAT 識別子[-リピート番号] | category = アウトカム分類 / コード、ext CriticalIndicator / UnplannedKind / RepeatNo。Goal: achievementStatus 1 達成 / 2 未達成(バリアンス) / 3 未評価、評価 Observation(判定・S/O/A/P) |
| 4 観察項目 | CarePlan Assessment + Goal | assessment-id | category = 観察項目分類 / コード、title、activity → Procedure Task。Goal: 達成状態、実施 Observation(測定値・日時・実施者) |
| 5 タスク | Procedure Task | task-id | category(タスク分類)、code(ローカルタスクコード + text)、status preparation(未実施)/ completed(実施)、performedDateTime、performer、ext PlannedDateTime |
| 付随 | Encounter Admission, Condition, Procedure MajorEvent(手術 / 入院 / 退院と病日) | | |

- ［事実］タスクは FHIR の Task ではなく **Procedure** で表す(ePath のタスクは複数ステップを含みうるため)。
- ［事実］バリアンス = アウトカム未達成(achievementStatus = 2)。理由・対応は評価 Observation の S/O/A/P と statusReason に書く(理由のコードは §7.20)。
- ［事実］予定外 OAT ユニット(UnplannedKind = Y)と繰り返し(RepeatNo)で、パス外の出来事やアウトカムの再評価を表す。

---

## 3. 保存の構造

すべて外部キーなし、`pathway_code` で結ぶ(レジメンと同じ)。子は 1 リクエストで丸ごと置換する。

```text
master_pathways                 … 本体(= ePath 施設パス PlanDefinition EP02)
  pathway_code   unique(空なら 6 桁数字で自動採番。サンプルは 9000xx)
  name / short_name / name_kana / version
  department_code / department_name   診療科(非正規化)
  setting        inpatient | outpatient    入外(第 1 段階の UI は入院を既定。Event の I/O に写す)
  scheduled_days パス予定日数
  adaptive_criteria  適応基準(承認時必須)
  protocol_base  元ひな型パスの URL(任意)
  standard_path_code / standard_path_name / template_version
                 元ひな型の標準クリニカルパスコード(医療機関コード 10 桁-分類 2 桁+連番 5 桁-派生 5 桁)・名称・ひな型版(X.Y)。任意。
                 形式は保存時に検証する(JAHIS ePath 実装ガイド 第 4 章 No.1)
  version        施設パス版。承認するときだけ X / X.Y の形式を求め、複製はマイナーを +1 する(「1」→「1.1」。形式外なら「1」)
  status         draft | approved | retired、approved_on、approved_by、copied_from_code
  valid_from / valid_to / display_order / note / search_*
master_pathway_indications      … 対象病名(= goal.addresses)。病名管理番号 + 表示用の名称・ICD10
master_pathway_events           … 病日・イベント(= action + Event PlanDefinition)
  elapsed_days   病日(入院日 = 1、入院前日 = -1、0 は不可)。(pathway_code, elapsed_days, path_step) で一意
  path_step      パスステップ(既定 1。同じ病日を術前・術後などに分けたときの順番。§3.1)、path_step_name
  title          入院日 / 手術当日 / 退院日 …(空なら病日から導出して表示)
  major_event_name 主要イベント(手術・内視鏡治療・放射線治療などの名前。任意。§7.13)
  major_event_task_key 主要イベントにするタスク(その病日の TPOP / EXEN / TPRT のタスクの task_key)。空なら名前だけの自由入力
  allowable_condition_type / allowable_days / allowable_range_low / allowable_range_high   許容経過日数条件(列のみ)
master_pathway_oat_units        … OAT ユニット(event_id で結ぶ)
  unit_key       uuid。(pathway_code, unit_key) で一意
  name           アウトカム名
  category       G 患者目標 / H 患者状態 / K 知識・教育・理解 / F 生活動作・リハビリ(K・F は BOM Ver.2 の大分類)
  code_system    bom | local、code   アウトカムコード
  critical       重要アウトカム
master_pathway_assessments      … 観察項目(unit_id で結ぶ)
  assessment_key uuid
  name / category_code / category_name / code_system / code / proper_value(適正値)
  proper_low / proper_high / proper_values   適正値を構造化した基準(数値の下限・上限、列挙の許容値の配列。§7.15)
  nursing_observation_manage_no   MEDIS 看護観察の管理番号(任意)
master_pathway_tasks            … タスク(unit_id で結ぶ。assessment_id は任意)
  task_key       uuid
  name / category_lv1(必須)/ category_lv2(先頭 2 文字が lv1)/ code
  order_type / order_label / order_values jsonb / order_schema_version   オーダー雛形(order_type が NULL ならチェックリスト項目)
```

- ［決定］**uuid キーは画面が採り、置換で行を作り直しても変わらない**(`crypto.randomUUID()`)。適用後データ(CarePlan の identifier)
  がこの値を含むので、定義を直しても同じアウトカムを追える。複製(`copy`)でも uuid を写す(改訂の系列で同じアウトカムを同じ id で追う)。
  一意性の範囲は親の中(OAT ユニットは病日、観察項目・タスクは OAT ユニット)。同じキーを別の病日に置いたものが「続き」(§3.1)。
- ［決定］**タスクは OAT ユニット直下**に置き、観察項目への結びは任意(`assessment_id`)。パスシートは「アウトカム → 観察項目 / タスク」を
  横に並べて書くもので、タスクを観察項目の下にぶら下げると書けない。結んでいないタスクは ePath 出力時に空の観察項目
  (ZZZZZZZZZZ)で包む。リクエストでは `assessment_key`(uuid)で受け、コントローラがユニット内で新しい id に引き直す。
- ［決定］コードは `code_system`(bom / local)+ `code` で持ち、名称は自由入力。BOM は一部しか同梱されないので、
  観察項目分類も自由入力(IG に載っている 19 / 34 / 37 を候補に出す)。BOM 中分類と UnplannedKind は第 1 段階では持たない。
- ［決定］子の置換はレジメンと同じ「来た種別だけ置換」(`indications` / `events`)。`events` を送ると病日 → OAT ユニット →
  観察項目 → タスクを丸ごと作り直す。`order_values` は `params.permit` を通さず jsonb のまま保存する(permit すると中身が落ちる)。
- ［決定］承認時の検証(`approval_invalid_messages`): 適応基準・予定日数・病日 ≥ 1・各病日に OAT ユニット ≥ 1・雛形付きタスクの値が空でない・
  予定日数 ≥ 最大病日。下書きは病日(+ ステップ)の重複と、同じ親の中での識別子の重複(モデルの検証)だけ弾く。
  対象病名は求めない(ePath でも 0..*)。一覧・適用の選択肢の「N 日分」はステップを数えず病日で数える。
- ［決定］サンプルは CSV でなく **JSON 1 ファイル = 1 パス**(`db/seed_data/pathways/900001.json`、API の payload と同じ形)。
  4 階層と jsonb を CSV で表すのは無理がある。レジメンと同じく下書きで入れ、既存コードは上書きしない。

### 3.3 BOM マスタ(2026-11-03)

JAHIS ePath 実装ガイド 第 4 章 No.12「アウトカム・観察項目に BOM を採用できること」(`docs/clinical-pathway-backlog.md` §H の G-3)。

```text
master_bom_outcomes     manage_no / category_code・category_name(大分類 G・H・K・F)/ subcategory_code・subcategory_name(中分類)/
                        outcome_code(unique)/ outcome_name / display_order / search_name
master_bom_assessments  manage_no / category_code・category_name(観察項目分類)/ assessment_code(unique)/ name / name2 /
                        medis_manage_no・medis_name(MEDIS 看護観察の対応)/ display_order / search_name
master_bom_pairs        outcome_code / assessment_code / assessment_name(OAT の組。アウトカムに属する観察項目の候補)
master_pathway_oat_units + subcategory_code / subcategory_name(BOM 中分類。BOM のアウトカムを選んだときに入る)
```

- ［事実］BOM(Basic Outcome Master®)は日本クリニカルパス学会の知財で、配布ファイルは同梱しない(CTCAE と同じ扱い)。
  施設が学会から取得して「マスタ取込」の「BOM アウトカム」「BOM 観察項目」で取り込む(`MasterImport::BomOutcomeImporter` /
  `BomAssessmentImporter`、`/master/bom_outcomes/import` / `/master/bom_assessments/import`)。
- ［事実］配布ファイル(BOM Ver.2.2.xlsx)は 1 冊に、本体「BOM Ver2.1+」(1 行 = アウトカム × 観察項目の組、2,800 行。
  管理番号・大分類・中分類・アウトカムコード・名称・観察項目コード・名称・観察名称管理番号 1〜5(コード))、「観察項目マスター」
  (観察項目管理番号・分類・コード・名称・観察名称管理番号 1〜5)、版の追加・修正分「Others_アウトカム / 観察項目 / 組み合わせ(2.2)」の
  シートを持つ。空欄は「－」。本体に無い 2.2 の新規(アウトカム 1・観察項目 14)は Others のシートにしか無い。
- ［決定］**列は見出しの名前で引き、必須の見出しを持つシートをすべて読んで合わせる**(`BomSheetImporter`。Excel .xlsx / .xls と
  CSV(UTF-8 / Shift_JIS)を受け、見出しの行を探す。「－」は空)。配布ファイルの列順・列名は版で変わりうるので列番号で決め打ちしない。
  同じコードは**見出しの合う列が多いシートの行**を残す(観察項目は本体の組み合わせシートにも載るが、分類と MEDIS を持つ
  「観察項目マスター」の行を優先する。同じ数ならブックの並び順)。必須はコードと名称の 2 列だけで、無ければどの見出しが要るかを
  示して 422。全件洗い替え。見出しの候補は実装ガイドの表 6-5-2-1-2-2 / 表 6-5-2-1-2-1-2 と配布ファイルの列名と表記ゆれ
  (「観察名称管理番号1（コード）」= MEDIS 看護観察の管理番号。複数列あるが評価入力で借りるのは 1 つなので 1 列目だけ持つ)。
- ［決定］アウトカムの取込は、観察項目コードを持つ行から **OAT の組**(`master_bom_pairs`)も同じ transaction で入れ替える。
  `GET /master/bom_outcomes/:code/assessments` が組の観察項目を(マスタの行があればその分類・MEDIS を添えて)返す。
- ［決定］編集画面では、コード体系に BOM を選んだアウトカム・観察項目のコード欄に「選択」を出し(`BomSearchModal`)、選ぶと
  コード・名称(空のときだけ)・分類を埋める。アウトカムは大分類(H/K/F)を区分に、中分類を `subcategory_*` に写す。観察項目は
  MEDIS 看護観察の対応があれば `nursing_observation_manage_no` にも結ぶ(評価入力で表現タイプを借りる)。
  **取り込んでいない施設には「選択」を出さない**(`useBomAvailability`。コードは手入力のまま)。
- ［決定］**アウトカムを選んだとき、OAT ユニットに名前の付いた観察項目が無ければ、そのアウトカムの観察項目の候補を
  チェックで選んで入れるモーダル**(`BomOutcomeAssessmentsModal`)を続けて開く。BOM は 1 つのアウトカムに数十の観察項目を
  候補に持つ(「疼痛がない」で 11、「循環動態が安定している」で 66)ので全部は入れず、施設が使うものを選ぶ。
  観察項目を既に書いてあるユニットでは開かない(1 件ずつ「選択」で足す)。
- 適用時は中分類を OAT ユニットの CarePlan.category に `EPathBOMOutcomeSubCategoryCS` で写す(大分類とコードの間)。

### 3.1 日をまたぐアウトカム・継続するタスク・同じ病日の分割

2026-09-13 に追加(`docs/clinical-pathway-backlog.md` §C)。

- ［事実］実運用の術後パスでは「疼痛が自制内である」「創部感染の徴候がない」のようなアウトカムを術後 1 日目から退院まで
  毎日評価し、紙のシートでは 1 行に書く。弾性ストッキング・離床介助のような看護指示や、食事・安静度も数日続く。
  手術当日は術前と術後に分けて書くのが標準。
- ［事実］ePath はユニットが複数日を跨ぐ概念を持たず、**病日ごとに同じアウトカムの OAT ユニットを置く**。手術当日の分割は
  パスステップ(`action.id = 病日-ステップ`、PathStep / PathStepName)で表す。
- ［決定］**続き = 同じ識別子を別の病日に置いたもの**。行は病日ごとに持ったまま(日によって適正値や置くタスクが変わるため)、
  `unit_key` / `assessment_key` / `task_key` を共有する。一意制約はパス内から親の中へ緩めた
  (migration `20260913100000`。`(event_id, unit_key)`、`(unit_id, assessment_key)`、`(unit_id, task_key)`)。
  適用後の識別子は病日の識別子の下に入るので重ならない(§7.1)。開始・終了の病日を持たせて展開する形は、日ごとの違いを
  表せないので採らなかった。
- ［決定］**続き全体で揃える項目**(`propagateSeries`): アウトカムの名前・区分・コード・重要、観察項目の名前・分類・コード・看護観察、
  タスクの名前・分類・コード・オーダー雛形。病日カードで直すと続きの他の日にも写る。**病日ごとに持てる項目**: 観察項目の適正値と
  備考、観察項目・タスクを置くかどうか。
- ［決定］**「複製」は識別子を保つ**(複製した日は元の日の続きになる)。別のアウトカムにしたいときは新しく足す。
- ［決定］**同じ病日の分割**はケバブの「分割」で、その病日の最後のステップの次に空のステップを足す(見出しは同じ、
  ステップ名で見分ける)。分けた病日のカードにだけ「ステップ名」の欄が出る。
- 概要表とパスシートは**行を識別子でまとめる**(名前が同じでも識別子が違えば別の行)。
- ［決定］続きの仕組みより前に作った定義や、病日ごとに手で同じアウトカムを入れた定義のために、概要表の見出しに
  **「同名連結」**を出す(まとめられるものがあるときだけ。`linkSameNameSeries`)。アウトカムは名前が同じなら
  最初に現れた病日の識別子に揃え、観察項目はその続きの中で名前が同じもの、タスクは続きの中で大分類・名前・オーダー雛形が
  同じものを揃える(雛形が違うタスクは出るオーダーが変わるのでまとめない)。同じ病日に同じ名前が 2 つあれば後のものは残す。
  揃えた続きの名前・コード・重要などは最初に現れた病日の値になり、適正値は日ごとの値を保つ。保存するまでは draft だけの変更。
- 継続するタスクのオーダーのまとめ方は §5.1。

### 3.2 フェーズと分岐

経過に応じて途中で道を変えられるよう、病日の上に**フェーズ**(連続する病日のまとまり)を置き、患者への適用を
フェーズ単位で進める(レジメンのクール単位の登録と同じ考え方)。`path_step`(同じ病日を術前・術後に分ける
ePath のパスステップ)とは別の概念。

```
master_pathway_phases          pathway_code, phase_key(uuid), display_order, name, note   UNIQUE(pathway_code, phase_key)
master_pathway_phase_branches  pathway_code, from_phase_key, to_phase_key(NULL = ここでパスを終了), criteria(選ぶ目安), display_order
master_pathway_events          + phase_key(NOT NULL)。一意性は (pathway_code, phase_key, elapsed_days, path_step)
```

- ［決定］結び付けは id ではなく `phase_key`(uuid、画面が採る)。置換で id が変わっても引き直しが要らず、複製でもそのまま写せ、
  適用後の病日の CarePlan に焼く値にもなる(unit_key と同じ方針)。
- ［決定］開始フェーズは表示順の先頭(列は持たない)。分岐の行を持たないフェーズは最後のフェーズ。分岐の**先頭が標準の経路**。
- ［決定］病日は通し番号。分岐先どうしは同じ病日から始まる(同時には適用されないので、適用後の識別子
  「適用 ID.病日[-ステップ]」は重ならない)。このため病日の一意性をフェーズの中へ緩めた。
- ［決定］フェーズが 1 つのパスは今までと同じ(画面にフェーズの帯を出さず、適用は一括、病日の歯抜けも承認できる)。
  フェーズを送らない payload は、既定のフェーズを 1 つ作って全部の病日を結ぶ(旧クライアント・seed の互換)。
- API は `phases[].branches[]` の入れ子で受け・返す。`phases` も子の 1 種別で、来たときだけ置換し、承認済では送れない(凍結)。
- 検証(下書きでも): 病日が結ぶフェーズが無い / 分岐先が無い・同じフェーズ。
  承認時: 各フェーズに病日がある。フェーズが 2 つ以上なら、フェーズ名がある / 分岐が循環しない / 開始フェーズから全フェーズに
  進める / フェーズの中の病日が連続(-1 の次は 1)/ 分岐先の最初の病日 = 分岐元の最終病日の次。
  予定日数は**標準の経路**(分岐の先頭を辿る)の最終病日以上(合併症の経路が予定日数を超えるのは許す)。

## 4. ePath への対応表

| 本システム | ePath(施設パス EP02 / Event) |
|---|---|
| `pathway_code` | PlanDefinition.identifier(facility-path-id)、url の末尾 |
| `name` / `version` | title / version |
| `status` draft / approved / retired | status draft / active / retired |
| `adaptive_criteria` | ext AdaptiveCriteriaText |
| `scheduled_days` | ext ScheduledDays |
| `department_code` / `department_name` | ext ClinicalDepartment |
| `protocol_base` | ext ProtocolBase |
| `standard_path_code` / `standard_path_name` / `template_version` | パス識別情報の 1 番目の code(標準クリニカルパスコード、医療機関コードは自院に差し替え)・displayName、templateVersion(JAMI XML)。`pathway_code` は 2 番目の LOCAL の code |
| `indications`(管理番号 / ICD10) | goal.addresses(MEDIS master-disease-keyNumber / ICD10-2013-full) |
| `events.elapsed_days` / `path_step` | action.id = "病日[-ステップ]"、Event の ext EventElapsedDays / PathStep |
| `events.title` | action.title、Event の name |
| `events.major_event_name` | JAMI XML の admission/majorEvent/eventName(日時は実施記録から。§7.13) |
| `setting` | Event の ext InpatientOutpatientType(I / O)に写す |
| `events.allowable_*` | Event の ext AllowableElapsedDaysCondition* |
| `oat_units.unit_key` / `name` | Event.action.id / title |
| `oat_units.category` / `code_system` / `code` | action.code(BOM 大分類 / BOM アウトカムコード or ローカル) |
| `oat_units.subcategory_code` / `subcategory_name` | action.code(BOM 中分類 `EPathBOMOutcomeSubCategoryCS`)。JAMI XML の subcategory |
| `oat_units.critical` | ext CriticalIndicator(Y / N) |
| `assessments.assessment_key` / `name` | action.action.id / title |
| `assessments.category_code` / `code` | action.action.code(BOM 観察分類 / BOM 観察項目コード or ローカル)。空 → ZZZZZZZZZZ |
| `assessments.proper_value` | ext ProperValue |
| `tasks.task_key` / `name` / `code` | relatedAction.actionId / ext TaskExtensions.Code |
| `tasks.category_lv1` / `category_lv2` | ext TaskExtensions.Category(TaskCategoryLv1CS / Lv2CS) |
| 観察項目に結ばないタスク | 空の観察項目(ZZZZZZZZZZ)を作って包む |
| `tasks.order_*` | ePath に無い(本システムの拡張。適用時にオーダーへ展開する材料) |
| `assessments.nursing_observation_manage_no` | ePath に無い(適用後の評価入力で MEDIS の表現タイプを借りる結び) |

## 5. オーダー雛形

- ［事実］オーダーセットのエントリ(`order_set_entries`)と同じ形: `order_type`(`OrderSetEntry::ORDER_TYPES`)+ `order_values`(フォーム値)+
  `order_schema_version`。保存前に `sanitizeValuesForSet` で患者への参照(プロブレム・明細 id・日付)を落とし、`summarizeOrderSetValues` の
  要約を `order_label` に持つ。
- ［決定］編集は **1 タスクずつモーダル**(`PathwayTaskTemplateModal`)で開く。オーダーセットの登録画面は既存フォームを縦に積むが、
  パスは病日 × タスクで数十件になり、常時マウントすると重く縦にも伸びすぎる。モーダルの中に `ORDER_SET_TYPES[type].renderForm`
  (set モード・患者なし)を出し、`useStackedOrderForms` の 1 キーで外から submit して値を受け取る。「適用」で確定、
  閉じたら破棄。ページが `<form>` でないので、非ポータルの Modal でも入れ子の form は起きない。フォーム内の検索モーダル
  (医薬品・用法)は fixed の overlay なので、モーダルの上にそのまま重なる。
- 種別の既定はタスク分類から決める(`defaultOrderTypeOfTask`: 中分類 `DEFAULT_ORDER_TYPE_BY_LV2` = 処方 → prescription、
  注射 → injection、処置 → treatment-order、手術 → surgery-order、輸血 → transfusion-order、リハビリ → rehab-order、検体検査 → lab-order、
  細菌検査 → micro-order、生理検査 → physio-order、内視鏡検査 → endoscopy-order、画像診断 → rad-order、病理診断 → patho-order、
  朝/昼/夕 → meal-order、栄養指導 → nutrition-guidance-order、服薬指導(EGMG)→ medication-guidance-order、ケア項目(NC01〜)→ nursing-order。中分類が無ければ大分類で
  ケア項目 → 看護指示、食事 → 食事オーダー、それ以外は処方)。
- 雛形を持てる種別は `ORDER_SET_TYPES` の全 16 種(病名を除く。2026-09-12 に看護指示・食事・手術・輸血・リハビリ・栄養指導・
  他科依頼・細菌・病理・内視鏡を追加。`docs/order-set-design.md` §7 Phase 2)と放射線治療(`TPRT`。
  `docs/radiotherapy-order-design.md` §5.4)。透析・レジメン・指導・IC・安静度・
  医療文書はチェックリスト項目。このクライアントより新しい版の雛形は要約だけ出し、保存時にそのまま戻す。
- 看護指示・食事の雛形は入院 Encounter をオーダーに焼く(適用先に選んだ入院(予定)の id を `BuildBundleArgs.encounterId` で渡す)。
  食事は前の食事の終了・再開を扱わない、手術は手術室の重なり検査を通らない(同 §7 Phase 2 の決め事)。

### 5.1 適用時の展開(第 2 段階)

- 適用パネルの「オーダー」区画に、出すオーダーを病日順に積む(オーダーセットの適用と同じ器: 既存のオーダー登録
  フォームを `mode: "order"` で出し、`useStackedOrderForms` で外から submit する)。行の見出しは 種別 / 病日(続きなら範囲)と
  開始日〜終了日 / タスク名 / 雛形の要約。既定は閉じていて、除外はチェックを外す。
- ［決定］**続く病日のタスクをまとめるか**は種別で決める(`pathwayOrderPlan` / `orderContinuityOf`)。同じ `task_key` が並べた病日で
  隣り合って置かれていれば(ステップも 1 つの病日として数える)、継続する種別は 1 件のオーダーにし、先頭の病日の雛形で出す。
  | 区分 | 種別 | 終了日 |
  |---|---|---|
  | 病日ごと | 看護指示・食事以外(注射・検査・処方 など) | 各種別の入力どおり |
  | run | 看護指示(大分類が活動・安静度以外) | 続きの最終日 |
  | activity | 看護指示のうち大分類が活動・安静度 | 次の安静度の前日。次が同じ日の途中のステップから始まるならその日。次が無ければ決めない |
  | meal | 食事 | 次の食事の 1 つ前の食事(`previousMealPoint`)。次が無ければ決めない |
- ［決定］終了は**入力した開始**(食事は開始の区切りまで)から、適用ボタンを押した時点で決める(`pathwayOrderEnd`)。除外した
  オーダーは「次」に数えない。フォームで終了日を入れてあればそちらを優先し、空のときだけ入れる(`withPathwayOrderEnd`)。
  見出しの終了日は、病日の日付と雛形の開始の区切りから出した見込み。
- ［決定］雛形を持つタスクの Procedure には、雛形の種別を**ローカル拡張 `pathway-task-order-type`** で残す。オーダーを外したタスクは
  `basedOn` にオーダーが無く、これが無いともともとオーダーを持たないタスク(チェックリスト)と見分けられない。パスシートと日めくりには
  外したタスクも出し、手で実施にできる(パスの外で先に出してあったオーダーで済ませる場合があるため)。EP12 出力では落とす。
- まとめたオーダーのヘッダは、受け持つ病日すべてのタスクの Procedure が `basedOn` で指す(キーは `病日[-ステップ]/task_key`、
  `pathwayTaskOrderKey`)。
- 開始日は **入院日 + (病日 − 1)** を `bulkStartDate` で入れる(`pathwayEventDate`)。入院日を変えると追随する。
  ［決定］**予約必須の検査(放射線・生理・内視鏡)は日付未定で始める**(`bookLater`)。適用は入院の前に日程をまとめて展開する操作で、
  そのたびに枠を選ばせると止まるため。枠は適用後に部門一覧の「日付未定」から取る。適用のときに行を開いて枠を選べば、その予約で登録する。
  処置は日付未定を持たないので、予約必須の処置だけは適用のときに枠を選ぶ。入外区分の初期値はパスの `setting`(DO と同じ正規化 `buildDoValues`)。
  ［導出］雛形が外来で作られていると処方区分が空になるので、その行を開いて選び直す(オーダーセット §4.1 と同じ挙動)。
- 検証に落ちた行があれば**何も登録しない**(その行を開いてスクロール)。確認を要する警告は全部のオーダーの分を 1 回にまとめて
  確認し、「戻る」なら何も登録しない(次のフェーズ・予定外の追加も同じ。`docs/advisory-design.md` §2.6)。
- 登録は**計画の木 + オーダー + 来歴 2 件を 1 つの transaction**にまとめる(`mergeTransactionBundles`)。オーダーの来歴
  (代行なら承認待ちの通知も)は `useWithOrderProvenance`、パスの来歴は適用の CarePlan を対象に 1 件。
- ［決定］**印はオーダーセットと同型**(`stampPathwayOrders`): ヘッダ ServiceRequest に identifier `pathway-instance`
  (値 = 適用 uuid)と拡張 `pathway-order`(valueCoding = パスコード・名前)、`requisition` は空いていれば同じ uuid。
- ［決定］印はカルテのカードに **「パス」のバッジ**として出す(`itemPathway` → `PathwayBadge`)。プロブレムのバッジと
  同じ形で、地色だけ敷いて見分ける。パス名は長くカードの見出しを押し出すのでツールチップに回し、どの適用・どの病日かは
  「パス」タブで見る。ヘッダ ServiceRequest を持たない種別は印が焼けないので出ない。
- ［決定］**タスクの Procedure が `basedOn` でオーダーのヘッダも指す**(観察項目の CarePlan に加えて)。参照の向きは
  タスク → オーダーの一方向で、オーダー側には印だけ。シートはタスクからオーダーの id を辿り(`PathwayTaskRecord.orderIds`)、
  オーダー側の DO・削除には影響しない。
- 病名(`condition`)の雛形はタスクに置けない(オーダーセット専用)。
- ［サンプル］`db/seed_data/pathways/900001.json`(腹腔鏡下胆嚢摘出術 4 泊 5 日)は 2026-09-13 に続きと分割の形へ作り直した。
  病日 6(手術当日を術前 / 術後に分割)・OAT ユニット 22・観察項目 46・タスク 58、雛形付きタスク 34 件(13 種別)から出るオーダーは 32 件。
  - 複数日に続くアウトカム: 呼吸・循環が安定している(術後〜4)、疼痛が自制内である(術後〜4。適正値は 3 以下 → 4 日目 2 以下)、
    創部の出血・感染の徴候がない(術後〜5)、離床できる(3〜4)、食事が摂れる(4〜5)。
- ［サンプル］2026-09-13 に 3 件を足した(どれも下書き。雛形の値は 900001 の同じ種別の値と開発 DB のマスタの行から作った)。
  - `900002.json` 内視鏡的大腸ポリープ切除術(1泊2日): 入院日を前処置 / 治療後に分割。病日 3・OAT ユニット 10・観察項目 21・タスク 21、
    雛形 9 件(処方・注射・検体検査・内視鏡・病理・食事・看護指示)。出血・穿孔の徴候がない(治療後〜2)が続く。
  - `900003.json` 鼠径ヘルニア根治術(2泊3日): 手術当日を術前 / 術後に分割。病日 4・OAT ユニット 14・観察項目 30・タスク 37、
    雛形 20 件(10 種別)。疼痛・創部(術後〜3)が続く。手術の雛形は左右を空けてあり、適用時に入れる。
  - 2026-09-14 に 900002・900004 を画面で承認して適用した(900003 は先に承認・適用済み)。900004 の細菌検査の雛形は採取部位が
    空で、細菌検査のフォームの必須に掛かるので、喀痰は「気管内」、血液培養は「末梢静脈」を入れた。900002 の大腸EMR は
    予約必須の項目で、開発環境に内視鏡の予約枠が無いため、適用時は項目マスタの予約必須を一時的に外した(適用後に戻した)。
  - `900004.json` 市中肺炎(抗菌薬点滴・7日間): 手術の無い内科系。病日 7・OAT ユニット 32・観察項目 47・タスク 46、雛形 19 件
    (細菌検査を含む 7 種別)。呼吸状態・解熱・抗菌薬治療・食事が 7 日間続き、酸素投与(1〜3)とセフトリアキソン点滴(1〜5)は続くタスク。
    適正値は 3 日目までと 4 日目からで変える。
  - 継続する看護指示: 弾性ストッキング着用(術後〜3)、離床介助・歩行(3〜4)。安静度: 病棟内フリー(1)→ ベッド上安静(術後)→
    病棟内歩行(3)。食事: 常食(1 夕)→ 絶飲食(2)→ 五分粥(3 昼から)→ 全粥(4)。
  - その日に行うもの: 病日 1 = 術前検査 / 胸部X線 / 心電図 / T&S / 麻酔科依頼、術前 = 術前点滴・抗菌薬 / 手術 / 摘出標本の病理、
    術後 = 術後点滴 / 疼痛時鎮痛薬、病日 3 = 術後採血 / 点滴 / 抗菌薬 / 内服鎮痛薬、病日 4 = ドレーン抜去 / 栄養指導、病日 5 = 退院処方。
    リハビリ・細菌検査・内視鏡はこの術式では使わないので入っていない。

## 6. 画面

- **一覧**(`pages/PathwayListPage.tsx`、`/pathways`): 名称・カナ / 診療科 / 入外 / 状態 / 有効期間内のみ で絞り込み、行クリックで編集へ。
  列はコード / 名称 / 診療科 / 入外 / 予定日数 / 病日(件数と最終病日)/ 版 / 状態 / 有効期間。メニューは「マスタメンテ > クリニカルパス > パス定義」。
- **編集**(`pages/PathwayEditorPage.tsx`、`/pathways/new`・`/pathways/:id`): 1 パス 1 ページ。本体と子をローカルの draft
  (`fhir/pathwayHelpers.ts` の `PathwayDraft`)に持ち、「保存」で 1 リクエスト。外側を `<form>` にしない(レジメンと同じ理由)。
  - 基本情報(コード・名称・略称・カナ・診療科・版・入外・予定日数・元ひな型)+ 適応基準・備考(textarea)
  - 対象病名(病名マスタの検索モーダル)
  - **病日カード**(`components/PathwayEventCard.tsx`)を病日順(同じ病日はステップ順)に並べる。病日の数値を変えて blur すると並び直る。
    ケバブに「複製 / 分割 / 削除」(§3.1)。分けた病日のカードにだけ「ステップ名」の欄が出る。
    「＋ 病日」は最大病日 + 1、「＋ 入院前日」は最小病日 − 1(0 は飛ばす)。
  - 病日の中に **OAT ユニットカード**: 見出し行 = 番号 /(複数の病日に続くなら)載っている病日の印 / アウトカム名 / 区分(G/H)/
    重要 / コード体系 + コード / ↑↓ / 削除。本体は
    観察項目の表(名称 / 分類 / コード / 適正値 / 看護観察の選択)とタスクの表(大分類 / 中分類 / 名称 / 結ぶ観察項目 / オーダー雛形)の 2 列。
    タスク行の「＋ オーダー」で雛形モーダル、雛形があれば種別ラベル + 要約 + 編集 / 外す。
  - **概要表**(`components/PathwayOverviewTable.tsx`): 列 = 病日(分けた日はステップごと)、行 = アウトカム + 大分類ごとのタスク。
    行は識別子でまとめ(1 行 = 1 つの続き)、どの日に載るかを ● で示す。［決定］**セルを押すと続きを足す・外す**。足すときは
    足す先より前で最も近い日(無ければ後ろ)の内容を識別子ごと写す(アウトカムなら観察項目・タスク・雛形も)。タスクはそのアウトカムが
    載っている日にしか足せない(セルが押せない)。最後の 1 日を外すときだけ確かめる。凍結中は押せない。
  - **プレビュー**(`components/PathwaySheetPreviewModal.tsx`・`fhir/pathwayPreviewHelpers.ts`): 見出しの「プレビュー」で、編集中の draft を
    適用の木(`PathwayApplicationRecord`)と同じ形に組み、`buildPathwaySheet` でパスシートにして読み取り専用で出す。［決定］FHIR には書かず、
    保存前の内容も映す。実日付は画面の入院日から割り付け、フェーズは開始フェーズから分岐をたどる(既定は先頭 = 標準の経路、選べる)。
    次のフェーズの最初の病日は前のフェーズの最終日の翌日(次のフェーズの適用の既定と同じ)。観察項目に結んでいないタスクは適用と同じく
    「観察項目なし」で包む。セルは予定の印だけ(アウトカム ●・観察項目 ○・タスク ☐)。雛形を持つタスクのセルは種別を添えて押せるようにし、
    `PathwayTaskTemplateModal` を `readOnly`(同じオーダー登録フォームを disabled の fieldset に入れ、種別の変更と「適用」を出さない)で重ねて開く。
    適用フォーム(`PathwayApplyPanel`)の「プレビュー」も同じモーダルで、絞る前の定義を `draftFromPathway` で draft にして渡す。
    日付の初期値はフォームの入院日。次のフェーズの適用では経路の先頭をそのフェーズにし、日付はフェーズの開始日として割り付ける
    (`phaseEventDate`)。フェーズの印が定義に無ければ開始フェーズから出す。
  - **印刷**(`pages/PathwayPrintPage.tsx`、`/pathway-print/:pathwayId`): 見出しの「印刷」で別タブを開く。［決定］帳票レイアウト(ThinReports)ではなく
    ブラウザ印刷にする(病日の列数がパスごとに変わる格子は固定レイアウトに載らない。カルテ印刷と同じ)。保存済みの定義を `draftFromPathway` で draft にし、
    プレビューと同じ `buildPathwayPreview` / `buildPathwaySheet` で組む。［決定］列は `paginatePathwaySheet` で病日の区切りごとに紙へ分ける
    (同じ病日のステップは分けない、列の幅は全部の紙でそろえる、続きの線は紙の端まで引く)。行が縦に収まらなければ次の紙で thead を繰り返す。
    用紙は `<style>` の `@page` で上書きする。下書き・廃止の紙を取り違えないよう、状態を紙ごとの見出しに出す。
  - 運用(状態 / 承認日・承認者 / 有効期間 / 表示順)は凍結中も動かせる。承認済・廃止では内容の fieldset を disabled にする。
    状態の選択肢は承認済なら「下書き」も出す(適用済みならサーバーが 422 で返し、ErrorBanner に出る)。廃止では出さない。
  - 複製は保存済みの内容をサーバー側で写す(新しいコード・下書き・`copied_from_code`、uuid はそのまま)。削除は、患者に適用していない下書きだけ。
- **適用パネル**(`components/PathwayApplyPanel.tsx`、カルテ右ペインの「クリニカルパス」ボタン、`KartePaneState` の `pathway-apply`):
  承認済で有効期間内のパスを名前で探して選ぶ(レジメン適用と同じ picker)。
  - 適用先は入院中の Encounter か入院予定(`usePatientAdmission` / `usePatientPlannedAdmissions`)。既定は入院中、無ければ最初の
    入院予定で、入院日(病日 1)はその Encounter から入れる(予定で日付未定なら当日)。「指定しない」で日付だけの適用もできる。
  - 適応基準の文をそのまま出し、「適応基準を確認した」のチェックが無いと適用できない(ePath の適応基準確認区分 = 1 で記録)。
  - 対象病名は患者の継続中の病名から選ぶ。パスの対象病名(管理番号)と一致するものは既定でチェックし「対象病名」の印を付ける。
    `CarePlan.addresses` に入る。
  - 予定の要約(病日・OAT ユニット・タスクの数)と、病日 → 日付の表を出す(入院日を変えると追随)。
  - ［決定］**同じ入院に同じパスが進行中なら止める**(二重適用)。別のパスが進行中なら注意だけ出して通す(術後に別のパスへ
    移るなど、重なる運用はある)。
  - 登録は `useApplyPathway`(`api/queries.ts`)。来歴は適用の CarePlan を対象に 1 件(author = 依頼医師、enterer = ログイン本人)。
    雛形を持つタスクは「オーダー」区画に積み、同じ transaction で通常のオーダーとして登録する(§5.1)。
- **パスタブ**(`components/KartePathwayTab.tsx`、カルテ左ペインの「パス」、`KARTE_TABS` の `pathway`): 適用したパスを
  **日めくり**(1 病日ずつ、`components/PathwayDayView.tsx`)と、紙のパスシートと同じ**オーバービュー**(病日 × OAT ユニットのシート)で見る。
  - 見出しの右に表示の切り替え「日めくり / オーバービュー」。［決定］既定は適用の状態によらずオーバービュー。
    日めくりは切り替えたときと、病日を指して開いたとき(指示簿の「パスのタスク」、カルテのパス評価のカードの「パス表示」)だけ。
  - 見出し帯: パス名 / 入院日 / 今日が何病日目か(パスの期間外なら病日数)/ 状態(進行中・終了・中止と終了日)/
    進み具合の件数(未評価・バリアンス・未実施。オーバービューのときだけ)。
  - ［決定］**操作は見出しの行(「クリニカルパス」の行)の「全画面」の右にアイコンで並べる**。よく使うので目立たせるが、見出し帯は
    折り返すので帯には置かない(帯の行を増やさない決まり)。並びは「次のフェーズを適用」(候補があるときだけ、強調色)§7.11・
    「予定外を追加」§7.6・「日程の変更」§7.8・「終了・中止」§7.5(終わったパスは「終了の記録」)。名前はすぐ出るツールチップで示す(CSS の `data-tooltip`。ネイティブの title は出るまでが遅い)。
    消す操作(「適用の取り消し」§7.9・「フェーズの取り消し」§7.11)だけ、その右の小さなケバブに畳む。ボタンの高さは表示の切り替えに揃える。
    適用が複数ある入院ではタブで切り替える(化学療法と同じ)。
  - ［決定］**進み具合の件数**(`sheetProgress`): 未評価 = 今日までの病日で達成状態が無いか「未評価」のアウトカムのセル、
    バリアンス = 「未達成」のセル(期間を問わない)、未実施 = 今日までの病日で実施していないタスクのセル(中止したオーダーは除く)。押すとオーバービューの
    その行だけに絞る(未評価・バリアンスはアウトカムと配下の行、未実施はタスクと属するアウトカム。`filterSheetRows`)。
    もう一度押すと解除。0 件の区分は押せない。絞り込みは URL に残さない。
    ［決定］終了・中止したパスは、未評価・未実施を今日ではなく終了日までで数える(その後の病日は行わないため。`progressUntil`)。
    ［決定］**件数はオーバービューでだけ出す**(行を絞る道具なので、日めくりでは出さない。表示を切り替えると絞り込みも外す)。
    ［決定］**絞り込み中の件数は塗りつぶして「×」を添える**。押していない件数は枠線だけにする(グローバルのボタンの地色のままだと
    押した件数と見分けが付かなかった)。
  - タスクの実施(`pathwayTaskPerformedOn`): チェックリストはタスクの Procedure、看護指示はその日の実施記録、
    ［決定］**その他のオーダーを結んだタスクはオーダーが実施済みになれば実施**(部門が実施を記録する)。看護指示を結んだ・
    オーダーが実施済みのタスクは、評価パネルと日めくりのチェックを押せない(`isOrderDrivenTask`)。
    ［事実］部門が受ける種別(注射・検査・処置・手術・輸血・リハビリ・栄養指導・他科依頼)の進み具合は、ServiceRequest の
    `status` ではなく focus でオーダーを指す進捗の Task に持つ(実施してもオーダーは active のまま)。
    ［決定］**オーダーの実施済みと状態の名前は、カルテのカードと同じく種別ごとの Task で決める**(`orderProgressByOrderId`)。
    Task で進み具合を持たない種別(化学療法など)と、取り下げ・誤登録のオーダーは ServiceRequest の `status`。
    処方・食事は与薬・調剤・食事摂取量の記録で決める(§7.18)。
    件数(未実施)、日程の変更・取り消しの「実施済みのオーダー」の判定も同じ値を使う。
  - **日めくり**(`PathwayDayView`): 見出しに「‹ 前の日」/ 病日・見出し(分けた日はステップ名)・日付・「今日」/「次の日 ›」/
    (今日の病日が別にあれば)「今日」。分けた日はステップを 1 枚ずつめくる。既定の病日は今日の病日(分けた日は最初のステップ)、
    期間の前なら最初、後なら今日までの最後の病日(`defaultDayEventId`)。
    - その病日のアウトカムをカードで縦に並べる(重要は左に赤い線)。カードの見出しに達成状態の 3 択と「記載」(記載があれば
      「記載あり」)。本体は観察項目(名称 / 適正値 / 入力欄 / 候補)とタスク(チェック / 分類 / 名称 / オーダーの状態)。
      オーダーを結んだタスクの名称を押すと、オーバービューのセルと同じオーダー詳細(看護指示は実施入力)が開く。
    - ［決定］**達成状態・実績・タスクの実施は日めくりでまとめて入れ、記載(SOAP・自由記載)は評価モーダルで書く**。
      入力中の値はアウトカムごとに持ち、病日をめくっても残る。「記録(n 件)」で**変えたアウトカムの分だけ**を 1 transaction にまとめる
      (`buildPathwayEvaluationBundle` をアウトカムごとに組んで entry をつなぐ)。
    - 見出しの右の「記録日時」は開いている病日のもので、既定は §7.4。総合評価・達成状態・実績・タスクの実施に同じ日時を使う。
      病日ごとに持つので、何日分かを続けて入れて 1 回で記録しても、それぞれの病日の日時になる。
    - ［決定］記録していない入力があるときに、オーバービュー・別の適用・カルテの別のタブ・別の画面へ移ると、破棄してよいかを確かめる
      (`useUnsavedGuard` の `leavesOn`、`staysOnPathwayDay`)。病日をめくる・全画面にするだけなら確かめない。
    - 変えたアウトカムの「記載」は押せない(評価モーダルは保存済みの値で開くので、入力中の値と食い違わないようにする。記録してから開く)。
    - 全画面でも 1100px で止めて中央に置く。
  - 列 = 病日(番号・定義の見出し・実日付)。同じ病日を分けたパスでは、病日の見出しをまとめ(colSpan)、その下にステップ名の段を足す。
    今日の列(分けた日はステップ全部)を強調し、過ぎた列は薄くする。行の見出し列と病日の見出し行は
    貼り付け(sticky)、列が多ければ表の中だけ横に送る。見出し帯の「病日 N 日分」はステップを数えない。
  - ［決定］**列幅は表の幅に合わせて広げる**: (表の幅 − 行の見出し列 − 右端の詰め物の余白)÷ 列の数 − セルの余白(16px)を
    96〜180px に収める。収まらなければ 96px のまま表の中だけ横に送り、広い画面でも 180px で止めて残りは詰め物にする。
    自動化のタブでは ResizeObserver が発火しないことがあるので、描画のたびと画面の大きさが変わったときに同期で測る。
  - ［決定］**開いたときの位置**: オーバービューを開いた(適用・表示・絞り込みを切り替えた)ときに、今日の列が行の見出し列のすぐ右に来るよう
    横に送り、今日まだ評価していない最初のアウトカムの行へ縦に送る。
  - 行 = OAT ユニットを見出し行(重要は ★)にして、その下に観察項目、次にタスク(分類のバッジ付き)。［決定］**同じ識別子**の
    アウトカム(続き)は 1 行にまとめ、その病日にだけ載るものは該当列だけにセルが入る(`fhir/pathwaySheetHelpers.ts`)。
    観察項目・タスクも識別子でまとめる。名前が同じでも識別子が違えば別の行(続きになる前に作った適用は、日ごとに別の行のまま)。
  - ［決定］**続いている行はセルの中に線と矢印を引く**(`SeriesLink`)。同じ行で隣の列(病日・ステップ)にもセルがあれば、中身の左右に
    線を置いてセルの余白まで伸ばし、隣のセルの線とつなげる。続きの最後のセルは中身の手前で右向きの矢じりにする(紙のパスシートで
    日をまたいで引く矢印)。アウトカムのチップ・観察項目の ○ / 実績値・タスクの ☐ / ☑ のどれにも同じ線を引き、線は本文色(`--text`)。
    間の列に載らない日があれば線は切れる。
  - タスクのセルの ☑: チェックリストはタスクの Procedure の状態。［決定］**看護指示を結んだタスクは、その日の実施記録があれば ☑**
    (`useNursingPerformsOf`、判定は `pathwayTaskPerformedOn`)。続く病日にまたがる 1 件の指示を日ごとに記録するため。
    評価パネルのタスクのチェックも同じ判定で、看護指示を結んだタスクは押せない(実施はセルから開く実施入力で記録する)。
    ［決定］**リハビリ・栄養指導を結んだタスクも、その日の実施記録があれば ☑**。1 つのオーダーの期間中に実施を積み上げ、
    進捗の Task は受付済のまま動かない(終了で completed)ため、Task では日ごとの実施が分からない(`OrderProgress.performedDates`)。
    日程の変更・取り消しは、実施記録が 1 件でもあれば「実施済みのオーダー」として止める(`orderHasPerformed`)。
    「観察項目なし」で包んだだけの観察項目は行にしない。
  - セル: アウトカム行は 達成 / 未達成 / 未評価、観察項目行は予定(○)、タスク行は ☐ / ☑ と、雛形から出したオーダーの
    状態(種別ごとの Task の名前。依頼済・受付済・実施済・中止 など)。
  - ［決定］**アウトカムの値は枠線付きのチップ**にする(カルテのバッジと同じ語彙)。押せると分かるのがホバーしたときだけだと
    観察項目のセルと区別が付かないため。枠は文字と同じ色にして達成 / 未達成 / 未評価の色分けをそのまま使う。
    列の地色は今日・過去の病日が使っているので、押せる印に地色は使わない。タスクは ☐ / ☑ 自体が押せる印になるので
    チップにしない。ホバーとキーボードのフォーカスではセルに地色を敷き、フォーカスのときは内側に枠も出す。
  - **全画面**: 経過表と同じ作法。見出し帯の「全画面」で患者情報の下からビューポートの下端まで広げ、Escape か
    「全画面終了」で戻る。view は「適用の id[~day|~sheet][@病日の id][!]」(`parsePathwaySheetView`)で、表示の切り替え・
    日めくりで開いている病日・全画面も含めてリロード・共有で同じ状態が開く。適用を切り替えると表示と病日は既定に戻る。
    全画面では行の見出し列を広く取る(220px → 320px)。
  - 読みは `usePathwayApplicationTree`: `CarePlan?part-of=適用&_revinclude=Procedure:based-on&_include:iterate=Procedure:based-on`
    `&_revinclude:iterate=Task:focus,Procedure:based-on` の 1 回で木・タスク・オーダーのヘッダ・オーダーの進捗の Task・
    オーダーの実施記録まで揃える。［事実］上流は `_revinclude:iterate` を 2 つ並べると最後の 1 つしか効かない(カンマで 1 つにすると両方返る)。
    実施記録(オーダーを basedOn で指す Procedure)はパスのタスク(CarePlan を basedOn で指す Procedure)と分けて持つ。
    オーダーの詳細(実施入力を含む)と看護指示の実施入力は種別ごとの一覧だけを読み直すので、
    ［決定］パスタブから開いたそれらのモーダルを閉じたときに木を読み直す。
  - ［決定］定義の並び(display_order)を**ローカル拡張 `pathway-display-order`** で OAT ユニット・観察項目・タスクに持ち越す。
    CarePlan にも Procedure にも並びの要素が無く id は uuid なので、無いとシートの行が定義と違う順になる。EP12 出力では落とす。
  - **セルを押したときに開くものは行の種類で決まる**(2026-09-13 に変更)。［決定］**どれもモーダルで開く**(右ペインは使わない)。
    このタブだけが全画面を持つので、右ペインと使い分けると同じ操作で開く場所が変わってしまう。
    - アウトカムの行 → 評価入力(`PathwayEvaluatePanel`)。記録するとシートに達成 / 未達成(バリアンスは赤)、実績値、☑ が出る(§7.4)。
    - タスクの行 → そのタスクに結んだオーダーの詳細(`PathwayOrderModal`。中身はカルテのカードの「詳細表示」と同じ
      `KarteDetailModal`)。看護指示だけは詳細ではなく指示簿と同じ実施入力(`NursingPerformModal`、過去の病日から開いたときは
      その日の時刻で記録を始める)。オーダーを持たないタスクは `PathwayTaskPanel` で実施 / 未実施を 1 件だけ記録する
      (Procedure の PUT のみ。評価には触れない)。
    - 観察項目の行 → 押せない(実績値はアウトカムの評価の中で入れる)。
  - **適正値**: 観察項目の行見出しに、名前に続けて適正値を控えめな文字で添える(§7.7)。同じ観察項目でも病日によって
    適正値が違えば行見出しには出さず、各セルのツールチップ(「適正値: …」)で見る。行見出しのツールチップにも入る。
  - **オーダー詳細からの導線**: 下に「編集」と「実施入力」を添える(`KarteDetailModal` の `actions`)。
    - 編集 → そのオーダーの編集フォームを右ペインで開く(フォームは右ペインにしか無いので、全画面なら抜けてから開く)。
    - 実施入力 → 注射・輸血と、部門の一覧に実施入力がある種別(放射線・生理・内視鏡・処置・手術・リハビリ・栄養指導。2026-09-14 に拡大)。
      中止・誤登録のオーダーには出さない。部門の種別は実施済・中止、リハビリ・栄養指導は終了・中止なら出さない。
      ［決定］**部門の受付(手術は入室)を済ませていなくても実施できる**。パスの流れを部門の操作待ちで止めないため。
      モーダルと登録は部門の一覧と同じものを使う(`PathwayOrderModal` のローダーが、オーダーの実施日の部門一覧から同じ行を引いて渡す)。
      - 放射線・生理・内視鏡・処置: 項目マスタで実施入力が要らない項目だけなら、部門の一覧と同じく記録を作らず Task を実施済にする
        (パスからは「実施済にしますか？」で確かめてから)。Task は依頼済から実施済へ直接進み、executionPeriod は start = end = 押した時刻。
      - 手術: 手術一覧は予定日時(occurrenceDateTime)の日で引くので、日程未定の申込は開けない(その旨を出す)。
      - リハビリ・栄養指導: 1 回ぶんの実施を登録する。実施日の初期値は開いたセルの日付(先の日なら今日)。進捗の Task が依頼済
        (または無い)なら、同じ transaction で受付済にする(`acceptTask`。完了にはしない)。
      - 一覧にオーダーの行が見つからない(実施日が変わった・日付が無い)ときは、その旨を出して開かない。
  - Escape は重なりの外側から閉じる(実施入力 → オーダー詳細 → 全画面)。`Modal` と全画面が `useEscapeClose`
    (`hooks/`)に開いた順で載るので、タブや `PathwayOrderModal` は自分では Escape を見ない。
  - アウトカムの行は開閉できる(観察項目とタスクを畳む)。評価の済んだアウトカム(載っている病日すべてに評価がある)は
    畳んだ状態で開き、手で開け閉めした状態は適用を切り替えるまで残る。
  - モーダルに揃えたので、全画面でも通常でも同じ場所に開く。記録すればモーダルだけ閉じ、シートはそのままで次のセルへ進める。
    右ペインの `pathway-evaluate` / `pathway-task` は使わなくなったので消した(パスの適用は右ペインのボタンから始まるので残す)。
- **カルテのカード「パス評価」**(`fhir/pathwayKarteHelpers.ts`、`api/queries.ts` の `useKartePathwayEvaluations`、
  `fhir/karteTimeline.ts` の種別 `pathway-evaluation`、`components/KarteTimeline.tsx`): 記載のあるアウトカムの評価をカルテの
  タイムラインにカードで出す。
  - ［決定］**記載(S/O/A/P・自由記載・コメント)のある評価だけ**を出す。達成状態だけの評価は出さない(推移はパスタブで読み、
    カルテに 1 件ずつ並べると診療記録が埋もれる)。
  - ［決定］**カードは記録日時の日に置く**(記録日時の既定は §7.4。過ぎた病日の評価はその病日の日に並ぶ)。どのパスのどの病日の評価かは本文の先頭に出す。
  - 見出し: 種別「パス評価」/ アウトカム名 / パスの印(ツールチップにパス名)/ 記録時刻・達成状態・記録者。本文: パス名・病日と日付
    (未達成なら「未達成(バリアンス)」を赤で添える)/ 書いた S/O/A/P / 自由記載 / コメント。
  - メニューは「FHIR JSON 表示」「パス表示」だけ。［決定］**詳細表示・編集・削除は持たない**(カードに中身が全部出る。記載の書き直しは
    パスタブの評価で行い、評価はアウトカムの記録なのでカードからは消させない)。「パス表示」はパスタブをその病日の日めくりで開く
    (分割表示なら下のペイン。履歴に積むので戻るでカルテに戻る)。
  - 左端のペインの種別に「パス評価」を足した(`PLAIN_KINDS`・URL の `card`)。
  - 読み(患者ぶん全部。1 人で数十件なのでページングしない): `Observation?patient&category=パスの印&code=判定` と、
    その basedOn の OAT ユニットを `CarePlan?_id=…&_include=CarePlan:part-of`(祖先の病日・適用も揃う)。Observation の
    based-on は上流で include できないので 2 回に分けた。全部読んであるので、タイムラインの表示範囲の計算(カットオフ)には
    加わらず、評価の日付は診療日ペインにも最初から並べる。プロブレムで絞り込んでいるときは出さない(評価はプロブレムを指さない)。
  - キーは評価の記録(`useRecordPathwayEvaluation`)が読み直す `["Observation", "search", "pathway"]` 配下に置き、記録すると
    カードも読み直される。
- **看護の指示簿の「パスのタスク」**(`components/PathwayWardTasks.tsx`、`pages/NursingWorklistPage.tsx` の看護指示の表の下):
  病棟と基準日で、その病棟に入院している患者の、基準日の病日に置かれた**オーダーを持たないタスク**(観察・説明・文書など)を
  患者ごとに並べ、その場で実施にする。
  - ［決定］**対象はオーダーを持たないタスクだけ**。雛形から出したタスクは、看護指示なら同じ画面の上の表に、その他は各部門の画面に
    出るので重ねない。適用時にオーダーを外したタスク(雛形の種別の拡張を持つもの)も出さない(することにしなかった仕事なので)。
    進行中の適用だけを出す(`parsePathwayWardTasks`)。
  - 病棟の患者は、その日の入院(`useInpatientEncounters`)のベッドから病棟を引いて決める(`useBedWardIndex`。上の表と違い
    看護指示の ward 検索は使えない)。
  - 読み(`usePathwayWardTasks`)は 2 回: `CarePlan?category=病日&date=基準日&subject=患者(カンマ OR)&_include=CarePlan:part-of`
    で病日と適用の根、`CarePlan?part-of=病日(カンマ OR、10 件ずつ)&_revinclude=Procedure:based-on` で子孫とタスク。
  - 列は 実施(チェック)/ 分類 / タスク / アウトカム / 病日 / 実施者(実施済みなら氏名と時刻)。患者の見出し行に病室・氏名・パス名。
    氏名からカルテのパスタブをその病日の日めくりで開く。実施済みの行は薄くする。見出しに未実施の件数。
  - ［決定］**指示受けは要らないので「未指示受け」のビューでは出さない**。「実施予定」では未実施だけ、「全指示」ではすべて出す。
  - チェックで実施 / 未実施を切り替える(`buildPathwayTaskBundle`。パスタブのタスクの記録と同じ Procedure の PUT)。記録日時は
    基準日が今日なら今の時刻、別の日ならその日の今の時刻(指示簿の実施入力と同じ)、実施者はログイン本人。
- **入院患者一覧の「パス」列と患者ヘッダのパス**(`components/PathwayNameLinks.tsx`、`pages/InpatientListPage.tsx`、
  `components/PatientHeader.tsx`): 患者を開かずに、パス適用中かを見る。
  - ［決定］**進行中のパスの名前だけを出す**。病日・未評価件数・バリアンス・終了漏れの印まで並べると、患者帯も一覧も横に長くなり過ぎた。
    それらはパスタブで読む。長い名前は省略してホバーで全文、複数あれば間を空けて並べる。
  - 最終病日を過ぎても進行中のパスは、名前の色だけを警告色にする(幅は変えない)。ホバーに「最終病日 … を過ぎています」。§7.17。
  - 一覧は「パス」の 1 列(入院日と特記事項の間)。パスの無い患者は「-」。基準日によらず、いま進行中の適用を出す。
  - 名前からカルテのパスタブをその適用で開く(表示は既定のオーバービュー)。
  - 読み: 一覧は `useActivePathwaysByPatient`(`CarePlan?subject=患者(カンマ OR)&category=パスの印&part-of:missing=true&status=active`
    の 1 回。絞り込みで読み直さないよう病棟の床にいる患者全員で引く)。患者ヘッダはパスタブと同じ `usePathwayApplications` を
    進行中で絞る。キーはどちらも CarePlan 配下(終了・中止・取り消しで読み直される)。
- **評価パネル**(`components/PathwayEvaluatePanel.tsx`): 見出しにパス名・病日・日付・アウトカム名。区画は 観察項目(名称・適正値・実績値)/
  タスク(実施のチェックと雛形のオーダーの状態)/ アウトカム評価(達成 / 未達成(バリアンス)/ 未評価、S・O・A・P、コメント、記録日時)。
  保存済みの値は開いたときに復元され、「記録」で 1 transaction。

## 7. 適用の FHIR 構造(第 2 段階)

1 回の適用は **CarePlan の木**で表す。実装は `fhir/pathwayApplyHelpers.ts`。

```text
CarePlan(適用)                 partOf 無し = 木の根
  └ CarePlan(病日)             partOf = [適用]
      └ CarePlan(OAT ユニット)  partOf = [適用, 病日]
          └ CarePlan(観察項目)   partOf = [適用, 病日, OAT ユニット]、goal → Goal(適正値。§7.7)
              └ Procedure(タスク) basedOn = [観察項目]
```

- ［決定］子孫は **partOf に祖先すべて**を並べる(ePath の identifier が祖先を連結するのと同じ考え方)。
  適用を指す 1 回の検索 `part-of=CarePlan/{適用の id}` で木全体が引け、根は `part-of:missing=true` で引ける。
- ［決定］参照は **Procedure → 観察項目の一方向だけ**書く。ePath は観察項目側にも `activity.outcomeReference` で
  タスクを持たせるが、同じ transaction の中で相互参照になる。読みは `_revinclude=Procedure:based-on` で足りるので、
  EP12 出力のときに `Procedure.basedOn` から組み立て直す(第 3 段階)。
- ［決定］**タスクは適用の時点で「未実施」(`status = preparation`)の Procedure として置く**。パスシートは「その日に
  何をする予定か」を出すものなので、予定が FHIR 側に無いと定義マスタを読み直さないとシートが描けない。
  実施したら `completed` にして `performedDateTime` を入れる。予定日は拡張 `EPathProcedureTaskPlannedDateTime`。
- ［決定］**アウトカムの Goal と評価 Observation は適用時には作らない**(観察項目の適正値の Goal だけは計画の一部なので作る。§7.7)。アウトカムの達成・未達成は評価したときに生まれる記録で、
  計画の一部ではない(§8 の第 2 段階で実装)。
- ［決定］観察項目に結んでいないタスクは、ePath の規則どおり「観察項目なし」(コード `ZZZZZZZZZZ`)の観察項目 CarePlan で
  包む。識別子の観察項目部分にも `ZZZZZZZZZZ` を使う。
- ［決定］どの階層かを **category のローカルコード**で示す(`care-plan-type|clinical-pathway` と
  `pathway-level|apply|event|oat-unit|assessment`)。partOf の本数でも導けるが、木を全部読まないと分からない。
  階層コードがあれば「この患者のパス適用一覧」も「その日の OAT ユニット」も 1 回の検索で引ける。EP12 出力では落とす。

### 7.1 識別子(ePath)

`{保険医療機関番号}.{適用uuid}` を先頭に、階層ごとにピリオドで連ねる。

| 階層 | identifier.system | value |
|---|---|---|
| 適用 | `…/IdSystem/apply-id` | `{施設コード}.{適用uuid}` |
| 病日 | `…/IdSystem/event-id` | `….{病日[-パスステップ]}` |
| OAT ユニット | `…/IdSystem/oat-unit-id` | `….{unit_key}[-{リピート番号}]` |
| 観察項目 | `…/IdSystem/assessment-id` | `….{assessment_key}` |
| タスク | `…/IdSystem/task-id` | `….{task_key}` |
| 病日の総合評価 | `…/IdSystem/observation-comp-assessment-id` | 病日の識別子と同じ値(§7.12) |

`unit_key` / `assessment_key` / `task_key` は定義マスタの uuid(§3)。定義を直しても同じアウトカムを追える。
適用の CarePlan にはローカル拡張 `pathway-version`(valueString = 適用した時点の `version`)を焼く(§7.12)。

### 7.2 病日 → 実日付

入院日を 1、入院前日を -1 とし 0 は使わないので、正の病日は `入院日 + (病日 − 1)`、負の病日は `入院日 + 病日`。
病日の CarePlan は `period.start = period.end = その日` にする(`date` 検索の包含で「その日」が引ける)。

### 7.3 規模

サンプルのパス(5 病日・OAT ユニット 14・観察項目 43・タスク 50)で **1 回の適用が 126 リソース**
(CarePlan 76 + Procedure 50)になる。観察項目の適正値の Goal(§7.7)を足した 2026-09-13 以降は、43 件すべてに
適正値があるので **169 リソース**(雛形のオーダーは別)。続きと分割の形に作り直した後(§3.1)は 6 病日・OAT ユニット 22・
観察項目 46・タスク 58 で、**196 リソース**(CarePlan 92 + Goal 46 + Procedure 58)とオーダーのヘッダ 32 件。観察項目に結ばないタスクを包む空の観察項目が 13 件増えるため、
CarePlan は定義の 1 + 5 + 14 + 43 = 63 ではなく 76。上流の transaction に件数の上限は無い。

### 7.4 日次評価(1 病日 × 1 OAT ユニット)

実装は `fhir/pathwayEvaluationHelpers.ts`。シートのアウトカムのセルからモーダル(`components/PathwayEvaluatePanel.tsx`)を開き、
観察項目の実績値・タスクの実施・アウトカムの達成状態と記載を 1 回で記録する。記載は **SOAP と自由記載を選べ**、どちらも
テンプレートから書ける。

- ［決定］**記録日時の既定は病日に合わせる**(`recordDateTimeOn`)。今日と先の病日は今、過ぎた病日はその日の今の時刻。あとから入れた
  観察や実施が、入れた日のものにならないようにする。評価モーダル・総合評価・タスクの実施・日めくりで同じで、どれも欄で直せる。
- ［決定］評価モーダルと総合評価は**開いた時点の内容に固定する**(`useEditSnapshot`)。窓に戻ったときの読み直しで書きかけを消さず、
  その間にほかの人が記録していれば保存は 412 で止まる。

```text
Goal(アウトカム)             identifier outcome-goal-id = OAT ユニットの識別子、lifecycleStatus completed(評価済)/ active、
                            achievementStatus = EPathStateOfAchievementCS 1 達成 / 2 未達成(バリアンス) / 3 未評価、
                            description.text = アウトカム名、statusDate、outcomeReference → 評価の Observation
CarePlan(OAT ユニット).goal → Goal(初回の記録で PUT して足す)
Observation(評価)            identifier observation-evaluation-id、code = EPathEvaluationItemCS|judgement、
                            valueCodeableConcept = 達成状態、note = コメント、
                            component = S / O / A / P(SOAP)または comp-assessment(自由記載)の valueString、
                            component.extension pathway-evaluation-template → QuestionnaireResponse(テンプレートから書いたとき)、
                            basedOn → CarePlan(OAT ユニット)、effectiveDateTime、performer
QuestionnaireResponse       テンプレートの回答。評価と同じ transaction で書き、外れたら消す
Observation(観察項目の実績)   identifier observation-result-id、code = 観察項目のコード + text、value[x] は表現タイプで決まる、
                            basedOn → CarePlan(観察項目)
Procedure(タスク)            status completed(実施)/ preparation(未実施)、performedDateTime、performer.actor
```

- ［決定］評価・実績の Observation は **Goal に contained せず独立のリソース**にする。検索で読めて、シートは
  `Observation?patient=X&category=care-plan-type|clinical-pathway` の 1 回で全部引ける(category の先頭にパスの印を置く。
  上流は category の先頭しか索引しない)。EP12 出力で contained に畳む(第 3 段階)。
- ［決定］Goal は「評価したとき」に作る(適用時には作らない)。初回は Goal と評価 Observation を POST し、OAT ユニットの
  CarePlan に goal を足す PUT を同じ transaction に入れる。2 回目以降は評価 Observation を新しく POST し、Goal を最新で PUT する(§7.16)。
- ［決定］観察項目の実績は**値が入っていて前回と変わったものだけ**記録し、消しても前の記録は残す(§7.16)。表現タイプは看護観察(MEDIS)に結んだ観察項目なら
  マスタの表現タイプ(数値 / 列挙 / 文字 / 2 数値 / 血圧)、それ以外は文字。入力欄は看護の実施入力と同じ `ObservationInput`。
  看護観察の管理番号は適用時に観察項目の CarePlan.category へ MEDIS の体系で写しておく。
- ［決定］タスクは状態が変わったものだけ PUT。実施にすると performedDateTime と performer が入り、戻すと消える。
- ［決定］**記載の形式は SOAP と自由記載の 2 つ**。ePath の評価項目区分(`EPathEvaluationItemCS`)は S / O / A / P と
  総合評価(`comp-assessment`)を持つので、自由記載は総合評価のコードに載せる。形式は保存した component から読み戻す
  (`comp-assessment` があれば自由記載)。形式を変えて記録し直すと、前の形式の component は消える。
- ［決定］**テンプレートは記載欄ごとに結ぶ**(SOAP なら S / O / A / P の 4 つを別々に、自由記載なら 1 つ)。差し込みは
  他のオーダーと同じ `TemplateEntryModal` + `TemplateTextField` で、平文が欄に入り、回答の QuestionnaireResponse を
  評価と同じ transaction に積む。参照は component の拡張 `pathway-evaluation-template` に置く。
- ［決定］**テンプレートを結んだ欄は読み取り専用**。書き換えは「テンプレート編集」から。「解除」すると平文だけが残って
  手で直せるようになり、外れた QuestionnaireResponse は記録時に DELETE する(記載を空にしたときも同じ)。
- ［決定］**実績値の候補**(`assessmentCandidate`): 看護観察に結んだ観察項目には、その病日の経過表の値のうち最後に記録したものを
  「37.1℃(09:30)」のボタンで出し、押すと入力欄に入る(評価モーダルと日めくりの両方)。バイタル(体温・脈拍・SpO2・呼吸数・身長・
  体重・血圧)は看護観察の管理番号から LOINC を引き(`nursingVitalCodeOf`)、手入力のバイタルと看護観察の記録のどちらからも読む。
  収縮期・拡張期の単独項目(31001848 / 31001849)は血圧の内訳から読む。それ以外の看護観察は同じ管理番号の記録から読む。
  読みは経過表と同じ `useVitalFlowsheet`(その日だけ)。候補は入力を助けるだけで、パスの実績は押して記録したときに作る。
- 記録者はログイン本人(`useCurrentPractitioner`)。ePath の Goal AssessmentExecution の達成状態(観察項目ごとの達成)は、
  基準(§7.15)のある観察項目だけ実績値から導いて適正値の Goal に書く。

### 7.5 パスの終了・中止

実装は `fhir/pathwayCloseHelpers.ts` と `components/PathwayClosePanel.tsx`。シートの見出し帯の「終了・中止」から
モーダルで開く。ePath の「パス適用情報 目標・評価情報」(`EPath Goal EPathApply`)に倣う。

```text
CarePlan(適用)  status = completed(終了)/ revoked(中止)、period.end = 終了日
Goal(適用)      identifier apply-goal-id = 適用の識別子(施設コード.適用uuid)、lifecycleStatus = completed / cancelled、
                拡張 EPathGoalStatusReason = EPathPathClosingTypeCS(1 終了 / 2 中止)、statusDate = 終了日、
                description.text = 施設パス名、subject → 患者、note = 中止理由・総合評価
```

- ［事実］IG では終了区分の ValueSet(`EPathPathClosingTypeVS`)が拡張 `EPathGoalStatusReason`(名前は「パス中止理由」)に
  束縛されている。区分のコードはこの拡張に載せ、`lifecycleStatus` は FHIR 側の語(completed / cancelled)で同じことを表す。
- ［決定］**中止理由の自由文と総合評価はどちらも `Goal.note`**(マスタから選んだ理由は §7.20 の拡張)。ePath は理由をコードで持たせる作りではないので、
  理由の側は「中止理由: 」で始めて見分ける(読み戻しも同じ規則)。
- ［決定］**未実施のタスクはそのまま残す**。その日に何をする予定だったかはパスシートの記録なので、終了で消さない。
  タスクから出したオーダーの中止と、未評価のアウトカムの評価は、同じモーダルで一緒に行う(§7.17)。
- ［決定］**取り消し(進行中に戻す)は Goal を消す**。CarePlan を active に戻して period.end を落とす。「終わったことにした」
  記録は経過ではなく入力の訂正なので残さない。
- 終了・中止すると適用は `active` でなくなるので、同じ入院に同じパスを当て直せる(二重適用のガードは active だけを見る)。
- 読みは `Goal?identifier=apply-goal-id|{適用の識別子}` の 1 回(`usePathwayApplyGoal`)。木の検索には根が入らないので別に引く。

### 7.6 予定外の OAT ユニットの追加

実装は `fhir/pathwayApplyHelpers.ts` の `buildUnplannedUnitBundle` と `components/PathwayUnplannedPanel.tsx`。
シートの見出し帯の「予定外を追加」からモーダルで開き、病日を選んでアウトカムを 1 件足す(観察項目・タスクは任意)。

- ［決定］**予定どおりのアウトカムと同じ形**で作り、`EPathCarePlanUnplannedKind` だけを `Y` にする。シートは同じ行として
  扱え、日次評価(§7.4)の仕組みがそのまま効く(セルに「予定外」の印が出る)。
- 識別子は定義マスタを介さないので `unit_key` にその場の uuid を振る(`{病日の識別子}.{uuid}`)。観察項目・タスクも同じ。
- タスクは定義と同じく「観察項目なし」(`ZZZZZZZZZZ`)の観察項目で包む。入力した観察項目とタスクを結ぶ画面は持たない。
- ［決定］タスクには**適用パネルと同じ器でオーダーを付けられる**(`ORDER_SET_TYPES`。病名だけは外す)。種別を選ぶとその
  オーダー登録フォームがタスクの下に開き、「追加」で計画の木とオーダーを **1 つの transaction** にまとめて登録する。
  違うのは雛形が無いことだけで、フォームは空の値(`emptyValues`)から始める。既定の種別はタスク分類から決まる
  (`defaultOrderTypeOfTask`)が、分類を変えて追随するのは既にオーダーを付けている行だけ。
- ［決定］オーダーの印は**適用のときと同じ**(`stampPathwayOrders`)。束ねる uuid も適用の識別子の後半をそのまま使うので、
  予定どおりのオーダーと同じ束に入る。タスクの Procedure は `basedOn` でそのオーダーのヘッダも指し、シートにオーダーの
  状態が出る。来歴(代行なら承認待ちの通知も)は通常のオーダーと同じ。
- ［事実］開始日は選んだ病日の日付を `bulkStartDate` で入れる。**フォームの中で後から足した明細**(処置・内視鏡の単独枠など、
  行ごとに日付を持つもの)はフォーム側の既定である当日になるので、必要なら病日を選び直すか行の日付を直す。
- 並び順はその病日の末尾(`pathway-display-order` = 既にあるアウトカムの数 + 1)。
- 終了・中止したパスには足せない(「予定外を追加」は進行中のときだけ出す)。
- ［決定］オーダーのフォームがテンプレート記入などのモーダルを重ねている間は、**Escape で予定外の入力を閉じない**
  (入力中の値を失わせない)。Escape は重ねたモーダルを先に閉じ、もう一度押したときに予定外の入力を閉じる。

### 7.7 観察項目の適正値

実装は `fhir/pathwayApplyHelpers.ts` の `buildAssessmentGoal`。定義の観察項目の適正値(`proper_value`)を適用後に持ち越し、
評価する人が判断の基準をシートと評価パネルで見られるようにする。

```text
CarePlan(観察項目).goal → Goal  identifier assessment-goal-id = 観察項目の識別子、lifecycleStatus active、
                               description.text = 観察項目名、subject → 患者、
                               target.measure = 観察項目のコード(BOM / ローカル)+ text、target.detailString = 適正値
```

- ［事実］ePath の CarePlan(観察項目)には適正値の要素が無い。IG が適正値を持たせているのは、定義側の
  `EPathPlanDefinitionAssessmentActionExtensions` の `ProperValue` と、適用後の `EPath Goal AssessmentExecution` の
  `target.detail[x]`(「観察項目の評価基準となる適正値」)だけ。
- ［決定］**適正値の Goal は適用の時点で作る**。アウトカムの Goal(§7.4)は評価で生まれる記録だが、適正値は計画の一部で、
  実績値からは導けない。適正値の無い観察項目には作らない。「観察項目なし」で包んだだけの観察項目にも作らない。
- ［決定］構造化した基準(§7.15)は target を分けて持つ。数値は `detailRange`(low / high の片方だけでもよい)、列挙は許容値ごとに
  `detailCodeableConcept.text`。1 番目の target の `detailString` は表示用の文言(空なら基準から作る「60〜100回/分」「－・±」)。
- ［決定］観察項目ごとの達成状態は、基準のある観察項目だけ評価のときに実績値から導いて `achievementStatus` に書く(§7.15)。
- 参照は CarePlan → Goal の一方向で、同じ transaction の中で Goal を先に積む。読みはシートの木の検索に既にある
  `_include=CarePlan:goal` でアウトカムの Goal と一緒に届き、`parsePathwayApplication` が観察項目の `properValue` に入れる。
- 予定外の追加(§7.6)の観察項目は名称だけなので、適正値を持たない。
- 定義を直しても適用済みの Goal は変わらない(適用した時点の基準で評価する)。

### 7.8 日程の変更

実装は `fhir/pathwayScheduleHelpers.ts` の `planPathwayShift` / `buildPathwayShiftBundle` と `components/PathwaySchedulePanel.tsx`。
シートの見出し帯のケバブ(進行中のときだけ)から「日程の変更」をモーダルで開き、起点の病日と、その病日の新しい日付を選ぶ。
起点から後ろの病日をまとめて同じ日数だけずらす(入院日・手術日が動いたとき)。

- 書き換えるもの(1 transaction、`useShiftPathwaySchedule`): 起点から後ろの病日の CarePlan の `period`、その病日のタスクの
  Procedure の予定日の拡張、起点が最初の病日なら適用の CarePlan の `period.start`、看護指示・食事のオーダーの開始・終了。
  オーダーを書き換えるので、オーダーの来歴(UPDATE。代行なら承認待ちの通知も)を付ける。
- 既定の起点は、評価・実施の記録がある最後の病日の次(記録が無ければ最初の病日)。新しい日付の既定は起点の今の日付。
- ［決定］**記録のある病日はずらさない**。起点から後ろに評価(アウトカムの Goal・評価・観察項目の実績)、実施済みのタスク、
  看護指示・食事摂取量の記録(起点の日付以降)、実施済みのオーダーがあれば、理由を並べて変更させない。記録の日付と病日が食い違うため。
  前の病日と同じか前の日付(同じ病日のステップどうしは前の日付)にもできない。
- ［決定］**オーダーは看護指示と食事だけ自動でずらす**(日付がヘッダの ServiceRequest 1 本で完結する)。適用の木全体の看護指示・食事の
  うち、開始日が起点の今の日付以降のものは開始をずらし、終了日は後ろへずらすときは起点の前日以降、前へずらすときは起点以降のものを
  ずらす(後ろへずらして空いた日は、前日までの食事・安静度・指示がそのまま続く)。前へずらして終了が開始より前になれば開始の日に揃える。
- ［決定］**その他の種別(注射・検査・手術・処置・栄養指導など)は自動では触らない**。明細・予約・部門の受付を伴い、日付の持ち方も
  種別ごとに違うため。モーダルに「日付を直すオーダー」として今の開始日 → 新しい病日の日付を並べ、変更後はシートのセルに
  **「日付違い」**(開始日をツールチップ)が出る。セルからオーダー詳細 →「編集」で直す。
- 「日付違い」は、そのオーダーが最初に載る病日の日付とオーダーの開始日(`occurrenceDateTime` / `occurrencePeriod.start` の日付)が
  違い、終わって(実施済・中止・誤登録)いないときに出す。予約で開始日が病日と違うオーダーにも出る。

### 7.9 適用の取り消し

実装は `planPathwayCancel` / `buildPathwayTreeDeleteBundle`(同じファイル)、`components/PathwayCancelPanel.tsx`、
`api/queries.ts` の `useCancelPathwayApplication`。見出し帯のケバブの「適用の取り消し」からモーダルで開く。

- ［決定］**取り消せるのは、何も記録していない進行中の適用だけ**。評価、実施済みのタスク、看護指示の実施記録、与薬・食事摂取量の記録、実施済みのオーダー、
  部門が受け付けた(Task が accepted / in-progress / on-hold / ready / completed)オーダーがあれば、理由を並べて取り消させない。
  記録のある適用は中止にする(記録を消さない)。
- 消すもの: 雛形から出したオーダー(予定外で付けたものも)、計画の木の CarePlan、タスクの Procedure、観察項目の Goal。
  適用とオーダーの来歴(Provenance)は残す(誰が適用したかの記録)。
- ［決定］**オーダーはカルテのカードの削除と同じ種別ごとの処理で消す**(明細・予約の取消と枠の解放・テンプレートの記入・
  回答済み他科依頼の拒否は各種別に任せる)。看護指示は普段は中止で残すが、ここでは指示と指示受けの Task を消す。
- ［決定］**種別ごとの削除の hook は使わず、その本体(`delete…Request`)を順に呼び、読み直しは最後に 1 回**。hook は 1 件ごとに一覧を
  読み直させるので、31 件を続けると開いているカルテの読み直しが積み重なり、上流の回数制限(`rack_attack.rb` の api/token、既定 300 件/分)
  に当たった。種別ごとの削除の hook は、この本体を呼んで読み直す形に切り出した(振る舞いは変わらない)。
- 途中で失敗したら計画の木は残す。もう一度開けば、残っているオーダーから続けられる(消えたオーダーは一覧に出ない)。
- 取り消した後は URL の view を外し、シートは残っている適用(無ければ「適用されていません」)を出す。

### 7.10 バリアンスの通知

実装は `fhir/pathwayVarianceHelpers.ts`(通知の組み立て)、`hooks/usePathwayVarianceNotice.ts`(宛先と既存の通知)、
`buildPathwayEvaluationBundle`(評価の transaction に積む)、`components/notifications/notificationRegistry.tsx`(一覧の種別)。
通知の器は他の通知と同じ Task(`features/notifications.md`「通知(Task)」)。

```
Task  code = task-code|pathway-variance、priority = urgent(注意)、status requested / completed / cancelled
      focus → 評価の Observation、for → 患者、owner → 入院の主治医、requester → 記録した人
      basedOn → OAT ユニットの CarePlan(アウトカムごとの通知を引き当てる)
      input: パス名 / 適用(CarePlan の id)/ 病日(CarePlan の id)/ 病日の表示 / 対象日 / アウトカム
```

- ［決定］**通知するのは重要アウトカム(★)を「未達成」と記録したときだけ**。重要でないアウトカムの未達成まで届けると数が多く、
  主治医が見るべきものが埋もれる(パスシートの「バリアンス」の件数では全部数える)。強度は注意(緊急異常値ほど急がない)。
- 評価モーダルと日めくりの記録で、評価と同じ transaction に積む。指示簿のタスクの実施など、達成状態に触れない記録では作らない。
- ［決定］**同じアウトカムを未達成のまま記録し直しても出し直さない**(記載を足すたびに届くと煩い)。達成・未評価から未達成に
  変わったときは、前の通知(対応済み・取り下げ)があれば書き換えて未対応に戻す。
- ［決定］**未達成でなくなったら未対応の通知を取り下げる**(cancelled)。対応済みの通知はそのまま残す。
- 宛先は入院の Encounter の主治医(participant ATND)。パスを当てた入院と今の入院が違う、または入院していないときは宛先なし
  (通知の一覧で「自分あてのみ」を外すと出る)。
- 既存の通知は `Task?patient&code=task-code|pathway-variance` で患者ぶんを引き、basedOn で OAT ユニットに突き合わせる
  (`usePathwayVarianceTasks`)。［決定］読めるまでは記録のボタンを押させない(読めていないと同じアウトカムに通知が重なる)。
- 通知の「カルテ」は、パスタブをその病日の日めくりで開く。「確認」で対応済み(note に「バリアンスを確認しました。」)。

---

### 7.11 フェーズ単位の適用と分岐

- ［決定］最初の適用は開始フェーズだけを登録する(CarePlan の木 + オーダー)。続きはパスタブの見出しのアイコン
  「次のフェーズを適用」→ 分岐の候補(フェーズ名 + 目安、「パスを終了」)から選ぶ → 同じ適用フォームを
  次のフェーズとして同じ場所のモーダルで開く(`PathwayNextPhaseFlow` → `PathwayPhasePanel`。パス一覧(§7.19)からも開く。レジメンの `RegimenCyclePanel` と同じ作り)。「パスを終了」は終了・中止の入力へ進む。
- ［決定］フェーズ階層の CarePlan は足さない。**病日の CarePlan に印を焼く**:
  拡張 `pathway-phase`(valueCoding: code = phase_key、display = フェーズ名)。partOf・識別子・根の検索は変わらない。
  分岐を選んだときの記録(目安の写し + コメント)は、フェーズの最初の病日の拡張 `pathway-phase-note` に残し、
  来歴(Provenance)もその病日を対象に付ける。適用の CarePlan は PUT しない。シートのフェーズの段で読める。
- ［決定］「どこまで適用したか」は保存せず、適用済みの病日の印から逆算する(`nextPhasesOf`)。最後に適用したフェーズ =
  最も進んだ病日の印。印の無い適用(フェーズ導入前)は先頭のフェーズとして読む。進行中でない適用には候補を出さない。
- ［決定］次のフェーズの開始日の既定は前のフェーズの最終日の翌日で、変えられる(適用済みの最後の病日より後)。病日の実日付は
  病日の CarePlan の period が正なので、ずらした結果は「日程の変更」(§7.8)と同じ表現になる(`phaseEventDate`)。
- ［決定］オーダーの続きのまとめ(§5.1)はフェーズの中で閉じる(`pathwayOfPhase` で絞った定義を渡す)。境界をまたいで同じ
  task_key が続いても、次のフェーズでは新しいオーダーを出す。前のフェーズから続いている**食事・安静度**(終わりを決めていないか、
  新しい開始より後まで続くもの)は、次のフェーズが同じ種類を出すなら、その直前で終える PUT を同じ transaction に積む
  (`planPhaseOrderClosings`。フォームに「終了する指示」として出す。終わった・取り下げたオーダーは触らない)。
- ［決定］オーダーの印(`pathway-instance`)は同じ適用の uuid で束ねるので、適用の取り消しは全フェーズのオーダーを拾う。
- **フェーズの取り消し**: 選び間違えた分岐を戻す。最後に適用した 2 つ目以降のフェーズだけが対象で、条件と経路は適用の取り消し(§7.9)と
  同じ(`planPathwayCancel` に phaseKey を渡す。記録の有無はそのフェーズの病日だけで見る)。適用の CarePlan と前のフェーズは残す。
  前のフェーズの食事・安静度に入れた終了は戻さない(次のフェーズを適用し直せば、また直前で終える。食事・安静度を出さない
  フェーズへ進み直すときは手で直す)。
- 適用の木は 1 ページ(500 件)を超えうるので、`usePathwayApplicationTree` は total から残りのページも読む。

### 7.12 JAHIS ePath 実装ガイドで足したもの(2026-11-03)

`docs/clinical-pathway-backlog.md` §H の G-1・G-2・G-4・G-7。

- **適用した版**(G-2): 適用の CarePlan に拡張 `pathway-version`(valueString)。`instantiatesUri` はコードだけのまま
  (承認の取り消しの件数がこの URI で数える)。パスタブの見出しのパス名のツールチップ(「版 1.1」)とデータ抽出「パス」の列「版」に出す。
  版の無い古い適用は空。
- **病日ごとの医師の総合評価**(G-4、ePath の compAssessment 1..1): 実装は `fhir/pathwayEvaluationHelpers.ts` の
  `buildPathwayDayAssessmentBundle`、`components/PathwayDayView.tsx`、`components/PathwayDayAssessmentPanel.tsx`。

  ```text
  Observation(総合評価)  identifier observation-comp-assessment-id = 病日の識別子、code = EPathEvaluationItemCS|comp-assessment、
                        valueString = 本文、category[0] = パスの印、basedOn → CarePlan(病日)、effectiveDateTime、performer、
                        拡張 order-department(初回のみ)
  ```
  - ［決定］**病日の Goal は作らない**。総合評価は達成状態を持たない自由文で、読みは `basedOn` の逆引き(`usePathwayObservations` の
    患者ぶんの検索に乗る)で足りる。EP12 出力で Goal が要れば組む。
  - ［決定］**病日に 1 件、書き直しは上書き(PUT)、空にして記録したら DELETE**。アウトカムの自由記載(component の `comp-assessment`)
    とは、Observation の `code` が `comp-assessment` か `judgement` かで見分ける(`buildEvaluationState` が `days` に振り分ける)。
  - 日めくりは病日の見出しの下に「総合評価」の欄を置き、「記録(n 件)」に含める(件数はアウトカムと病日の合計)。
    オーバービューは最下段に「総合評価」の行(● 記載あり・○ なし。ツールチップに冒頭 40 字、押すと「クリニカルパス(総合評価)」のモーダル)。
    絞り込み中は行を出さない。進み具合の件数には足さない。分けた病日(ステップ)は CarePlan が別なのでステップごとに 1 件。
  - カルテには「パス評価」のカードとして見出し「総合評価」で出す(`useKartePathwayEvaluations` が `judgement` と
    `comp-assessment` をカンマ OR で引き、`buildPathwayEvaluationCards` が病日の CarePlan を指すものを扱う)。
  - 総合評価のある病日は「評価の記録があります」として日程の変更・適用の取り消しを止める(`eventHasEvaluation`)。
  - テンプレート差し込みは付けていない(欄は 1 つの textarea)。
- **バリアンスの記載の促し**(G-7、ガイド No.19): 日めくりの「記録」で、未達成にしたアウトカムに記載(S/O/A/P・自由記載・コメント)が
  無ければ「記載なしのバリアンスが n 件あります」を記録ボタンの上に出し、「このまま記録」「記載を書く」(記録してから最初の該当
  アウトカムの評価モーダルを開く)「取消」から選ぶ。入力を変えると確認は消える。評価モーダルでは未達成 + 記載なしのとき記録ボタンの
  横に「バリアンスの記載がありません」(止めない)。オーバービューの「バリアンス n」のツールチップに「うち記載なし m」
  (`sheetProgress.unwrittenVariance`、`SheetUnitCell.written`)。

### 7.13 主要イベント(2026-11-03)

JAHIS ePath 実装ガイド 6.4(7)〜(13)の majorEvent(`docs/clinical-pathway-backlog.md` §H の G-8)。手術・内視鏡治療・放射線治療など、
入院の中心になる出来事の名前・病日・日付・開始終了時刻。実装は `fhir/pathwayMajorEventHelpers.ts`。

- ［決定］**主要イベントは、その病日のタスクから選ぶ**(`major_event_task_key`)。選べるのは手術(TPOP)・内視鏡(EXEN)・
  放射線治療(TPRT)のタスク(`majorEventCandidates`)。選ぶと名前の既定が雛形の明細の名称になる(手術は術式名、内視鏡は項目名。
  雛形の `items[0].name`、無ければタスク名。`majorEventNameOfTask`)。名前は手で直せる。該当するタスクの無い病日(内科の検査入院など)は
  **自由入力**(名前だけ、タスクに結ばない)。分けた病日はステップごと(ESD を「治療前」に置くなど)。
  サーバーは選んだタスクがその病日に無ければ下書きでも 422(画面はタスクを消したら結びを外して送る)。
- 適用時に病日の CarePlan へ拡張 `pathway-major-event`(valueString = 名前)と `pathway-major-event-task`(valueReference →
  選んだタスクの Procedure。同じ transaction の fullUrl を先に決めて指す)を写す。
- ［決定］**日時は保存しない。選んだタスクに結んだオーダーの実施記録から読む**(`pathwayMajorEvents`)。名前とタスクが結んで
  あるので、同じ病日に別の内視鏡があっても取り違えない。実施記録は本体の Procedure(partOf を持たないもの。取り消し・未実施は除く)で、
  開始は `performedPeriod.start`(手術の入室)か `performedDateTime`(内視鏡の実施)、終了は `performedPeriod.end`(手術の退室)。
  同じオーダーに複数あれば最初のもの。実施記録が無いうちと自由入力は名前だけ。日付の予定はその病日の日付。
  ［導出］実施を直せば表示も追随する(パス側に写した時刻が古くなることが無い)。コード(手術の K コード・内視鏡の項目コード)は
  結んだオーダーの ServiceRequest.code から出力時に引ける。
- ［決定］IG の Procedure MajorEvent は作らない。実施記録そのものが手術・内視鏡の Procedure なので、EP12 / XML の出力で組み立てる。
- 表示: 「腹腔鏡下胆嚢摘出術 10:05〜11:40」。オーバービューは見出しの**専用の段**(日付・ステップの段の下。列は病日、分けた日はステップごと)に、
  日めくりは見出しの日付の横に出す。［決定］病日番号のセルに足すと、その列だけ高くなって段がずれて見えるので、主要イベントのある
  パスだけ段を 1 つ足す。［決定］**幅は列幅で止める**(止めないと長い名前に押されてその列だけ広がる)。オーバービューでは
  **時刻を先に**「10:30 内視鏡的…」と出し、収まらない名前の側を省略する。全文はすぐ出るツールチップ(`icon-tooltip` の
  `data-tooltip`。ネイティブの title は出るまでが遅い)で、セルの左端から下に出す。サンプルは 900001(手術当日 術前)・900002(入院日 治療後)・900003(手術当日 術前)で、どれも手術・内視鏡のタスクに結んである。

### 7.14 ePath メッセージ(JAMI 標準 XML)の出力(2026-11-03)

JAHIS ePath 実装ガイド Ver.1.0 第 6 章の要素順・記述例に合わせた XML(JAMI 標準 JAMISDP04 の `ePathMessage`)を出す。
`docs/clinical-pathway-backlog.md` §H の G-9。組み立ては `fhir/epathMessageHelpers.ts`(純粋関数)、材料集めは `api/queries/epathExport.ts`。

- **施設パス(状態区分 02)**: 定義の編集画面の見出し「ePath 出力」(保存済みのパスだけ。入力中の draft は含めない)。
  `buildFacilityPathwayXml(PathwayDetail, 自院)`。ファイル名 `ePath_{パスコード}_v{版}.xml`。
- **適用後パスデータ(12)**: パスタブのケバブ「ePath 出力」(進行中でも終了・中止でも)。適用の木(`fetchPathwayApplicationTree`)・
  評価と実績の Observation・適用の Goal・患者・入院 Encounter とその診療科・病名(`CarePlan.addresses`)・記録者の PractitionerRole
  (職種)・看護指示の実施記録を読んで `buildAppliedPathwayXml` で組み、DOMParser で整形式を確かめてからダウンロードする。
  ファイル名 `ePath_{パスコード}_{患者番号}_{開始日}.xml`。
- ［決定］**backend は FHIR を持たないので frontend で組む**。押したときに読む(画面の状態に依存しない)。
- 変換の決め事:
  - パス識別: 1 番目は標準クリニカルパスコード(医療機関コードを自院の 10 桁に差し替え。OID 1.2.392.200250.2.2.50.10)、
    2 番目は `pathway_code`(LOCAL)。標準コードの無いパスはローカルだけ。ひな型版は `template_version`(無ければ 0)、
    施設パス版は適用に焼いた `pathway-version`(無ければ定義の `version`)。
  - 患者: 患者番号を 10 桁左 0 埋め、氏名は漢字(IDE)とカナ(SYL)、性別 M / F / UN、生年月日 YYYYMMDD。
  - 入院: 診療科は Encounter.serviceProvider の SS-MIX2 コード(無ければ定義の診療科)。病名は MEDIS 管理番号 → ICD10 の順。
    **入院日は Encounter が入院中・退院済みのときだけ Encounter の開始日、入院予定なら病日 1 の日付**(予定の日付は予定にすぎない)。
    死亡有無は退院区分 `exp`。主要イベントは §7.13(名前・病日・日付・実施の開始〜終了)。
  - 適用基本情報: 適用の識別子、適応基準(confirmed = 確認区分)、実施期間(終了・中止なら high)、予定日数、終了区分(終了・中止のとき)。
  - 病日: `eventElapsedDays`、`eventName` は見出し(分けた病日はステップ名を続ける「手術当日術前」)。
  - OAT ユニット: 識別子は適用の識別子の値、発生時状態区分は予定外 → 12 / それ以外 → 02。アウトカムは BOM 大分類・中分類・コード
    (BOM 以外はローカルコード、無ければ `unit_key`)、クリティカル・インディケータ。
  - 観察項目: ePath の assessment は task を 0..1 しか持てないので、**タスクが複数の観察項目は同じ観察項目をタスクごとに繰り返す**。
    観察項目に結ばないタスクは「観察項目なし」(`ZZZZZZZZZZ`、LOCAL)で包む。適正値は `properValue`。
  - 観察項目実施: 実績の Observation を記録順に 1 件ずつ `execution` で繰り返す(§7.16)。評価状況は基準(§7.15)があればその値を当てた判定、
    基準の無い観察項目はアウトカムが達成なら 1、それ以外は 3。観察結果は value / unit(2 数値は「a:b」)/ datetime。評価(judgement)は最新。
  - タスク: 分類は中分類(無ければ大分類)、コードはローカルのタスクコード(無ければ結んだオーダーのコード、それも無ければ `task_key`)、
    予定日、実施状況は**パスシートと同じ判定**(チェックリストは Procedure、オーダーを結んだタスクはオーダーの実施記録・進捗、
    看護指示はその日の実施記録)。実施日時と実施者はオーダーの実施記録の本体から。
  - 評価: Goal の達成状態、未達成なら S/O/A/P(自由記載は P)、記録者。記録の無いアウトカムは `judgement` を出さない。
  - 総合評価: 病日に 1 件(§7.12)。無い病日は「評価なし」+ 記録者「記載なし / 指定なし」(ガイドの固定値)。
  - 職種: 記録者の PractitionerRole(所属ロール)の職種の表示名。無ければ「指定なし」。
  - 本システムの拡張(フェーズ・表示順・版・主要イベントの参照・オーダー雛形)は出さない。
- 日時は FHIR の dateTime(オフセット付き)の書かれた時刻をそのまま `YYYYMMDDHHMMSS` にする。

### 7.15 適正値による自動判定(2026-11-03)

JAHIS ePath 実装ガイド 第 4 章 No.9・17・18(`docs/clinical-pathway-backlog.md` §H の G-6)。観察項目の適正値を構造化した基準にし、
実績値を当てて観察項目ごとの達成 / 未達成を出し、アウトカムの達成状態を提案する。判定の関数は `fhir/pathwayEvaluationHelpers.ts`
(`judgeProperValue` / `judgeAssessment` / `proposeAchievement`)、基準の型は `fhir/pathwayHelpers.ts`(`PathwayProperCriteria`)。

- **定義**: 観察項目に `proper_low` / `proper_high`(数値、片方だけでもよい、両端を含む)と `proper_values`(列挙の許容値の配列)。
  `proper_value`(文字列)は表示用に残す。backend は下限 ≤ 上限と配列の形だけ検証する。
- **編集画面**: 適正値の欄の下に、結んだ看護観察(MEDIS)の表現タイプに応じた入力を出す。数値型は「下限 〜 上限」+ 単位、
  列挙型はマスタの選択肢をチェックボックスで。看護観察を結んでいない観察項目は文言だけ(基準は持たない)。
  ［決定］基準を直したとき、表示用の文言が空か「基準から作った文言」のままなら新しい文言(「60〜100回/分」「95%以上」「－・±」)に揃え、
  手で書いた文言(「37.5℃未満」)は残す。
- **適用**: 適正値の Goal(§7.7)の target に `detailRange` / `detailCodeableConcept` で写す。文言が空なら基準から作って `detailString` に入れる。
  定義を直しても適用済みの基準は変わらない。
- **評価入力(日めくり・評価モーダル)**: 実績値の横に ○(範囲内)/ ✕(範囲外)を出す。判定は数値型・文字の値を数値の範囲に、
  列挙型・文字の値を許容値に当てる(2 数値・血圧は判定しない)。値が空か基準が無ければ印を出さない。
  ［決定］**達成状態は提案するだけで確定しない**。達成状態をまだ選んでいない(記録済みでもない)アウトカムに限り、1 つでも ✕ なら「未達成」、
  基準のある観察項目が全部そろって ○ なら「達成」を入れ、横に「提案」の印を出す。人がラジオを選んだ時点で提案は止まる。
  記録済みの達成状態は提案で上書きしない。
- **記録**: 基準のある観察項目は、実績値を当てた 1 / 2 を適正値の Goal の `achievementStatus` に書く(変わったときだけ PUT、`statusDate` = 記録日)。
  値を消した・判定できないときは `achievementStatus` を消す(= ePath の 3 未評価)。アウトカムの達成状態(人の判断)とは独立。
- **シート**: 記録済みの実績値のうち範囲外(2)のセルを赤で出す。
- **ePath 出力(§7.14)**: 観察項目実施の評価状況にこの達成状態を使う。基準の無い観察項目は従来どおり(アウトカム達成なら 1、それ以外 3)。
- 予定外の観察項目(§7.6)は名称だけなので基準を持たない。seed の 900001〜900005 はバイタル(体温・脈拍数・収縮期血圧・SpO2)に基準を同梱。

### 7.16 1 日複数回の評価の保持(2026-11-03)

JAHIS ePath 実装ガイド 第 4 章 No.15(`docs/clinical-pathway-backlog.md` §H の G-5)。同じアウトカムを 1 日に何度評価しても全部残す。
ガイドの XML は同日の再評価を観察項目実施 `execution` 0..*(出現順が時系列)で表し、アウトカムの評価 `judgement` は 0..1(最新)なので、
OAT ユニットを繰り返す(RepeatNo)のではなく **評価・実績の Observation を記録ごとに増やし、Goal は最新を指す**。backend の変更は無い。

```text
Goal(アウトカム)             1 件のまま。achievementStatus / lifecycleStatus / statusDate = 最新の記録、
                            outcomeReference → 評価 Observation を記録順に全部(末尾が最新)
Observation(評価)            記録ごとに 1 件 POST。identifier observation-evaluation-id = {OAT ユニット識別子}.{記録番号}
Observation(観察項目の実績)   記録ごとに、値が前回の最新と変わった観察項目だけ POST。identifier observation-result-id = {OAT ユニット識別子}.{assessment_key}.{記録番号}
Observation(病日の総合評価)   病日に 1 件(上書き)のまま(ePath で 1..1)
```

- ［決定］**「記録」を押すたびに新しい記録番号**(その OAT ユニットの評価・実績の識別子にある番号の最大 + 1。`nextRecordNo`)。
  同じ transaction の評価と実績は同じ番号・同じ記録日時。番号の無い既存データは 1 回目として読む(`recordNoOf`)ので移行しない。
- ［決定］**既存の Observation には PUT も DELETE もしない**。値を空にして記録しても前の実績は消えない(測定の記録は取り消さない。直すときは
  正しい値をもう一度記録する。最新が画面に出る)。
- ［決定］実績は前回の最新と値が同じなら書かない(達成状態だけ記録し直したときに実績を増やさない)。評価 Observation は達成状態・記載・
  コメントのどれかがあれば毎回書く(同じ値の再評価も「その時刻に評価した」記録として残す)。日めくりは変えたアウトカムだけ送る判定のまま。
- ［決定］テンプレートの回答(QuestionnaireResponse)は消さない・上書きしない。再編集したら新しい回答を POST して新しい評価だけが指し、
  再編集していなければ同じ回答を新しい評価からも指す(複数の評価が同じ回答を共有してよい)。
- 記録日時は前の記録の時刻を引き継がない(既定は §7.4)。記録者・診療科は毎回ログイン本人のもの。
- バリアンスの通知(§7.10)は「前回の最新の達成状態 → 今回」の変化で決めるので変わらない。focus は新しい評価 Observation。
- 読み(`buildEvaluationState`): OAT ユニットごとに評価を記録番号順(同じなら記録日時順)に並べ、`UnitEvaluation.history` に全部(古い順)、
  表の項目は最新。達成状態は Goal が正。実績は `results`(最新)と `resultHistory`(全部)。`usePathwayObservations` は全ページ読む
  (`searchAllPages`、`complete`)。
- 画面: 評価モーダルの「アウトカム評価」の下に履歴(回数・日時・達成状態・記録者・記載の冒頭、新しい順)。シートのセルは 2 回以上なら
  達成状態の横に「×n」、ツールチップに「n 回目 HH:MM 記録者」。
- ［決定］カルテのカード(§6)は記載のある評価を記録ごとに出すが、**同じ OAT ユニットの直前の記録と記載が同じなら出さない**
  (達成状態だけ記録し直したときにカードが重ならない)。
- データ抽出・クラスタ(Goal を数える)、日程の変更の blocker(評価の有無)は変わらない。ePath 出力は §7.14。

### 7.17 終了・中止・退院時の締め(2026-12-28)

パスを終えたのに先の日付のオーダーが「依頼済」で残ること、退院や最終病日の後も進行中で残ることを防ぐ。
計画は純粋関数 `fhir/pathwayOrderStopHelpers.ts`、書き込みのエントリは `api/queries/pathwayOrderStop.ts`、
終了と読み込みの hook は `api/queries/pathwayClose.ts`。

**終了・中止のモーダル(§7.5)の「残ったオーダー」**

| オーダー | 操作 | 初めのチェック |
|---|---|---|
| 終了日より後・日付未定 | 中止 | あり |
| 終了日以前の未実施 | 中止 | なし(これから実施するものと、やらなかったものを区別できない) |
| 続いている看護指示・リハビリ・栄養指導・服薬指導・透析 | 終了(終了日まで) | 退院済みのときだけあり |
| 退院処方・外来のオーダー | 中止 | なし(パスが終わっても使う) |
| 部門が作業を始めたもの・放射線治療 | 「部門で中止」(選べない) | – |

- 実施済・中止・終了済み、出ている食事、終了日前に始まった処方、指導・管理料、化学療法は出さない。
- 中止は Task(cancelled)・ヘッダ(revoked)・薬剤行(cancelled)・予約の取消を揃えて書き、来歴(CANCEL)を依頼医師ごとに 1 件付ける。
  注射は変更の通知(injection-order-design.md)も出る。
- ［決定］**先の食事・安静度を中止したら、今の食事・安静度を続ける**。パスの食事・安静度は「次の直前まで」で終わる(§5.1)ので、
  次だけを止めると、入院中なのに食事も安静度も無い日ができる。終わりを外し、残す先のものがあればその直前までにする。
  後から始まった指示に置き換わったものは続けない。退院(予定)で止めた食事には触らず、退院済みの患者では続けない。続けるものはモーダルに「継続」で出す。
- 終了日までの未評価のアウトカムを並べ、達成・未達成を選ぶ(「すべて達成」でまとめて)。選ばなければ未評価のまま。
  記録日時は病日に合わせ(§7.4)、重要アウトカムの未達成はバリアンスの通知も出す(§7.10)。
- 終了・評価・中止は 1 つの transaction。版が違えば全部が書かれない。
- 終わったパスの「終了の記録」でも残ったオーダーが出るので、後から止められる。
- ［決定］**終了取消では、中止したオーダーと続けた食事・安静度は戻さない**。要るものはカルテのカードの「中止取消」で戻す。

**退院(`DischargeModal`)**

- この入院の進行中のパス(入院と結びつかない適用も含む)を、退院日で終了する(初めはチェック入り)。パスごとに終了・中止を選び、
  中止は理由が必須。未評価の件数を出す(評価はパスタブで行う)。
- 「退院後に残るパスのオーダーを中止する」(初めはチェック入り)に、退院日より後のオーダーを出す。注射・食事・看護指示・リハビリ・
  透析・栄養指導・服薬指導は退院モーダルの別の欄が止めるので重ねない。退院処方と外来のオーダーは出さない。
- 退院取消では、パスの終了もオーダーの中止も戻さない(注射と同じ)。パスは「終了取消」で進行中に戻す。

**終了漏れの表示**

- パスタブの見出し帯に「最終病日超過」「退院済み」の印。押すと終了・中止のモーダルが開く。退院済みなら終了日の初期値は退院日。
- 入院患者一覧と患者ヘッダはパス名を警告色にする(§6)。最終病日は `usePathwayLastDates` が病日の CarePlan からまとめて読む。
- ［決定］自動では終わらせない。退院の後に評価や日程の変更を書くことがある。

検証したこと(2026-12-28、開発環境): 胆摘 4 泊 5 日を病日 2 で中止 → 先のオーダー 12 件・薬剤行 3 件が中止、絶飲食とベッド上安静が
終わりなしで続き、未評価 8 件を評価、重要アウトカムの未達成で通知 1 件。退院 → パスが退院日で終了、先の検体検査・処方・処置が中止、
退院処方は残る。終了取消 → 「退院済み」の印と、締め直しの初期値(終了日 = 退院日)。

### 7.18 処方・食事の実施(2026-12-28)

処方・食事は 1 件のオーダーが何日も続き、オーダーにも進捗の Task にも「実施済」が付かない(flowsheet-design.md §8.4・§9.2)。
そのままではパスシートの「未実施」に残り続けるので、病棟と薬剤部の記録から、その日の実施を決める
(`fhir/pathwayOrderRecordHelpers.ts` の `withPathwayOrderRecords`)。

| オーダー | 実施にする条件 | 条件を満たさないとき |
|---|---|---|
| 入院の定時の内服(頓用と混ざった処方も) | その日の与薬の記録が 1 回でもある | 未実施に数える |
| 入院の頓用だけの処方(時刻の決まらない用法も) | その日の与薬の記録がある | 数えない(使わない日がある) |
| 退院処方・外来処方・外用だけの処方 | 調剤済み | 未実施に数える |
| 食事 | その日の食事摂取量の記録がある | 数えない(食止めなど記録しない日がある) |

- ［決定］**「与薬せず」は実施ではないが、未実施にも数えない**(対応は済んでいる)。
- ［決定］**定時の内服は 1 日 1 回の記録で実施とみなす**(看護指示と同じ数え方)。1 回ごとの飲み忘れは経過表で見る。
- 与薬の日は、飲ませた時刻ではなく予定枠の日で見る(経過表と同じ)。
- ［決定］**中止したオーダーは、種別によらず未実施に数えない**(ヘッダの取り下げ・誤登録か、進捗の Task の中止。`orderCancelled`)。
  同じタスクに中止していないオーダーがあれば、そちらで決める。
- 未実施に数えるかは `pathwayTaskUndoneOn`、実施済みかは `pathwayTaskPerformedOn`。オーバービュー・日めくり・評価モーダル・
  ePath 出力が同じ判定を使う。記録のある日はチェックを押せず、無い日はタスクの側で実施を付けられる(記録しない運用のため)。
- 処方のセルの状態は調剤の進捗(依頼済・受付済・調剤済)。食事は「依頼済」のまま。
- **与薬(与薬せずを含む)・食事摂取量の記録があれば、適用の取り消しを止める**。日程の変更も、起点から後ろの病日の処方に与薬の記録が
  あるか、起点以降の日の食事摂取量の記録があれば止める。起点より前の摂取量では止めない(その食事は後ろへ延ばす)。
  調剤済みだけなら日程の変更は止めず、「日付を直すオーダー」に挙げる。
- 読み: 適用の木の検索に薬剤行(`MedicationRequest:based-on`)を添える。食事摂取量は食事オーダーがあるときだけ
  `Observation?based-on=…&category=order-type|meal` で別に引く。与薬・摂取量を記録すると適用の木を読み直す。

検証したこと(2026-12-28、開発環境): パス 一郎の「未実施」の絞り込みに頓用の鎮痛薬と食事が出ず、退院処方は残る。入院 士郎に
内服の与薬を記録 → 未実施 44 → 43、セルが ☑。「与薬せず」にすると ☐ で 43 のまま。適用の取り消しは与薬と食事摂取量の記録で止まる。

### 7.19 パス一覧(2026-12-29)

進行中のパスを患者をまたいで 1 件 1 行で並べ、次のフェーズの適用と終了を、カルテを開かずに続けて行う
(メニュー「診療業務 > パス一覧」、`/pathway-worklist`、`pages/PathwayWorklistPage.tsx`。行の組み立ては `fhir/pathwayListHelpers.ts`)。
フェーズを分けたパスは、次のフェーズを適用するまで先の病日が登録されない(§7.11)。誰が待っているかがカルテを開かないと分からなかった。

- 列: 病室・患者氏名・(病棟「すべて」のとき)病棟・主治医・パス・今日の病日・フェーズ・最終病日・未評価・バリアンス・状態。
- 状態(`PathwayListState`)は、手を打つ必要のあるものだけを出す。

| 状態 | 条件 |
|---|---|
| 退院済み | 適用した入院が退院済みなのに、パスが進行中 |
| 次のフェーズ待ち | 適用済みの最終病日が明日まで(過ぎたものも含む)で、分岐に次のフェーズがある |
| 最終病日超過 | 最終病日を過ぎ、次のフェーズが無い(「パスを終了」だけの分岐も含む) |

- 絞り込みは 次のフェーズ待ち / 最終病日超過・退院済み / 未評価 / バリアンス。押すと件数の行に絞り、もう一度押すと解除。
  病棟・主治医・絞り込みは URL に残す(カルテから戻っても同じ一覧になる)。
- ［決定］**適用は 1 人ずつ確かめて行う。まとめての適用も自動の適用もしない**。どのフェーズへ進むかは治療の効果を見て決めるもので、
  オーダーの警告(アレルギー・相互作用・重複)も患者ごとに確かめる必要がある。
- 行の「次のフェーズ」はパスタブと同じ流れ(`PathwayNextPhaseFlow`)、「終了」は同じ終了・中止のモーダル(§7.5・§7.17)。
  患者の見出しが無い画面なので、モーダルの見出しに氏名と病室を出す。
- ［決定］**在院中の患者からではなく、進行中の適用から引く**。退院した患者の終了漏れも拾うため。病棟は、適用した入院のいまのベッド
  (退院済みは最後のベッド、入院予定は予定の病棟)で決める。入院と結びつかない適用は病棟「すべて」にだけ出る。
- ［決定］**未実施の件数は出さない**。オーダー・進捗・与薬・摂取量まで読まないと決まらず、病棟ぶんでは読む量が多すぎる。パスタブで見る。
- 読みは 2 回: `CarePlan?category=パスの印&part-of:missing=true&status=active&_include=subject,encounter`(院内の適用)と、
  病棟に絞った適用の `CarePlan?part-of=適用(カンマ OR)&category=病日,OAT ユニット&_include=CarePlan:goal`(`api/queries/pathwayList.ts`)。
  未評価・バリアンスはパスタブと同じ `sheetProgress` で数える。分岐はパス定義から読む(`usePathwaysByCode`)。
- 次のフェーズのオーダーの開始日は、フォームを積んだ後に既定の開始日を入れて病日の日付にする(`useBulkStartDate` は
  変わったときだけ取り込む)。

検証したこと(2026-12-29、開発環境): 900005 を病日 3 = 今日で適用 → 一覧に「次のフェーズ待ち」で出る → 一覧から適用 → 行が
待ちから外れ、オーダー 17 件の開始日がすべて病日と一致。退院済みの患者の進行中のパスが「退院済み」で出る。一覧からの終了で行が消える。

### 7.20 バリアンスの理由(2026-12-29)

未達成(バリアンス)と中止の理由を、施設のマスタから 1 つ選んで残す(マスタメンテ > クリニカルパス > バリアンス理由マスタ、
`/pathway-variance-reasons`)。後の集計(バックログ E-1)の材料になる。組み立てと解釈は `fhir/pathwayVarianceReasonHelpers.ts`、
選択欄は `components/PathwayVarianceReasonSelect.tsx`。

- マスタ(`master_pathway_variance_reasons`)は `code`(unique)・`name`・`category`・`enabled`・`display_order` の単純編集型。
  初期値 14 件は `db/seed_data/pathway_variance_reasons.csv`(本番には migration で入れる)。
- ［決定］**理由は施設のマスタ、大分類は 4 つに固定**(患者 `patient` / 医療者 `staff` / 病院システム `system` / 社会 `social`)。
  BOM にも ePath の出力形式にもバリアンスの理由のコードは無く、取り込める標準のコード表も見つからなかった(2026-12-29 の Web 検索。
  学会・ePath の資料の原本までは確認していない)。大分類は集計の軸なので施設では変えられない。
- ［決定］**選べる理由は主なもの 1 つ**。詳しい内容は S/O/A/P・自由記載に書く。
- ［決定］**選ばなくても記録できる**。理由を選んだだけでは「記載あり」にしない(§7.12 の記載の促しはそのまま出る)。
- 中止は、選んだ理由か自由文のどちらかがあればよい(`lacksStopReason`)。
- 入口: 評価モーダル、日めくり、「終了・中止」の中止理由と未評価のアウトカム、退院モーダルの中止。未達成・中止のときだけ欄が出る。

```text
Observation(評価)  component.code = pathway-evaluation-item|variance-reason、
                  component.valueCodeableConcept = 理由(pathway-variance-reason)+ 大分類(pathway-variance-category)
Goal(アウトカム)   拡張 pathway-variance-reason(同じ CodeableConcept)、statusReason = 理由の名称
Goal(適用)        中止のとき、アウトカムと同じ拡張と statusReason
```

- ［決定］**Goal にも最新の理由を載せる**。集計とデータ抽出は Goal だけで数えられ、Observation を読まずに済む。
  記録ごとの理由は Observation に残る(§7.16)。未達成・中止でなくなったら Goal から消す。
- ［決定］**名称と大分類は記録した時点のものを残す**。マスタを直しても過去の記録と集計は変わらない。無効・削除にした理由も、
  記録済みなら選択欄に残る。
- 表示: オーバービューのセルのツールチップ、評価モーダルの履歴、カルテの「パス評価」カード、データ抽出の「バリアンスの内容」と
  「中止理由」。理由だけではカードを出さない(§6)。
- ePath メッセージ(§7.14)の `variance` は S/O/A/P しか持たないので、理由は出力しない。

検証したこと(2026-12-29、開発環境、山田 太郎の 900002): 評価モーダルで未達成 + 理由を記録 → Observation と Goal に理由と大分類が
入り、日めくり・カルテのカードに出る。日めくりで理由だけを変えると新しい記録になり、達成に直すと Goal から消える。中止は理由が
どちらも無いと止まり、選べば自由文なしで通る。読み戻しとデータ抽出の列にも出る。退院モーダルは欄の表示までで、退院の保存は試していない。

### 7.21 バリアンスの集計(2026-12-29)

終わったパスを、パス・理由・アウトカム・病日ごとに数える(パス一覧の「集計」タブ、`/pathway-worklist?tab=stats`)。
数え方は `fhir/pathwayStatsHelpers.ts`、画面は `components/PathwayStats.tsx`、読み込みは `api/queries/pathwayStats.ts`。

- ［決定］**対象は終了日が期間に入る、終了・中止した適用**。進行中のパスは評価も日数も途中なので数えない。期間の既定は今日までの半年。
- 要約: 終了・中止の件数、バリアンスのあったパスの割合、未達成率、平均日数(予定との差)、平均在院日数、理由の記録の割合。
- 表: パスごと、理由ごと(4 分類の小計 + 理由)、病日ごと(パスを 1 つ選んだときだけ。病日の意味はパスごとに違う)、
  未達成のあったアウトカム(パス × アウトカムの名前)。表ごとに CSV を出せる。
- 未達成・中止の件数を押すと内訳(患者・日付・病日・アウトカム・理由)が開き、行からカルテのパスタブへ移れる。
- 期間とパスは URL に残す(カルテから戻っても同じ集計になる)。

| 数 | 数え方 |
|---|---|
| 未達成率 | 未達成 ÷ 達成か未達成を記録したアウトカム。未評価は分母に入れない |
| バリアンスのあったパス | 未達成が 1 件以上あるか、中止した適用 |
| 平均日数・予定との差・平均在院日数 | 終了した適用だけ。途中でやめた中止を入れると短く見える。在院日数は退院済みの入院だけ |
| 理由ごと | 未達成と中止を別の列にする(中止の理由と、その前の未達成の理由は重なりうる) |

- ［決定］**1 つのアウトカムは最新の評価で 1 件と数える**(Goal の達成状態)。1 日に何度も評価した途中の未達成は数えない。
- 理由は記録した時点の分類で数え、同じコードの名称が記録によって違うときは新しい記録の名称を出す(§7.20)。
  自由文だけの中止は「理由の選択なし」に入る。
- 評価していないアウトカムの数は出さない(予定の数は適用の木を全部読まないと分からない)。「評価」の件数が少ないパスの未達成率は割り引いて見る。
- 読みは 2 種類: `CarePlan?category=パスの印&part-of:missing=true&status=completed,revoked&date=ge開始日&date=eb終了日の翌日&_include=subject,encounter`
  (`eb` は期間の終わりで絞る)と、当たった患者の `Goal?identifier=適用の Goal,アウトカムの Goal`(患者 100 人ずつ)。
  欠けると割合が狂うので、どちらも `complete` で読む。

検証したこと(2026-12-29、開発環境): 終了・中止した適用 24 件(評価 564 件)を投入し、件数・中止・評価・未達成・理由の内訳が投入した数と一致。
パスの絞り込み、病日ごとの表、内訳からカルテへの移動と戻り、CSV の中身、該当なしの期間を確認。検証データは削除済み。

## 8. 実装の段階

- **第 1 段階(実装済)**: 施設パス定義マスタ(backend・API・spec・seed・一覧・編集・雛形モーダル)。
- **第 2 段階(未実装)**: 患者への適用と日次評価。
  - 入院 Encounter に対してパスを適用し、上流に ePath 準拠の CarePlan(EPathApply / Event / OATUnit / Assessment)・Goal・Procedure Task を作る。
    識別子は `施設コード.適用uuid.病日[-ステップ].unit_key[.assessment_key][.task_key]`。
  - 適用時にオーダー雛形を 入院日 + (病日 − 1) で展開し、`ORDER_SET_TYPES[type].buildBundle` で通常のオーダーとして一括登録する
    (オーダーセットの適用パネルと同じ器)。パスの印はオーダーセットの `stampOrderSetInstance` と同型で焼く。
  - カルテに「パス」タブ(病日 × OAT ユニットのシート)を足し、病日ごとにアウトカムの達成 / 未達成(バリアンス)・観察項目の実績値・
    タスクの実施 / 未実施を記録する。看護観察に結んだ観察項目は `nursingObservationInputSpec` で入力欄を出す。
  - **適用の FHIR 構造(§7)・右ペインの適用パネル(§6)・オーダー雛形の展開(§5.1)・パスタブ(§6)・日次評価(§7.4)は実装済み(2026-09-12)**。
    **パスの終了・中止(§7.5)と予定外 OAT ユニットの追加(§7.6)も実装済み(2026-09-13)**。第 2 段階は完了。
  - **上流の CarePlan / Goal は実装済み(2026-09-12、別リポジトリ `fhir-server`)**。JP Core にプロファイルが
    無い型なので HL7 基本定義 + 手書きバリデータで、`Goal.achievementStatus` は preferred 束縛のまま値を縛らない
    (ePath の 1 達成 / 2 未達成(バリアンス) / 3 未評価 がそのまま通る)。計画の木は `partOf` に**祖先すべて**を
    並べる約束にしてあり、`part-of:missing=true` で適用(根)だけ、`part-of=CarePlan/{適用の id}` で木全体が引ける。
    `_include=CarePlan:goal` で目標、`_revinclude=Procedure:based-on` で実施記録が同じ応答で揃う。
    backend の `FhirProxyController::ALLOWED_RESOURCE_TYPES` にも追加済み(2026-09-12)。
- **第 3 段階(提案)**: ePath 形式の出力(EP02 Bundle = 定義、EP12 Bundle = 適用後データ)。§4 の対応表の逆変換(§7 が書かない `activity.outcomeReference` もここで組み立てる)。
  ひな型パス(EP01)の取込(`protocol_base` に URL を残す)。許容経過日数条件・BOM 中分類の UI(パスステップの UI は §3.1 で実装済み)。
  JAMI 標準(JAMISDP04)の XML メッセージの出力は §7.14 で実装済み(2026-11-03)。

## 9. 実装したもの

- 1 日複数回の評価の保持(§7.16、2026-11-03): frontend `fhir/pathwayEvaluationHelpers.ts`(記録番号・履歴・POST だけの記録)、
  `api/queries/pathway.ts`(全ページ読み)、`components/PathwayEvaluatePanel.tsx`(履歴)、`fhir/pathwaySheetHelpers.ts`・
  `components/KartePathwayTab.tsx`(回数)、`fhir/pathwayKarteHelpers.ts`(同じ記載を畳む)、`fhir/epathMessageHelpers.ts`(execution の繰り返し)。
- 適正値による自動判定(§7.15、2026-11-03): backend migration `20261104100000`(proper_low / proper_high / proper_values)、
  `models/master/pathway_assessment.rb`(検証)、`pathways_controller.rb`(ASSESSMENT_ATTRS)、seed JSON 900001〜900005。
  frontend `fhir/pathwayHelpers.ts`(基準の型・文言)、`fhir/pathwayApplyHelpers.ts`(Goal の target・読み戻し)、
  `fhir/pathwayEvaluationHelpers.ts`(判定・提案・Goal の achievementStatus)、`fhir/pathwaySheetHelpers.ts`、`fhir/epathMessageHelpers.ts`、
  `components/PathwayEventCard.tsx`(基準の入力)、`pages/PathwayEditorPage.tsx`、`components/PathwayEvaluatePanel.tsx`(判定の印・提案)、
  `components/PathwayDayView.tsx`、`components/KartePathwayTab.tsx`(範囲外の赤)。
- ePath メッセージの出力(§7.14、2026-11-03): frontend `fhir/epathMessageHelpers.ts`(新規)、`api/queries/epathExport.ts`(新規)、
  `api/queries/pathway.ts`(`fetchPathwayApplicationTree` に切り出し)、`components/KartePathwayTab.tsx`(ケバブ)、`pages/PathwayEditorPage.tsx`(見出し)。
- 主要イベント(§7.13、2026-11-03): backend `db/migrate/20261103210000_add_major_event_name_to_master_pathway_events.rb`、
  `pathways_controller.rb`(EVENT_ATTRS)、`db/seeds.rb`、`db/seed_data/pathways/900001〜900003.json`、spec。frontend
  `fhir/pathwayMajorEventHelpers.ts`(新規)、`fhir/pathwayApplyHelpers.ts`(`PATHWAY_MAJOR_EVENT_EXT_URL`)、`fhir/pathwayHelpers.ts`、
  `fhir/pathwayPreviewHelpers.ts`、`api/queries/pathway.ts`(木の読みで実施記録を返す)、`components/PathwayEventCard.tsx`、
  `components/KartePathwayTab.tsx`、`components/PathwayDayView.tsx`、`App.css`。
- BOM マスタ(§3.3、2026-11-03): backend `db/migrate/20261103190000_create_master_bom_masters.rb`、`app/models/master/bom_outcome.rb` /
  `bom_assessment.rb`、`app/services/master_import/bom_sheet_importer.rb` / `bom_outcome_importer.rb` / `bom_assessment_importer.rb`、
  `app/controllers/master/bom_outcomes_controller.rb` / `bom_assessments_controller.rb`、`config/routes.rb`、`spec/requests/master/bom_masters_spec.rb`
  と `spec/fixtures/files/bom_*_sample.csv`。frontend `api/masterClient/bom.ts`、`api/masterQueries/bom.ts`、`components/BomSearchModal.tsx`(新規)、
  `pages/MasterImportPage.tsx`、`components/PathwayEventCard.tsx`、`pages/PathwayEditorPage.tsx`、`fhir/pathwayHelpers.ts`、`fhir/pathwayApplyHelpers.ts`。
- JAHIS 実装ガイドの突合(§7.12、2026-11-03): backend `db/migrate/20261103170000_add_standard_path_code_to_master_pathways.rb`、
  `app/models/master/pathway.rb`(形式の検証)、`pathways_controller.rb`(permit・承認時の版の形式・複製の版の繰り上げ `prepare_copy`)、
  `concerns/master/versioned_master.rb`(`prepare_copy` のフック)、`db/seeds.rb`、spec。frontend `fhir/pathwayHelpers.ts`
  (`STANDARD_PATHWAY_CODES` / 形式の検証)、`pages/PathwayEditorPage.tsx`(3 欄)、`fhir/pathwayApplyHelpers.ts`(`PATHWAY_VERSION_EXT_URL`、
  `PathwayEventRecord.eventId`)、`fhir/pathwayEvaluationHelpers.ts`(`days`・`hasEvaluationWriting`・`buildPathwayDayAssessmentBundle`)、
  `components/PathwayDayView.tsx`、`components/PathwayDayAssessmentPanel.tsx`(新規)、`components/KartePathwayTab.tsx`、
  `components/PathwayEvaluatePanel.tsx`、`fhir/pathwaySheetHelpers.ts`、`fhir/pathwayKarteHelpers.ts`、`api/queries/karte.ts`、
  `fhir/pathwayScheduleHelpers.ts`、`fhir/pathwayExtractHelpers.ts`。

- backend: `db/migrate/20260912100000〜100500`(6 テーブル)、`app/models/master/pathway*.rb`(6 モデル)、
  `app/controllers/master/pathways_controller.rb`(index / show / create / update / copy / destroy)、`config/routes.rb`、
  `db/seed_data/pathways/900001.json`(腹腔鏡下胆嚢摘出術 4 泊 5 日、病日 5・OAT ユニット 14・観察項目 43・タスク 50)と `db/seeds.rb` の節、
  `spec/requests/master/pathways_spec.rb`(19 件)
- 第 2 段階(適用): `frontend/src/fhir/pathwayApplyHelpers.ts`(§7)、`components/PathwayApplyPanel.tsx`、
  `components/KarteRightPane.tsx`(`pathway-apply` と「クリニカルパス」ボタン)、`api/queries.ts`(`usePathwayApplications` /
  `usePatientPlannedAdmissions` / `useApplyPathway`)、`api/masterQueries.ts`(`useApplicablePathways`)、
  `fhir/pathwayApplyHelpers.ts`(`stampPathwayOrders` / `pathwayOf` / `orderHeaderUrlsOf`)、
  パスタブ: `components/KartePathwayTab.tsx`、`fhir/pathwaySheetHelpers.ts`、`karteUrl.ts`(`pathway` タブ・`parsePathwaySheetView`)、
  `pages/KartePage.tsx`、`api/queries.ts`(`usePathwayApplicationTree`)、`App.css`(`.pathway-sheet*`)、
  日次評価: `fhir/pathwayEvaluationHelpers.ts`、`components/PathwayEvaluatePanel.tsx`、`components/KarteRightPane.tsx`(`pathway-evaluate`)、
  `api/queries.ts`(`usePathwayObservations` / `useRecordPathwayEvaluation`)、`components/NursingPerformModal.tsx`(`ObservationInput` を公開)、
  `fhir/provenanceHelpers.ts`(`buildPathwayApplyProvenanceEntry`)、`fhir/conditionHelpers.ts`(`conditionManagementNumber`)、`App.css`(`.pathway-apply__*`)、
  backend `app/controllers/fhir_proxy_controller.rb` の許可リストに CarePlan / Goal、
  上流(別リポジトリ `fhir-server`)に CarePlan / Goal リソース一式
- 続きと分割(§3.1、2026-09-13): backend `db/migrate/20260913100000_scope_pathway_keys_to_parent.rb`、モデル 3 つの一意性検証、
  `pathways_controller.rb`(日数の数え方)、spec 3 件、`db/seed_data/pathways/900001.json` の作り直し。frontend `fhir/pathwayHelpers.ts`
  (`splitEventDraft` / `propagateSeries` / 概要表の続きの操作)、`components/PathwayEventCard.tsx`、`components/PathwayOverviewTable.tsx`、
  `pages/PathwayEditorPage.tsx`、`fhir/pathwayApplyHelpers.ts`(`pathwayOrderPlan` / `pathwayOrderEnd` / `withPathwayOrderEnd`)、
  `components/PathwayApplyPanel.tsx`、`fhir/pathwaySheetHelpers.ts`・`components/KartePathwayTab.tsx`(識別子でまとめる行・ステップの段・
  実施記録の ☑)、評価・タスク・予定外パネルの病日表示
- frontend: `api/masterClient.ts` / `api/masterQueries.ts`(クリニカルパス節)、`fhir/pathwayHelpers.ts`(選択肢・draft ⇔ API・検証・概要表)、
  `pages/PathwayListPage.tsx`、`pages/PathwayEditorPage.tsx`、`components/PathwayEventCard.tsx`(病日 + OAT ユニット)、
  `components/PathwayOverviewTable.tsx`、`components/PathwayTaskTemplateModal.tsx`、`App.tsx`(マスタメンテ > クリニカルパス > パス定義、`/pathways` 3 ルート)、
  `App.css`(`.pathway-*`)

### 9.8 検証したこと(サンプルパスの雛形一式、2026-09-12、テスト次郎)

- 900001 の 32 タスクに雛形を入れ、テスト次郎の入院予定(2026-09-20)に適用。オーダー区画に 32 件が病日の日付で並び、
  すべてのフォームが保存値から復元される(医薬品・検査項目・術式・食種・製剤の名称まで)。
- 一括適用 → 上流に 32 のヘッダ(検体検査 2・放射線 1・生理 1・病理 1・処置 1・手術 1・輸血 1・注射 5・処方 3・食事 4・
  看護指示 10・他科依頼 1・栄養指導 1)、MedicationRequest 8、CarePlan 76、Procedure 53。日付は 09/20〜09/24 の 5 病日に分かれ、
  雛形を持つ 32 タスクの Procedure すべてが `basedOn` にオーダーを持つ。
- 輸血だけは適用の行を開いて同意書の確認を入れないと登録できない(検証で止まる。仕様どおり)。
- 検証データ(適用の木・オーダー・入院予定)はすべて削除済み。

### 9.7 検証したこと(オーダー雛形の 10 種別、2026-09-12、テスト太郎)

- 検証用のパス 900002(病日 1、OAT ユニット 1、タスク 2)を作り、雛形モーダルを開くと種別の既定が
  タスク分類から決まる(ケア項目 NC01 → 看護指示、食事 MLBR → 食事)。看護指示に指示内容、食事に食種を入れて「適用」。
- 保存した `order_values` は `problem: null` で日付が空、`order_label` は「離床開始、初回歩行は2名で介助」「五分粥食1000kcal、朝から」。
- 承認してカルテから適用 → オーダー区画に 2 件が病日の日付(入院日 2026-08-22)で並び、適用すると上流に
  `nursing|inpatient` と `meal|inpatient` が 2026-08-22 で登録される。どちらもヘッダに `pathway-instance` の identifier と
  `pathway-order` 拡張(パス名)、入院 Encounter、来歴 1 件。タスクの Procedure は `basedOn` に 観察項目の CarePlan と
  ServiceRequest の両方を持つ。パスタブのシートでタスク行のセルが「依頼済」になる。
- 検証で作ったパス 900002・セット・上流のリソースはすべて削除済み(900001 の適用は残す)。

### 9.1 検証したこと(2026-09-12、開発環境、児玉 義憲でログイン)

- `RAILS_ENV=test ADMIN_TOKEN= bundle exec rspec spec/requests/master/pathways_spec.rb spec/requests/master/regimens_spec.rb`(コンテナ内)43 件成功、
  コンテナ内 `npx tsc -b` 成功。
- seed: 900001 が下書きで入り(病日 5・ユニット 14・観察項目 43・タスク 50)、一覧に「5 日分(〜5 日目)」と出て、編集画面で入れ子が復元される。
- 新規: 名称・予定日数 2・適応基準 → 「＋ 病日」→ 「＋ OAT ユニット」→ アウトカム「疼痛がコントロールできる」(重要)→ 観察項目「疼痛(NRS)」→
  タスク 治療 / 処方「術後鎮痛薬」(観察項目に結ぶ)→ 「＋ オーダー」→ 処方フォーム(種別は処方が既定)で医薬品検索モーダルから
  ロキソプロフェン錠 60mg、用法検索モーダルから 1 日 1 回朝食後、用量 3・3 日分・定期 → 「適用」で行に「処方 ロキソプロフェン錠…」の
  要約 → 保存 → `/pathways/2`(コード 000001)。DB の `order_values` は sanitize 済(problem null)、`order_label` は薬剤名、`assessment_id` が結ばれている。
  リロードで全部復元。
- ケバブ「複製」→ 病日 2 が別の uuid で増える。状態を承認済にして保存 → 承認日 2026-09-12 / 児玉 義憲、fieldset が disabled、
  凍結の注意が出る。「複製」→ `/pathways/3`(コード 000002、下書き、複製元 000001)。OAT ユニットの uuid が複製元と一致し、
  タスクの `assessment_id` は新しい観察項目を指す。検証データは片付けた(seed の 900001 だけ残る)。

### 9.2 検証したこと(適用の FHIR 構造、2026-09-12、テスト太郎)

画面がまだ無い段階なので、開発サーバーの Vite が配るモジュールをブラウザから直に読み込んで
`buildPathwayApplyBundle` を動かし、上流に流して確かめた。

- サンプルのパス 900001 を 2026-09-20 入院で組むと **126 entry**(適用 1 + 病日 5 + OAT ユニット 14 +
  観察項目 56 + タスク 50)。観察項目 56 は定義の 43 に、観察項目に結ばないタスクを包む空の観察項目 13 が足されたもの。
- `POST /fhir` で全 126 件が 201 Created。`urn:uuid` の参照(partOf / basedOn)は上流が解決する。
- 検索: `part-of:missing=true` + `category=clinical-pathway` で適用 1 件、`part-of=CarePlan/{適用}` で子孫 75 件、
  `category=oat-unit` で 14 件、`category=assessment` + `_revinclude=Procedure:based-on` で 106 件(観察項目 56 + タスク 50)。
- `parsePathwayApplication` に読み戻すと、病日 5 件が病日順に並び、各 OAT ユニットの重要フラグ・観察項目・タスクまで復元される。
- 検証データは 126 件すべて削除した(上流に残るのは削除済みの行だけ)。コンテナ内 `tsc -b` 成功。

### 9.3 検証したこと(適用パネル、2026-09-12、テスト太郎)

- seed の 900001 を承認済にした(開発環境ではこのパスだけが適用の候補)。
- カルテ右ペイン「クリニカルパス」→ 名前で検索して 900001 を選択 → 適用先に「入院中（2026-08-22 入院）」が既定で入り、入院日が
  2026-08-22 になる。適応基準の文、継続中の病名 5 件(対象病名に一致するものは無い)、病日 5 日分の日付表が出る。
- 未確認のまま「適用」→「適応基準を確認してください」。確認して「適用」→ ペインが閉じ、上流に適用 1 件 + 子孫 75 件、
  Provenance(CREATE、author = 児玉 義憲、enterer = 児玉 義憲)。もう一度同じパスを同じ入院に適用 →
  「このパスは同じ入院に適用済みです（2026-08-22 開始）」で止まる。
- この適用(テスト太郎、入院 2026-08-22、CarePlan 76 + Procedure 50)は次段階(パスタブ・評価)の検証データとして残してある。

### 9.4 検証したこと(オーダー雛形の展開、2026-09-12、テスト太郎)

- 雛形付きの検証用パス 000009(1 泊 2 日: 病日 1 に検体検査「血算、HbA1c」とチェックリスト、病日 2 に処方「ガスター散２％」。
  雛形の値は感冒セットのエントリから写した)を作って承認し、同じ入院に適用した。
- 別のパスが進行中の注意が出て、通る。「オーダー」区画に 2 件が病日順に積まれ、開くと検体検査の検査日が 08-22、処方の投与開始日が
  08-23(入院日 + 1)で入っている。
- 雛形が外来で作られていたため処方区分が空で、「適用」→「「退院処方」のオーダーの入力を確認してください」で止まり、その行が開く。
  区分を「退院」にして「適用」→ ペインが閉じる。
- 上流: ヘッダ ServiceRequest 2 件に `pathway-instance` / `pathway-order`(000009)/ `requisition` が入り、occurrence が 08-22・08-23。
  タスクの Procedure 3 件のうち雛形付き 2 件は basedOn が [CarePlan, ServiceRequest]、チェックリストの 1 件は [CarePlan]。
  Provenance は適用の CarePlan に 1 件、オーダーに 1 件。カルテの 08-23 に退院処方のカードが出る。
- 検証データは上流で削除(木・オーダー・明細・来歴を参照で辿って `Fhir::Repository.delete`)し、000009 も消した。
  コンテナ内 `tsc -b` 成功。

### 9.5 検証したこと(パスタブ、2026-09-12、テスト太郎)

- 「パス」タブに 900001 の適用がシートで出る: 列は病日 1〜5(08/22〜08/26、今日は期間外なので強調なし)、行は OAT ユニット 14 と
  その観察項目・タスク(107 行)。長い行見出しは省略記号で切れる。
- 「全画面」で患者情報の下からビューポートの下端まで広がり、URL の view が「適用の id!」になる。Escape で戻り「!」が消える。
- 並び順の拡張を持たない古い適用は行が定義と違う順になったので、上流で削除して UI から適用し直した。適用が終わると
  シートが読み直され、定義どおりの順(身体的準備 → バイタル → 手術・麻酔 → 術前の準備)で並ぶ。

### 9.6 検証したこと(日次評価、2026-09-12、テスト太郎)

- 病日 1「身体的準備ができている」のセル → 右ペインに評価入力。観察項目 2 件(文字)、タスク 4 件(分類バッジ付き)、
  達成状態 3 択、S/O/A/P とコメント、記録日時(現在時刻)。
- 実績「なし」「中止済」、タスク 2 件を実施、未達成(バリアンス)、S/O/A/P とコメントを入れて「記録」→ ペインが閉じ、
  シートのセルに「未達成（バリアンス）」(赤)・実績値・☑ が出る。
- 上流: Goal 1 件(completed、achievementStatus 2、outcomeReference → 評価 Observation)、Observation 3 件(judgement に
  S/O/A/P の component と note、実績 2 件は basedOn → 観察項目の CarePlan、performer = 児玉 義憲)、OAT ユニットの CarePlan に
  goal、Procedure 2 件が completed(performedDateTime・performer)。
- 同じセルを開き直すと全部復元される。達成に変えて「記録」→ Goal と評価 Observation が版 2 に上がり(件数は増えない)、
  セルが「達成」になる。コンテナ内 `tsc -b` 成功。
- 全画面でセルを押すと、右ペインではなくモーダルで同じ評価入力が開く(右ペインは空のまま)。Escape はモーダル →
  全画面の順に閉じる。モーダルから「記録」するとモーダルだけ閉じ、全画面のシートのセルが「達成」に変わる。

### 9.26 検証したこと(バリアンスの通知、2026-09-14)

- 上流の `Task/$validate` に、focus = Observation・basedOn = CarePlan・input に valueDate を持つ `pathway-variance` の Task を送り、
  「valid」が返る。
- パス 一郎(900001、主治医 児玉 義憲)の病日 1「★身体的準備ができている」を 達成 → 未達成で記録 → Task 1 件(requested、
  priority urgent、owner / requester 児玉 義憲、focus Observation、basedOn OAT ユニット)。通知一覧に「注意 / パスのバリアンス /
  腹腔鏡下胆嚢摘出術(4泊5日) 病日 1 入院日 身体的準備ができている」、ベルが 2 → 3 件。種別の絞り込みに「パスのバリアンス(1)」。
- 「カルテ」→ パスタブが日めくり「病日 1 入院日 2026-09-13」で開く。「確認」→ completed(note「バリアンスを確認しました。」)。
- Task の履歴: 版 1 requested(作成)→ 版 2 completed(確認)→ 未達成のまま記録し直し・達成に直す では版が増えない →
  未達成に戻すと版 3 requested(同じ Task を書き換え)→ 達成に直すと版 4 cancelled。
- 検証の途中で、ブラウザのレジストリに新しい種別が入らず件数が変わらなかった。Vite が古い変換結果を配信していたため
  (コンテナ内で touch して解消。コードの問題ではない)。

### 9.25 検証したこと(パスシートからの部門の実施入力、2026-09-14)

- 上流の検索(パス 一郎の適用、読むだけ): `_revinclude:iterate` を 2 つ並べると後ろの 1 つだけが効く(`Procedure:based-on` を後ろに
  すると実施記録 3 件だけで Task が返らず、`Task:focus` を後ろにすると Task 11 件だけ)。`Task:focus,Procedure:based-on` とカンマで
  1 つにすると Task 11 件と実施記録(オーダーを basedOn で指す Procedure)3 件が両方返る。
- パス 次郎(900003、受付前): 胸部X線・心電図・創処置は部門の実施入力(手技料・データセットの初期値入り)から「実施登録」、
  手術は入室・退室の時刻を入れて登録。どれも詳細を閉じるとセルが「☑ 実施済」になり、今日の病日の未実施が 13 → 11。
- 入院 士郎(900004): 胸部X線の項目マスタの「実施入力あり」を一時的に外すと「実施入力の項目はありません。実施済にしますか？」が出て、
  「実施済にする」で ☑ 実施済(未実施 13 → 12)。確かめた後にマスタは元に戻した。
- 山田 太郎(900002): 大腸EMR(内視鏡)を実施入力から登録 → ☑ 実施済。予定外で足したリハビリのタスク(依頼済)を実施入力から登録 →
  ☑ 実施中(Task は受付済)。日程の変更・適用の取り消しに「実施済みのオーダーがあります(リハビリ(検証))」「…(内視鏡的大腸ポリープ切除術)」。
- パス 一郎(900001): 4 日目の栄養指導(依頼済)を実施日 09-16 で登録 → 4 日目のセルだけ「☑ 実施中」(Task は受付済)。
- 見つけて直したもの: 手術は予定日時を `occurrenceDateTime` に持つのに `occurrencePeriod` を見ていて「実施日が決まっていない」になった。
  登録直後も開いたままの詳細に「実施入力」が残り、押すと実施が二重に入るので、実施入力を閉じたときに木を読み直すようにした。
- 項目マスタ(`use…ItemsByCodes`)は staleTime が無期限なので、同じ画面でマスタを書き換えても読み直すまで前の判定のまま。

### 9.24 検証したこと(入院患者一覧のパス列と患者ヘッダ、2026-09-13、東3階病棟)

- 上流の検索: `CarePlan?subject=4 人(カンマ OR)&category=パスの印&part-of:missing=true&status=active` で根 4 件。
- 先に病日・未評価件数・バリアンス・終了漏れの印まで出す形で入れたが、患者帯・一覧とも横に長くなり過ぎたため、進行中のパス名だけにした。
- 名前だけの形(2026-09-14): 一覧の「パス」列にパス名だけ(長い名前は 196px で省略)、パスの無い患者は「-」。パス 次郎の名前から
  カルテのパスタブがオーバービューで開き、患者帯に「パス 鼠径ヘルニア根治術(2泊3日)」。

### 9.23 検証したこと(オーダーの進み具合を Task で出す、2026-09-13、パス 一郎)

- 不具合: パスシートから注射「術前点滴(細胞外液)」を実施入力しても、セルが「☐ 依頼済」のまま。注射の Task は completed、
  ServiceRequest は active のままで、木の読みが Task を持っていなかった。
- 直した後(読むだけで確認): シートの術前点滴のセルが「☑ 実施済」、手術は「☐ 申込済」、看護指示は「☐ 指示受け待ち」
  (カルテのカードと同じ名前)。日めくりの病日 2 術前でも術前点滴が「実施済」。

### 9.22 検証したこと(カルテのパス評価のカード、2026-09-13、テスト太郎)

- 上流の検索: `Observation?patient&category=パスの印&code=…|judgement&_include=Observation:based-on` は 400(based-on は Observation で
  使えない)。評価の Observation だけを引き、`CarePlan?_id=OAT ユニット 2 件&_include=CarePlan:part-of` で OAT ユニット 2・病日 1・適用 1 が揃う。
  評価 2 件のうち記載があるのは「身体的準備ができている」(S/O/A/P 4 件・コメント 1 件)だけ。
- カルテを開くと 2026-09-12 の日の先頭に「パス評価 / 身体的準備ができている / パス / 15:30 | 達成 | 児玉 義憲」のカード。本文に
  「腹腔鏡下胆嚢摘出術(4泊5日) 病日 1 入院日(2026-08-22)」、S 鼻汁あり・O 体温37.6℃・A・P と「続き表示」。記載の無い評価はカードにならない。
- メニューは「FHIR JSON 表示」「パス表示」。「パス表示」→ パスタブが日めくりの「病日 1 入院日 2026-08-22」で開き、戻るでカルテに戻る。
- 左端のペインの「種別」に「パス評価」が出て、押すとタイムラインがパス評価のカードだけになり URL が `card=pathway-evaluation`。
  最初は種別の一覧(`PLAIN_KINDS`)に足し忘れて出なかったので足した。
- 評価を記録したあとのカードの読み直しは画面では試していない(キーが記録の読み直しの範囲に入ることをコードで確かめた)。
- コンテナ内 `tsc -b` 成功。

### 9.21 検証したこと(指示簿のパスのタスク、2026-09-13、テスト太郎)

- 上流の検索の形を先に確かめた: `CarePlan?category=pathway-level|event&date=2026-08-24&subject=テスト太郎,テスト次郎&_include=CarePlan:part-of`
  で病日 1 件と適用の根、`CarePlan?part-of=その病日&_revinclude=Procedure:based-on` で OAT ユニット 3・観察項目 12・Procedure 11。
- 指示簿を 東3階病棟・2026-08-24・全指示 で開くと、看護指示の表(0 件)の下に「パスのタスク 未実施 11 件」、患者見出し
  「301号室 テスト 太郎(テスト タロウ)腹腔鏡下胆嚢摘出術(4泊5日)」と 11 行(分類・タスク・アウトカム・病日 3 術後1日目)。
  デモの適用は雛形前のものなので、注射・検査・処方も並ぶ。
- 「バイタルサイン測定」をチェック → 行が薄くなり実施者「児玉 義憲 18:50」、見出しが未実施 10 件。上流の Procedure が completed・
  performedDateTime 2026-08-24T18:50:00+09:00・performer 児玉 義憲。「実施予定」ではその行が消え、「未指示受け」では区画が出ない。
  チェックを外して未実施に戻した(デモの適用は元の状態)。
- 氏名 → カルテのパスタブが日めくりの「病日 3 術後1日目 2026-08-24」で開き、戻るボタンが出る。
- コンテナ内 `tsc -b` 成功。

### 9.20 検証したこと(日めくり・進み具合・列幅と位置・実績値の候補、2026-09-13、テスト次郎)

- 900001 の体温・脈拍数・収縮期血圧・SpO2(24 件)に看護観察の管理番号(31001368 / 31001390 / 31001848 / 31000001)を入れ、
  開発 DB の子テーブルを入れ替えた。計画の木だけを入院日 2026-09-12 でテスト次郎に登録し(今日 = 手術当日)、今日 09:30 の体温 37.1℃・
  血圧 124/72 を手入力のバイタルと同じ形で入れた。
- パスタブを開くと日めくりで「病日 2 手術当日 術前 2026-09-13 今日」。見出し帯は 1 行で「進行中 / 未評価 8 / バリアンス 0(押せない)/
  未実施 29 / ケバブ」。体温に「37.1℃(09:30)」、収縮期血圧に「124mmHg(09:30)」の候補、脈拍数・SpO2 は候補なし。
- 候補を押して値を入れ、達成を選び、チェックリスト 2 件を実施にすると「記録(1 件)」、変えたアウトカムの「記載」は押せない。
  「次の日 ›」で術後(URL の view が `~day@病日の id` に変わる)、呼吸・循環を達成にすると「記録(2 件)」。前の日に戻ると入力が残っている。
  「記録」→ 上流に評価 2 件(達成)と実績 2 件(体温 37.1・収縮期血圧 124)、件数が未評価 6・未実施 27 になる。
- 「未評価 6」→ オーバービューに切り替わり(当時。いまは件数をオーバービューでだけ出す)、アウトカム 6 件と配下の行だけに絞られ、今日まだ評価していない最初のアウトカム(疼痛)と今日の列へ寄る。
  左ペイン(表の幅 881px・6 列)では列幅 96px のまま横に送り、全画面(1820px)では 180px まで広がって表が詰め物込みで収まる。
  最初の計算はセルの余白を引いておらず、列が 16px ずつはみ出したので直した。
- 全画面の日めくりは 1100px で止まって中央に置かれ、中で縦に送れる。呼吸・循環の「記載」→ 評価モーダルが日めくりで記録した達成状態で開き、
  観察項目にも同じ候補が出る。Escape で閉じる。
- 表示の切り替えは、グローバルのボタンの地色のため選んでいない側も色付きになっていたので、選んでいない側を透明にした。
- コンテナ内 `tsc -b` 成功。登録した木(CarePlan 92・Procedure 58・Goal 48)、評価・実績の Observation 4 件、バイタル 2 件は削除した。
- 表示の名前を「全体」から「オーバービュー」に変え、件数を日めくりでは出さないようにした。オーバービューで「未実施 29」を押すと
  その件数だけが塗りつぶされて「×」が付き(行 94 → 37)、もう一度押すと枠線だけに戻って行も戻る。「未評価」を押したまま日めくりに
  切り替えると件数は消え、オーバービューに戻すと絞り込みは外れている。

### 9.19 検証したこと(日程の変更と適用の取り消し、2026-09-13、テスト次郎)

- 900001 をテスト次郎の入院予定(2026-09-20)に画面から当てた(輸血を除くオーダー 31 件)。適用直後の「日付違い」は 0 件。
- 日程の変更: 見出し帯のケバブ →「日程の変更」。起点を「2 手術当日 術前」、新しい日付を 09-22 にすると「1 日後ろ」、病日 2 術前〜5 の
  今の日付 → 新しい日付、看護指示・食事 14 件(臍処置 09-20〜09-20 → 09-20〜09-21、病棟内フリー 〜09-21 → 〜09-22、食止め
  09-21〜09-22 → 09-22〜09-23 など)、日付を直すオーダー 13 件(注射・手術・病理・検査・処方・処置・栄養指導)。「変更」→
  病日 1 はそのまま、2〜5 の CarePlan が版 2 で 1 日後ろ、タスクの予定日も同じ、看護指示・食事 14 件が版 2、来歴 UPDATE が付く。
  シートの見出しが 09/20・09/22・09/23・09/24・09/25 になり、13 件のタスクのセルに「日付違い」(ツールチップは元の開始日)。
- 止める条件: 病日 3 のチェックリストを実施済みにすると、起点「術前」では「病日 3 に実施済みのタスクがあります」で変更できず、
  既定の起点が病日 4 になる。09-20 を選ぶと「病日 1(2026-09-20)と同じか前の日付にはできません」。取り消しも同じ理由で押せない。
- 適用の取り消し: 最初の作り(種別ごとの削除の hook を順に呼ぶ)では 17 件目で上流の「Rate limit exceeded」になった。
  本体を順に呼んで最後に 1 回読み直す作りに直し、開き直すと残り 14 件が一覧に出て、続きから取り消せた。改めて当て直し、
  31 件を通しで取り消すと 12 秒で完了し、シートは「クリニカルパスは適用されていません。」。テスト次郎の CarePlan・Goal・
  オーダー・明細・MedicationRequest・看護指示の Task・テンプレートの記入は 0 に戻り、検証前からあった Procedure 1・
  ServiceRequest 2・Appointment 1・Task は残った。検証用の入院予定は削除した。
- コンテナ内 `tsc -b` 成功。

### 9.18 検証したこと(続きの線と矢印、2026-09-13、テスト次郎)

- 900001 の計画の木だけ(オーダーなし、入院日 2026-09-12)をテスト次郎に登録してパスタブを全画面で開いた。
  「呼吸・循環が安定している」のチップと体温〜SpO2 の ○ が術後 → 術後 1 日目 → 術後 2 日目の 3 セルで線につながり、2 日目の手前に矢じり。
  弾性ストッキング着用は術後 → 術後 1 日目、バイタルサイン測定は 1 日目 → 2 日目、創部の出血・感染は術後 → 退院日の 4 セル。
  1 日だけのタスク(酸素投与・術後点滴など)には線が出ない。今日(手術当日)の列の強調の上でも線が見え、明るいテーマでも見える。
- 線を枠線(`border-top`)で引くと 0 幅になった(疑似要素の枠線が効かない)ので、1px の背景の帯と `clip-path` の三角形で描いた。
  また App.css の `--text-muted` は定義が無い(既存の 14 か所も親の色を受け継いでいるだけ)ので、線の色は `--text` にした。
- コンテナ内 `tsc -b` 成功。登録した木(CarePlan 92・Procedure 58・Goal 46)は削除した。

### 9.17 検証したこと(同じ名前の続きへのまとめと、評価パネルの看護指示、2026-09-13、テスト次郎)

- 同じ名前のまとめ: 病日 1〜3 に別々の識別子で「疼痛が自制内である」(観察項目「疼痛(NRS)」、適正値 3 以下 / 2 以下 / 1 以下、
  タスク「疼痛の評価」)を置き、病日 2 に同じ名前をもう 1 つ、病日 3 に雛形付きの同名タスクと重要・コードを持たせた下書きを API で作った。
  概要表に「同名連結」が出て、押すとアウトカムが 1 行(●●●)になり、病日 2 の 2 つ目と雛形付きタスクは別の行のまま。
  ボタンは消え、カードに「病日 1・2・3」の印。病日 3 の重要・コードは病日 1 の値(なし)に揃う。保存 → API で 3 日分の unit_key・
  assessment_key・task_key が揃い、タスクの結ぶ観察項目も付け替わり、適正値は 3 以下 / 2 以下 / 1 以下のまま。下書きは削除した。
- 評価パネル: 900001 をテスト次郎の入院予定に当て、弾性ストッキング着用の術後 1 日目のセルから実施記録を入れた。
  呼吸・循環の評価を開くと、術後は弾性ストッキング・酸素投与・ベッド上安静が未チェックで押せず、術後 1 日目は弾性ストッキングが
  チェック済みで押せない。チェックリストと注射・検査のタスクは今までどおり押せる。
- コンテナ内 `tsc -b` 成功。検証で作った適用の木・オーダー・明細・来歴・実施記録・看護指示の Task・入院予定はすべて削除した。

### 9.16 検証したこと(続きと分割、2026-09-13、テスト次郎)

- backend: `RAILS_ENV=test ADMIN_TOKEN= bundle exec rspec spec/requests/master/pathways_spec.rb`(コンテナ内)22 件成功。同じ識別子を
  別の病日に置ける(適正値は日ごとに保たれる)、同じ病日の中で重なれば 422、同じ病日を術前 / 術後に分けて `event_key` が `2` / `2-2`、
  日数は 1 日と数える。開発 DB に migration を当てて backend を再起動。
- 開発 DB の 900001 は承認済のまま、子テーブルを作り直した JSON で入れ替えた(病日 6・ユニット 22・観察項目 46・タスク 58)。
- 定義画面(900001 を API で複製した下書き、確認後に削除): 概要表に続きが 1 行で並び、手術当日の 2 列に「術前」「術後」。
  「経口摂取が再開できる」の病日 4 のセル → 病日 4 のカードにアウトカムがタスクごと足され、印「病日 3・4」。タスク「飲水開始」の行は
  アウトカムの無い日のセルが押せず、病日 4 のセルで外す / 足すが切り替わる。病日 3 のカードでアウトカム名を変えると病日 4 も変わり、
  疼痛の適正値だけを変えると他の日は変わらない。病日 3 のケバブ「分割」→ ステップ 2 のカードができ、両方にステップ名の欄。
  ステップ 2 に疼痛の続きを置いて「夜間」と名付けて保存 → API で `3-2 夜間` に同じ unit_key、適正値は病日 3 から写った値。
- 適用(テスト次郎の入院予定 2026-09-20 を作って当て、確認後にすべて削除): オーダー区画に 32 件、見出しが「手術当日 術後〜術後1日目
  2026-09-21〜2026-09-22 / 弾性ストッキング着用」のように範囲と終了日を持つ。輸血を除外して適用 → 上流に CarePlan 92(根を含む)・
  Goal 46・Procedure 58・ヘッダ 31。看護指示・食事の終了: 臍処置 09-20、病棟内フリー 09-21(次のベッド上安静が術後から)、
  弾性ストッキング 09-21〜09-22(タスク 2 件が同じオーダーを指す)、ベッド上安静 09-21、離床介助 09-22〜09-23、病棟内歩行は終了なし、
  常食 09-20 夕のみ、絶飲食 09-21 朝〜09-22 朝、五分粥 09-22 昼〜夕、全粥は終了なし。
- パスタブ: 見出しの「2 / 手術当日 / 09/21」が 2 列にまたがり、その下に「術前」「術後」。呼吸・循環・疼痛・創部の行が術後から横に並び、
  弾性ストッキングは術後と術後 1 日目の 2 セルに「依頼済」。術後 1 日目のセルから実施記録(着用)を入れると、そのセルだけ ☑。
  疼痛(NRS)は適正値が日によって違うので行見出しに出ず、セルのツールチップが 3 以下 / 3 以下 / 2 以下。評価の見出しが
  「病日 2 手術当日 術後 2026-09-21」。見出し帯は「病日 5 日分」。
- コンテナ内 `tsc -b` 成功。検証で作った適用の木・オーダー・明細・来歴・実施記録・看護指示の Task・入院予定はすべて削除した。

### 9.15 検証したこと(観察項目の適正値、2026-09-13、テスト太郎)

- 開発サーバーのモジュールをブラウザから読み込み、900001 で `buildPathwayApplyBundle` を組むと 172 entry
  (CarePlan 76・Goal 43・Procedure 53)。観察項目の CarePlan 43 件すべての `goal` が同じ Bundle の Goal の fullUrl を指し、
  Goal が先に並ぶ。Goal は `assessment-goal-id`・`target.measure`(BOM コード)・`target.detailString`(例「なし」)を持つ。
- デモの適用(テスト太郎、入院 2026-08-22)は適正値の Goal を持たない時期のものなので、`buildAssessmentGoal` で
  同じ形の Goal 43 件を作り、観察項目の CarePlan に `goal` を足す PUT と組にして上流へ送った(11 件ずつ 4 transaction、
  すべて 201 / 200)。
- シートの木の検索(`_include=CarePlan:goal` 付き)で Goal 45 件(観察項目 43 + アウトカム 2)が届き、
  `parsePathwayApplication` で 43 件すべての `properValue` が読める。
- パスタブ: 観察項目の行見出しに「体温 37.5℃未満」「脈拍数 60〜100/分」のように適正値が控えめな文字で並び、
  セルのツールチップが「適正値: …」。評価のモーダルの観察項目が 名称 / 適正値 / 入力欄 の 3 列になる。
- 同じ観察項目で病日によって適正値が違う木(3 以下 / 3 以下 / 2 以下)を `buildPathwaySheet` に通すと、行の
  `properValue` は空で、セルごとに値を持つ。揃っている行は行に値が入る。
- コンテナ内 `tsc -b` 成功。

### 9.14 検証したこと(予定外のタスクのオーダー、2026-09-13、テスト太郎)

- 「予定外を追加」→ タスクを 1 行足すと、分類 2 つ・名称・オーダー種別(17 種から選ぶ)・外すが 1 行に並ぶ。
  種別は既定が「オーダーなし」で、選ぶとその登録フォームが下に開く。
- 病日 3(術後 1 日目 2026-08-24)に「創部感染の徴候がない」+ タスク「創部処置」(治療 / 処置)を置き、
  種別に処置を選んで「創傷処置(100cm2 未満)」を 1 件入れて「追加する(オーダー 1 件)」。
- 上流: オーダーのヘッダ ServiceRequest に拡張 `pathway-order`(900001・パス名)と identifier `pathway-instance`、
  `requisition` が入り、その値は適用の識別子の後半と一致。実施日は病日の日付(2026-08-24)。
  タスクの Procedure の `basedOn` は [観察項目の CarePlan, ServiceRequest] の 2 件。来歴(CREATE)も 1 件付く。
- シートに「★なし 創部感染の徴候がない 未評価 予定外」の行が出て、タスクのセルが「☐ 依頼済」。
  カルテのカードには「パス」のバッジが出る(ツールチップはパス名)。
- 病日を選び直すとフォームの実施日が追随する(2026-08-25 → 2026-08-24)。フォームの中で後から足した明細は当日のまま。
- 他科依頼を選んで「テンプレート」を開くと重なりが 2 枚になり、その間の Escape では予定外の入力が閉じない。
  テンプレートを × で閉じてから Escape を押すと閉じる。
- コンテナ内 `tsc -b` 成功。検証で作った 5 リソース(CarePlan 2・Procedure 1・ServiceRequest 2)と来歴は削除し、
  デモの適用は元の状態(CarePlan 76・Goal 2・ServiceRequest 263)に戻した。

### 9.13 検証したこと(カルテのカードのパスの印、2026-09-13、テスト太郎)

- 既存の検体検査オーダー 1 件に拡張 `pathway-order` だけを足して確かめた(適用を作り直さずに表示だけを見るため。
  確認後は `_history` の版 1 を PUT して戻した)。
- カルテのカードの見出しに「パス」のバッジが 1 つ出て、ツールチップが「クリニカルパス: 腹腔鏡下胆嚢摘出術 4泊5日」。
  印の無いカード 18 件には出ない。
- バッジはプロブレムのバッジと同じ形・大きさで、地色だけ敷いてある。見出しの幅を押し出さない。
- コンテナ内 `tsc -b` 成功。

### 9.12 検証したこと(SOAP・自由記載とテンプレート、2026-09-13、テスト太郎)

- 病日 1「手術・麻酔について理解できる」のセル → 評価のモーダル。記載の形式は SOAP が既定で、S/O/A/P の 4 欄それぞれに
  「テンプレート」が付く。自由記載に切り替えると記載欄が 1 つになる。
- 自由記載で「テンプレート」→ 「テンプレート記載」→ 「テスト１ (v1.0.0)」を選んで回答を入れ「記載反映」→ 平文
  「ほげですか？: ほげ」が欄に入り読み取り専用になり、ボタンが「テンプレート編集」「解除」に変わる。回答を入れずに
  反映すると平文が空になる(テンプレートの回答が空なら平文も空、という当たり前の挙動)。
- 「記録」→ 評価 Observation の component が `comp-assessment` 1 件になり、拡張 `pathway-evaluation-template` が
  QuestionnaireResponse を指す。QR は status completed・subject = 患者で同じ transaction に入っている。
- 開き直すと形式(自由記載)・平文・テンプレートの結び付き(読み取り専用 +「テンプレート編集」「解除」)が復元される。
- 「解除」→ 欄が編集できるようになり平文は残る。手で書き換えて「記録」→ component から拡張が消え、外れた
  QuestionnaireResponse は 404(DELETE 済み)。
- SOAP に切り替えて S に手書き・O にテンプレートを入れて「記録」→ component は S(拡張なし)と O(拡張あり)の 2 件だけになり、
  `comp-assessment` は消える。新しい QR が 1 件できる。
- コンテナ内 `tsc -b` 成功。検証で作った評価(Observation・Goal・QR)は削除し、デモの適用は元の状態
  (アウトカムの Goal 2 件・CarePlan 76)に戻した。

### 9.11 検証したこと(予定外の OAT ユニット、2026-09-13、テスト太郎)

- 見出しの「予定外を追加」→ モーダル。既定の病日は今日の病日(パスの期間外なら先頭)。空のまま押すと
  「アウトカムを入力してください」で止まる。
- 病日 3(術後 1 日目 2026-08-24)に「創部感染の徴候がない」(重要)+ 観察項目「創部の発赤・腫脹」+
  タスク「創部の観察を 1 日 2 回」(ケア項目 / 清潔ケア)を追加 → 上流に CarePlan 3 件(アウトカム・観察項目・
  観察項目なしの包み)と Procedure 1 件。アウトカムの拡張は `CriticalIndicator=Y` `UnplannedKind=Y`、並び順 4。
  タスクの予定日は病日の日付(2026-08-24)、状態は未実施。
- シートに「★ 創部感染の徴候がない 未評価 予定外」の行が出て、観察項目とタスクがぶら下がる。セルを押すと
  日次評価がそのまま開き、観察項目とタスクが並ぶ。
- 検証で足した 4 リソースは削除済み(デモの適用は元の 76 CarePlan に戻した)。

### 9.10 検証したこと(パスの終了・中止、2026-09-13、テスト太郎)

- シートの見出しの「終了・中止」→ モーダル。中止を選ぶと理由の欄が出て、空のまま押すと「中止の理由を入力してください」で止まる。
- 理由と総合評価を入れて「中止」→ 適用の CarePlan が `revoked` + `period.end`、Goal が `cancelled` +
  `EPathGoalStatusReason = 2 中止` + `statusDate` + note 2 件(「中止理由: …」と総合評価)。見出しが「中止 2026-09-13」になる。
- 開き直すと区分・日付・理由・総合評価が復元され、ボタンが「記録し直す」「終了取消」になる。
- 「終了」で日付を 2026-08-26 にすると `completed` + `EPathPathClosingTypeCS 1 終了`。終了したパスは同じ入院に
  当て直せる(適用パネルの二重適用の注意が出ない)。
- 「終了取消」で `active` に戻り `period.end` が消え、適用の Goal が 0 件になる。アウトカムの Goal 2 件と
  評価の Observation 4 件はそのまま(デモデータを元の状態に戻した)。

### 9.9 検証したこと(セルの振り分けとモーダルへの統一、2026-09-13、テスト太郎・テスト次郎)

- テスト太郎(雛形なしの適用): オーダーを持たないタスクのセル → 「クリニカルパス(タスク)」のモーダル。「実施済にする」で
  セルが ☑ に変わり、開き直すと「実施済 2026-09-13 00:13」、「実施取消」で ☐ に戻る。観察項目のセルは押せない。
  アウトカムのセル → 評価のモーダル(右ペインは空のまま)。Escape で閉じる。
- テスト次郎(雛形つきの適用を入院予定 2026-09-20 に当てて確認後に削除):
  - 検体検査のタスク → 「検体検査内容」のモーダル(操作は「編集」だけ)。注射・輸血 → 「注射内容」「輸血内容」に
    「編集」と「実施入力」。看護指示 → 実施記録のモーダルにその指示だけが並ぶ。
  - 注射の「実施入力」→ 詳細の上に「注射の実施入力」が重なり、RP とオーダー量が入った状態で開く。Escape は実施入力 →
    詳細の順に閉じる。
  - 「編集」→ モーダルが閉じて右ペインに「放射線検査編集」が開く。全画面から押したときは全画面を抜ける。
  - 全画面でも詳細・評価はモーダルで開き、Escape で閉じても全画面のまま。もう一度 Escape で全画面を抜ける。

### 9.27 検証したこと(フェーズ単位の適用と分岐、2026-09-19、児玉 義憲)

- backend: `spec/requests/master/pathways_spec.rb` 32 件(フェーズと分岐 9 件を追加)。既存のパスは migration で既定のフェーズ 1 つに移行。
- 定義画面: 900005(市中肺炎・3 日目に効果判定で分岐)でフェーズの帯 3 つ、見出しに分岐の要約、概要表にフェーズの段。承認の検証を通る。
- 適用: 900005 は初期治療(病日 1〜3)だけが展開・登録され、シートにフェーズの段。メニューに「次のフェーズを適用」。
  900001 のような 1 フェーズのパスと、フェーズ導入前の適用(テスト太郎)は今まで通りで、メニューに出ない。
- 次のフェーズ: 候補 2 つ + 目安。「抗菌薬変更・点滴継続」を開始日 1 日遅れ(09-21)+ コメントで適用 → 病日 4〜10 が 09-21〜09-27、
  フェーズの段に目安とコメント。前のフェーズの常食は 09-21 朝で終わり、昼から新しい食事。
- フェーズの取り消し → 初期治療だけに戻る。標準の「内服切替・退院準備」を適用 → 前のフェーズの安静度が 09-19 で終わる。
  最後のフェーズではメニューに「次のフェーズを適用」が出ない。

## 10. 申し送り

- 予定外のアウトカムは後から名前を直せない(消す手段も無い)。誤りは上流のリソースを消して入れ直す。
- 日程の変更で自動でずらすのは看護指示・食事だけ。その他のオーダーは「日付違い」を見て 1 件ずつ編集で直す。
  看護指示・食事の終了は日付だけを見てずらすので、前日の夕で終わる食事も後ろへ延びる(空いた日は前日の食事が続く)。
- 適用の取り消しでは、適用とオーダーの来歴(Provenance)は残る(参照先のリソースは消えている)。
- パスの終了・中止は手で記録する(パスタブか退院モーダル)。最終病日の到達では印を出すだけで、自動的には終わらない(§7.17)。
- 中止理由は自由文。ePath にも理由のコード表は無いが、施設で定型化するならローカルの選択肢を足すことになる。
- パスシートのオーダー詳細から実施入力へ進めないのは、検体検査・病理・細菌検査・他科依頼(部門の一覧に実施入力が無い、または
  結果の登録で終わる種別)と、食事・処方(経過表で記録する)。
- 部門の実施入力はオーダーの実施日 1 日ぶんの部門一覧を引いて行を探すので、一覧の件数上限を超える日は見つからないことがある。

- BOM(Basic Outcome Master®)は日本クリニカルパス学会の知財で同梱しない。IG に載っている分類(G/H、19/34/37)と例示コードだけを候補に出す。
  施設が BOM の利用許諾を持つなら、コード体系 BOM でコードを手入力できる。
- 病日単位の入外区分・許容経過日数条件は列だけ持ち、UI には出していない(ePath 出力時は `setting` を各病日に写す)。
- 続き(§3.1)にする前に作った適用は、同じ名前のアウトカムでも識別子が日ごとに違うので、シートで別の行になる(当て直さない限りそのまま)。
  定義は概要表の「同名連結」で揃えられる。
- 分けたステップを消しても残りのステップ番号は詰めない(`2-2` だけが残ることがある)。適用後の識別子に使うので動かさない。
- 継続するタスクのまとめ方は task_key が隣り合う病日に置かれているかで決まる。間の病日で外すと、その前後で別のオーダーになる。
- 食事・安静度の終了は「後に並ぶ同じ種類のオーダーの直前」なので、同じ病日に食事タスクを 2 つ置くと並び順で終了が決まる。
  経過表・指示簿で出した食事・安静度(パスの外のオーダー)は終わらせない。
- 看護指示以外のタスク(チェックリスト)の ☑ はタスク 1 件の状態なので、同じチェックリストを続く病日に置いても日ごとに記録する。
- 観察項目の「コード」欄はコード体系を選ぶまで disabled だが、ブラウザ自動化(`form_input`)では値が入る。手入力では起きない。
- 雛形モーダルの中で種別を切り替えると空のフォームになる(前の種別の入力は残らない)。
- 10 種別の雛形のうち、適用して上流に登録するところまで確かめたのは看護指示と食事(§9.7)。手術・輸血・細菌・病理・内視鏡・
  リハビリ・栄養指導・他科依頼は雛形モーダルでフォームが出て要約が入るところまで。
- 食事の雛形は、パスの外で既に出ている食事オーダーを終わらせない(パスの中の食事どうしは §5.1 の規則で終える)。
- 手術の雛形は手術室の重なり検査を通らないので、適用後に手術カレンダーで確かめる。輸血の雛形は適用の行を開いて同意書の確認を入れる。
- オーダー雛形の `order_values` はフォーム値そのものなので、医薬品マスタの行(価格・薬効分類など)が丸ごと入る(オーダーセットと同じ)。
  マスタ差し替え後はコードで引き直す(名前は自己修復するが廃止は分からない)。
- 概要表のタスクは大分類ごとに並べるので、同じ識別子のタスクの大分類を途中で変えると(続き全体で揃うので)行ごと別の区画へ移る。
- 削除の確認は `window.confirm`(他画面と同じ)。
- パスの適用そのものの来歴には承認待ちの通知を付けていない(雛形から出したオーダーには通常どおり付く)。
- オーダーセットから出したオーダーのカルテのカードには「セット名」のバッジを出していない(パスの印と同じ作りで足せる)。
- 日めくりは達成状態・実績・タスクの実施までで、記載(SOAP・自由記載)とコメントは評価モーダルで行う。
- 実績値の候補は看護観察に結んだ観察項目だけ(BOM・ローカルのコードからは引かない)。
- 雛形の種別の拡張(`pathway-task-order-type`)を持たない古い適用では、外したオーダーのタスクが指示簿に出る。
- 指示簿の「パスのタスク」は、オーダー雛形を持たないタスクをすべて出す。観察系のタスク(バイタル測定など)を看護指示と同じ流れ
  (頻度・実施の入力・経過表)に載せたいときは、定義で看護指示の雛形にする(そのタスクは上の看護指示の表に出るようになる)。
  テスト太郎のデモの適用は雛形を入れる前のものなので、注射・検査なども「パスのタスク」に並ぶ。900001 は体温・脈拍数・収縮期血圧・SpO2 だけを結んである。
- 実績の Observation は経過表に出ない(category がパスの印だけで vital-signs を持たない。看護観察と同じ判断)。
- 適用が複数ある入院で view の id が古いと最初の適用に戻る(削除した適用の id が URL に残っていても壊れない)。
