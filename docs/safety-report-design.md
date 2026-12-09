# 医薬品・医療機器の安全性情報報告(報告の候補の一覧・報告書の記録)の設計

`docs/functional-gap-backlog.md` §6.1「薬剤有害事象(ADR)と PMDA 副作用報告」のうち、報告書の部分。NCD 症例登録
(`docs/ncd-registration-design.md`)と同じ骨組み(記録 1 件 ↔ テンプレートの回答 1 件、回答は `partOf` で記録を指す)で作る。

- **［事実］** = PMDA の案内と様式(別紙1 様式①、記載の際のお願い、別紙2 医療機器安全性情報報告書)、FHIR R4・上流・このリポジトリの実装で確認した内容
- **［設計］** = 本ドキュメントの決めごと
- **［要確認］** = 配布資料で確かめていない読み

## 1. 背景とスコープ

［事実］医薬関係者は、医薬品の使用による副作用・感染症について、保健衛生上の危害の発生・拡大を防ぐために必要と認めたとき
PMDA へ報告する(医薬品医療機器等法 第 68 条の 10 第 2 項、医薬品・医療機器等安全性情報報告制度)。因果関係が明確でなくても
報告の対象になる。報告期限の定めは無く、必要を認めたら速やかに報告する。提出は報告受付サイト(オンライン)・FAX・郵送・電子メール。

院内では、有害事象の記録(化学療法の CTCAE Grade など)と報告書が結び付いておらず、どの副作用を報告したかを追う手段が無い。

含めるもの:

- 報告の候補(有害事象の記録・薬剤アレルギー・輸血副作用・不具合で取り出した植込み機器)を発現日の期間で並べ、報告の状況を見る一覧(届出・症例登録 > 安全性情報報告、`/safety-reports`)
- 一覧の行からカルテの右ペインで報告書(テンプレート回答)を書き始める。回答は候補の記録を指す(§2.1)
- 治療に紐づかない有害事象の記録。カルテの右ペインの「有害事象」で、原因(薬剤・オーダー・その他)とともに登録する。
  薬剤なら被疑薬を患者の処方・注射から選ぶ(§2.4)
- 有害事象の記録を持たない副作用(院外で出た薬・市販薬など)の報告書。カルテのテンプレート登録から書き、一覧に報告書だけの行で出る
- 医薬品安全性情報報告書のテンプレートと、初期値変数「有害事象」
- 医療機器安全性情報報告書のテンプレートと、初期値変数 `%suspectDevice`(§2.5)
- 報告済の回答の項目順 CSV
- 医薬品安全性情報報告書の帳票(様式①の PDF、§4.1)

含めないもの(§7):

- 報告受付サイトへの送信、予防接種後副反応疑い報告書・医療機器安全性情報報告書の PDF、再生医療等製品の報告書(別紙3)、ホームのカード・通知
- 予防接種後の副反応疑い報告は、この骨組みに区分「予防接種」とテンプレートを足して実装した(`docs/immunization-design.md` §6)

## 2. データの持ち方

### 2.1 報告書(QuestionnaireResponse)

［設計］新しいリソースは作らない。報告書は施設設定「安全性情報報告」のテンプレート(既定 `PMDA_ADR_01`)への
QuestionnaireResponse 1 件 = 報告 1 件。

| 要素 | 値 |
|---|---|
| `questionnaire` | テンプレートの canonical |
| `subject` | 患者 |
| `partOf` | **有害事象の記録・輸血副作用(Observation)**か、**不具合で取り出した植込み(Procedure)**。記録を持たない副作用の報告では無い |
| extension `questionnaire-response-focus` | **薬剤アレルギー(AllergyIntolerance)**への参照(`valueReference`)。`partOf` で指せない記録のための拡張 |
| `status` | `in-progress`(記入中)/ `completed` `amended`(記入済・報告済) |
| item `adr_status` | 報告状況(`unreported` 未報告 / `reported` 報告済)。一覧の「報告済」はこの値で決める |
| item `adr_report-date` | 報告日 |
| item `adr_event` `adr_onset` `adr_seriousness` | 副作用の名称・発現日・重篤性。報告書だけの行と「重篤性」の列に使う。様式の違うテンプレートでも同じ linkId にする |

