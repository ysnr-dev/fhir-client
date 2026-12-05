# 医薬品の安全性情報報告(報告の候補の一覧・報告書の記録)の設計

`docs/functional-gap-backlog.md` §6.1「薬剤有害事象(ADR)と PMDA 副作用報告」のうち、報告書の部分。NCD 症例登録
(`docs/ncd-registration-design.md`)と同じ骨組み(記録 1 件 ↔ テンプレートの回答 1 件、回答は `partOf` で記録を指す)で作る。

- **［事実］** = PMDA の案内と様式(別紙1 様式①、記載の際のお願い)、FHIR R4・上流・このリポジトリの実装で確認した内容
- **［設計］** = 本ドキュメントの決めごと
- **［要確認］** = 配布資料で確かめていない読み

## 1. 背景とスコープ

［事実］医薬関係者は、医薬品の使用による副作用・感染症について、保健衛生上の危害の発生・拡大を防ぐために必要と認めたとき
PMDA へ報告する(医薬品医療機器等法 第 68 条の 10 第 2 項、医薬品・医療機器等安全性情報報告制度)。因果関係が明確でなくても
報告の対象になる。報告期限の定めは無く、必要を認めたら速やかに報告する。提出は報告受付サイト(オンライン)・FAX・郵送・電子メール。

院内では、有害事象の記録(化学療法の CTCAE Grade など)と報告書が結び付いておらず、どの副作用を報告したかを追う手段が無い。

含めるもの:

- 有害事象の記録を発現日の期間で並べ、報告の状況を見る一覧(届出・症例登録 > 安全性情報報告、`/safety-reports`)
- 一覧の行からカルテの右ペインで報告書(テンプレート回答)を書き始める。回答は `partOf` で有害事象の記録を指す
- 治療に紐づかない薬剤(処方・注射)の有害事象の記録。カルテの右ペインの「有害事象」で、被疑薬を患者の処方・注射から選んで登録する(§2.4)
- 有害事象の記録を持たない副作用(院外で出た薬・市販薬など)の報告書。カルテのテンプレート登録から書き、一覧に報告書だけの行で出る
- 医薬品安全性情報報告書のテンプレートと、初期値変数「有害事象」
- 報告済の回答の項目順 CSV

含めないもの(§7):

- 報告受付サイトへの送信・様式の PDF、医療機器安全性情報報告書(別紙1 様式2)、予防接種後副反応疑い報告書、
  薬剤アレルギーの登録・輸血副作用からの候補、ホームのカード・通知

## 2. データの持ち方

### 2.1 報告書(QuestionnaireResponse)

［設計］新しいリソースは作らない。報告書は施設設定「安全性情報報告」のテンプレート(既定 `PMDA_ADR_01`)への
QuestionnaireResponse 1 件 = 報告 1 件。

| 要素 | 値 |
|---|---|
| `questionnaire` | テンプレートの canonical |
| `subject` | 患者 |
| `partOf` | **有害事象の記録(Observation)**。記録を持たない副作用の報告では無い |
| `status` | `in-progress`(記入中)/ `completed` `amended`(記入済・報告済) |
| item `adr_status` | 報告状況(`unreported` 未報告 / `reported` 報告済)。一覧の「報告済」はこの値で決める |
| item `adr_report-date` | 報告日 |
| item `adr_event` `adr_onset` `adr_seriousness` | 副作用の名称・発現日・重篤性。報告書だけの行と「重篤性」の列に使う |

- ［事実］`QuestionnaireResponse.partOf` は Reference(Observation | Procedure)なので、有害事象の Observation を標準要素で指せる。
- ［設計］回答が確定していても報告状況が「報告済」でなければ一覧は「記入済」(発生届・NCD と同じ)。
- ［設計］様式の「副作用等」2 行・「被疑薬」3 行は、繰り返しグループにせず番号付きの固定の項目にする
  (`adr_event` / `adr_event2`、`adr_drug1`〜`adr_drug3`)。様式の枠と同じ数で、CSV も 1 行に並ぶ。
- ［事実］上流の JASPEHR 検証は項目の型 `boolean` を受け付けない。有無の項目は「有 / 無」の選択肢にする。
- ［事実］報告書には患者の氏名・患者番号を書かない(イニシャルのみ)。テンプレートは氏名・番号の初期値を持たない。
  イニシャルは記入者が入れる。

### 2.2 報告の候補

［設計］有害事象の記録(`category = adverse-event` の Observation。`fhir/adverseEventHelpers.ts`)のうち、原因の治療が
放射線治療でないもの(化学療法、造影剤を使う放射線検査、処方・注射の薬剤)。取得はデータ抽出の「有害事象」と同じ検索で、発現日の期間で引く。

- ［設計］一覧の既定は Grade 3 以上。CTCAE の Grade と様式の「重篤」(死亡・障害・入院など 7 基準)は別の区分なので、
  Grade は候補を絞る目安にとどめ、重篤性は記入者が報告書で判定する。書き始めた報告は Grade に関わらず出す。
