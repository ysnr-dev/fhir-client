# 予防接種の記録(接種歴・ワクチン種類マスタ)の設計

`docs/functional-gap-backlog.md` §5.2 #18・§5.5「予防接種」。**状態: 第 1 段階(§2〜§4)と第 2 段階(§5.7)を実装済み(2026-12-06)。第 3 段階は未実装。**
自院で打ったワクチンと、母子健康手帳・他院の記録から写した接種歴を 1 件ずつ `Immunization` で持ち、プロファイルタブに接種歴を出す。
定期検査・検診(`docs/advisory-design.md` §2.10)の「予防接種」の入力源になり、予防接種後の副反応疑い報告
(`docs/functional-gap-backlog.md` §8 #3、`docs/safety-report-design.md` §7-3)の前提になる。
画面・カルテ種別・マスタの表記は「予防接種」。コードやパスの識別子は `immunization`、種類マスタは `vaccine-type`。

- **［事実］** = FHIR R4・JP Core・上流(`../fhir-server`)・このリポジトリの実装と開発 DB で確認した内容
- **［設計］** = 本ドキュメントの決めごと
- **［要確認］** = 制度・配布資料・上流の動作で確かめていないこと

## 0. 現状

- ［事実］上流は `Immunization` を実装済み(`JP_Immunization` で検証、患者コンパートメント入り)。必須は `status`・`vaccineCode`・
  `patient`・`occurrenceDateTime`。`status` は `completed` / `not-done` / `entered-in-error`。
  検索は `patient`・`vaccine-code`(token と text)・`date`(`occurrenceDateTime` だけを索引)・`lot-number`・`status`・`identifier`。
- ［事実］client の中継 `fhir_proxy_controller.rb` の `ALLOWED_RESOURCE_TYPES` に `Immunization` が無く、`/fhir/Immunization` は 404
  (`not-supported`)になる。
- ［事実］定期検査・検診の種類「予防接種」(`api/queries/healthMaintenance.ts` の `fetchLastMaintenanceDate`)は
  `Immunization?vaccine-code=` を引くので、上の理由でいまは動かない(コードを読んだ結果。画面では未確認)。
  記録する画面も無いので、動いても常に「記録なし」になる。
- ［事実］注射オーダーの薬は医薬品マスタ(`master_medicines`、レセ電の医薬品マスタ)から選ぶ。ワクチンは薬価収載の 15 件
  (B 型肝炎・狂犬病・肺炎球菌 23 価・ヒブ・髄膜炎菌)だけで、インフルエンザ・麻しん風しん・新型コロナなどは載っていない。
- ［事実］HOT コードマスタ(`master_hot_codes`、開発 DB 38,364 行・更新日 2026-06-30)にはワクチン・トキソイドが 236 行ある。
  個別医薬品コード(YJ)の頭 4 桁で 6311 細菌ワクチン 15 行、6313 ウイルスワクチン 162 行、6314 が 1 行、6322 トキソイド 22 行、
  6361 混合(DT・DPT・四種・五種)29 行、6369 混合生ワクチン(MR)7 行。
  - 薬価未収載の行は `yakka_code`・`receipt_code_1` が空だが、`individual_medicine_code` は入っている。
  - `manufacturer`(製造販売業者)はワクチンの全行に入っている。
  - 販売名に「ワクチン」を含むのは 127 行だけ(コミナティ・シングリックス・ゴービック・ミールビックなどは含まない)。
  - 販売を終えた製品(2009 年の A 型インフルエンザ H1N1、バキスゼブリアなど)も残り、`update_category` は全行が同じ値で、
    現行品だけを選ぶ手がかりがマスタに無い。
- ［事実］`master/hot_codes` の一覧 API は `hot_code`・`yakka_code`・`sales_name` でしか絞れない(薬効分類では絞れない)。
- ［事実］`JP_Immunization` は `vaccineCode` に `JP_MedicationCode_Immunization_VS`(preferred)、`site` に JAMI 外用部位コード(preferred)を
  勧め、拡張 `JP_Immunization_DueDateOfNextDose`(次回接種予定日)・`JP_Immunization_ManufacturedDate`(製造年月日)・
  `JP_Immunization_CertificatedDate`(検定年月日)を持つ。`performer` を書くなら `actor`、`protocolApplied` を書くなら `doseNumber[x]` が必須。
- ［要確認］`JP_MedicationCode_Immunization_VS` の中身(上流の `vendor/jp_core` に ValueSet 本体が無い)。binding は preferred なので
  他の体系でも検証は通る。

## 1. 方針

- ［設計］**オーダーを介さず、接種時にカルテの右ペインから直接記録する**(留置物・有害事象と同じ「オーダーに属さない記録」)。
  注射オーダーに載せない理由は 2 つ。医薬品マスタに大半のワクチンが無い(§0)。予防接種は保険外で、自費・公費委託の医事送信が
  未対応(`docs/receipt-billing-backlog.md` B-11)なので、オーダーにしても会計に流れない。
- ［設計］薬価収載のワクチンを注射オーダーで打つ運用(破傷風トキソイド、曝露後の B 型肝炎・狂犬病など保険診療のもの)は妨げない。
  その場合も接種歴に残すなら右ペインで記録する。注射の実施から `Immunization` を自動で起こすことはしない(§7-1)。
- ［設計］段階を 3 つに分ける。本書が細部まで決めるのは第 1 段階。

| 段階 | 内容 | 上流の変更 |
|---|---|---|
| 1 | 接種記録の器: 中継の許可、種類マスタと採用製品、右ペインの登録・編集、カルテのカード、カルテのタブ「予防接種歴」、定期検査の規則で種類を選ぶ | なし |
| 2 | 運用: 予診票、次回接種予定と接種間隔の確認、接種済証、日別の接種者一覧、ロット管理からの逆引き(§5) | なし(一覧の絞り込みを足すなら任意) |
| 3 | 予防接種後の副反応疑い報告(§6) | `Observation.part-of` の対象に Immunization |

## 2. データの持ち方

### 2.1 接種 1 件 = `Immunization` 1 件

［設計］同時接種は 1 ワクチン 1 件に分け、同じ transaction Bundle で書く(`fullUrl` を付ける)。

```text
Immunization
  meta.profile          = JP_Immunization
  status                = completed(接種済)/ not-done(未接種)。誤登録は削除する(§2.2)
  statusReason.text     = 未接種の理由(not-done のときだけ)
  vaccineCode.coding[0] = http://fhir-client.local/CodeSystem/vaccine-type | <種類マスタの code>(display = 登録時点の名称の写し)
  vaccineCode.coding[1] = HOT9 | <採用製品の hot_code>(display = 販売名。製品を選んだときだけ)
  vaccineCode.text      = 販売名、無ければ種類の名称
  patient               = Patient
  encounter             = 入院中なら今の入院(useOrderContext().encounterId。留置物と同じ)
  occurrenceDateTime    = 接種日時(自院はオフセット付きの日時、転記は日付だけ・年月だけ・年だけも可)
  recorded              = 記録した日時
  primarySource         = true(自院で接種)/ false(転記)
  reportOrigin          = http://fhir-client.local/CodeSystem/immunization-origin | record(母子健康手帳・接種済証)/ provider(他院の情報)/ recall(本人・家族の申告)
                          (primarySource = false のときだけ)
  manufacturer.display  = 製造販売業者(採用製品の写し。手で直せる)
  lotNumber             = ロット番号
  expirationDate        = 有効期限
  site                  = JAMI 外用部位コード(注射オーダーの部位と同じ体系・同じ選択肢)
  route                 = JP Core route-codes(注射オーダーの経路と同じ体系)
  doseQuantity          = 接種量(mL)
  performer[]           = function v2-0443|AP(接種者)と OP(予診医)。actor は Practitioner
  programEligibility[0] = http://fhir-client.local/CodeSystem/immunization-program | routine-a(定期 A 類)/ routine-b(定期 B 類)/ temporary(臨時)/ voluntary(任意)
  protocolApplied[0].doseNumberPositiveInt = 接種回数(n 回目)
  note[0].text          = コメント
  extension             = JP_Immunization_DueDateOfNextDose(次回接種予定日。入れたときだけ)
```

- ［設計］`vaccineCode` は**種類を先頭、製品を 2 つ目**に持つ。製品コードだけだと、定期検査の規則が「インフルエンザを年 1 回」のように
  種類で引けず、同じ種類の別製品(メーカー違い・シーズン違い)を別物として数えてしまう。
- ［事実］上流の `vaccine-code` は `vaccineCode` の coding を token として索引する(`kind: :codeable_concept`)ので、種類でも製品でも引ける。
  定期検査の規則は `vaccine-type` の「体系|コード」で書く。
- ［要確認］HOT9 の体系 URI(JP Core の `JP_MedicationCodeHOT9_CS` と見込む `urn:oid:1.2.392.200119.4.403.1`)。client はまだ HOT を
  FHIR に書いていないので、定数を足す前に JP Core の定義で確かめる。
- ［設計］転記(`primarySource = false`)は種類・接種日・回数だけで登録でき、製品・ロット・接種者は任意。接種者は自院の職員ではないので
  `performer` を書かず、接種した医療機関はコメントに書く。
- ［要確認］日付だけ・年だけの `occurrenceDateTime` を上流の検証(`validate_datetime`)と `date` の索引が受けるか。受けなければ
  転記は日付必須にする。日付の分からない接種(`occurrenceString`)は上流が受け付けない。
- ［設計］未接種(`not-done`)は「予診で見合わせた」「禁忌」「本人・保護者が希望しない」を残すためのもの。理由は自由記載。
  接種歴の表では回数に数えない。
- ［設計］製造年月日・検定年月日の拡張は書かない(院内で使う場面が無い)。対象疾患(`protocolApplied.targetDisease`)も書かない
  (種類マスタから分かる)。

### 2.2 記録者・来歴・誤登録

- ［設計］接種者の既定はログイン中の医療従事者(`useOrderEnterer()`)で、選び直せる(代行入力)。予診医は任意。
  接種者に選べるのは医師と看護職(`useDoctorOptions` + `useNurseOptions`)、予診医に選べるのは医師(`useDoctorOptions`)。
  職種の括りは他の画面と同じで、医師は歯科医師を、看護職は保健師・助産師を含む。ログイン本人がどちらでもなければ接種者の初期値は空。
  編集では、保存済みの人が選択肢に無くてもその人を残して開く。
  管理者ログイン(Practitioner 無し)でも登録でき、`performer` 無しで保存する(留置物・有害事象と同じ)。
- ［設計］登録・更新に Provenance は付けない(留置物の決定を踏襲。誰が打ったかは記録そのものの属性)。
- ［設計］誤登録はカードの「削除」で理由を入れて消す(他のカードと同じ `useKarteItemDelete`。上流は論理削除)。中継が削除の来歴
  (誰が・なぜ。`FhirDeleteProvenance` の `RECORDED_TYPES`)を添えるので、上流の `Provenance.target` の対象にも `Immunization` を足した。
- ［設計］更新は楽観ロック(`FhirResult.etag` の `If-Match`)。編集フォームは `useEditSnapshot` で開いた時点の版に固定する。

### 2.3 接種回数の初期値

［設計］種類を選んだ時点で、同じ種類の `completed` の件数 + 1 を回数の初期値にする(`Immunization?patient=&vaccine-code=<種類>&status=completed&_summary=count`)。
手で直せる。追加接種・年ごとの接種(インフルエンザ・新型コロナ)は通し番号にせず、種類マスタの `seasonal` が真なら回数を空にする。

## 3. マスタ(backend)

### 3.1 ワクチン種類 `master_vaccine_types`

- ［設計］単純マスタ(留置物の種別と同じ作り)。列は `code`(unique)・`name`・`program`(既定の接種区分。§2.1 の 4 値)・
  `route`(既定の経路)・`dose_ml`(既定の接種量)・`doses`(標準の回数。null 可)・`seasonal`(年ごとに打つ)・`interval_days`(次の接種までの標準の間隔)・`live`(注射の生ワクチン)・
  `enabled`・`display_order`。
- ［設計］seed に同梱する種類(code / name):
  `bcg` BCG、`hepb` B 型肝炎、`rota` ロタウイルス、`hib` ヒブ、`pcv` 小児用肺炎球菌、`dpt-ipv-hib` 五種混合、`dpt-ipv` 四種混合、
  `dpt` 三種混合、`dt` 二種混合、`ipv` 不活化ポリオ、`mr` 麻しん風しん混合、`measles` 麻しん、`rubella` 風しん、`varicella` 水痘、
  `mumps` おたふくかぜ、`je` 日本脳炎、`hpv` HPV、`influenza` インフルエンザ、`covid19` 新型コロナ、`ppsv` 高齢者用肺炎球菌、
  `zoster` 帯状疱疹、`rsv` RS ウイルス、`tetanus` 破傷風トキソイド、`hepa` A 型肝炎、`rabies` 狂犬病、`mening` 髄膜炎菌、`yellow-fever` 黄熱。
  本番は seed を流せないので、同じ CSV(`db/seed_data/vaccine_types.csv`)を migration(`SeedMasterVaccineTypes`)でも入れる。同じ `code` の行がある環境では残す。
- ［要確認］定期接種の区分・標準の回数・接種量の既定値(予防接種法施行令・定期接種実施要領)。seed の値は着手時に一次資料で確かめ、
  確かめられない列は空で出す。国の標準のワクチンコードがあれば `code` をそれに合わせる(§7-6)。
- 画面はマスタメンテの「医薬品」グループ(`masterMenu.ts`)に `/vaccine-types`(`SimpleMasterPage`)。

### 3.2 採用製品 `master_vaccine_products`

- ［設計］種類ごとに施設が採用している製品を持つ。HOT マスタは販売終了品を見分けられないので(§0)、登録フォームの選択肢は
  ここに載せたものだけにする。列は `vaccine_type_id`・`hot_code`(HOT9)・`name`(販売名の写し)・`manufacturer`(製造販売業者の写し)・
  `enabled`・`display_order`。
- ［設計］製品の追加は HOT マスタからの選択。`master/hot_codes` の一覧 API に `vaccine=true`(個別医薬品コードか薬価基準コードが
  631・632・636 で始まる行)の絞り込みを足し、販売名で検索して選ぶ。販売名に「ワクチン」を含むかでは絞らない。
  どちらのコードも空の行(黄熱ワクチンなど)は分類が引けないので、注射(`category` が「注」)で販売名に「ワクチン」「トキソイド」を含むものを足す。
- ［設計］採用製品が 1 つも無い種類でも接種は記録できる(製品なし、種類だけ)。転記はこの形になる。
- 画面は種類マスタの行から開く「製品」のモーダル(行のケバブ)。seed には製品を入れない(施設ごとに違う)。

## 4. 画面(第 1 段階)

### 4.1 登録・編集(カルテ右ペイン)

- 右ペインの登録メニューに「予防接種」(`karteMenu.ts`。`immunization-create`)。
- 上段(共通): 接種日時(既定いま)・接種者・予診医・「転記」(チェックで `primarySource = false`。出所を選ぶ)。
  転記では接種日時の代わりに接種日(日付だけ)を入れ、接種者・予診医は出さない。
- 明細(ワクチン 1 つで 1 行。「追加」で同時接種の行を足す。行の削除はゴミ箱アイコン「ワクチンを削除」):
  種類・製品(その種類の採用製品。1 つなら自動で入る)・ロット番号・有効期限・部位・経路・接種量・回数・接種区分・次回接種予定日・コメント。
  種類を選ぶとマスタの既定(接種区分・経路・接種量)と回数の初期値(§2.3)が入る。
- 「未接種」を選んだ行は、製品・ロット・部位・量の代わりに理由を入れる。
- ボタンは「登録」「更新」。カードの「編集」から同じフォームを 1 件だけで開く(`immunization-edit`。行の追加はできない)。
- フォームには項目ラベルと入力欄だけを置く。有効期限が接種日より前のときは登録を止める(入力エラー)。

### 4.2 カルテのカード

- 記録種別 `immunization`(`karteTimeline.ts` の `KARTE_RECORD_KINDS`)。日付は接種日。見出しは「種類 n 回目」、本文に製品・ロット・
  部位・経路・接種量・接種者・次回接種予定日・コメント。未接種は見出しに「未接種」と理由、転記は「転記(出所)」を添える。
- ケバブは「編集」「削除」。

### 4.3 カルテの「予防接種歴」タブ

- タブ行の「患者情報」の中の独立したタブ(`ImmunizationSection`)。患者の `completed` と `not-done` を `searchAllPages` で読む
  (`Immunization?patient=&status=completed,not-done&_sort=date`。表に並べるだけなので欠けたら `TruncatedNotice`)。
- 表は行 = 種類(マスタの並び順。接種の無い種類は出さない)、列 = 回数。セルは接種日(ツールチップに製品・ロット・接種者)で、押すと右ペインに編集フォームを開く。
  年ごとの種類(`seasonal`)は回数の列ではなく新しい順に日付を並べる。未接種は別の小さな表(日付・種類・理由)。
- 次回接種予定日があれば種類の行の末尾に出し、今日を過ぎていれば注意色にする。
- タブに登録ボタンは置かない(登録は右ペインから。タブの中から右ペインを開かない)。

### 4.4 定期検査・検診との接続

- ［設計］施設の規則の定期項目で種類「予防接種」を選んだとき、コードの入力を種類マスタからの選択にする
  (保存する値は `http://fhir-client.local/CodeSystem/vaccine-type|<code>`、項目名は種類の名称)。
- ［設計］seed の規則の記入例に「65 歳以上のインフルエンザ(365 日)」を足す(無効で同梱。対象の式は年齢)。
- ［事実］`fetchLastMaintenanceDate` は `status=completed` で引くので、未接種・誤登録は最終実施日にならない。転記は最終実施日になる。

### 4.5 中継

`ALLOWED_RESOURCE_TYPES` に `Immunization` を足す。新しいトップレベルパスは無いので `vite.config.ts`・`render.yaml` は変えない。

## 5. 第 2 段階(運用)

1. **予診票**: テンプレート(Questionnaire)で持ち、Web 問診(`docs/features/karte.md`「Web 問診の取込」)でも答えられるようにする。
   ［事実］`QuestionnaireResponse.partOf` は Observation / Procedure しか指せないので、接種記録との結び付きは安全性情報報告と同じ
   拡張 `questionnaire-response-focus` で持つ。接種前の体温は予診票の項目にする(副反応疑い報告が求める)。
   ［事実］定期接種の予診票は、国が定期接種実施要領(令和 8 年 10 月 1 日改正)「第 1 総論 9 予診票」で疾病ごとの様式を示し、
   市町村がそれを「参考にして作成する」(様式そのものの使用は義務ではないので、紙の体裁・追加項目は自治体ごとに違う)。
   様式第二(乳幼児・小学生等。DPT・ポリオ・麻しん・風しん・日本脳炎・BCG・Hib・小児肺炎球菌・水痘)、第三・第四(HPV。
   保護者の同伴あり・なし)、第五(インフルエンザ)、第六(高齢者の肺炎球菌)、第八(B 型肝炎)、第九(ロタ)、第十(新型コロナ)、
   第十一(帯状疱疹)、第十二(RS ウイルス・妊婦用)。質問は小児系(第二・八・九。発育歴・周囲の感染症・近親者の免疫不全や副反応)と
   成人系(第五・六・十・十一・十二。その疾病の接種歴と副反応)の 2 系統に、ワクチン固有の項目(回数と過去の接種、妊娠、腸重積、
   輸血・ガンマグロブリンなど)が足される。どの様式にも、説明書を読んだか・理解したか、同意(同意します/しません)と自署、
   医師の判断(実施できる/見合わせ)と記名、ワクチン名・ロット・接種量・部位・実施場所・接種年月日の欄がある。
   紙の予診票は接種後に市町村が回収して 5 年保存する。`IMM_SCREEN_01` は院内の記録(任意接種が主な用途)で、質問を様式第五に合わせてある
   (§5.7)。
   ［事実］デジタル予診票(住民がマイナポータルで入力。令和 8 年 6 月施行、自治体は令和 10 年 4 月までに順次)は国が項目を持ち、
   同意は口頭で受けて医師が予予・請求システムに記録する。電子カルテとの連携はガイドラインを検討中(仕様は未公表。§7-5)。
2. **次回接種予定と接種間隔の確認**: 種類マスタに標準の間隔を持たせ、次回接種予定日の初期値にする。注射の生ワクチン同士を
   27 日以上あける確認は、警告の共通の器(`docs/advisory-design.md`)に載せる。［要確認］現行の接種間隔の規定。
3. **接種済証・接種記録の帳票**: 帳票(ThinReports)か様式テンプレート。
4. **日別の接種者一覧**: `Immunization?date=` で期間を引く一覧(ワクチン別の本数、ロット別の本数)。接種者・場所で絞るなら
   上流に `performer`・`location` の検索が要る(`docs/server-improvement-backlog.md` に記録。無くても期間と種類で組める)。
5. **ロット管理からの逆引き**: ロット管理画面(`/lot-management`、`docs/lot-number-design.md`)の検索に `Immunization?lot-number=` を足す。
   ［事実］上流の検索は対応済み。
6. **データ抽出の種別「予防接種」**、**小児の接種スケジュール表**(月齢 × 種類)、**ホームのカード**(次回接種予定を過ぎた患者)。

### 5.7 第 2 段階の実装状況(2026-12-06)

| 項目 | 状態 | 実装 |
|---|---|---|
| 1 予診票 | 実装 | 標準テンプレート `IMM_SCREEN_01`「予防接種予診票(一般)」(`immunization-screening-01`)。Web 問診の制約(質問はグループの中、はい/いいえは choice、初期値の変数なし)に合わせてある。接種記録のカードのメニュー「予診票」から書き、回答は拡張 `questionnaire-response-focus` で接種記録を指す(下) |
| 2 次回接種予定と間隔 | 実装 | 種類マスタの `interval_days` を次回接種予定日の初期値にする(`rowWithType`)。注射の生ワクチン(`live`)の間隔は警告の共通の器に載せる(下) |
| 3 接種記録の帳票 | 実装 | 紙に出す別タブ `/immunization-record/:patientId`「予防接種記録」(`ImmunizationRecordPrintPage`)。カルテの「予防接種歴」タブの「印刷」から開く |
| 4 接種者一覧 | 実装 | `/immunization-list`「予防接種一覧」(診療業務。`ImmunizationListPage`、`useImmunizationList`) |
| 5 ロットからの逆引き | 実装 | ロット管理のロット検索に種別「予防接種」の行を混ぜる(`immunizationLotRows`) |
| 6 データ抽出・接種スケジュール表・ホームのカード | 実装 | データ抽出のタブ「予防接種」(`?tab=immunization`)、カルテの「予防接種歴」タブに直接出す接種スケジュール表(`ImmunizationSchedule`)、ホームのカード「予防接種の予定超過」(`immunizationDue`)。下 |

- **予診票の項目**(`IMM_SCREEN_01` 1.1.0): 様式第五の質問を順にそのまま持ち、「インフルエンザの予防接種」は「今回と同じ種類の予防接種」に
  言い換えてある。様式第五に無いものは、輸血・ガンマグロブリン(様式第二・第十一)、免疫を抑える治療、妊娠・授乳。
  区画「同意と医師の判断」(接種の同意・医師の判断。どちらも任意)は医師の説明のあとに医療機関で入れる。自署と代筆者の欄は持たない。
  Web 問診ではこの区画も 1 ページとして患者に出る(患者画面で区画を伏せる仕組みは無い)。
  小児系(発育歴・周囲の感染症・近親者の免疫不全と副反応)とワクチン固有の項目(回数と過去の接種、腸重積、妊娠週数)は入れていない。
- **次回接種予定日の初期値**: 種類を選んだとき、接種日 + `interval_days`。転記では入れない。標準の回数(`doses`)を打ち終える回には入れず、
  年ごとの種類・回数を決めていない種類は毎回入れる。seed には間隔を入れていない(施設が決める)。
- **生ワクチンの間隔**: 入力中の行が注射の生ワクチン(`live`)で、患者の別の日の注射の生ワクチンとの日付の差が 28 日未満
  (27 日以上あいていない)とき、種別 `immunization-live-interval`(既定は確認)の警告を出す(`liveIntervalConflicts` → `liveIntervalAdvisories`、
  入口の context は `immunization`)。同じ日の同時接種と、年・年月だけの転記は比べない。確認では理由を入れて登録でき、台帳に残る。
  過去の記録の種類が生ワクチンかは、無効にした種類も含めた種類マスタで引く(`useAllVaccineTypes`)。患者の接種歴と種類マスタを
  読み終えるまで(読めなかったときも)は確認ができないので、登録・更新させない。
  接種記録の Bundle はオーダーではないので、無視理由の Provenance は付かない(台帳だけ)。
  ［要確認］`live` の seed(BCG・麻しん風しん混合・麻しん・風しん・水痘・おたふくかぜ・黄熱)と 27 日の規定は一般的な知識で入れた。
  帯状疱疹は生ワクチンと組換えワクチンの製品があるので、種類の単位では印を付けていない。
- **予防接種記録(紙)**: 接種済みを接種日の古い順に並べる。転記は出所を添え、未接種は載せない。読み切れないときは印刷させない。
  自治体の接種済証の様式ではない(［要確認］様式)。
- **予防接種一覧**: 期間(既定は今日)の `Immunization?date=ge..&date=le..&status=completed,not-done&_include=Immunization:patient` を
  `searchAllPages` で読み、要約(接種の件数・接種者の人数・未接種の件数)、ワクチン別(種類・製品・ロットごとの本数)、接種者の一覧と CSV を出す。
- **予診票と接種記録の結び付き**: 回答の拡張 `questionnaire-response-focus`(`Immunization/<id>`)で持つ。同時接種の予診票は
  接種記録の数だけ拡張を並べる(`questionnaireResponseFocuses`)。使うテンプレートは施設設定 `immunization.screening_template`
  (既定は `IMM_SCREEN_01` の url、版を問わない)。患者の予診票は `QuestionnaireResponse?subject=&questionnaire=<全版>` で読み、
  接種記録ごとの回答と、まだ結び付いていない回答に分ける(`usePatientImmunizationScreenings`)。入口は 2 つ。
  - **先に予診票、後で接種記録**(通常の流れ): 予診票は右ペインの「テンプレート」か Web 問診の取込で先に書く。接種の登録フォームに、
    結び付いていない最近(30 日以内。`SCREENING_CANDIDATE_DAYS`)の予診票を選ぶ欄「予診票」が出て、接種日に書いたものがあれば
    初期値になる。登録の transaction に回答の PUT(読んだ版を ifMatch)を足し、接種済みの行の接種記録を `urn:uuid` で指す
    (`buildImmunizationCreateBundle`)。欄は候補が無くても出す(転記のときは出さない)。未接種の行には結ばない。
  - **編集で結び直す**: 編集フォームにも同じ欄を出す。候補は今の予診票、同じ日に打ったほかの接種(同時接種)の予診票、
    結び付いていない最近の予診票。選び直すと、前の予診票からこの接種記録への拡張だけを外し(同時接種のほかの接種記録への拡張は残す)、
    次の予診票に足す。空にすると外すだけ(`buildImmunizationUpdateBundle` の `ImmunizationScreeningChange`)。未接種・転記の記録では
    欄を出さず、結び付きも変えない。
  - **後から写す**: 接種済みで転記でない接種記録のカードのメニュー「予診票」(`ImmunizationScreeningLink`)。無ければテンプレートを
    選んだ状態でテンプレート登録を開き(`?open=immunization-template:<接種記録 id>@<url>`)、記入中なら続きを、記入済みなら詳細を開く。
    メニューに状態を添える。
- **次回接種予定の超過**: 上流の検索 `next-dose-date`(JP Core の拡張 `JP_Immunization_DueDateOfNextDose` の日付。並べ替えも可)で、
  予定日が今日より前・1 年以内(`OVERDUE_NEXT_DOSE_WINDOW_DAYS`)の接種を患者をまたいで引く(`useOverdueNextDoses`)。同じ種類の次の接種が
  あるかは上流で結合できないので、当たった患者のそれ以降の接種を 50 人ずつ読んで照らし、次の接種がある行を落とす(`overdueNextDoseRows`)。
  照らす側の読み込みは上限で欠けたら使わない(`complete`。欠けたまま照らすと接種済みの患者が超過に出る)。
  ホームのカード「予防接種の予定超過」(件数と上位 5 件)と、予防接種一覧の下の「次回接種予定の超過」の表に出す。
- **データ抽出**: タブ「予防接種」。接種日の期間で `Immunization` を引き(種類は `vaccine-code` で上流に任せ、接種区分・転記は読んだ記録を
  画面側で絞る)、接種記録 1 件 1 行の表と CSV にする。患者の絞り込み・比較・内訳・条件の保存は他のタブと同じ
  (`immunizationRunner`、保存する条件は `types` / `program` / `include_not_done` / `exclude_transcribed`)。
  共通の読み込み `searchExtractRecords` は患者を指す検索パラメータを `subject` / `patient` で受ける。
- **接種スケジュール表**: 行は種類、列は月齢の帯(乳児期は月ごと、以降は年齢。`IMMUNIZATION_AGE_BANDS`)。打った接種を接種時の月齢の帯に
  回数で置き、種類マスタの標準の接種時期(`age_from_months`〜`age_to_months`、両端を含む)の帯を塗る。時期を過ぎて 1 回も接種が無い
  種類は名前を注意色にする。接種記録が 1 件も無い患者にも出す。年・年月だけの転記は月齢を出せないので表に置かず、件数だけ添える。
  ［要確認］標準の接種時期は seed に入れていない(現行の定期接種の対象年齢を資料で確かめてから施設が入れる)。1 種類に時期は 1 つだけで、
  回ごとの時期(1 期・2 期)は表せない。
- **残り**: 回ごとの標準の接種時期。接種済証の公式様式(［要確認］)。

## 6. 第 3 段階(予防接種後の副反応疑い報告) — 実装済み(2026-12-06)

`docs/safety-report-design.md` の骨組みに載せる。様式は医薬品の報告書と別なので、テンプレートと施設設定を足した。

- **原因「予防接種」**: 有害事象(右ペイン)の原因の種別に「予防接種」(`treatment-context` の `type = immunization`)。
  「接種記録追加」で患者の接種記録から選ぶ(`SuspectVaccinePickerModal`。候補は発現日までに打った接種済みの記録、新しい順。4 件まで)。
- **記録の形**: `Observation.partOf` に接種記録(Immunization)を並べ、拡張 `adverse-event-vaccine` に接種記録への参照と
  記録した時点の写し(種類・販売名・製造販売業者・ロット番号・接種回数・接種日時・部位)を 1 件ずつ持つ。`basedOn` は持たない。
  カルテのカードには原因のワクチンの接種日時・製品・ロット・部位が出る。
- **上流の検索**: `part-of=Immunization/<id>`(型つきの参照)と `part-of:missing` はそのまま使える(上流の変更は不要)。
  データ抽出の有害事象タブは治療の種別「予防接種」を `based-on:missing=true` + `part-of:missing=false` で、
  「その他」を `part-of:missing=true` で引く。
- **報告**: 安全性情報報告の一覧に区分「予防接種」。行の「報告」は施設設定 `safety_report.vaccine_template`
  (既定は標準テンプレート `VAC_AEFI_01`「予防接種後副反応疑い報告書」)で開く。一覧は医薬品とワクチンの両方のテンプレートの回答を読み、
  CSV は様式ごとに分けて出す(`safety-reports-*.csv` / `vaccine-reports-*.csv`)。
- **初期値変数** `%adverseEventVaccines`: 原因のワクチンを 1 件ずつ持つ(`type`・`name`・`manufacturer`・`lot`・`doseNumber`・
  `occurredAt`・`date`・`site`)。
- ［要確認］`VAC_AEFI_01` の項目は一般的な内容で組んだもので、国の様式(別紙様式)と突き合わせていない。報告基準
  (ワクチンごとの症状と接種からの期間)、提出先と提出方法も未確認。報告基準の表は持っていない(様式を確かめてから決める)。
- 残り: 接種記録の側から副反応の登録を始める導線(今は右ペインの「有害事象」から)、報告基準に当たるかの判定、ホームのカード・通知。

## 7. 申し送り

1. **注射の実施からの自動記録**: 薬価収載のワクチンを注射オーダーで打ったとき、実施入力から接種記録を起こす導線は作らない
   (二重入力になるのは保険診療で打つ少数の場面だけ)。要望が出たら、医薬品マスタの薬価基準コードの頭 4 桁で判定して登録フォームを開く。
2. **会計**: 自費・公費委託の請求は対象外(`docs/receipt-billing-backlog.md` B-11)。接種区分は記録するが、医事には送らない。
3. **SS-MIX2・実装ガイド・利用者向けマニュアル**: SS-MIX2 は対象外。`../fhir-ig`・`../fhir-client-docs` への反映は実装後、指示があったとき。
4. **在庫**: ワクチンの在庫・ロットの入庫は持たない。ロット番号と有効期限は接種のたびに手で入れる(GS1 バーコードの読み取りは
   注射の実施入力と同じ部品が使えるかを第 2 段階で見る)。
5. **自治体の予防接種事務のデジタル化**: ［要確認］予診票・接種記録の電子化と医療機関からの接続の時期・仕様。接続が要るなら
   `Integrations::ExternalSystems::DEFINITIONS` に送信先を足す形で別に設計する。
6. **コード体系**: `JP_MedicationCode_Immunization_VS` と国の標準のワクチンコードを確かめ、種類マスタの `code` を寄せるか、
   `vaccineCode.coding` に 3 つ目として足すかを決める。
7. **家族の接種歴・抗体価**: 抗体価(HBs 抗体・麻しん・風しん)は検査結果の側。接種歴の表に並べて出すのは患者プロファイルの感染症の
   区画(`docs/features/patient-profile.md`)との整理が要る。

## 8. 検証の計画(第 1 段階)

- 中継: `/fhir/Immunization?patient=` が 200 を返すこと。定期検査の種類「予防接種」の規則が、記録なし → 接種の登録 → 期限内に変わること。
- 登録: テスト太郎にインフルエンザ(製品あり・ロット・左上腕・皮下)と新型コロナの同時接種を登録し、2 件が同じ transaction で書かれること。
  カードに 2 枚出て、「編集」で 1 件ずつ開き直せること。版違いの更新が 412 になること。
- 転記: 小児の患者に MR 1 期・2 期を日付だけで登録し、表の 1 回目・2 回目に入ること。3 回目を登録しようとすると回数の初期値が 3 になること。
- 未接種: 理由つきで登録し、表の回数に数えられず、定期検査の最終実施日にもならないこと。
- 誤登録: カードの「削除」で理由を入れて消え、表とカードから無くなり、削除の来歴(理由・操作者)が付くこと。
- マスタ: 種類の追加・無効化、HOT からの製品の追加(コミナティのように販売名に「ワクチン」を含まない製品が候補に出ること)。
- `tsc -b`、lint、import 循環、backend rspec(マスタ・`hot_codes` の絞り込み・中継)。ダークで画面を見る。

### 8.1 検証の結果(2026-12-06、開発環境・テスト太郎)

上の項目を画面で確認した。同時接種 2 件の登録とカード、編集(別の操作で版を進めたあとの更新は競合の表示、開き直して更新)、
転記 2 件(回数の初期値が 1 → 2)、未接種(理由つき。表の回数に入らない)、有効期限が接種日より前の入力エラー、接種歴の表、
削除と来歴、定期検査の規則(種類マスタからの選択、最終 2026-12-06 → 期限内)、製品の検索と追加。
転記の患者は小児ではなくテスト太郎で代用した。カルテ印刷は型を通しただけで紙面は見ていない。