- ［事実］`QuestionnaireResponse.partOf` は Reference(Observation | Procedure)なので、有害事象・輸血副作用の Observation を標準要素で指せる。
  AllergyIntolerance は指せず、R4 の QuestionnaireResponse には対象を表す要素(R5 の `focus` 相当)も無いので、ローカル拡張で指す
  (プロブレムの `questionnaire-response-problem` と同じ扱い)。上流の JASPEHR 検証はこの拡張を受け付ける。
- ［設計］回答の更新(`buildQuestionnaireResponse` の `existing`)は、組み直すプロブレム・診療科以外の元の拡張を引き継ぐ。
  編集で対象の記録との結び付きが外れないようにするため。
- ［設計］回答が確定していても報告状況が「報告済」でなければ一覧は「記入済」(発生届・NCD と同じ)。
- ［設計］様式の「副作用等」2 行・「被疑薬」3 行は、繰り返しグループにせず番号付きの固定の項目にする
  (`adr_event` / `adr_event2`、`adr_drug1`〜`adr_drug3`)。様式の枠と同じ数で、CSV も 1 行に並ぶ。
- ［事実］上流の JASPEHR 検証は項目の型 `boolean` を受け付けない。有無の項目は「有 / 無」の選択肢にする。
- ［事実］報告書には患者の氏名・患者番号を書かない(イニシャルのみ)。テンプレートは氏名・番号の初期値を持たない。
  イニシャルは記入者が入れる。

### 2.2 報告の候補

［設計］候補は次の区分と、予防接種の有害事象(`docs/immunization-design.md` §6)。一覧で発現日の期間で引き、区分の列に出す。

| 区分 | 記録 | 検索 | 発現日 | 原因の列 | 重篤の目安 |
|---|---|---|---|---|---|
| 有害事象 | `category = adverse-event` の Observation(`fhir/adverseEventHelpers.ts`)のうち、原因が放射線治療・オーダー・その他でないもの(化学療法、造影剤を使う放射線検査、処方・注射の薬剤) | データ抽出の「有害事象」と同じ検索 | 発現日 | 原因の治療 | Grade 3 以上(Grade の無い記録も) |
| 薬剤アレルギー | `category = medication` の AllergyIntolerance(否定・誤登録を除く) | `onset` が期間内、または `onset:missing=true` で `date`(記録日)が期間内の 2 回 | 発症日、無ければ記録日 | アレルゲンの医薬品 | 重篤度(criticality)「高」 |
| 輸血副作用 | 輸血の実施記録の副作用 Observation(`transfusion-reaction`)のうち値が「あり」(即時・遅発性とも) | `code` + `value-concept=…|present` + `date`。`_include=Observation:part-of` と `_revinclude:iterate=MedicationAdministration:part-of` で実施記録のハブとバッグを添える | 発症日時の日 | 「輸血 」+ 入れた製剤 | すべて(輸血副作用は重症度を記録していない) |
| 植込み機器 | 植込みの Procedure(category `implant`)のうち、区分「不具合」で取り出したもの(`docs/implant-device-design.md` §2) | `status=completed` + `outcome=…|malfunction` + `date=ge<開始>` `date=eb<終了の翌日>`(取り出し日が期間内)。`_include=Procedure:focal-device` | 取り出し日 | 種別と製品名・型式 | すべて(健康被害のおそれがある不具合も報告の対象) |

- ［設計］一覧の既定は「Grade 3 以上・重篤度 高」。CTCAE の Grade・アレルギーの重篤度と、様式の「重篤」(死亡・障害・入院など 7 基準)は
  別の区分なので、候補を絞る目安にとどめ、重篤性は記入者が報告書で判定する。書き始めた報告は重症度に関わらず出す。
- ［設計］同じ副作用を有害事象の記録とアレルギーの両方に登録することがある(放射線検査の副作用の記録から造影剤のアレルギーを登録するなど)。
  同じ患者・同じ発現日に有害事象の候補があるアレルギーは候補にしない(有害事象の行の方が原因の治療・Grade を持つ)。
  予防接種の有害事象は様式が別なので、この照らし合わせに使わない。
- ［事実］上流の Observation に `value-concept` が無かったので足した(2026-12-06、既存データは migration で索引を起こす。§5)。
  輸血の実施ごとに「なし」の記録もできるので、値で絞らないと期間内の輸血の件数ぶん読むことになる。