- ［設計］報告書は患者で絞らずテンプレートの全版の canonical で引く(記録を持たない報告書も出すため)。件数は少ない前提で、
  上限で欠けたら `TruncatedNotice` を出す。候補に当たらない報告書は、発現日(無ければ記入日)が期間内のものを行にする。

### 2.3 施設設定

［設計］`facility_settings.safety_report = { "template": "<url>" }`(既定は標準テンプレートの url)。

### 2.4 薬剤の有害事象(被疑薬)

［設計］治療(レジメン適用・治療処方・放射線検査)に付かない、処方・注射の薬剤による副作用は、有害事象の記録の種別 `medication` で持つ。
用語・Grade・発現日・回復日・対処は治療の記録と同じで、原因の治療の代わりに**被疑薬**(1〜3 剤。報告書の被疑薬の枠の数)を持つ。

| 要素 | 値 |
|---|---|
| extension `treatment-context` | `type` = `medication`、`name` = 被疑薬の販売名を「、」でつないだもの |
| extension `adverse-event-suspect-drug`(被疑薬 1 剤で 1 つ) | `request`(MedicationRequest への参照)・`order`(処方・注射のヘッダ)・`orderType`(`prescription` / `injection`)と、販売名 `name`・投与経路 `route`・投与量 `dose`・投与開始日 `start`・終了日 `end`・使用理由 `reason` の写し |
| `basedOn` | 被疑薬の処方・注射のヘッダ(ServiceRequest)と、被疑薬の薬剤(MedicationRequest)。ヘッダを先に置く |

- ［事実］`Observation.basedOn` は MedicationRequest を指せる(R4)。上流の `based-on` 検索は ServiceRequest を引くので、ヘッダも並べておくと
  `based-on=ServiceRequest/<id>` と `based-on.category=`(データ抽出の治療の種別)がそのまま効く。上流の変更は要らない。
- ［設計］登録・編集はカルテの右ペイン(登録メニュー「有害事象」、`components/AdverseEventPanels.tsx`)。カードの「編集」も同じフォームを開き、
  削除もそこで行う。プロファイルの「回復」は治療の記録と共通。
- ［設計］被疑薬の候補(`fhir/suspectDrugHelpers.ts`)は、発現日の 30 日前から今日までの処方・注射(中止を除く)を薬剤ごとの投与期間にまとめたもの。
  同じ薬剤で間が 7 日までの投与は 1 つの期間につなぎ(チャートの薬剤の行と同じ)、発現日以前に始まり、発現日の 30 日前より後まで
  使っていたものを出す。処方の終了日は開始日 + 投与日数、注射は施行日。参照する薬剤は発現日までで最後のもの。
- ［設計］投与経路は、処方は用法の基本区分(内服は「経口」)、注射は投与経路。投与量は処方が 1 回量・1 日量と用法、注射が 1 回の量。
  使用理由はオーダーの対象プロブレム。写しは登録した時点のもので、投与期間が延びても追随しない(報告書で直す)。
- ［設計］化学療法・放射線検査の記録は被疑薬を持たない(原因はレジメン・造影検査として記録済み)。

## 3. 初期値変数「有害事象」(`fhir/safetyReportHelpers.ts`)

| 変数 | 内容 |
|---|---|
| `%adverseEventTerm` | 用語 |
| `%adverseEventGrade` | Grade(1〜5) |
| `%adverseEventOnset` `%adverseEventResolved` | 発現日・回復日 |
| `%adverseEventTreatment` | 原因の治療(「mFOLFOX6 第 2 クール」) |
| `%adverseEventNote` | コメント |
| `%adverseEventDrugs` | 被疑薬の一覧(`name` `route` `dose` `start` `end` `reason`)。`%adverseEventDrugs[0].name` が 1 剤目の販売名 |

- ［設計］対象は記入を始めた `partOf` の Observation(`usePopulateSources` の `focusObservationId`)。対象が無ければ空にする。
  手術の変数と違い「患者の最新の記録」には倒さない(記録を持たない副作用の報告に、関係の無い記録を写さないため)。
- ［設計］式が変数を参照し、対象があるときだけ `Observation?_id=` で読む。
- ［設計］患者・病名・既往歴・アレルギー・投与中の薬剤・自院・記入者は既存の変数で埋める。年齢は今日の年齢、併用薬は
  今日の時点で投与中の処方なので、記入者が発現時に合わせて直す(テンプレートの注記に書く)。
- ［設計］被疑薬 1〜3 の販売名・投与経路・1 日投与量・投与開始日・投与終了日・使用理由は `%adverseEventDrugs` から入る(薬剤の有害事象だけ)。
  化学療法・放射線検査の記録では空(記録が指すのはレジメン・検査で、販売名ではない)。製造販売業者の名称は初期値を持たない。

## 4. 一覧(届出・症例登録 > 安全性情報報告、`/safety-reports`)

［設計］`pages/SafetyReportPage.tsx`。NCD 症例登録と同じ作り。

- **絞り込み**: 発現日の期間(既定は今日までの 90 日)、Grade(3 以上 / すべて)、状態(未報告 / 記入中 / 記入済 / 報告済)。
- **行** = 有害事象の記録 1 件、または記録に当たらない報告書 1 件。患者・性別・年齢・発現日・副作用・Grade・原因の治療・回復日・
  重篤性(報告書の値)・報告(状態)・報告日・記入者・操作(「報告」/「開く」)。
