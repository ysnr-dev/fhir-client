# データ抽出の設計

**状態: 第 1 段を実装済(2026-10-06)。指標タブ・比較群の基準日・イベントタブを追加(2026-10-17)。** 患者を条件で抜き出して、一覧・内訳・CSV にする汎用の検索。
医師の患者抽出(コホート)、事務・経営の統計、質管理の定点観測、二次利用向けの CSV 出力を 1 つの画面でまかなう。
`functional.xlsx` の部門統計(放射線・生理・内視鏡・手術・リハ・輸血・パス)の土台にもなる。

画面はメニュー「データ > データ抽出」(`/data-extract`)。利用者向けの使い方(`components/extract/DataExtractGuide.tsx`)は
話題(流れ・条件の組み方・記録の表・内訳・比較群と担当医・クラスタ・指標・イベント・保存と出力・注意)ごとに分けたモーダルで、左の一覧で切り替える。
画面の各所の「?」から、その場所の話題で開く(見出し=流れ、条件木の右上=条件の組み方、記録タブの「比較」の行=比較群と担当医、
結果の「一覧 / 内訳」の切替の横=内訳、クラスタタブの「クラスタ」の行=クラスタ、指標タブの「指標」の行=指標、イベントタブの「イベント」の行=イベント)。フォームには説明文を書かず、単語のラベルに要る説明は横の「?」のツールチップ(`HelpTip`)にする
(除外・件数(以上)・基準の条件、記録タブの「患者」「表」の行、内訳の割合・区切り・添えの数・分割)。機能を足したらここも直す。

記録タブ(§8〜§15・§19・§20)の入力欄は、役割ごとの行に分けて並べる(`components/extract/ExtractFormRow.tsx`。左に見出し語、右に欄)。

| 行 | 置く欄 |
|---|---|
| 記録 | 何の記録を読むか。実行の検索に効く欄(項目・テンプレート・種別・区分・疑い・見方・期間・診療科 / 依頼科・病棟・転帰など) |
| 患者 | 誰の記録か(患者の条件・患者フォルダ。§8) |
| 比較 | 結果に足す患者ごとの属性(比較群・比較群外を除く・担当医。§21) |
| 表 | 読んだ結果の組み方。実行し直さなくても反映する欄(検査結果の行・集計・H/L、テンプレートの患者ごとに最新、細菌検査の分離菌なしの検体・患者・菌ごとに初回・感受性、有害事象の行、出力項目) |

「記録」の行の中は、選ぶもの → 絞り → 期間 → 診療科 / 依頼科 → 病棟 → 転帰の順にそろえる。項目を選ぶボタンとチップは 1 行を占め、
後ろの期間・診療科の位置が動かないようにする。保存した条件の帯の見出しは「保存した条件」(条件木の 1 条件や患者の条件と区別する)。

## 1. 方針

- **データ源は上流 FHIR をその場で検索する。** backend に DWH のテーブルは作らない(同期の仕組みと二重管理を
  持ち込まない)。件数が増えて遅くなったら、評価の層(`api/queries/extractQuery.ts`)だけを backend / DWH に
  差し替えられるように層を分ける。条件のモデル・結果の行・画面は `fhir/extractQueryHelpers.ts` の形にしか
  依存しない。
- 上流は集計の operation を持たない(`$distinct-dates?count=true` だけ)。患者の集合は条件ごとに上流を引いて
  作り、組み合わせ(AND / OR / 除外)と集計(内訳)は画面で行う。
- **検索はすべて strict**(`Prefer: handling=strict`)。上流は既定で未知の条件を黙って読み飛ばして全件を返すので、
  条件が落ちると結果が嘘になる。本番の proxy は lenient 既定なので、frontend が明示して送る
  (`searchResource(type, params, { strict: true })`)。
- **読み切れない条件があれば結果を出さない。** 欠けた集合で AND・除外を計算すると該当者が嘘になる。

## 2. 条件のモデル

保存は backend の `extract_queries.definition`(jsonb、`schema_version: 1`)。形の検証は
`ExtractQuery::DEFINITION_SHAPE`(JsonShape)と画面の `validateExtractQuery` の両方で行う。

```json
{ "schema_version": 1,
  "root": { "op": "and", "children": [
    { "key": "dm", "kind": "condition", "label": "2型糖尿病",
      "codes": [{ "system": "…ICD10-2013-full", "code": "E11" }], "clinical_status": ["active"] },
    { "key": "a1c", "kind": "observation", "not": true,
      "codes": [{ "system": "…lab-result-item", "code": "160010010", "display": "HbA1c" }],
      "period": { "mode": "relative", "days": 90 } },
    { "op": "or", "children": [ … ] } ] } }
```

- グループ `{op, children}` と条件(`kind`)の入れ子。深さは 3 まで(ルート > グループ > 条件)、条件は 20 個まで、
  1 条件のコードは 200 件まで。
- 条件の種類:

  | kind | 入力 | 意味 |
  |---|---|---|
  | patient | 性別・年齢(以上 / 以下) | 患者の属性 |
  | condition | 病名(病名管理番号 or ICD10)・状態・日付(開始日 / 登録日)と期間 | その病名がある |
  | observation | 検査結果項目 / バイタル・値の範囲・期間 | 期間内にその記録がある(値の範囲に入る) |
  | medication | 薬剤(レセ電コード)・薬の群(薬効分類 = YJ コードの先頭 2〜4 桁、ATC 分類、成分、薬剤群)・区分(処方 / 注射 / 両方)・期間 | 期間内に処方・注射のオーダーがある |
  | order | 部門オーダーの種別(`order_kind`。order-type のコード)・区分(`stage`: 依頼 / 実施)・項目(依頼のときだけ。任意)・期間・診療科 | 期間内にその部門オーダーの依頼(実施)がある |
  | admission | 期間・見方(期間中に入院していた / 入院した / 退院した)・診療科・病棟 | 入院がある |
  | outpatient | 期間 | 外来受診がある |

- 条件の種類ごとの定義(初期値・表示名・検証・検索・記録の日付と中身・明細の列)は `fhir/extractKinds.ts` の
  `EXTRACT_KIND_DEFS`(`Record<ExtractKind, …>`)に、入力欄は `components/extract/ExtractLeafFields.tsx` の
  `KIND_FIELDS` にまとめる。種類を足すときは `fhir/extractQueryModel.ts` の `EXTRACT_KINDS` に 1 行足し、型エラーに
  なった 2 つの表と backend の `ExtractQuery`(`KINDS`・`LEAF_FIELDS`・`LEAF_CHECK`)を埋める。
- **部門オーダー**(`order`)の種別は `fhir/orderKinds.ts` の 15 種別(処方・注射は `medication`)。
  - 依頼は 1 件 = オーダーのヘッダ 1 件。日付は実施予定日(occurrence)。中止・誤登録・下書きは数えない。
    実施済みかどうかは Task が持つので区分では分けない。「依頼したが実施していない」は依頼と実施の除外で書く(患者単位)。
  - 項目で絞れるのは、明細の ServiceRequest が項目マスタのコードを持ち、項目の検索画面がある検体検査・放射線・生理・
    内視鏡・処置・手術。明細は日付・状態・依頼科を確かに持たない(ヘッダを取り消しても明細は active のまま)ので、
    ヘッダを引いて明細の code を `_has` で当てる。セットの構成項目(セット親の下)は当たらない。
  - 実施は 1 件 = 実施のハブの Procedure 1 件(`part-of:missing=true`、`status=completed`)。実施の Procedure を書く
    放射線・生理・内視鏡・処置・手術・輸血・リハビリ・栄養指導・服薬指導だけ。放射線治療は照射ごとの Procedure と
    治療終了サマリーが同じ category に載り、上流の category の索引(先頭の coding だけ)で分けられないので外す。
    実施では項目を選べない。手術・輸血の実施は終了日を持つので、時間関係の基準に「終了日」を選べる(術後の再入院など)。
- 病名の日付の既定は**開始日**(`onsetDateTime`)。この画面の病名登録は開始日を onsetDateTime に書き、
  recordedDate を書かないため(登録日は他のシステムから来た病名のための選択肢)。
- **時間関係**(`relation`): 条件を同じ AND グループの別の条件(基準)に結び、「基準の記録の日から X〜Y 日」の
  記録だけを数える(負の日数は前)。基準の記録のどれか 1 つに対して窓に入れば数える。基準の日は開始日、
  入院・外来・部門オーダーの実施は終了日も選べる。上流では表せないので、両方の記録を読んでから手元で突き合わせる(`applyRelation`)。
  基準は除外でも患者属性でもなく、自分も時間関係を持たない兄弟だけ(連鎖させない)。除外と組み合わせると
  「開始から 90 日以内に HbA1c の測定が無い」、入院どうしなら「退院の翌日〜30 日の再入院」が書ける。
  明細 CSV にも同じ絞り込みをかける。
- 期間は日付(`absolute`、片側だけでもよい)か直近 N 日(`relative`。定点観測で日付を直さずに済む)。保存には
  絶対日を書かず、実行時に今日で解決する。
- 患者属性以外の条件は「件数(以上)」(`min_count`、既定 1)を持つ。期間内にその件数以上の記録がある患者だけが当たる
  (「抗菌薬の注射が 30 日に 2 回以上」など)。判定は患者ごとに畳んだ件数で手元で行う。
- 薬の群(`drug_classes`)は保存した条件にはコードを持たず、**実行のたびに**医薬品マスタで医薬品コードに展開する
  (`GET /master/medicines/codes?yakko_prefix=61,62&atc_prefix=C10AA&ingredient_id=1112807&drug_group=nsaids`。廃止された薬も含む)。
  条件を保存した後に採用された薬も拾える。薬剤と群、群どうしを合わせて指定したら和をとる。
  - 群の `code` の書き方は 4 つ。薬効分類(YJ コードの先頭 2〜4 桁。`61`)、ATC 分類(2〜4 階層目。`C10AA` = スタチン)、
    成分(`I` + 成分の ID。`I1112807` = アスピリン)、薬剤群(`G:` + 群のコード。`G:nsaids`)。ATC 分類・成分・薬剤群の書き方は
    薬剤チェックの規則と同じ(`docs/drug-check-master-design.md` §1)。
  - 薬剤群は薬剤群マスタ(`docs/drug-group-design.md`)の構成に当たり、除外に当たらない薬に展開する。群の中身を直せば
    保存した条件の結果も変わる。条件が指している群は削除できない。
  - ATC 分類と成分は成分マスタ(`master_medicine_ingredients`)で引く。薬価基準コードの上 9 桁の行があればそれ、無ければ
    上 7 桁の行を見て(画面の照合と同じ引き方)、成分の ID か ATC コードの前方一致で当たった薬を返す。薬効分類をまたぐ薬
    (アスピリンの解熱鎮痛と抗血小板)と配合剤(成分の 1 つが当たれば当たる)も拾える。
  - 成分マスタに載っていない薬(外用薬・漢方・新しい成分)と ATC の付かない成分は、ATC 分類・成分の指定では拾えない。
    薬効分類か薬剤で指定する。一般名処方は一般名処方コードだけを持つので、群の指定(薬効分類も含む)では拾えない。
  - 入力欄(`MedicationCodes`)は、薬効分類はプルダウンか分類コード、ATC 分類と成分は候補(`useAtcClassOptions`・
    `useIngredientOptions`)、薬剤群はプルダウンから選ぶ。ATC 分類の名称は英語なので、候補には属する成分の名前を添える。