- ［設計］報告書は患者で絞らずテンプレートの全版の canonical で引く(記録を持たない報告書も出すため)。件数は少ない前提で、
  上限で欠けたら `TruncatedNotice` を出す。候補に当たらない報告書は、発現日(無ければ記入日)が期間内のものを行にする。

### 2.3 施設設定

［設計］`facility_settings.safety_report` に様式ごとのテンプレートの url を持つ(既定は標準テンプレートの url)。

| キー | 様式 | 既定 |
|---|---|---|
| `template` | 医薬品安全性情報報告書 | `PMDA_ADR_01` |
| `vaccine_template` | 予防接種後副反応疑い報告書 | `VAC_AEFI_01` |
| `device_template` | 医療機器安全性情報報告書 | `PMDA_DEV_01` |

### 2.4 右ペインで登録する有害事象(原因・被疑薬)

［設計］治療(レジメン適用・治療処方・放射線検査)に付かない有害事象は、カルテの右ペインで登録し、**原因**を 3 つから選ぶ。
用語・Grade・発現日・回復日・対処は治療の記録と同じ。

| 原因 | `treatment-context` の `type` | 原因として持つもの | `basedOn` |
|---|---|---|---|
| 薬剤 | `medication` | **被疑薬**(1〜3 剤。報告書の被疑薬の枠の数)。`name` は販売名を「、」でつないだもの | 被疑薬の処方・注射のヘッダと、被疑薬の薬剤(MedicationRequest)。ヘッダが先 |
| オーダー | `order` | 部門オーダー 1 件。`name` は種別と項目(「輸血 赤血球液-LR「日赤」2単位」)、`orderType`(order-type のコード)・`date`(オーダーの日付) | そのオーダーのヘッダ |
| その他 | `other` | `name` に自由記載の原因(院外の薬・医療機器・原因不明など)。空なら表示は「原因不明」 | 持たない |

| 要素 | 値 |
|---|---|
| extension `adverse-event-suspect-drug`(被疑薬 1 剤で 1 つ。原因が薬剤のときだけ) | `request`(MedicationRequest への参照)・`order`(処方・注射のヘッダ)・`orderType`(`prescription` / `injection`)と、販売名 `name`・投与経路 `route`・投与量 `dose`・投与開始日 `start`・終了日 `end`・使用理由 `reason` の写し |

- ［事実］`Observation.basedOn` は MedicationRequest を指せる(R4)。上流の `based-on` 検索は ServiceRequest を引くので、ヘッダも並べておくと
  `based-on=ServiceRequest/<id>` と `based-on.category=`(データ抽出の治療の種別)がそのまま効く。原因が「その他」の記録は
  `based-on:missing=true` で引ける(上流で確認済み)。上流の変更は要らない。
- ［設計］登録・編集はカルテの右ペイン(登録メニュー「有害事象」、`components/AdverseEventPanels.tsx`)。カードの「編集」も同じフォームを開く。
  削除は他のカードと同じくカードの「削除」で理由を入れて行う(右ペインのフォームには置かない)。プロファイルの「回復」は治療の記録と共通。
- ［設計］被疑薬の候補(`fhir/suspectDrugHelpers.ts`)は、発現日の 30 日前から今日までの処方・注射(中止と化学療法の日オーダーを除く)を
  薬剤ごとの投与期間にまとめたもの。
  同じ薬剤で間が 7 日までの投与は 1 つの期間につなぎ(チャートの薬剤の行と同じ)、発現日以前に始まり、発現日の 30 日前より後まで
  使っていたものを出す。処方の終了日は開始日 + 投与日数、注射は施行日。参照する薬剤は発現日までで最後のもの。
- ［設計］投与経路は、処方は用法の基本区分(内服は「経口」)、注射は投与経路。投与量は処方が 1 回量・1 日量と用法、注射が 1 回の量。
  使用理由はオーダーの対象プロブレム。写しは登録した時点のもので、投与期間が延びても追随しない(報告書で直す)。