- **報告を始める**: 「報告」でカルテを `?open=observation-template:<Observation id>@<テンプレートの url>` で開き、右ペインの
  「テンプレート登録」にテンプレートを選択済み・`partOf` に記録を入れた状態で入る。「開く」はその回答の詳細。
- **CSV**: 表示中の行のうち報告済の回答を項目順に出す(院内がん登録の `cancerRegistryCsv` を共用)。報告受付サイトの
  取込形式ではない。

## 5. 実装したもの

- `fhir/safetyReportHelpers.ts`: 設定・状態・候補・行・初期値変数
- 薬剤の有害事象: `fhir/adverseEventHelpers.ts`(種別 `medication` と被疑薬)、`fhir/suspectDrugHelpers.ts`(候補)、
  `components/AdverseEventPanels.tsx`・`SuspectDrugPickerModal.tsx`・`AdverseEventFields.tsx`、`KarteRightPane.tsx`・`karteMenu.ts`、
  データ抽出の治療の種別「薬剤」(`api/queries/adverseEventExtract.ts`、backend `ExtractRecordDefinition`)
- `api/queries/safetyReport.ts`、`pages/SafetyReportPage.tsx`、`appMenu.ts`(届出・症例登録 > 安全性情報報告)、`App.tsx`
- `karteUrl.ts` / `pages/KartePage.tsx`: `open=observation-template:<Observation id>@<url>`
- `components/QuestionnaireResponsePanels.tsx`・`api/queries/populate.ts`・`fhir/populateContext.ts`: `focusObservationId` と変数一覧「有害事象」
- backend `FacilitySettings::SETTINGS` の `safety_report`、spec、`FacilitySettingsPage`
- `backend/db/seed_data/templates/pmda-adr-01.questionnaire.json`(`PMDA_ADR_01`)

## 6. 検証(開発環境、2026-12-06)

- 一覧(Grade 3 以上)に大腸 太郎の好中球数減少 G3(2026-09-10、mFOLFOX6 第 2 クール)が出ること。「すべて」で G1〜G2 と
  テスト太郎の造影剤の蕁麻疹が出て、放射線治療の放射線皮膚炎は出ないこと。
- 「報告」で開いた報告書に副作用の名称・発現日・転帰日・経過・性別・年齢・身長・体重・原疾患・報告者・職種・施設が入ること。
  報告状況を「報告済」にして登録すると一覧が「報告済」になり、回答の `partOf` が記録を指すこと。
- `partOf` の無い記入中の報告書(テスト太郎、薬疹)が報告書だけの行で出ること。
- `tsc -b`、lint、import 循環、backend rspec(facility_settings・standard_templates)。
- 薬剤の有害事象: テスト太郎に斑状丘疹状皮疹 G3(2026-11-03、被疑薬はロキソニン錠とセファゾリン注射)を右ペインから登録し、カルテのカードに
  被疑薬が出ること、カードの「編集」で右ペインが開いて更新できること。一覧に原因の治療が販売名で出て、「報告」で開いた報告書の
  被疑薬 1・2 に販売名・投与経路・投与量・投与期間が入ること。`based-on.category` に処方・注射を並べた検索でその記録が引けること。

## 7. 申し送り

1. **被疑薬の広がり**: 被疑薬に選べるのは自院の処方・注射だけ。持参薬(鑑別だけで処方に切り替えていないもの)・他院の処方・市販薬は
   報告書に直接書く。注射は施行日(オーダー)で期間を出しており、実施記録(MedicationAdministration)の実際の投与日・ロット番号は見ていない。
   化学療法の記録から、レジメンの薬剤を被疑薬の初期値に出すこともしていない。
2. **薬剤アレルギー・輸血副作用からの候補**: 薬剤アレルギーの登録(AllergyIntolerance)と輸血実施の副作用を候補に足す。
   `partOf` は AllergyIntolerance を指せないので、アレルギーは拡張か別の結び付けが要る。
3. **医療機器の不具合・予防接種後の副反応疑い**: 様式が別(別紙1 様式2、予防接種後副反応疑い報告書)。機器は植込みデバイスの
   台帳(バックログ §6.1)、副反応は予防接種の記録(Immunization)が先。テンプレートを足し、施設設定を様式ごとに持つ形。
4. **様式の PDF・報告受付サイトへの送信**: いまは画面で書いて、報告受付サイトへ転記するか別途様式に写す。PDF は様式テンプレート
   (`docs/document-template-design.md`)で様式①を下敷きにする。
5. **製造販売業者の名称**: 医薬品マスタにあれば被疑薬の選択から入れる。
6. **検査値**: 発現日前後の関係する検査値を選んで写す導線(いまは自由記載)。
7. **通知・ホームのカード**: Grade 3 以上の有害事象を登録した時点の通知、未報告の件数のカード。報告期限の定めが無いので見送り。
8. **発現時の年齢・併用薬**: 今日ではなく発現日を基準に初期値を出す。