- **除外**(`not`)は AND グループの直下で、除外でない兄弟が 1 つ以上あるときだけ置ける。兄弟の積集合から差を
  取るため(OR の下や除外だけの AND は「全患者」の集合が要る)。
- ICD10 の入力は前方一致(上流の `code:below`)で引くので、3 桁(E11)は細分類(E110〜E119)にも当たる
  (`icd10Codes`。条件のコードに `below: true` を持たせ、完全一致のコードとは別の検索にする)。
  病名マスタの ICD10 はピリオド無し。

## 3. 評価

`useExtractRun`(`api/queries/extractQuery.ts`)。条件ごとの検索は `leafSearch`(純粋関数)が組み立てる。

| 条件 | 検索 |
|---|---|
| condition | `Condition?code=…&clinical-status=…&verification-status:not=entered-in-error,refuted&category:not=<看護問題>&recorded-date(onset-date)=ge/le&_elements=subject,code,recordedDate,onsetDateTime` |
| observation | `Observation?code=…&date=ge/le&value-quantity=ge8&status:not=entered-in-error,cancelled&_elements=subject,code,effectiveDateTime,valueQuantity` |
| medication | `MedicationRequest?code=…&authoredon=ge/le[&based-on.category=order-type\|prescription]&status:not=entered-in-error,cancelled&_elements=subject,authoredOn,medicationCodeableConcept`。処方 / 注射の区別はヘッダ ServiceRequest の order-type なので based-on のチェーンで引く |
| admission | `Encounter?class=IMP&status=in-progress,finished&date=…[&service-provider=Organization/x][&location.partof.partof=Location/<病棟>]`。病棟はベッド → 病室 → 病棟のチェーン(転棟前のベッドも location に残るので、期間中にその病棟にいたことがある入院が当たる)。入院した = `date=sa{from-1}&date=le{to}`、退院した = `date=ge{from}&date=eb{to+1}` |
| outpatient | `Encounter?class=AMB&status:not=cancelled,entered-in-error&date=ge/le` |
| order(依頼) | `ServiceRequest?category=order-type\|<種別>&based-on:missing=true&status:not=revoked,entered-in-error,draft&occurrence=ge/le[&department=Organization/x][&_has:ServiceRequest:based-on:code=<項目>]` |
| order(実施) | `Procedure?category=order-type\|<種別>&status=completed&part-of:missing=true&date=ge/le[&based-on.department=Organization/x]`。依頼科は実施の元のヘッダが持つのでチェーンで引く |
| patient | `Patient?gender=…&birthdate=le/gt&active:not=false`(AND の下では引かない。下記) |

- 共通: `_count=500`、`_offset` でページング、`_total=none`、strict。1 検索 20 ページ(1 万件)まで、1 回の実行で
  検索 120 回まで、該当者 5000 人まで。超えたら `ExtractLimitError` で止めて結果を出さない。
- コードが 100 件を超える条件は分けて引き、患者の和集合を取る(URL の長さ)。
- 絞り込みの条件が 1 つも無い検索は送らない(`isUnfiltered`。lenient の事故の二重の防止)。
- 条件は 2 つずつ並列に引く(レート制限は全利用者の合計で 300 件/分)。429 は 20 秒待って 1 回だけやり直す。
- 同じ検索(条件を 1 つ直して再実行したときの他の条件)は 5 分覚えておき引き直さない。「再読込」で捨てる。
- **AND の下の患者属性**(除外でなく、患者属性以外の兄弟がある)は上流を引かない。兄弟で絞った患者を読んで
  手元で当てる(`patientFilterLeaves` / `patientMatches`)。「75 歳以上」のように該当が多い条件を全件読まずに済む。
- 組み合わせは `combineSets`: AND は積(小さい集合から)、OR は和、除外は差。

## 4. 結果

- **出力項目**: 条件と一緒に保存する(`definition.output.patient_columns` と条件ごとの `output_fields`)。
  - 患者の列: カナ・年齢・性別・生年月日・郵便番号・住所・電話・患者ID から選ぶ。患者番号・氏名はいつも出す。
    選んでいなければ年齢・性別・生年月日(一覧・CSV・明細CSV で同じ列)。電話は固定電話、無ければ携帯。
  - 条件ごとの列: 件数・最初・最後・最新から選ぶ(既定はすべて。最後の 1 つは外せない)。
  - 出力項目は**実行し直さなくても**今の結果に反映する(画面は今の条件の出力項目で列を組み直す)。条件の一部
    なので、変えると「未保存」になる。
- **一覧**: 患者番号・氏名(カルテへのリンク)・患者の列と、条件ごとに選んだ項目をまとめた 1 セル
  (「6件 2026-04-13〜2026-08-31 ネスプ…」。最新の中身は検査は値、病名は病名、薬は薬剤名、入院は期間、
  部門オーダーは実施の手技名か種別名)。
  除外の条件と患者属性は列にしない。
- **内訳**: 性別 × 年齢階級(10 歳刻み)の人数、条件を 1 つ選んでの月別・診療科別の件数と患者数
  (結果の患者の記録だけ。`leafBreakdown`)、条件ごとの「条件だけの該当」と「結果のうち」。
  - 月別・診療科別のために、抽出のときに記録 1 件ずつの日と診療科を要約して持つ(`leafRecordsOf`)。診療科は
    処方・注射・検査・病名・部門オーダーの依頼はオーダーの依頼科(order-department 拡張。`_elements` に extension を
    含める)、入院・外来は serviceProvider。持たない記録(部門オーダーの実施など)は「不明」。
- **CSV**: 一覧と同じ列(条件ごとに選んだ項目を 1 列ずつ)を BOM 付き UTF-8 で(`lib/csv.ts`)。
- **明細CSV**: 条件に当たった記録を 1 件 1 行で(`extractDetailCsv`)。抽出では列に要る項目だけを読んでいるので、
  書き出すときに**結果の患者に絞って**記録を丸ごと引き直す(`subject=` に患者を 100 人ずつ、検索の条件は抽出と同じ。
  書き出し 1 回で検索 200 回まで)。除外の条件と患者属性は記録が無いので出さない。
  - 列: 患者番号・氏名・(選んだ患者の列)・条件・種類・日付・終了日・コード・名称・値・単位・判定・基準値・状態・
    登録日・用量・用法・日数・診療科・記録ID。種類ごとに使わない列は空にして 1 つの表にそろえる(Excel で絞れるように)。
  - 種類ごとの中身: 検査結果は測定日時・項目・値・単位・判定(interpretation)・基準値(referenceRange.text)。
    病名は開始日(日付)・転帰日・状態・登録日。処方・注射はオーダー日時・薬剤・用量(doseQuantity)・用法(dosage.text)・
    日数(expectedSupplyDuration)・依頼科。入院・外来は開始日・終了日・状態・診療科(serviceProvider)。部門オーダーの依頼は実施予定日・状態・登録日・依頼科、
    実施は実施日時・終了日・手技(code)・状態。種類は「放射線検査 依頼」のように種別と区分。
  - 並びは患者番号 → 条件の順 → 日付の順。状態は日本語の表示名(表に無い値はコードのまま)。

- 実行の記録は残さない。結果はいつも実行した時点のもので、過去の状況は条件の期間(絶対日付)で見る。

## 5. 保存と権限

- `extract_queries`(列はチャート定義と同じ)。持ち主は院内共通 / 診療科 / 自分の 3 段階。
- backend の登録・参照はチャート定義と共通の concern `Master::ScopedDefinitions`。院内共通・診療科に書けるのは
  医師だけ(画面で絞る。backend が守るのは「自分の条件の持ち主はログイン本人」だけ)。持ち主の選択肢は
  `hooks/useDefinitionOwners.ts`(マルチチャートと共通)。
- 初期値(院内共通)11 件は `db/seed_data/extract_query_presets.json`(seed と migration
  `20261006130100_seed_extract_query_presets.rb`・`20261006130200_seed_extract_query_antibiotic_preset.rb` が投入)。
  同じ名前があれば触らない。「抗菌薬の注射が30日に2回以上」は薬効分類 61・62、区分「注射」、件数 2 以上。
  時間関係の例として「退院後30日以内の再入院」「2型糖尿病の開始から90日以内にHbA1c未測定」
  (migration `20261006130300_seed_extract_query_relation_presets.rb`)。部門オーダーの例として「直近30日の放射線検査の
  実施」「内視鏡の依頼があり実施のない患者(90日)」「手術後30日以内の再入院」(手術の実施の終了日が基準。
  migration `20261007120000_seed_extract_query_order_presets.rb`)。

## 6. 上流(fhir-server)

Observation に `value-quantity`(数値の比較。prefix eq ne ge le gt lt、単位は読み捨て)を足した。検索型
`:quantity`、列 `value_quantity`(decimal)、migration `20261007000001_add_value_quantity_to_observations.rb` が既存の
測定値を backfill する。**本番は fhir-server を先にデプロイする**(旧版だと strict で 400 になり、値の条件を
含む抽出が動かない)。

## 7. 制限と第 2 段

- 処方 / 注射の区別は `based-on.category` のチェーンで引いている。上流は 0..* 参照のチェーンで内側の id を Ruby に
  取り出すので、オーダーの多い施設では遅くなりうる(開発データでは 0.1〜0.2 秒。遅ければ上流の C-23)。
- 外来の診療科で絞れない(外来の Encounter は serviceProvider を持たない)。
- 病名の ICD10 は前方一致できない(上記の展開で 3 桁だけ吸収する)。
- 上流の集計 operation(C-25)は未対応。決まった間隔での自動実行は無い。
- 指標(§23)は患者数の割合だけで、件数の割合(血液培養 2 セット率など)は出せない。
- 部門オーダーの実施は依頼科の内訳を持たない(Procedure は依頼科を持たず、絞り込みはチェーンで行える)。
  実施は項目で絞れない(実施の code はレセ電の手技で、項目マスタのコードではない)。