- ［設計］化学療法・放射線検査の記録は被疑薬を持たない(原因はレジメン・造影検査として記録済み)。レジメンの薬剤の副作用は化学療法タブで書く。
- ［設計］原因のオーダーの候補(`fhir/causeOrderHelpers.ts`)は、発現日の 30 日前から発現日までの部門オーダー(中止を除く)。種別は
  検体検査・細菌検査・病理検査・生理検査・内視鏡・処置・手術・食事・輸血・リハビリ・透析。放射線検査・放射線治療は治療の側の記録で書き、
  指導・管理料・他科依頼・チーム依頼・栄養指導・服薬指導は原因にならないので除く。日付は `occurrenceDateTime` で引く(期間だけのオーダーは出ない)。
- ［設計］安全性情報報告(医薬品の副作用)の候補になる有害事象の記録は、化学療法・放射線検査と原因が薬剤の記録だけ。原因がオーダー・その他の記録は
  候補に出ない(輸血の副作用は輸血の実施記録の副作用が候補になる。§2.2)。
  院外の薬・市販薬の副作用を報告するときは、報告書をテンプレート登録から書く(報告書だけの行)。

### 2.5 医療機器の不具合

- ［事実］様式は「医薬関係者からの医薬品、医療機器、再生医療等製品の副作用、感染症及び不具合報告の実施要領」
  (令和 4 年 3 月 18 日 薬生発 0318 第 1 号)の別紙2「医療機器安全性情報報告書」。別紙1 様式②は医薬部外品・化粧品の様式。
  テンプレート `PMDA_DEV_01` の項目はこの別紙2 から起こした。［要確認］その後の改正の有無は確かめていない。
- ［事実］医療機器は、健康被害が発生するおそれのある不具合も報告の対象になる。
- ［設計］様式の「使用開始日時」「不具合発生日時」は日付と時刻の項目に分ける(他院・申告の植込みは日付しか無い)。
- ［設計］不具合発生日は初期値を持たない。台帳にあるのは取り出し日で、不具合が起きた日ではないため。一覧の発現日は取り出し日で並べる。
- ［設計］機器の欄は 2 つ。`%suspectDevice` が入るのは 1 つ目だけ。取扱者は様式では複数選べるが、上流の JASPEHR 検証が
  グループ以外の繰り返しを受け付けないので 1 つだけ選び、ほかは「その他」の欄に書く。
- ［設計］体内に残したままの機器の不具合と、植込みでない機器(輸液ポンプなど)の不具合は、カルテのテンプレート登録から書く。
  一覧には報告書だけの行(区分「医療機器」)で出る。不具合の内容が空なら健康被害の内容(`adr_harm-detail`)を名称に出す。

## 3. 初期値変数「有害事象」(`fhir/safetyReportHelpers.ts`)

| 変数 | 内容 |
|---|---|
| `%adverseEventTerm` | 用語 |
| `%adverseEventGrade` | Grade(1〜5) |
| `%adverseEventOnset` `%adverseEventResolved` | 発現日・回復日 |
| `%adverseEventTreatment` | 原因の治療(「mFOLFOX6 第 2 クール」) |
| `%adverseEventNote` | コメント |
| `%adverseEventDrugs` | 被疑薬の一覧(`name` `route` `dose` `start` `end` `reason`)。`%adverseEventDrugs[0].name` が 1 剤目の販売名 |

- ［設計］対象は記入を始めた記録。`partOf` の Observation(`usePopulateSources` の `focusObservationId`)か、拡張が指す
  AllergyIntolerance(`focusAllergyId`)。対象が無ければ空にする。
  手術の変数と違い「患者の最新の記録」には倒さない(記録を持たない副作用の報告に、関係の無い記録を写さないため)。
- ［設計］式が変数を参照し、対象があるときだけ `Observation?_id=`(輸血副作用のために `_include=Observation:part-of`・
  `_revinclude:iterate=MedicationAdministration:part-of`・`_include:iterate=Procedure:based-on` を添える)か `AllergyIntolerance?_id=` で読む。
- ［設計］区分ごとの値:

| 変数 | 有害事象 | 輸血副作用 | 薬剤アレルギー |
|---|---|---|---|
| 用語 | 用語 | 症状(選んでいなければ内容) | 症状(`reaction.manifestation.text`) |
| Grade | Grade | 空 | 空 |
| 発現日 | 発現日 | 発症日時の日 | 発症日、無ければ記録日 |
| 回復日 | 回復日 | 空 | 空 |
| 原因の治療 | レジメン・検査・被疑薬 | 「輸血 」+ 製剤 | アレルゲンの医薬品 |
| コメント | コメント | 症状を選んだときの内容 | 備考 |
| 被疑薬 | 記録の被疑薬 | 入れた製剤ごとに 1 剤(投与経路は静脈内、投与量は単位数の合計、投与期間はバッグの投与日、使用理由はオーダーの使用目的) | アレルゲンの医薬品 1 剤(販売名だけ) |

- ［設計］経過(`adr_course`)の式は Grade が空なら「Grade」を書かない。
- ［設計］患者・病名・既往歴・アレルギー・投与中の薬剤・自院・記入者は既存の変数で埋める。年齢は今日の年齢、併用薬は
  今日の時点で投与中の処方なので、記入者が発現時に合わせて直す(テンプレートの注記に書く)。
- ［設計］被疑薬 1〜3 の販売名・投与経路・1 日投与量・投与開始日・投与終了日・使用理由は `%adverseEventDrugs` から入る(薬剤の有害事象だけ)。
  化学療法・放射線検査の記録では空(記録が指すのはレジメン・検査で、販売名ではない)。製造販売業者の名称は初期値を持たない。

- ［設計］`%suspectDevice`(`fhir/implantHelpers.ts`): 記入の対象の植込み 1 件(`type` `product` `manufacturer` `model` `gtin` `lot` `serial` `bodySite`
  `implantedOn` `implantedTime` `removedOn` `removalReason` `removalNote`)。`partOf` の Procedure(`focusProcedureId`)が植込みのときだけ入り、
  対象が無ければ空。GTIN の先頭が 0 なら、JAN コードの欄には 0 を外した 13 桁を入れる。

## 4. 一覧(届出・症例登録 > 安全性情報報告、`/safety-reports`)

［設計］`pages/SafetyReportPage.tsx`。NCD 症例登録と同じ作り。

- **絞り込み**: 発現日の期間(既定は今日までの 90 日)、重症度(Grade 3 以上・重篤度 高 / すべて。§2.2)、状態(未報告 / 記入中 / 記入済 / 報告済)。
- **行** = 報告の候補 1 件、または候補に当たらない報告書 1 件。患者・性別・年齢・発現日・区分・副作用・不具合・Grade・原因・回復日・
  重篤性(報告書の値)・報告(状態)・報告日・記入者・操作(「報告」/「開く」)。
- **報告を始める**: 「報告」でカルテを `?open=observation-template:<Observation id>@<テンプレートの url>`(有害事象・輸血副作用)か
  `?open=allergy-template:<AllergyIntolerance id>@<url>`(薬剤アレルギー)、`?open=procedure-template:<Procedure id>@<url>`(植込み機器)で開き、右ペインの「テンプレート登録」に
  テンプレートを選択済み・記録を `partOf` か拡張に入れた状態で入る。「開く」はその回答の詳細。
- **CSV**: 表示中の行のうち報告済の回答を項目順に出す(院内がん登録の `cancerRegistryCsv` を共用)。様式ごとに別のファイルにする。報告受付サイトの
  取込形式ではない。

### 4.1 様式の PDF

［事実］様式①(医薬品安全性情報報告書)は A4 の表裏 2 ページ。表面に医薬品の区分・患者情報・副作用等・被疑薬(4 行)・その他使用医薬品・経過・
影響を及ぼす処置・再投与・購入経路・報告日・報告者・救済制度、裏面に報告者意見・検査値の表と報告に際しての注意。FAX・電子メールでは両面を送る。
読んだのは都道府県が配布する平成 26 年版の写し。［要確認］その後の改訂(元号・宛先・項目)は PMDA の現行の様式と突き合わせていない。

- ［設計］QuestionnaireResponse の帳票(ThinReports、`docs/features/templates.md`「帳票PDF出力」)を標準テンプレート `PMDA_ADR_01` に付ける
  (`pmda-adr-01.tlf` / `.mapping.json`、生成は `docs/report-mappings/gen_pmda_adr_tlf.py`)。様式テンプレート(§7.4 の当初案)にしないのは、
  一覧の状態の判定と CSV が linkId で回答を読み、テンプレートを差し替えられないため。
- ［設計］帳票は 1 ページしか出せない(`ThinreportsRenderer` は 1 レイアウト 1 ページ)ので、表面の並びの下に裏面の報告者意見・検査値を続けた
  A4 縦 1 枚にする。検査値はテンプレートが自由記載なので表にしない。裏面の注意書きは載せない。被疑薬はテンプレートに合わせて 3 行。
- ［設計］選択肢は □ と ■ の出し分け、「最も関係が疑われる被疑薬」は行頭の ○、重篤の判定基準は番号(①〜⑦)だけを出す。報告状況・報告方法・
  その他(院内の管理項目)は出さない。
- ［設計］一覧の行は、回答があり、その canonical に帳票が登録されていれば「PDF」を出す(`useRegisteredLayoutCanonicals`)。予防接種後副反応疑い
  報告書・医療機器安全性情報報告書のテンプレートには帳票が無いので出ない。

## 5. 実装したもの

- `fhir/safetyReportHelpers.ts`: 設定・状態・候補・行・初期値変数
- `fhir/questionnaireResponseHelpers.ts`: 回答の対象の拡張 `QR_FOCUS_EXT_URL`、更新で元の拡張を引き継ぐこと
- `fhir/transfusionResultHelpers.ts`: 副作用「あり」の判定と症状の表示
- 右ペインの有害事象: `fhir/adverseEventHelpers.ts`(原因 `medication` / `order` / `other` と被疑薬)、`fhir/suspectDrugHelpers.ts`・
  `fhir/causeOrderHelpers.ts`(候補)、`components/AdverseEventPanels.tsx`・`SuspectDrugPickerModal.tsx`・`CauseOrderPickerModal.tsx`・
  `AdverseEventFields.tsx`、`KarteRightPane.tsx`・`karteMenu.ts`、データ抽出の治療の種別「薬剤」「部門オーダー」「その他」
  (`api/queries/adverseEventExtract.ts`、backend `ExtractRecordDefinition`)
- `api/queries/safetyReport.ts`、`pages/SafetyReportPage.tsx`、`appMenu.ts`(届出・症例登録 > 安全性情報報告)、`App.tsx`
- `karteUrl.ts` / `pages/KartePage.tsx` / `KarteRightPane.tsx`: `open=observation-template:<Observation id>@<url>` と
  `open=allergy-template:<AllergyIntolerance id>@<url>`(右ペインの `qr-create` に `extension`)
- `components/QuestionnaireResponsePanels.tsx`・`api/queries/populate.ts`・`fhir/populateContext.ts`: `focusObservationId`・`focusAllergyId` と変数一覧「有害事象」
- 上流(`../fhir-server`): Observation の検索パラメータ `value-concept`(`valueCodeableConcept` の token)と、既存の索引を起こす migration
  (`20261206000001_backfill_observation_value_concept_tokens`)。client より先にデプロイする
- 上流: Procedure の検索パラメータ `outcome` と migration `20261207110000_backfill_procedure_outcome_tokens`(植込み機器の候補)。同じく先にデプロイする
- backend `FacilitySettings::SETTINGS` の `safety_report`、spec、`FacilitySettingsPage`
- `backend/db/seed_data/templates/pmda-adr-01.questionnaire.json`(`PMDA_ADR_01`)・`pmda-device-01.questionnaire.json`(`PMDA_DEV_01`)
- 帳票: `backend/db/seed_data/templates/pmda-adr-01.tlf` / `.mapping.json`(`docs/report-mappings/gen_pmda_adr_tlf.py`)、
  一覧の「PDF」(`api/reportsClient.ts` の `useRegisteredLayoutCanonicals`)、標準テンプレートの帳票だけの取込(`StandardTemplateModal`)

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
- 原因が「オーダー」「その他」: テスト太郎に発熱 G2(11-02、原因は同日の輸血オーダー)と接触性皮膚炎 G1(11-04、原因「CVカテーテル固定のテープ」)を
  登録し、カードの見出しに原因が出て「編集」で原因ごと開き直せること、安全性情報報告の一覧に出ないこと、`based-on.category=…|transfusion` と
  `based-on:missing=true` でそれぞれ引けること。