- 今後の候補:
  - 上流の変更が要らないもの: アレルギー、注意フラグ・感染症(Flag)。
  - 上流の変更が要るもの: 血圧(component の値の検索)、ICD10 の前方一致(C-24)、「最新値が〜」の条件(C-15 の `$lastn`)。
  - 出力: テンプレートの回答値での絞り込み(テンプレートタブの中で手元で絞る)。
  - 細菌検査: 材料・菌での絞り込み(上流の DiagnosticReport に材料・菌の検索が要る)、診療科での絞り込み(DiagnosticReport の
    department 検索が要る)、アンチバイオグラム(菌 × 抗菌薬の感性率)の集計表。

## 8. テンプレートの抽出

「テンプレート」タブ(`?tab=template`、`components/extract/TemplateExtractPanel.tsx`)は、テンプレート 1 つの回答を
「回答 1 件 = 1 行、項目 = 列」の表と CSV にする。設定は保存しない。

- **患者の条件**: 「患者」タブに保存した条件を 1 つ選べる(選択肢は「患者」タブと同じく持ち主ごと。
  `components/extract/ExtractQuerySelect.tsx`)。選んだら実行のたびに先に `useExtractRun` でその条件の患者を抽出し
  (上限・エラーは患者の抽出と同じ)、該当した患者を `subject=` に 100 人ずつ並べて
  下の検索を患者の塊ごとに行う。該当 0 人なら回答は読まない。結果の上に「『条件名』に該当 N 人」を出す。
- **患者フォルダ**: 患者フォルダ(`docs/patient-folder-design.md`)を 1 つ選べる(選択肢は持ち主ごと、階層は字下げ。
  `components/extract/PatientFolderSelect.tsx`)。実行のたびに `/master/patient_folder_members?include_descendants=true`
  で下位フォルダを含めた患者を読み、その患者の回答だけを読む。患者の条件と両方選んだら、両方に入る患者に絞る。
  結果の上に「フォルダ『研究 / 大腸がん』に N 人」を出す。

- **取得**(`api/queries/templateExtract.ts`): `Questionnaire?url=<url>` で全版を引き、
  `QuestionnaireResponse?questionnaire=<url|版>,<url|版>…&authored=ge…&authored=le…&status=in-progress,completed,amended`
  (`&department=` は任意)`&_include=QuestionnaireResponse:subject&_sort=-authored` を strict で `searchAllPages`
  (500 件 × 20 ページ)。上流の questionnaire 検索は版込みの完全一致なので、版はカンマ OR で並べる。患者は
  include 行から取り、添わなかった患者だけ `_id` で補う。上限で切れたら新しい回答から読んだ分だけを出し、
  `TruncatedNotice` を出す(並べるだけの読み込みなので欠けても使える)。
- **列**(`fhir/templateExtractHelpers.ts`): 新しい版の項目の木を土台に、古い版にだけある項目を linkId で
  足した木から作る(group・display は列にしない)。見出しは項目名と単位、同じ見出しが重なるときは親グループ名を前に
  付ける。繰り返しグループは回答に現れた最大の件数まで「項目名_2」「項目名_3」… と列を増やす(入れ子は `_2_1`)。
  choice の下の条件付き項目は `item.item` と `answer.item` の両方を辿る。複数回答は「、」でつなぐ。
- **固定列**: 患者番号・氏名・患者の列(患者の抽出と同じ選択肢)・記入日時・記入者(contained の氏名)・診療科・版・状態。
- **患者ごとに最新**: 読んだ回答のうち患者ごとに記入日時が最新の 1 件だけを出す(期間内での最新)。
- 画面には先頭 500 行を出し、CSV にはすべて出す。

## 9. 検査結果の抽出

「検査結果」タブ(`?tab=lab`、`components/extract/LabExtractPanel.tsx`)は、選んだ検査・バイタルの Observation を
「行 = 測定日時 / 日 / 患者、列 = 項目」の表と CSV にする。設定は保存しない。記録を表にするタブは種類ごとに
タブを分ける(1 つのタブで種類を切り替えると入力欄が種類ごとに変わり、タブ名も付けにくいため)。

- **項目**: チャートの項目(`ChartItem`)と同じ形で持つ。「検査項目」(結果項目マスタ → `labChartItem`)、「バイタル」
  (`vitalChartItems` を `VitalItemSelectModal` で選ぶ。血圧は収縮期・拡張期の 2 列)。どちらもモーダルで 1 件ずつ選ぶ。50 項目まで。
- **患者の絞り込み**: テンプレートの抽出(§8)と同じ。患者の条件・患者フォルダの解決は `hooks/useExtractPatientScope.ts`、
  subject= の分割と _include の患者は `api/queries/extractRecords.ts` を、結果の表は `components/extract/RecordResultTable.tsx`
  をテンプレート・細菌検査と共有する。
- **取得**(`api/queries/labExtract.ts`): `Observation?code=<項目の coding>&date=ge…&date=le…&status:not=entered-in-error,cancelled`
  (`&department=` は任意)`&_include=Observation:subject&_sort=-date` を strict で `searchAllPages`(500 件 × 20 ページ)。
  コードは 100 件ずつに分けて引き、記録を合わせる。
- **突き合わせ**(`fhir/labExtractHelpers.ts`): 施設の結果項目コードを持つ結果はそのコードだけで項目に当てる(JLAC11 が同じ
  別の結果項目、定量と定性などに入らないように)。持たない結果は coding のどれかで当てる。
- **行**:
  - 測定日時ごと: 患者 × 測定日時(分まで)。同じ行に同じ項目が 2 件あれば後から書かれた方(訂正)。
  - 日ごと: 患者 × 日。同じ日に複数あれば遅い時刻の値。
  - 患者ごと: 項目ごとに最初・最新・変化・最大・最小・平均・件数から選んだ集計を列にする。最初・最新には日時の列を添える。
    変化は最新 − 最初で、2 回以上測っていて両方が数値のときだけ出す(H/L の列は添えない)。
    最大・最小・平均は数値の結果だけ。**読み切れなかった(truncated)ときは表を出さない**(最初・件数などが嘘になるため)。
    測定日時ごと・日ごとは新しいものから読んだ分を出し、`TruncatedNotice` を出す。
- **H/L**: 「H/L」を選ぶと値の隣に列を出す。検査は結果の interpretation(N は空)、バイタルは施設のしきい値
  (`vitalInterpretationOf`)。選択肢の項目には出さない。
- **単位**: 項目の結果の単位が 1 つなら見出しに付け、ばらつくなら単位の列を出す(患者ごとの行は使った単位を「、」で)。
  バイタルとテンプレートは項目の単位にそろえる。
- **固定列**: 患者番号・氏名・患者の列(患者の抽出と同じ選択肢)・測定日時 / 日付。画面は先頭 500 行、CSV はすべて。

## 10. 細菌検査の抽出

「細菌検査」タブ(`?tab=micro`、`components/extract/MicroExtractPanel.tsx`)は、細菌検査結果
(`docs/micro-result-design.md`)を「分離菌 1 株 = 1 行、抗菌薬 = 列」の表と CSV にする。設定は保存しない。

- **取得**(`api/queries/microExtract.ts`): `DiagnosticReport?category=MB&date=ge…&date=le…&status:not=entered-in-error,cancelled
  &_include=DiagnosticReport:result&_include=DiagnosticReport:specimen&_include=DiagnosticReport:subject&_sort=-date` を strict で
  `searchAllPages`。1 レポートに Observation が数十件添うので、1 ページは 100 レポート × 50 ページ。患者の絞り込みは §8 と同じ。
- **解釈**(`fhir/microExtractHelpers.ts`): レポートごとに `parseMicroResultForm`(結果画面の復元と同じ)で検体所見・分離菌・
  感受性に分ける。Observation は `DiagnosticReport.result` の参照順に並べて渡す(分離菌 A〜E の順)。
- **列**: 患者番号・氏名・患者の列、採取日・入外・診療科・報告区分・材料・培養・塗抹・喀痰品質(M&J・Geckler)・膿尿評価、
  菌番号(A〜E)・菌名・菌コード(JANIS)・菌量・菌数・起炎性、抗菌薬。検体の列は分離菌の行ごとに繰り返す。
  - 抗菌薬は表に残った行で値のある薬だけを JANIS 抗菌薬コードの順(系統ごと)に並べ、見出しは略号(無ければ名称)。
    「感受性」で S/I/R と MIC(比較記号つき)を選び、両方なら薬ごとに 2 列。同じ株で同じ薬を 2 つの測定法で測っていれば「、」でつなぐ。
- **分離菌なしの検体**: 選ぶと、分離菌の無いレポート(培養陰性・塗抹のみ)も菌の列を空にして 1 行出す。
- **患者・菌ごとに初回**: 同じ患者の同じ菌(JANIS 菌コード)は採取日の最も古い 1 株だけを残す(アンチバイオグラムの集計の慣行)。
  欠けた結果では初回を取り違えるので、読み切れなかった(truncated)ときは表を出さない。
- 並びは採取日の新しい順 → 患者番号 → 菌番号。画面は先頭 500 行、CSV はすべて。
- 診療科・材料・菌では絞れない(上流の DiagnosticReport に該当する検索が無い。§7)。

## 11. 手術実績の抽出

「手術」タブ(`?tab=surgery`、`components/extract/SurgeryExtractPanel.tsx`)は、手術の実施記録
(`fhir/surgeryResultHelpers.ts`)を「手術 1 件 = 1 行」の表と CSV にする。設定は保存しない。

- **取得**(`api/queries/surgeryExtract.ts`): `Procedure?category=order-type|surgery&part-of:missing=true&status:not=entered-in-error
  &date=ge…&date=le…[&based-on.department=Organization/x]&_include=Procedure:based-on&_revinclude=Procedure:part-of
  &_revinclude=Observation:part-of&_include=Procedure:subject&_sort=-date` を strict で `searchAllPages`(200 件 × 25 ページ)。
  ハブ(partOf を持たない Procedure)が 1 件 = 1 回の手術。子の Procedure(2 件目以降の術式・麻酔の手技料)と測定値は
  partOf でハブを指す。期間は入室日(performedPeriod)、依頼科は元のオーダーヘッダの order-department をチェーンで引く。
  患者の絞り込みは §8 と同じ。