- 薬剤アレルギー・輸血副作用(2026-12-06): 一覧の既定でテスト太郎の輸血副作用 2 件(11-02 発熱・悪寒、11-04 遅発性の赤褐色尿)、
  重篤度「高」の薬剤アレルギー 3 件(見本 花子のロキソプロフェン 11-01 など)が出て、「すべて」でもテスト太郎の 10-15 の造影剤アレルギーは
  同じ日の有害事象(蕁麻疹 G2)の行だけになること。輸血副作用の「報告」で副作用名・発現日・被疑薬 1(赤血球液-LR「日赤」2単位・静脈内・2単位・
  11-02〜11-02・術前貧血)・経過(Grade 無し)が入ること。見本 花子のアレルギーの「報告」で副作用名・発現日・被疑薬の販売名が入り、下書き保存で
  回答に `questionnaire-response-focus` が付いて一覧が「記入中」になること、編集して保存しても拡張が残ること。既存の薬剤の有害事象
  (11-03)の経過に Grade 3 が入ること。上流 rspec(search_modifiers)。
- 医療機器の不具合(2026-12-07): テスト太郎のペーシングリードを区分「不具合」で取り出すと一覧に区分「植込み機器」で出ること。「報告」で開いた
  報告書に製品名・製造販売業者・ロット番号・製造番号・JAN コード・不具合の内容・使用開始日時・経過が入り、不具合発生日は空であること。登録すると
  `partOf` が植込みの Procedure を指し、一覧が「記入済」になること。施設設定に 3 つ目のテンプレートが出ること。上流 rspec(procedures)。

- 様式の PDF(2026-12-10): 大腸 太郎の報告書(好中球数減少 G3)の PDF に、医薬品の区分・性別・年齢・身長・体重・原疾患・副作用名・重篤・発現日・
  経過・報告者・職種・施設が入ること。全項目を長い値で埋めた回答で、被疑薬 3 行・○・重篤の判定基準の番号・後遺症の症状が出て、枠からはみ出さないこと。
  取込済みの開発環境で帳票を消し、標準テンプレートの取込で「帳票未登録」の行だけが選べて、取り込むと `pmda-adr-01|1.0.0` に登録されること。
  一覧の記入中の行に「PDF」が出て、予防接種・医療機器の行には出ないこと。backend rspec(standard_templates)。

## 7. 申し送り

1. **被疑薬の広がり**: 被疑薬に選べるのは自院の処方・注射だけ。持参薬(鑑別だけで処方に切り替えていないもの)・他院の処方・市販薬は
   報告書に直接書く。注射は施行日(オーダー)で期間を出しており、実施記録(MedicationAdministration)の実際の投与日・ロット番号は見ていない。
   化学療法の記録から、レジメンの薬剤を被疑薬の初期値に出すこともしていない。
2. **アレルギー・輸血副作用の候補の細部**: アレルギーは回復日を持たず、重篤度は「高 / 低」だけで判定している。輸血副作用は重症度を記録して
   いないのですべてを既定で出す(ヘモビジランスの重症度・転帰を記録するなら目安に使う)。有害事象とアレルギーの重複は同じ日かどうかで
   見ているので、日をまたいで登録したものは 2 行になる。報告書の被疑薬に製剤番号(ロットに当たる)は入れていない。
3. **医療機器の不具合の残り**: 候補になるのは区分「不具合」の取り出しだけ。体内に残した機器の不具合を台帳に記録して候補にすること、
   感染で取り出した機器を候補にするか、承認番号の初期値(製品台帳に持っていない)、再生医療等製品の報告書(別紙3)。
4. **報告受付サイトへの送信・残りの様式の PDF**: 医薬品安全性情報報告書の PDF は §4.1。予防接種後副反応疑い報告書と医療機器安全性情報報告書(別紙2)には
   帳票が無い。様式①の裏面の検査値は表にしていない(テンプレートの検査値を項目 × 日付にするなら帳票も表にする)。現行の様式との照合も残り。
5. **製造販売業者の名称**: 医薬品マスタにあれば被疑薬の選択から入れる。
6. **検査値**: 発現日前後の関係する検査値を選んで写す導線(いまは自由記載)。
7. **通知・ホームのカード**: Grade 3 以上の有害事象を登録した時点の通知、未報告の件数のカード。報告期限の定めが無いので見送り。
8. **発現時の年齢・併用薬**: 今日ではなく発現日を基準に初期値を出す。