- **術式**: 診療行為マスタ(`MedicalProcedureSearchModal`、既定は K 章。麻酔の L 章も選べる)から複数選ぶ。実施記録の術式は
  レセ電算コード(`surgery-procedure-code`)で、主術式はハブの code、2 件目以降は子の code にあるので、
  `code=<コード,…>`(ハブ)と `_has:Procedure:part-of:code=<コード,…>`(子)の 2 本を引いて手術を合わせる(どれかを含めば当たる)。
- **解釈**: ハブ・子・測定値から `surgeryPerformRecord` で値を取り出す(実施記録の表示と同じ拡張・コード表)。申込の区分は
  `summarizeSurgeryOrder`(オーダーヘッダ)。
- **列**: 入室日・入室・麻酔開始・執刀開始・執刀終了・麻酔終了・退室(時刻)、在室時間(入室〜退室)・麻酔時間(麻酔開始〜終了)・
  手術時間(執刀開始〜終了)の分、状態、予定区分・入外・依頼科・執刀科・手術室(申込)、術式・術式コード(ハブ)・他の術式・麻酔(子)、
  麻酔方法・麻酔管理(申込)、執刀医〜臨床工学技士(実施記録の performer の役割ごと)、出血量・尿量・輸血量(mL)、
  創分類・カウント・合併症・転帰。時刻が欠けていれば所要時間は空。
- 並びは入室の新しい順。画面は先頭 500 件、CSV はすべて。薬剤・材料は列にしない(件数が手術ごとに違い、表に収まらない)。

## 12. 有害事象の抽出

「有害事象」タブ(`?tab=adverse`、`components/extract/AdverseEventExtractPanel.tsx`)は、有害事象(CTCAE Grade)の記録
(`fhir/adverseEventHelpers.ts`。Observation、category=adverse-event、valueInteger=Grade、effectivePeriod=発現日〜回復日、
basedOn=原因の治療のヘッダ)を表と CSV にする。設定は保存しない。

- **取得**(`api/queries/adverseEventExtract.ts`): `Observation?category=adverse-event&date=ge…&date=le…
  &status:not=entered-in-error,cancelled[&based-on.category=order-type|<種別>|based-on:missing=true][&code:exact=<用語,…>]
  &_include=Observation:subject&_sort=-date` を strict で `searchAllPages`。患者の絞り込みは §8 と同じ。
  - 期間は発現日。上流の Observation の `date` は `effectiveDateTime` に加えて `effectivePeriod.start` も索引する
    (2026-10-08。既存の記録は migration `20261008000001` で backfill)。**本番は fhir-server を先にデプロイする**
    (旧版だと有害事象が `date` に載らず、0 件になる)。
  - 治療の種別は原因の治療のヘッダの order-type をチェーンで引く。`basedOn` を持たない古い化学療法の記録
    (`regimen-order` 拡張だけを持つ)は種別を選ぶと当たらない。
    右ペインで登録する有害事象(`docs/safety-report-design.md` §2.4)の種別「薬剤」は、記録が被疑薬の処方・注射のヘッダを指すので
    `order-type|prescription,order-type|injection`、「部門オーダー」は原因に選べるオーダー種別のカンマ OR で引く。「その他」は何も指さないので
    `based-on:missing=true` で引く(`basedOn` を持たない古い化学療法の記録も当たる)。
  - 用語は CTCAE 用語マスタ(`CtcaeTermSearchModal`)から選び、code.text の完全一致(`code:exact`)で引く。
    記録の用語は自由記述なので、マスタの和名と違う書き方の記録は当たらない。
- **行**(`fhir/adverseEventExtractHelpers.ts`):
  - 1 件ごと: 発現日・回復日(無ければ「継続中」)・持続日数(発現日から回復日まで、両端を含む)・治療の種別・治療・クール・用語・
    Grade・記録者・メモ。発現日の新しい順。
  - 患者・治療ごと: 患者 × 原因の治療(ヘッダ)で 1 行。治療の種別・治療・最初の発現日・件数・最大 Grade・Grade 3 以上の件数と、
    用語ごとの最大 Grade の列(用語は記録の多い順)。欠けた記録では件数・最大 Grade が嘘になるので、読み切れなかった
    (truncated)ときは表を出さない。
- Grade での絞り込みは無い(上流は valueInteger を索引しない)。「患者・治療ごと」の最大 Grade の列か CSV で見る。

## 13. 部門オーダーの実施記録の抽出

「部門実施」タブ(`?tab=perform`、`components/extract/PerformExtractPanel.tsx`)は、部門オーダーの種別を 1 つ選び、
実施記録を「実施 1 件 = 1 行」の表と CSV にする。設定は保存しない。種別は実施記録(Procedure)を書く部門オーダーのうち、
手術(「手術」タブ)と放射線治療(照射ごとの記録と治療終了サマリーを category で分けられない。§2)を除いたもの
(放射線・生理・内視鏡・処置・輸血・リハビリ・栄養指導・服薬指導。`PERFORM_EXTRACT_KINDS`)。

- **取得**(`api/queries/performExtract.ts`): `Procedure?category=order-type|<種別>&part-of:missing=true&status:not=entered-in-error
  &date=ge…&date=le…[&based-on.department=Organization/x]&_include=Procedure:based-on&_revinclude=Procedure:part-of
  &_revinclude=MedicationAdministration:part-of&_revinclude=Observation:part-of&_revinclude:iterate=ServiceRequest:based-on
  &_include=Procedure:subject&_sort=-date` を strict で `searchAllPages`(200 件 × 25 ページ)。ハブ・子の手技・薬剤・測定値・
  オーダーヘッダ・ヘッダの明細(依頼項目)を 1 本の検索で受け取る。患者の絞り込みは §8 と同じ。
- **列**(`fhir/performExtractHelpers.ts`): 部門ごとの組み立て関数は使わず、実施記録の共通の形から読む。
  - 実施日時・終了(performedPeriod.end)・状態・依頼日(ヘッダの occurrence)・依頼科・入外(ヘッダの category の v3 ActCode)。
  - 依頼項目(ヘッダを basedOn で指す明細の code。構成項目の 2 段目は出さない)・実施者・手技(ハブと子の code)・手技コード・
    薬剤(名称・量・経路・ロット番号)・材料(usedCode と `*-material-quantity` 拡張の数量)・コメント(note)。
  - 測定値: 実施にぶら下がる Observation を code ごとに列にする(放射線の CTDIvol・DLP、輸血の副作用など)。単位が 1 つなら見出しに添える。
  - 部門ごとの値: ハブの拡張のうち `PERFORM_EXTENSION_COLUMNS`(リハビリの実施単位数・栄養指導の指導時間・服薬指導の理解度)。
    値のある行があるときだけ列にする。種別を足して拡張が増えたらこの表に 1 行足す。
- 栄養指導・服薬指導の記録の本文はテンプレートの回答なので、このタブには出さない(「テンプレート」タブで出す)。
- 並びは実施日時の新しい順。画面は先頭 500 件、CSV はすべて。

## 14. クリニカルパスの適用の抽出

「パス」タブ(`?tab=pathway`、`components/extract/PathwayExtractPanel.tsx`)は、クリニカルパスの適用
(`docs/clinical-pathway-design.md` §7。CarePlan の木の根)を「適用 1 件 = 1 行」の表と CSV にする。設定は保存しない。

- **取得**(`api/queries/pathwayExtract.ts`):
  1. 適用: `CarePlan?category=care-plan-type|clinical-pathway&part-of:missing=true&status:not=entered-in-error&date=ge…&date=le…
     [&instantiates-uri=<パス定義の URI>]&_include=CarePlan:encounter&_include=CarePlan:subject&_sort=-date`。期間は適用の
     period(開始〜終了)との重なりで、期間中に適用していたものが当たる。パスは定義マスタ(状態を問わない。`usePathwayOptions`)から選ぶ。
  2. 評価と終了: 当たった適用の患者ぶんの `Goal?identifier=apply-goal-id|,outcome-goal-id|`(system だけの指定をカンマで OR)を
     subject= に 100 人ずつ。アウトカムの Goal の識別子は「適用の識別子.病日.OAT ユニット」なので、前半で適用に結ぶ。
     適用の Goal(終了・中止)は識別子が適用と同じ値。
  - どちらかが読み切れなかった(truncated)ときは、評価の件数が嘘になるので表を出さない。
- **列**(`fhir/pathwayExtractHelpers.ts`): 適用日・終了日・状態(進行中 / 終了 / 中止)・終了区分・予定日数(`EPathCarePlanScheduledDays`)・
  実日数(適用日から終了日まで、進行中は今日まで。両端を含む)・予定との差(実日数 − 予定日数。終了・中止のみ)・入院日・退院日・
  診療科(入院の serviceProvider)、評価(達成状態を記録したアウトカムの数)・達成・バリアンス(未達成)・未評価、パス・パスコード・版(適用の拡張 `pathway-version`)、
  バリアンスの内容(評価日 + アウトカム名。評価日の順)・中止理由・総合評価(適用の Goal の note。`pathwayCloseValuesOf`)。
- 並びは適用日の新しい順。画面は先頭 500 件、CSV はすべて。フェーズごと・病日ごとの内訳は出さない(パスシートで見る)。

## 15. 投薬の抽出

「投薬」タブ(`?tab=medication`、`components/extract/MedicationExtractPanel.tsx`)は、処方・注射のオーダーの薬剤
(MedicationRequest。オーダーヘッダの ServiceRequest にぶら下がる 1 薬剤 1 件)を「薬剤 1 件 = 1 行」の表と CSV にする。
設定は保存しない。実施(注射の実施・与薬の MedicationAdministration)は出さない。

- **取得**(`api/queries/medicationExtract.ts`): `MedicationRequest?authoredon=ge…&authoredon=le…&status:not=entered-in-error,cancelled
  [&code=<薬剤,…>][&based-on.category=order-type|<prescription|injection>][&based-on.department=Organization/x]
  &_include=MedicationRequest:based-on&_include=MedicationRequest:subject&_sort=-authoredon` を strict で `searchAllPages`。
  - 薬剤と薬の群(薬効分類・ATC 分類・成分・薬剤群)は「患者」タブの処方・注射の条件の入力欄(`MedicationCodes`)をそのまま使う。群は実行のたびに
    医薬品マスタで医薬品コードに展開し(`fetchMedicineCodesByClass`)、薬剤と合わせて 100 件ずつ code= で引いて合わせる。薬剤も群も
    選ばなければ期間内のすべての薬剤。群に当たる薬が無ければ何も引かない。
  - 区分と依頼科は MedicationRequest に検索が無いので、ヘッダへのチェーンで引く。
  - 期間はオーダー日(authoredOn。登録日時)。開始日(ヘッダの occurrence)は列に出す。
- **列**(`fhir/medicationExtractHelpers.ts`): オーダー日・開始日・区分(ヘッダの order-type)・処方区分(定期・臨時・院外など)・入外・
  依頼科・依頼者・状態・RP(RP 番号-RP 内の順)、薬剤・薬剤コード(レセ電 / 一般名処方コード)・YJ コード・一般名処方・用量
  (不均等投与はその表示)・用法(処方は用法マスタの名称、注射は手技・経路・速度の要約)・日数・回数・補足(補足用法・用法コメント)・
  コメント。用法・用量の読み方は処方の表示と同じ `groupByRp`。
- 並びはオーダー日の新しい順 → 患者番号 → オーダー・RP の順。画面は先頭 500 件、CSV はすべて。

## 16. 結果の患者を患者フォルダに入れる

どのタブ(「患者」タブと記録のタブすべて)でも、結果の上の「フォルダ登録」(`components/extract/FolderRegisterButton.tsx`)で
結果の患者を患者フォルダ(`docs/patient-folder-design.md`)にまとめて入れる。§8 の「患者フォルダで絞る」の逆向きで、
「抽出する → フォルダで追う → 次はフォルダで絞る」が閉じる。

- 対象は結果の表に出ている患者(重複は 1 人)。読み切れずに表を出さないとき・0 人のときは押せない。
- モーダルで持ち主(院内共通 / 診療科 / 自分。`usePatientFolderOwners`、既定は自分)を選び、登録先を「既存のフォルダ」か
  「新しいフォルダ」(名前と親フォルダ)から選ぶ。メモ(200 文字まで)は登録した患者すべてに付く。書けない持ち主
  (担当していない診療科など)では選べない。
- 新しいフォルダは作ってから入れる(`createPatientFolder` → `addPatientFolderMembers`)。患者は backend の上限に合わせて
  500 人ずつ送る。すでに入っている患者は backend が飛ばし、「N 人を登録しました(M 人は登録済み)」を出す。
- 登録してもモーダルは閉じない。作ったフォルダは「既存のフォルダ」の選択に切り替わる(続けて別の持ち主にも入れられる)。

## 17. 記録タブの条件の保存

記録を表にするタブ(§8〜§15)でも、入力した条件を「患者」タブと同じく院内共通 / 診療科 / 自分ごとに名前を付けて保存する。
月次の統計のように同じ条件を繰り返す使い方のため。

- **保存先**: 「患者」タブと同じ `extract_queries` に、どのタブの条件かを表す `tab` 列(`patient` / `template` / `lab` /
  `medication` / `micro` / `surgery` / `perform` / `adverse` / `tumor-response` / `pathway` / `intervention` / `immunization` / `encounter` / `condition` / `cluster`。既存は `patient`。migration
  `20261009000000_add_tab_to_extract_queries.rb`)を足した。名前の重なりは持ち主 × タブごとに見る。タブは作るときだけ受け取り、
  保存した後は変えない(`attr_readonly`)。一覧は `?tab=` で絞る(画面はいつもタブを指定し、「患者」タブと患者の絞り込みの選択肢は
  `patient` だけを読む)。
- **形**: 記録タブの条件は AND / OR の木を持たず、タブごとの入力欄の値をそのまま持つ(backend の `ExtractRecordDefinition`)。
  - 共通: `schema_version`・`period`・`patient_query_code`(「患者」タブに保存した条件の code。環境をまたいでも同じ条件を指す)・
    `patient_folder_id`・`output.patient_columns`・`strata`・`strata_only`・`attending`(§21)。
  - タブ固有: テンプレート(`template_url` 必須・`latest_only`・診療科)、検査結果(`items` 必須。ChartItem と同じ形・`mode`・
    `aggregates`(`delta` は変化)・`interpretation`・診療科)、投薬(`codes`・`drug_classes`・`order_type`・依頼科)、細菌検査
    (`include_no_isolate`・`first_isolate_only`・`susceptibility`)、手術(`procedures`・依頼科)、部門実施(`order_kind` 必須)、
    有害事象(`treatment_type`・`terms`・`mode`)、治療効果(`treatment_type`・`responses`・`mode`。§26)、パス(`pathway_code`)、薬剤師介入(`result`・`order_kind`・`types`・依頼科。
    `docs/rx-verification-design.md` §4.2)、クラスタ(`strata` 必須・1 件以上、`metrics`。§22)。知らない項目は弾く。
- **画面**: 各タブの上の「条件」の帯(`components/extract/RecordQueryBar.tsx`)。保存・別名保存・削除と「未保存」の印は「患者」タブと同じ。
  名前と持ち主を入れるモーダルは「患者」タブと共通(`SaveQueryModal`)。各タブは「今の入力 → 保存する形」(空の値は落とす。
  `compactDefinition`)と「保存した形 → 入力欄」(`applyDefinition`。null なら初期値。「クリア」もこれ)を持つ。
  「未保存」はキーの並びに左右されない比較(`stableJson`)で、保存した値と今の入力を比べる。
- **患者の絞り込み**: 患者の条件は code で持つ(`useExtractPatientScope` の `queryCode`)。保存した条件を読み込んだ時点で一覧が
  読めていなくても、読めたら選ばれる。
- **保存した条件だけからの実行**: タブごとに「条件 → 読み込みの条件」(`criteria`)と「読み込みの結果 → 表」(`table`)の組を
  `fhir/extractTabRunners.ts` に 1 行ずつ並べ(`EXTRACT_TAB_RUNNERS`)、各タブのパネルと分析ダッシュボード(docs/dashboard-design.md)が
  同じ組で実行する。読み込み自体は `api/queries/*Extract.ts` の `fetch*Extract(criteria, signal)`(パネルの `use*Extract` は
  これを `useRecordExtract` で包んだもの)。表の見せ方(出力項目・行の単位など)は今の条件から、読み込みに使った条件
  (病名の日付の見方・検査の項目・実施の種別)は結果が持つ。患者の絞り込み・比較群・担当医は `resolvePatientScope`
  (`hooks/useExtractPatientScope.ts`)が保存した形から解く。

## 18. 記録タブの内訳

記録を表にするタブ(§8〜§15・§19・§20)の結果に「一覧 / 内訳」の切り替えを置く(`components/extract/RecordResultTable.tsx`・
`RecordBreakdownView.tsx`・`RecordBreakdownChart.tsx`)。内訳は結果の表の見出しとセルだけから数える
(`fhir/recordBreakdownHelpers.ts`)ので、タブごとの知識を持たず、タブを足しても手を入れなくてよい。「患者」タブの内訳(§4)とは別の仕組み。
見ていない方(一覧か内訳)も描いたまま隠し、切り替えても内訳の切り口や絞り込みが消えないようにする。

- **列の種類**(`columnKindOf`): 日付・数値・分類・患者情報。見出しの定義には持たせず、1 か所の規則で決める。
  - 名前で決める: 患者情報(患者番号・氏名・カナ・患者ID・生年月日・郵便番号・住所・電話)は内訳に使わない。名前に「コード」「番号」「ID」を
    含む列と RP・版は、数字でも量ではないので分類。
  - 値で決める: 値のあるセルの 8 割以上が日付(YYYY-MM-DD で始まる)なら日付、数値なら数値、ほかは分類。
- **期間**: 行か列で「期間」を選ぶと、その軸の横に日付の列(日付の列が 2 つ以上あるときだけ)・刻み・「0 件の期間」を出す。日付の列を 1 つ選び、刻み(年・年度(4 月始まり)・四半期・月・週(月曜始まり)・日)で分ける。「0 件の期間」を選ぶと最初と
  最後の間の 0 件の期間も並べる(400 個を超えるときは並べず、刻みを粗くするよう注記)。日付の無い行は最後に「(なし)」。
- **切り口の並び**: 「行」「列」「値」「表示」の見出し語つきのまとまりに分け、内訳CSV は右端。保存した `date: ""`(日付の列を使わない切り口)は、
  行が保存されていなければ行の既定を「計のみ」にする。
- **軸**: 行と列にそれぞれ「期間」か分類の列を置く(列は「分けない」でもよい。同じものは選べない)。既定は行に期間、列は分けない。
  分類には数値の列も選べ、年齢は 10 歳刻み(年齢の順)にまとめる。分類の値は件数の多い順に、行は 30 個・列は 12 個までを出し、残りは「その他」。
  空のセルは「(なし)」。見出しの左上は「行の軸 / 列の軸」。
- **値**: 件数か、数値の列の集計(合計・平均・中央値・最小・最大)。集計は値の入っている記録だけで計算し、計は元の値から出し直す
  (平均の平均にしない)。件数のときは割合も選べる(行の中の割合・列の中の割合。列に分けないときは計に対する割合)。
- **添えの数**: 列に分けた表のセルは「主の数(添えの数)」で、添えの数は小さく薄い字。主が件数なら添えは患者数、集計値か割合なら件数(母数)。
  チェックで外せる。単位は表の下に「各セルは 〜(〜)」と 1 回だけ書く。患者数はセルに当たった行の患者を重ねずに数える(計は和にならない)。
- **複数値**: 「分割」を選ぶと(説明は横の「?」のツールチップ。区切り・割合・添えの数も同じ)、分類の値に「、」が入った行(麻酔方法・担当看護師・手技・用語など)を値ごとに分けて数える。
  1 件が複数の値に数えられたときは「各行・各列の和は計と一致しない」と注記する。
- **推移のグラフ**: 行の軸が期間のとき、表の上に描く。列に分けていなければ行ごとの件数(か集計値)の棒を 1 系列で(色はテーマの accent、
  凡例は持たず見出しで何の値かを示し、目盛りは最初・真ん中・最後の期間だけ。棒に乗ると期間と値を出す)。列に分けていれば列の値ごとの
  折れ線(§21)。数は下の表にもある。
- **区切り**: 行か列に数値の列を置いたとき、横の「区切り」に「7,8」と入れると「7未満」「7以上8未満」「8以上」の区間に分ける(昇順・
  重なりは除いてそろえる)。区間の順に並べ、0 件の区間も並べる(行どうしを比べやすく)。数値でない値はそのまま最後に並ぶ。区切りは列の
  見出しの名前で持つので、行と列を入れ替えても付いてくる。年齢は区切りが無ければ今までどおり 10 歳刻み。
- **一覧へ**: 内訳の数(セル・行の計・列の計・計)を押すと「一覧」に切り替わり、その記録だけに絞る。帯に「内訳「行 × 列」の N 件」と、
  絞った記録だけのフォルダ登録・CSV・「絞り込みを外す」を出す。実行し直すと絞り込みは外れる。
- **内訳CSV**: 1 セル 1 行の縦持ち(行の軸・列の軸・件数・患者数・集計値)。計の行は出さない。0 件のセルは「0 件の期間」のときだけ出す。
- **保存**: 切り口は保存する条件(§17)の `breakdown` に入れる(期間の列・刻み・0 件の期間・行・列・値・集計・添えの数・割合・分けて数える・
  区切り `bins`(見出し → 区切りの値))。
  列は位置ではなく見出しの名前で持ち、実行し直して見出しが無くなっていれば既定に戻す。読み切れずに表を出さないとき(§9 の患者ごと、
  §10 の初回など)は内訳も 0 件になる。

## 19. 入院・外来の抽出

「入院・外来」タブ(`?tab=encounter`、`components/extract/EncounterExtractPanel.tsx`)は、区分(入院 / 外来 / 救急)を選んで、
入院 1 件・外来受診 1 件・救急受診 1 件(Encounter)を 1 行にした表と CSV にする。病院統計(平均在院日数・病床利用・外来患者数)の元データ。
条件は保存できる(§17。`tab` は `encounter`、項目は `kind` 必須・`date_mode`・診療科・病棟)。

- **取得**(`api/queries/encounterExtract.ts`):
  - 入院: `Encounter?class=IMP&status=in-progress,finished&date=…[&service-provider=Organization/x]
    [&location.partof.partof=Location/<病棟>]&_include=Encounter:location&_include:iterate=Location:partof&_sort=-date`。
    期間の見方(重なり / 入院した / 退院した)は「患者」タブの入院の条件と同じ(sa / eb)。ベッド → 病室 → 病棟を include でたどる。
  - 外来: `Encounter?class=AMB&status:not=cancelled,entered-in-error&date=…[&appointment.specialty=ssmix2-department-code|<コード>]
    &_include=Encounter:appointment&_sort=-date`。外来の Encounter は診療科を持たないので、受付(Appointment)の specialty に
    チェーンで絞る。診療科の選択肢(Organization)は identifier の SS-MIX2 コードに直して送る。
  - 救急: `Encounter?class=EMER&status:not=entered-in-error&date=…&_sort=-date`。滞在中(period.end 無し)も date の重なりで日をまたいで
    拾う。救急の受診は診療科を持たないので診療科の欄は出さない。来院方法・JTAS・主訴・転帰・処置ベッドは Encounter 自身が持つ
    (`fhir/emergencyEncounterHelpers.ts`)ので、添えるものは無い。
- **列**(`fhir/encounterExtractHelpers.ts`):
  - 入院: 入院日・退院日・在院日数(入院日から退院日まで、入院中は今日まで。両端を含む)・状態(入院中 / 退院)・診療科・病棟・病室・ベッド
    (入院登録で合成した表示。病室名が入っていなければ病室名を前に足す)・主治医・入院経路・予定・緊急(DPC の入院経路・入院区分)・
    救急車・紹介・退院先(dischargeDisposition)、担当看護師・メモ。
  - 外来: 受診日・開始・終了・診察時間(分)・待ち時間(分。受付時刻の拡張 `appointment-checked-in-at` から診察の `period.start` まで)・
    状態(診察中 / 一時終了 / 診察済)・診療科(受付の specialty)・初再診・当日受付・担当医・診察室。
  - 救急: 来院日・来院・トリアージ(状態の履歴で「来院」を抜けた時刻)・診察開始・退室の時刻(来院日と日付が違えば月日も添える)、
    来院から診察まで(分)・滞在時間(分。退室していれば)、状態・JTAS(「2 緊急」)・来院方法・転帰・担当医・処置ベッド、主訴。
- 並びは開始の新しい順。内訳(§18)で病棟別・月別の件数、JTAS 別の来院から診察までの平均などが出せる。

## 20. 病名の抽出

「病名」タブ(`?tab=condition`、`components/extract/ConditionExtractPanel.tsx`)は、病名(Condition。看護問題は除く)
1 件を 1 行にした表と CSV にする。疾病統計・がん登録の候補の抽出に使う。条件は保存できる(§17。`tab` は `condition`)。

- **取得**(`api/queries/conditionExtract.ts`): `Condition?[code=<病名,…>][&clinical-status=…]&verification-status:not=entered-in-error,refuted
  [,provisional]&<区分>&onset-date(recorded-date)=ge…&…le…&_include=Condition:subject&_sort=-onset-date` を strict で `searchAllPages`。
  - 病名・ICD10 は「患者」タブの病名の条件の入力欄(`ConditionCodes`。ICD10 の 3 桁は細分類まで広げる)。選ばなければすべての病名。
    100 件ずつ code= で引いて合わせる。
  - 区分: 保険病名は category を持たない古い病名もあるので「problem-list-item でない」(`category:not`)で引く。プロブレムは
    problem-list-item から既往歴(ローカルの past-history も併記している)を除く。既往歴はローカルの past-history。
    すべてのときも看護問題は `category:not` で除く。開発データで 48 件 = 保険病名 8 + プロブレム 39 + 既往歴 1 を確かめた。
  - 疑い: 除くは `verification-status:not` に provisional を足し、のみは `verification-status=provisional`。
  - 日付は開始日(onsetDateTime)か登録日(recordedDate)。期間を入れると、その日付を持たない病名は当たらない。
- **列**(`fhir/conditionExtractHelpers.ts`): 開始日・転帰日・転帰・区分(保険病名 / プロブレム / 既往歴)・プロブレム番号・疑い・登録日・
  診療科(病名の order-department)、病名・病名管理番号・ICD10・レセ電算コード。
- 診療科では絞れない(上流の Condition に department の検索が無い)。列には出すので内訳(§18)で数えられる。

## 21. 比較群・担当医(記録タブ共通)

「HbA1c 8 以上の患者を薬 A / B / C の比較群に分けて血糖の推移を比べる」「医師ごとに血糖コントロールの達成率を見る」のような分析を、
記録タブ(§8〜§15・§19・§20)のどれでも行えるようにする。どちらも結果の表に**患者ごとの属性の列**(「比較群」「担当医」)を足すだけで、
集計と図は内訳(§18)の仕組みに任せる(タブごとの知識を持たない)。

- **比較群**(`components/extract/StrataEditorModal.tsx`、評価は `hooks/useExtractPatientScope.ts`)
  - 「比較」の行の「比較群」で比較群を 8 つまで作る(作った比較群の名前は行にチップで並び、行の「?」で使い方を開く)。比較群は名前と、「患者」タブの条件 1 件(患者属性は除く 6 種類。入力欄は
    `ExtractLeafFields` をそのまま使う)、「患者」タブに保存した条件(code)、患者フォルダ(`patient_folder_id`。下位フォルダを含む)のどれか。
    名前を入れなければ条件の表示名、保存した条件の名前かフォルダの名前(「研究 / 大腸がん」)。名前が重なる比較群は実行の前に弾く(列の値で区別できないため)。
  - 比較群の条件で期間を入れなければ**タブの期間**で数える(病名・検査結果・処方 / 注射・部門オーダー。入院・外来は期間が要る)。
  - 実行のたびに、条件の比較群はまとめて `{op:"or", children:[比較群…]}` の 1 回の `useExtractRun` で抽出し、条件ごとの該当(`hits`)から比較群ごとの
    患者を取る(同じインスタンスの `run` は並列にできないため。検索の上限も 1 回分)。保存した条件の比較群は 1 つずつ抽出する。どちらも
    患者の中身は要らないので `run(..., { skipPatients: true })` で患者を読まない(手元で当てる患者属性の条件があるときだけ読む)。
    患者フォルダの比較群は `/master/patient_folder_members?include_descendants=true` で患者を読む。
  - 2 つ以上の比較群に入る患者は両方に入れ、「比較群」の列は「、」でつなぐ(内訳の「分割」で各比較群に数える)。どの比較群にも入らない患者は「(なし)」。
    「比較群外を除く」で比較群に入らない患者の記録を読まない。比較群の人数は結果の上に「比較群「SU薬」12 人」と出す(患者の条件・フォルダの中で数える)。
- **担当医**(`api/queries/extractAttending.ts`、`hooks/useRecordPatientAttributes.ts`)
  - 外来の担当医(`Encounter?class=AMB` の participant ATND)・入院の主治医(`class=IMP` の ATND)・処方の依頼医(`MedicationRequest.requester`)
    から選ぶ。結果の患者だけを `subject=` に 100 人ずつ並べ、**タブの期間**の記録を strict で読み(`_include` で Practitioner を添える。
    `_elements` は include の行の名前を落とすので付けない)、患者ごとに最も多く現れる医師(同数なら新しい記録の医師)を 1 人とる。
  - 読み切れなかったときは読めた分から決め、注記を出す。記録が無い患者は「(なし)」。
- **列の位置**: 患者の列の直後(比較群・担当医の順)。一覧・内訳・CSV・内訳から絞った CSV のどれも同じセル(`fhir/recordTableHelpers.ts`)。
  タブごとの CSV 関数は持たず、どのタブも `recordTableCsv` で書き出す。「比較群」「担当医」の列は値が数字に見えても内訳では分類として扱う。
- **折れ線**(`components/extract/RecordBreakdownChart.tsx`): 内訳の行が期間で列に分けたとき、列の値ごとの折れ線にする。値は件数・割合(%)か
  集計値(件数と割合は 0 から、集計値は値の幅で軸をとる)。系列は件数の多い順に 8 つまで(カテゴリ配色 `.patient-chart__s1〜s8` の数)で、
  色は表の列の並びの順に割り当てる。凡例を上に置き、乗った期間に縦線と全系列の値のツールチップを出す。値の無い期間で線を切る。
- **保存**: 記録タブの共通項目に `strata`(比較群の配列。backend は `ExtractQuery::LEAF_FIELDS` から除外・時間関係・出力項目を除いた形に
  `query_code`・`patient_folder_id` を足し、`kind`・`query_code`・`patient_folder_id` のちょうど 1 つを持つこと、条件なら `LEAF_CHECK` を確かめる)・
  `strata_only`・`attending`(`outpatient` / `inpatient` / `prescriber`)。
- **初期値**: 検査結果タブに 2 件(院内共通。migration `20261010210000_seed_extract_query_lab_presets.rb`)。
  - 「HbA1c 8以上 薬効群別の推移」: 患者は「HbA1c 8.0以上(180日)」、比較群は SU 薬(薬効 3961)・ビグアナイド(3962)・その他の糖尿病薬(3969)、
    比較群外を除く、日ごと、内訳は行=月・列=比較群・値=HbA1c の平均・分割。
  - 「医師別 HbA1c コントロール」: 外来の担当医、患者ごと(最新・変化)、内訳は行=担当医・列=HbA1c 最新(区切り 7,8)・行の中の割合。
  - 糖尿病の初期値(migration `20261011150000_seed_extract_query_diabetes_presets.rb`): 「患者」タブに「2型糖尿病(治療中)」・受診中断・
    HbA1c 8.0 以上が 1 年に 3 回以上・SU 薬で低血糖・尿アルブミン 30 以上で腎症の病名なし・メトホルミンで Cre 1.3 以上・入院の 7 件、
    記録タブに HbA1c 7.0 未満の達成率(四半期)・医師別の尿A/C比・糖尿病薬の薬剤別・合併症の病名・外来の医師別月別・入院の在院日数の 6 件。
  - 記録タブの初期値は JSON に `"tab"` を書く。「患者」タブの条件で絞るものは code が環境ごとに違うので `patient_query_name`(院内共通の
    「患者」タブの条件の名前)で書き、投入のときに code に置き換える(`ExtractQueryPresets`)。
- **制限**: 比較群の評価も 1 回の実行で検索 120 回・該当 5000 人まで(薬効分類は薬が多いと検索が分かれる)。比較群に入った日からの経過で
  推移をそろえるのは基準日(§24)で行う。外来の担当医は、外来の Encounter に担当医(ATND)が書かれている受診だけで決まる。

## 22. クラスタの比較

「クラスタ」タブ(`?tab=cluster`、`components/extract/ClusterExtractPanel.tsx`)は、「患者」タブに保存した条件・患者フォルダ・条件 1 件を
クラスタ(患者の集団)にして、クラスタごとの人数・性別・年齢、指標(記録の件数と最新の値)、クラスタどうしの重なりを比べる。
「2 型糖尿病の患者と HbA1c 8 以上の患者と研究フォルダの患者で、HbA1c の平均・メトホルミンの処方率・受診の回数がどう違うか」のような使い方。
新しい仕組みはなるべく作らず、クラスタは比較群(§21)、結果の表・内訳・保存・分析ダッシュボードは記録タブの共通部品(§17・§18)をそのまま使う。

- **クラスタ**: 共通項目の `strata`(8 つまで。1 つ以上が必須)。画面の語は「クラスタ」で、`useExtractPatientScope({ groupLabel: "クラスタ", strataOnly: true })`
  が「比較群外を除く」を常に付ける(結果の行はどれかのクラスタに入る患者)。評価は比較群と同じ `resolvePatientScope`(列の見出しは `RanScope.groupLabel`)。
  「患者」の行(患者の条件・患者フォルダ)はクラスタ全体をさらに絞る。担当医(§21)も選べる。
- **指標**(`metrics`、8 つまで): 「患者」タブの条件 1 件(患者属性は除く。比較群の条件型と同じ形 `ExtractMetric`。入力は `StrataEditorModal` を条件だけで使う)。
  期間を入れなければタブの期間(`stratumLeaf`)。名前が重なる指標は弾く(列の見出しになるため)。
- **取得**(`api/queries/clusterExtract.ts`): クラスタの患者を `Patient?_id=` で読み(`fetchMissingPatients`)、指標ごとに「患者」タブと同じ検索(`leafSearch`。
  薬効分類は医薬品コードに展開)に `subject=` を 100 人ずつ付けて strict で読み切る(`fetchAll`。明細 CSV と同じやり方)。患者ごとの件数・最初・最後・最新は `leafHitsOf`。
  検査結果は患者ごとに最新の数値と、最も多い単位を別に持つ。検索は 1 回の実行で 200 回まで、1 検索は 20 ページまでで、超えたら結果を出さない
  (件数・該当の割合が嘘になるため)。
- **結果の表**(`clusterRunner`): 患者 1 人を 1 行に、患者番号・氏名・患者の列・「クラスタ」(2 つ以上に入れば「、」)・担当医と、指標ごとに
  「<名前> 件数」「<名前> 最新」「<名前> 最終日」。検査結果の最新は数値だけを入れ、単位は見出しに添える(内訳の平均・区切りが効く)。
- **「クラスタ」の見方**(結果の切替の先頭。`RecordResultTable` の `extraView`、`components/extract/ClusterSummaryView.tsx`、集計は `fhir/clusterExtractHelpers.ts`):
  - 概要: 列はクラスタと「いずれか」(すべての行)。人数、性別ごとの人数(割合)、年齢の平均・中央値、年齢階級(10 歳刻み)ごとの人数(割合)、
    指標ごとの該当人数(割合)・件数の合計・最新の平均(検査結果だけ。括弧は値のある人数)。
  - 重なり: クラスタ × クラスタの両方に入る人数(対角はそのクラスタの人数)。クラスタが 2 つ以上のときだけ出す。
  - どちらも結果の表の行(患者の絞り込みの後に読めた患者)とクラスタの対応から数える。数を押すと一覧をその患者に絞る(帯は「クラスタ「…」の N 人」。
    内訳からの絞り込みと同じくフォルダ登録・CSV ができる)。
- **内訳**(§18): 「クラスタ」の列は分類として扱う。行=クラスタ・分割、列=「HbA1c 最新」(区切り 7,8)・行の中の割合でクラスタごとの達成率、
  値=「HbA1c 最新」の平均でクラスタごとの平均になる。
- **分析ダッシュボード**: `EXTRACT_TAB_RUNNERS` に載るので件数・一覧・内訳のタイルに置ける。概要・重なりはタイルに出さない。
- 統計的なクラスタリング(特徴量から自動で群に分ける)は行わない。クラスタは利用者が条件・フォルダで決める。

## 23. 臨床指標(QI)

「指標」タブ(`?tab=indicator`、`components/extract/IndicatorExtractPanel.tsx`)は、分母(患者の集団)と分子(そのうち条件に当たる患者)を
期間の刻みごとに評価し、割合(再入院率・達成率・提出率など)の推移を表とグラフにする。`docs/functional-gap-backlog.md` §4.5 の
「医療の質指標(QI)の分析ダッシュボード見本」の実体。クラスタ(§22)と同じく新しい仕組みはなるべく作らず、結果は患者 × 期間の表にして
一覧・内訳・比較群・担当医・保存・分析ダッシュボードの共通部品に乗せ、指標の見方だけを `extraView` で足す。

- **分母・分子**: 比較群と同じ `ExtractStratum`(条件 1 件 / 「患者」タブに保存した条件 / 患者フォルダ)を 1 件ずつ
  (`denominator`・`numerator`。入力は `StrataEditorModal` を `max={1}` で)。分子に患者フォルダは置けない(日付が無く刻みごとに評価できない)。
  分母の患者フォルダは全期間で同じ集団(「研究フォルダの患者の達成率の推移」)。
- **評価**(`api/queries/indicatorExtract.ts`): タブの期間(開始が必須。終了が無ければ今日)を刻み(`grain`: 月・四半期・年度・年。
  `periodBuckets`)で区切り、刻みごとに順に、**条件の期間をその刻みに置き換えて**(`withBucketPeriod`。患者属性は触らず、
  基準(relation)を持つ条件は窓の分だけ範囲を広げる)分母と分子を `runExtract`(`useExtractRun` の中身を切り出した純関数)で評価し、
  `分子 ∩ 分母` を取る。タブの患者の絞り込みがあれば分母をそれで絞る。例: 「退院後30日以内の再入院」を分子にすると、退院が月内・
  再入院がその翌日〜30 日(翌月でも数える)。「各期間を条件の期間にして実行する」と説明できる単純な意味にするため、1 回だけ実行して
  記録の日付で手元に振り分ける案は採らない(件数(以上)・時間関係・除外の意味が刻みの中で崩れる)。
  - 刻みは 60 個まで、検索は 1 回の実行で 200 回まで(`RunContext` を 1 つ。queryClient 付きなので同じ検索は 5 分覚える)、
    分母の患者は延べ 5000 人まで。超えたら結果を出さない。
  - 単位は患者数だけ(件数の割合は出せない)。
- **結果の表**(`indicatorRunner`): 分母に入った患者 × 刻みが 1 行。固定列は「期間」(刻みの最初の日。内訳の期間の軸に載る)・「期間名」・
  「分子」(該当 / 非該当)。`RecordTable.headline`(直近の分母のある刻みの「2026-10 8.3%(3/36)」)と `periods`(行の無い刻みも含む期間の並び)を持ち、
  分析ダッシュボードの「件数」のタイルは headline を出す。内訳の既定は行=期間(指標の刻み)・列=分子・行の中の割合。
- **「指標」の見方**(`components/extract/IndicatorTrendView.tsx`、集計は `fhir/indicatorExtractHelpers.ts` の `indicatorPointsOf`。表の見出しと
  セルだけから数えるので、画面と分析ダッシュボードが同じ関数を使う): 割合の推移の折れ線(`SeriesLineChart`。全体と、比較群があれば群ごと 7 つまで。
  目標は破線)と、期間 × (全体・比較群)の「割合 (分子/分母)」の表(目標があれば ○ ×)。数を押すと一覧をその行に絞る。「指標CSV」は期間 1 行。
- **目標**: `target`(%)と `target_direction`(`ge`: 以上が良い / `le`: 以下が良い)。任意。
- **保存**(§17。`tab` は `indicator`): `grain`・`denominator`・`numerator`・`target`・`target_direction` + 共通項目。backend は `period`(from 必須)・
  分子に `patient_folder_id` 無し・目標 0〜100 を確かめる。初期値(migration `20261017120000`)は「退院後30日以内の再入院率(月)」
  (分子は保存した条件を `patient_query_name` → `query_code` で指す。`ExtractQueryPresets` が分母・分子・比較群の中の名前も置き換え、
  見つからなければその条件は入れない)・「手術後30日以内の再入院率(月)」・「HbA1c 7.0未満の患者の割合(四半期)」・
  「抗菌薬注射患者の細菌検査提出率(月)」。見本の分析ダッシュボードにも内訳(推移)のタイルを足した(`dashboard_presets.json`。既にある
  ダッシュボードは触らない)。
- **折れ線の部品**: `components/extract/SeriesLineChart.tsx`(x は並べた期間の名前、参照線あり)。内訳の推移(§18・§21)もこれを使う。

## 24. 比較群の基準日と「基準日からの経過」の内訳

「薬 A を始めた日から何か月目に HbA1c がどう動いたか」のように、推移を暦ではなく患者ごとの基準日でそろえる。§21 の比較群に
基準日を持たせ、内訳(§18)の期間の刻みに「基準日から(日 / 週 / 月)」を足す。記録タブに共通で、タブごとの知識は持たない。

- **基準日**: 条件型の比較群だけに `index_date`(`first`: 該当記録の最初の日 / `last`: 最後の日。日は記録の開始日で、終了日は使わない)を
  持たせる(`StrataEditorModal` の見出し行の「基準日」。クラスタの指標・指標タブの分母・分子では出さない)。
  `resolveStrata`(`hooks/useExtractPatientScope.ts`)が比較群の該当(`LeafHit.first` / `last`)から患者 → 基準日を作り、`RanScope.indexOf` に持つ。
  2 つ以上の比較群で基準日を持つ患者は**並びの早い比較群**の日。保存した条件・患者フォルダの比較群は基準日を持てない
  (どの記録を基準にするか決められない。backend も弾く)。
- **列**: 基準日を持つ比較群があれば、属性の列(`patientAttributesOf`)に「基準日」(`INDEX_DATE_COLUMN`)を比較群の次に足す。
  一覧・内訳・CSV・分析ダッシュボードのタイルで同じ。基準日の無い患者は空欄。
- **経過の刻み**(`fhir/recordBreakdownHelpers.ts`): `TimeGrain` に `elapsed_day` / `elapsed_week` / `elapsed_month` を足す
  (`ELAPSED_GRAINS`。表に「基準日」の列があるときだけ刻みの選択肢に出す)。経過は日付の列 − 基準日を日 / 7 日 / 暦月で整数にし
  (前なら負)、キーは文字列の並びが数の順になる固定桁(`n + 1,000,000`)、見出しは「−2月」「0月」「3月」。「0 件の期間」は最初と
  最後の間を 1 刻みずつ埋める。基準日の無い行は「(なし)」。`BreakdownOptions.indexDateIndex` に「基準日」の列の位置を渡す。
  グラフは `SeriesLineChart` の x が汎用なのでそのまま出る。
- **初期値**: 「HbA1c 8以上 薬効群別の推移(処方開始から)」(検査結果タブ。比較群は `index_date: "first"`、内訳は行=基準日から(月)・
  列=比較群・値=HbA1c の平均)。
- 経過の横軸は基準日の前後をそのまま並べる(基準日の前の記録も負の刻みに出る)。基準日以降だけを見たいときは期間を絞る。

## 25. イベントまでの日数と累積発生率

「イベント」タブ(`?tab=event`、`components/extract/EventExtractPanel.tsx`)は、基準イベントから結果イベントまでの日数と転帰を患者 1 人 1 行にし、
累積発生率(Kaplan-Meier の 1 − S(t))を全体と比較群ごとに出す。「退院から再入院まで」「診断から腎症まで」「治療開始から死亡まで」のような使い方。
結果は記録タブの共通部品(§17・§18・§21)に乗せ、累積発生率の見方だけを `extraView` で足す。

- **基準イベント**(`index`。条件 1 件、患者属性は不可): **タブの期間**内の最初の記録(開始日の最も早いもの)の日が患者の基準日(日 0)。
  条件に入れた期間は使わない(`stratumLeaf({...index, period: null}, period)`)。終了日を持つ種類(入院・外来・部門オーダーの実施)は
  `index_anchor: "end"` でその記録の終了日(退院日)にできる。件数(以上)は従う(`leafHitsOf`)。
- **結果イベント**(`outcome`): 条件 1 件か死亡(`{ kind: "death" }`。`Patient.deceasedDateTime`)。基準日 + `outcome_from_days`(既定 1。0 なら同日も)
  以降の最初の記録の日がイベント日。条件の期間は「最も早い基準日 + 数え始め 〜 今日」に置き換え、件数(以上)は使わない(値の範囲・項目はそのまま効く)。
- **観察の終わり**: 今日か、基準日 + `follow_days`(任意)の早い方。それまでに結果が無ければ打ち切り。死亡で結果が起こらなくなる競合イベントは扱わない
  (死亡も打ち切り)。
- **取得**(`api/queries/eventExtract.ts`): 基準の条件を `leafSearch` で読み(タブの患者の絞り込みがあれば `subject=` を 100 人ずつ)、基準日を決め、
  患者を `fetchMissingPatients` で読み、結果の条件を基準の患者に絞って `subject=` に 100 人ずつ付けて読む。検索は 1 回の実行で 200 回まで、
  基準の患者は 5000 人まで。1 検索が読み切れなければ例外(`fetchAll`)で結果を出さない(日数・発生率が嘘になる)。
- **結果の表**(`eventRunner`): 患者 1 人 = 1 行。固定列は「基準日」「イベント日」「日数」(結果があればイベント日まで、無ければ観察の終わりまで)・
  「転帰」(発生 / 打ち切り)・「観察終了日」。`headline` は「N 人(発生 M)」。内訳では行=日数(区切り 30,90,180)・列=転帰などが組める。
- **「累積発生率」の見方**(`components/extract/CumulativeIncidenceView.tsx`、集計は `fhir/eventExtractHelpers.ts`): 表の見出しとセルから
  「日数」「転帰」「比較群」を読み、`cumulativeIncidence`(同じ日の発生と打ち切りは発生を先に数える)で全体と比較群ごと(人数の多い 7 群まで)の
  曲線を作る。`StepCurveChart`(x は日数の数値、階段は `H` → `V`。打ち切りの印は出さない)と、人数・発生・打ち切り・50% に達した日数・
  節目(30・90・180・365・730 日と最大の日数)の累積発生率(リスク集団)の表。群の人数を押すと一覧をその患者に絞る。「発生率CSV」は 1 段 1 行。
  分析ダッシュボードのタイルには出さない(件数・一覧・内訳だけ)。
- **保存**(§17。`tab` は `event`): `index`(必須)・`index_anchor`・`outcome`(必須)・`outcome_from_days`(0〜365)・`follow_days`(1〜3650)+ 共通項目。
  backend は基準・結果の条件に入院・外来の期間必須を求めない(`EVENT_LEAF_CHECK` が仮の期間を補って `LEAF_CHECK` を通す)。
  初期値(migration `20261017120000`)は「退院から再入院までの日数(90日)」(基準=退院、基準の日=終了日、結果=入院、90 日)と
  「2型糖尿病の診断から腎症の病名まで」(基準=2型糖尿病の開始日、結果=糖尿病性腎症(E112)、数え始め 0)。
- 条件 1 件の入力(`StrataEditorModal` を条件だけ・1 件で)では入院・外来の期間欄が出るが、基準イベントでは使わない(タブの期間で読む)。

## 26. 治療効果の抽出

「治療効果」タブ(`?tab=tumor-response`、`components/extract/TumorResponseExtractPanel.tsx`)は、治療効果の評価
(`docs/tumor-response-design.md`。Observation、category=tumor-response、effectiveDateTime=評価日、valueCodeableConcept=総合効果、
identifier=系列の鍵、basedOn=治療のヘッダ)を表と CSV にする。

- **取得**(`api/queries/tumorResponseExtract.ts`): 2 回に分けて読む。どちらも strict の `searchAllPages`。
  1. 条件に当たる評価: `Observation?category=tumor-response&date=ge…&date=le…[&based-on.category=order-type|<種別>|based-on:missing=true]
     [&value-concept=tumor-response|<総合効果,…>]&_include=Observation:subject&_sort=-date`。患者の絞り込みは §8 と同じ。
     治療の種別は治療のヘッダの order-type(`chemo-regimen` / `radiotherapy`)をチェーンで引き、「治療なし」は `based-on:missing=true`。
     総合効果を上流で絞るのは「評価ごと」のときだけ(「系列ごと」は最良総合効果に当てるので、評価の値では絞らない)。
  2. 当たった評価の患者の、評価と病変の計測すべて: `Observation?category=tumor-response,tumor-lesion&subject=<100 人ずつ>&_sort=date`
     (期間は付けない)。径和の最小値・最良総合効果・増悪日は系列の全部の評価から数え、径和の変化率と計算した総合効果は病変の計測から
     数え直す(カルテの「治療効果」タブと同じ `tumorResponseSeriesOf`)ので、期間の外の評価と計測も要る。
- **行**(`fhir/tumorResponseExtractHelpers.ts`)。行の単位は読み込みの条件で、結果が持つ(切り替えたら実行し直す)。
  - 評価ごと: 1. で当たった評価が 1 行。評価日・区分(ベースライン / 効果判定)・判定方式・治療の種別・治療・病名・総合効果・計算(数え直した総合効果)・
    径和・ベースライン比(%)・最小値比(%)・標的・非標的・新病変・所見(判定方式ごとの入力。「Deauville 4、集積 減少」)・判定医・根拠・理由・コメント。
    径和の列は、一方向の判定方式は mm、二方向の判定方式(Lugano・RANO-HGG)は積和 mm²(単位は列「判定方式」で読み分ける)。評価日の新しい順。ベースラインは総合効果を持たないので、
    総合効果で絞ると当たらない。
  - 系列ごと: 1. で当たった評価を含む系列が 1 行。開始日(最初の評価日)・治療の種別・治療・病名・判定方式・評価回数(効果判定の数)・
    ベースライン径和・最小径和・最良の径和変化率(%。ベースライン比の最小)・最良総合効果・奏効(最良が CR か PR なら「あり」)・
    確定した奏効(`tumor-response-design.md` §3.7)・増悪日・増悪までの日数(開始日から)・最新の評価日・最新の総合効果。患者番号 → 開始日の順。
    総合効果の絞り込みは最良総合効果に手元で当てる(上流は系列をまたいだ集計を持たない)。
  - 治療が複数ある評価・系列は「、」でつなぐ(内訳の「分割」で値ごとに数えられる)。
- **奏効率**: 系列ごとの表の `headline` に「奏効率 40%(4/10) 確定 30%(3/10)」を出す(画面は件数の横、分析ダッシュボードは件数のタイル)。
  分母は表に出ている系列のうち効果判定が 1 回以上あるもの(ベースラインだけの系列は除く。NE だけの系列は含む)、分子は最良総合効果が CR か PR の系列、
  「確定」は確定した奏効のある系列。比較群ごとの奏効率は、内訳で行=比較群・列=奏効にして読む。
- **読み切れないとき**: 2. が読み切れなければ表を出さない(径和の変化率と最良総合効果が嘘になる)。1. が読み切れないときは、評価ごとは
  新しいものから一部を出して注記し、系列ごとは表を出さない(奏効率の分母が欠ける)。
- **保存**(§17。`tab` は `tumor-response`): `treatment_type`(`chemo-regimen` / `radiotherapy` / `none`)・`responses`(総合効果のコード。iRECIST の `iUPD`・`iCPD` を含む)・
  `mode`(`assessment` / `series`)+ 共通項目。
