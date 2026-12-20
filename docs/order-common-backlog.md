# オーダー共通の未対応課題

2026-09-01 に注射オーダーの不足機能を洗い出す過程で見つかった、**オーダー種別をまたぐ**
課題の記録。個々の種別に閉じた未実装は各 `*-order-design.md` の「未実装・今後」にある。

---

## 1. オーダー日と実施日の持ち方が種別ごとにばらばら — **対応済み(2026-09-01)**

> 決定: `authoredOn` = オーダー登録日時(システム時刻、編集で不変、フォーム入力欄なし)、
> `occurrenceDateTime` = オーダー開始日(全種別必須、未定可は手術のみ)。処方は「投与開始日」欄を新設、
> 他科依頼は希望日必須、細菌検査は検査日必須。カルテの本流は `occurrence` 軸でページング、処方一覧だけ
> 交付日(`authoredon`)で引く。既存データは上流 migration `20260901000001` で補完。
> 現行のルールは `features/orders-common.md`「オーダーの日付(登録日時と開始日)」と `fhir/shared.ts` 冒頭。以下は検討の記録。

### 1.1 現状

`ServiceRequest.authoredOn` と `occurrence` の入れ方が 3 通りある。

**グループ A: `authoredOn` = 実施日(オーダー日を残していない)**

| 種別 | フォームのラベル | `occurrence` |
|---|---|---|
| 処方 | 処方日 | 無し |
| 注射 | 注射日 | 無し |
| 検体検査 | 検査日 | `authoredOn` と同じ日を複製 |
| 放射線・生理・内視鏡・処置 | 実施日時 | 同じ日 + 時刻 |
| 細菌検査・病理 | 依頼日 | 無し |

初期に作った種別群で、「オーダーした日 = 実施する日」を前提にしている。フォームで入れた
日付がそのまま `authoredOn` になるので、未来日を入れれば `authoredOn` が未来になる。
放射線は `radOrderHelpers.ts:562` に「撮影日時。オーダー日と同じ日を入れる」と意図的な兼用と
書いてある。

**グループ B: `authoredOn` = 依頼日、`occurrence` = 予定日 / 開始日**

| 種別 | `authoredOn` | `occurrence` |
|---|---|---|
| 手術 | 申込日 | 予定日時(未定なら無し →「日付未定」) |
| 輸血 | 依頼日 | 投与予定日時 |
| リハビリ・栄養指導 | 依頼日 | 開始日 |
| 看護指示・食事 | 登録日(`today()`) | 開始日 |

後から作った種別群。方針転換の理由は `surgeryOrderHelpers.ts:581` に「既存 4 種と違い、申込から
実施まで日が空くのが普通なので実施日を `authoredOn` に入れない」と書いてある。カードの日は
`orderCardDay` が `occurrence` を優先するので、このグループは自然に予定日に出る。

**グループ C: 他科依頼** — 日付軸を持たず status で絞る(`docs/consult-order-design.md` §4)。

### 1.2 何が困るか

- **注射**: `authoredOn` を施行日に転用しているので「いつ指示したか」が残らない。連日オーダーの
  束ね表示(`docs/injection-order-design.md` §8 E)で「オーダーした日に本体を置く」ができない。
- **処方**: **投与開始日を持つ場所が無い**。入院の処方区分は 定期 / 継続 / 臨時 / 退院 / 緊急
  (`prescriptionHelpers.ts:64`)で、このうち定期・継続・退院は処方日と投与開始日が一致しないのが
  普通(定期処方は病棟の定期処方日にまとめて入力し、投与は次サイクルの初日から)。医師は
  「処方日 = 入力日(いつから飲むかが消える)」か「処方日 = 開始日(いつ指示したかが消え、処方箋の
  交付日が未来になる)」の二択を迫られる。派生して:
  - **投与終了日(開始日 + 投与日数 − 1)が出せない** → 処方切れを検知できない。次の定期処方を
    いつ出すかは現行処方が何日で切れるかを見て決めるので、定期処方運用の中核が欠けている。
  - `RxWorklistPage` は `authoredon` の 1 日で引くので、開始日前日に調剤・カート充填する運用に
    乗らない(実質「入力日に調剤する」前提)。
  - 持参薬・退院処方との期間の重複チェックができない。
- **検査系(放射線・生理・内視鏡・処置・検体検査)**: `occurrence` があるのでカードの位置は正しいが、
  `authoredOn` に実施日を入れているため「いつ依頼したか」が失われている。予約枠を先に取る内視鏡・
  生理では実施日が未来になり、依頼日も未来として記録される。

### 1.3 直し方

処方・注射をグループ B に寄せる。**作業内容がほぼ同じなのでまとめて 1 タスクにする。**

処方(1 本の SR が期間全体を持つ形は変えない):

```
ServiceRequest
  authoredOn         = 処方日(交付日・入力日)      ← 本来の意味に戻す
  occurrenceDateTime = 投与開始日                  ← 新設。フォームに項目を足す(既定は処方日)
MedicationRequest
  dispenseRequest.expectedSupplyDuration = 投与日数(現状のまま)
```

投与終了日は「開始日 + 日数 − 1」で計算する(内服のみ。頓服は期間を持たない)。

注射(1 日 1 SR の展開は変えない):

```
ServiceRequest
  authoredOn         = オーダー日
  occurrenceDateTime = 注射日(施行日)              ← いまの authoredOn の値
```

- **カードの見た目は変わらない**。`orderCardDay` が `occurrence` を優先するため。
- 上流は `occurrenceDateTime` しか索引しないので `occurrencePeriod` は使わない。
- 既存データの移行は `occurrence` に `authoredOn` を複製するだけ。
- 影響範囲(注射): `useInjectionWorklist` / `useInjectionSeriesLater`(`authoredon=gt`)、
  `injectionHelpers.ts` の `sr.authoredOn.slice(0, 10)`(約 10 か所)、帳票 `injection_meta.rb`。
- 影響範囲(処方): `RxWorklistPage` の日付軸、`rxDispenseHelpers`、処方箋帳票の処方日、DO、
  フォームへの投与開始日の追加。
- **検査系は後回しでよい**。`occurrence` が既にあるのでカードの位置は正しく、直すのは
  `authoredOn` を入力日に戻すことだけ(失っているのは依頼日のみ)。放射線・検体検査ぶんは
  `docs/server-improvement-backlog.md` F-3 に先に挙がっている(重複記載の廃止)。

---

## 2. 代行入力(入力者)が記録されていない — **記録・編集時の記録・承認まで対応済み(2026-09-02)**

> 決定: **Provenance に一本化**し、ローカル拡張(§2.3 の第 1 段階)は採らなかった — 上流が
> Provenance に対応済みで、履歴も承認も同じ器に載るため二重管理を避けた。登録(2026-09-01)と
> 編集(2026-09-02)のたびに Provenance を 1 件書き(`activity` = CREATE / UPDATE)、入力者 = 指示医師でも
> 常に残す。承認(§2.5)は同じ Provenance に `verifier` と `signature` を足す PUT で、承認待ち一覧は
> `signature-type:missing=true` で引いていた(2026-09-11 に通知 Task へ移行、§2.5)。実装は
> `fhir/provenanceHelpers.ts` / `fhir/orderApprovalTaskHelpers.ts` / `components/OrderDetailRows.tsx` /
> `pages/NotificationPage.tsx`、ルールは `features/orders-common.md`「代行入力の記録と承認」。
> **残り**: 部門一覧・タイムラインの未承認バッジ(必要になったら)、上流 AuditEvent のエンドユーザー記録(別課題)。

### 2.1 現状

代行入力の仕組み自体はある(`components/OrderContextPicker.tsx`、`orderContext.ts:4`)。

- 医師・歯科医師のログイン … 依頼科だけを選ぶ。依頼医師は本人
- それ以外のログイン … 代行入力。依頼科を開いてその科の**指示医師**を選ぶ

しかし保存されるのは共通の `applyOrderContext()`(`fhir/prescriptionHelpers.ts:212`)が書く
3 つだけ。

```
resource.requester           = Practitioner/{選んだ指示医師}
extension[order-department]  = 依頼科
extension[order-ward]        = 在院病棟
```

**ログイン中のユーザー(実際に入力した人)はどのリソースにも入らなかった。** 代行入力で登録した
オーダーと、指示医師本人が入力したオーダーが、保存されたデータ上まったく区別が付かなかった
(2026-09-01 に Provenance で解消。以下は当時の状況)。
全種別(処方・注射・検体検査・細菌・病理・放射線・生理・内視鏡・処置・手術・輸血・リハビリ・
栄養指導・食事・看護指示・他科依頼)が同じ `applyOrderContext` を通るので、種別による差もない。

**上流の監査ログからも追えない**。`AuditEvent.agent.who` に入るのは OAuth クライアント
(`fhir-server/app/controllers/concerns/fhir_auditing.rb:47` の `client_name` / `client_id`)で、
エンドユーザーではない。fhir-client は 1 つのクライアントとしてアクセスするため、監査を見ても
「fhir-client が書いた」までしか分からない。**この点は Provenance を足した後も未解決**で、
解消するにはトークンかヘッダで操作者を上流に伝える必要がある(認証回りの変更になるので別課題)。

**実施系とは非対称になっている**。実施記録の `Procedure.performer`(実施者)や検体到着の
`lab-arrival-recorder` 拡張はログインユーザーを残している。「実際に手を動かした人」は残すのに、
オーダーだけが残していない。

### 2.2 なぜ問題か

厚労省「医療情報システムの安全管理に関するガイドライン」の**真正性**の要件として、代行入力は
(1) 誰が代行入力したか (2) 誰の指示によるか (3) 指示した医師が後から確認・承認した記録
の 3 点を残すことが求められる。現状は (2) だけで、(1) と (3) が無い。

### 2.3 検討したが採らなかった案: ローカル拡張

当初は `applyOrderContext` 1 か所に `extension[order-enterer]` を足す第 1 段階を想定していた
(上流が Provenance を持っていなかったため)。上流が対応した時点で不要になったので**採用していない**。
拡張だと編集ごとの履歴と署名(承認)が表現できず、Provenance と併用すると二重管理になる。

なお `MedicationRequest.recorder` は定義そのものが「口頭指示・電話指示などで、他人に代わって
オーダーを入力した人」で代行入力者に一致するが、`ServiceRequest` には無い。処方・注射だけ標準要素・
他の 14 種別は Provenance、と持ち方が割れると読み出しが面倒なので、**全種別で Provenance に統一**した。

### 2.4 Provenance の形(実装済み)

#### 紐付けは `Provenance.target` — Provenance 側からの一方向参照

```
Provenance
  target[]  = [ ServiceRequest/123, MedicationRequest/456, ... ]   ← 1..*
  recorded  = 2026-09-01T10:30:00+09:00   (instant、必須)
  agent[0]  type = author,  who = Practitioner/{指示医師}
  agent[1]  type = enterer, who = Practitioner/{代行入力者}
                            onBehalfOf = Practitioner/{指示医師}
```

- `agent.type` は `http://terminology.hl7.org/CodeSystem/provenance-participant-type`
  (`author` / `enterer` / `verifier` / `attester` / `legal` …)。代行入力者は `enterer`。
- **`ServiceRequest` 側に Provenance を指す要素は無い**。逆参照は張れないので、「このオーダーの
  入力者は誰か」を知るには必ず Provenance 側を引く。
- `target` が `1..*` なので、**1 オーダー(SR 1 + MedicationRequest N)に Provenance 1 件**で
  全部を指せる。増えるリソースは 1 件で済む。
- 書き込みは既存の transaction Bundle にエントリを 1 つ足すだけ。新規登録では SR にまだ id が
  無いので `fullUrl: urn:uuid:xxx` を `target.reference` に書けばサーバーが解決する。
- 読み出しは `ServiceRequest?_id=123&_revinclude=Provenance:target`(既存の読み出しに乗る)か
  `Provenance?target=ServiceRequest/123`。

#### 障壁

1. ~~**上流が Provenance を持っていない(最大)**~~ → **2026-09-01 に上流へ実装済み**。
   `target` / `patient` / `agent` / `recorded` / `agent-type` / `signature-type` の検索、
   `_revinclude=Provenance:target`、`_has:Provenance:target:agent-type=verifier`、署名(`signature[]`)の
   検証まで揃っている。fhir-client backend のプロキシ許可リストにも追加済み。
   詳細は fhir-server の docs/api-examples.md「Provenance の例(代行入力・承認)」。
2. **1 活動 = 1 件なので件数が増える**。Provenance は create / update という活動の記録で、
   編集のたびに 1 件増えるのが本来の姿(`target` もバージョン付き参照
   `ServiceRequest/123/_history/2` にするのが正しい)。注射の連日オーダーは 1 回の登録なら
   `target` 複数で 1 件に束ねられるが、「この日以降すべて」の一括更新でまた 1 件。
   `_revinclude` すると編集回数ぶん返るので、最新 1 件を取るにはクライアント側で `recorded` を
   見て target ごとに畳む処理が要る。
3. **読み出しコストが全オーダー種別に乗る**。タイムラインは既に SR + MedicationRequest + Task +
   Procedure と `_revinclude` を重ねている。入力者は詳細モーダルを開いたときだけ見えればよい
   情報なので、**一覧では引かない**設計にする。
4. **削除時に取り残される**。オーダーを削除しても Provenance が残る(Task と同じ問題。
   `docs/injection-order-design.md` §8 E に既出)。
5. **患者コンパートメントに入らない**(`target` が 0..* なので上流の判定対象外)。システムスコープで
   読む前提で、fhir-client は Backend Services トークンなので実害は無い。
6. **バージョン付き参照は引けない**(上流は参照を文字列一致で照合する)。POST は通るが警告が返る。

#### 実装で決めたこと

- **書く場所**: `useCreatePrescription`(`api/queries.ts`)。名前は処方由来だが 16 種別すべての登録が
  ここを通る。`fhir/*.ts` は React 非依存でログインユーザーを見られず、`postBundle` はマスタ・予約枠まで
  通るので広すぎる。組み立ては `fhir/provenanceHelpers.ts` の `buildOrderProvenanceEntry`(純関数)。
- **target**: ヘッダの `fullUrl`(新規は `urn:uuid:` で transaction 内に解決される)＋ 同じ Bundle の
  `MedicationRequest`。検体検査などの明細 ServiceRequest は 1 オーダーで 20 件以上になりうるので入れない。
- **agent**: `author` = オーダーに実際に入る `requester`(OrderContext を読み直すと保存値と食い違いうる)、
  `enterer` = ログイン中の医療従事者、`onBehalfOf` = 同じ requester。`who.display` に氏名を焼き付ける
  (この codebase は表示時に Practitioner を引き直さない)。
- **読む場所**: 詳細を開いたときだけ `useOrderProvenance`(`Provenance?target=`)で 1 本引く。
  カルテ本流(1 ページ 20 件)と先読み(100 件 × 2 本)には足していない。
- Practitioner に紐付かないアカウント(管理者)では入力者を名乗れないので付けない。
- `Provenance.signature` と `agent.type = verifier` は §2.5 の承認にそのまま使える。

### 2.5 承認フロー — **対応済み(2026-09-02)**

真正性の 3 点目「指示した医師が後から確認・承認した記録」。§2.4 の Provenance にそのまま載せた。

#### 承認状態の持ち方 — Provenance 単体で閉じる(Task・ローカル拡張は持たない)

- 承認 = その活動の Provenance に `agent(type = verifier)` と `signature[]`(ASTM E1762
  `1.2.840.10065.1.12.1.5` Verification Signature、`when` / `who`。`data` は持たない)を足して PUT。
- 未承認 = 「`enterer ≠ author` かつ署名無し」の Provenance が存在すること。
- 承認待ち一覧 = `Provenance?agent=Practitioner/{医師}&signature-type:missing=true&_include=Provenance:target&_include:iterate=ServiceRequest:subject`
  の 1 本。上流は `:missing` と `_include:iterate` に対応済みで、開発サーバーで動作確認した。
  医師本人の活動(承認不要)は検索で除けないのでクライアント側で落とす。
- **承認は活動ごと**。編集時にも Provenance を書くようにした(§2.4 の「書く場所」に 11 本の更新フックを
  追加)ので、「承認済みのオーダーを代行者が編集 → 編集ぶんが新たに承認待ち」が別の状態管理無しで
  表現できる。これが Provenance 一本化の一番の利点。
- Task 案(`code = order-approval`、`owner` = 医師)は、タイムラインと部門一覧が既に
  `_revinclude=Task:focus` を引いているので一覧に「未承認」バッジを出すのが無料、という利点があったが、
  Provenance と二重管理になり編集後の再承認も別途組む必要が出るので採らなかった。バッジが必要になった
  時点で、一覧に `_revinclude=Provenance:target` を足すか Task を足すかを決める。
- **2026-09-11 に Task を併用に変えた**(統合通知)。緊急異常値の通知が先に Task で実装され、読影の重要所見や
  文書作成の督促も控えていたので、「宛先を決めて相手に何かしてもらう」お知らせを 1 つの器にまとめた
  (`features/notifications.md`「通知(Task)」)。真正性の正本は引き続き Provenance で、`order-approval` の Task は
  **宛先(`owner`)と未対応・対応済み(`status`)だけ**を持つ。編集後の再承認は、編集のたびに新しい
  Provenance と Task が 1 組できるので二重管理にならない。承認は署名の PUT と Task を completed に
  する PUT を 1 transaction で送る(`api/notificationActions.ts`)。Task が無い承認待ち(導入前のぶん)でも
  承認は通す。

#### 決めたこと

- **承認できる人は `author`(= `requester`)本人のみ**。ガイドラインの趣旨が「指示した医師が確認」。
  代理承認(不在時に同科の医師)は運用要件が出てから。
  → 2026-10-06 に研修医のカウンターサインを足した(`docs/countersign-design.md`)。研修医が自分を
  指示医師として入れた活動は本人ではなく指導医グループの指導医が承認し、通知は指導医ごとに 1 件。
  代行入力の承認はこれまでどおり author 本人だけ。
- **承認前でもオーダーは部門へ流す**。`ServiceRequest.status = draft` は部門一覧から消えるので使えず、
  緊急オーダーが承認待ちで止まると危ない。部門側に未承認の印は出していない(上記バッジの判断と同じ)。
- **画面**は詳細モーダルの「承認」行(未承認なら指示医師本人に「承認」ボタン。登録・編集の承認待ちが
  並んでいればまとめて承認)と、診療業務メニューの「通知」の種別「オーダー承認」(自分あての承認待ちを
  活動単位で並べ、「カルテ」で詳細モーダルを開いた状態のカルテへ。一覧からの直接承認・一括承認も可。
  件数はヘッダーのベル)。一括承認は真正性の趣旨からは避けたいが、運用上ほぼ確実に要望が出るので用意した。
  2026-09-11 まで専用画面(`/order-approvals`)だったが、統合通知に置き換えた。
- 署名は「誰がいつ承認操作をしたか」の電子記録に留め、暗号署名ではないことを readme に明記。

#### 残っている課題

- 部門一覧・タイムラインの未承認バッジ(上記)。出すことにした場合は、`order-approval` の Task の
  `basedOn` にヘッダを入れてあるので `_revinclude=Task:based-on` で引ける
  (`_revinclude=Task:focus` は上流の許可リストが ServiceRequest だけなので、焦点が Provenance の
  この Task は引けない)。
- 中止・削除の活動は Provenance に書いていない(削除は target が消えて孤児になる。§2.4 障壁 4)。
  **中止・完了・休止・再開は器だけ作ってある**(`buildActivityProvenanceEntry`。活動は v3-DataOperation の
  CANCEL / REACTIVATE / COMPLETE / SUSPEND / RESUME、target は対象のオーダー)。いま呼んでいるのは化学療法だけなので
  (`docs/chemo-regimen-design.md` §8.14)、他種別の中止・実施取消からも同じ器を呼べば揃う。
- 上流 `AuditEvent` のエンドユーザー記録(認証回りの変更。`docs/server-improvement-backlog.md`)。

---

## 3. 薬剤オーダーの安全性チェックが種別ごとに無い(未対応)

2026-09-06 にレジメンオーダーの不足機能を洗い出す過程で確認した。処方・注射・レジメンのどのフォームにも、
医薬品を選んだときの警告が一切無い。個別の設計書(注射 §8 A、化学療法 §7.6 A-4)に同じ項目が並ぶので、
**器は 1 つ**にする。

> **相互作用・用量上限・腎機能・年齢・体重は 2026-10-03 に施設マスタで対応**(`docs/drug-check-master-design.md`)。
>
> **2026-09-11 に対応済み(相互作用・用量上限・腎機能・年齢を除く)。** 処方・注射のフォームの薬剤行に
> アレルギー照合・重複投与・規制区分の印を出すようにした。器は `fhir/medicationSafetyHelpers.ts`
> (FHIR にも React にも依存しない純関数)と `components/MedicineWarnings.tsx`
> (`useMedicationWarnings` フックと表示部品)の 2 つで、処方・注射・医薬品検索モーダルが同じものを使う。
> **登録は止めない**(判断は医師のもの。妊娠の注意と同じ扱い)。
>
> - アレルギー … 銘柄・成分・系統の一致と、同系統・交差の推定(`docs/allergy-class-design.md`)。
> - 重複投与 … 同一成分をフォーム内の別の行と、投与中の他の処方(`useActiveMedications`)から探す。
>   成分キーは YJ コードの上 7 桁(薬効分類 + 成分)。投与中かどうかは投与終了日(`rpEndDate`)で見て、
>   中止した処方と編集中のオーダー自身は数えない。
> - 印 … 麻薬 / 毒薬 / 覚醒剤原料 / 向精神薬(`master_medicines.narcotic_category`)、
>   生物由来製品、造影剤。医薬品 API が返していた値を `Medicine` 型に出して使う。
>
> **残っている限界**: 成分キーが薬効分類を含むので、成分マスタ(`docs/drug-check-master-design.md` §1.1)に無い薬
> (外用薬・新しい成分)は、同じ成分でも効能が違うと重複と出ない。アレルギー照合(J-FAGY の YCM / GCM)も同じ。
> YJ コードを持たない薬剤(HOT コードマスタに無いもの)は黙って通る。

- **アレルギー照合** — **照合そのものは実装済み(2026-09-06)。残るのは処方・注射の画面への適用。**
  `fhir/allergyHelpers.ts` の `matchMedicationAllergies(yjCode, allergies)` が薬剤 1 件に当たるアレルギーを返す
  (銘柄 YCM と成分 GCM の両方を見る。否定 refuted は外す)。いまは化学療法の適用画面だけが使っている
  (`docs/chemo-regimen-design.md` §8.10)。処方・注射のフォームでも同じ関数を薬剤の行に当てれば済む。
  医薬品検索モーダル(`MedicineSearchModal`)か、薬剤行を描く共通部品に置けば 3 か所で同時に効く。
  **YJ コードを持たない薬剤(HOT コードマスタに無いもの)は照合できず黙って通る**ので、薬剤マスタの
  取り込み範囲が穴になることを併せて見ておく。
- 同じ場所に載せるもの: 麻薬・向精神薬・生物由来製剤の印(`master_medicines.narcotic_category` /
  `biological_product_flag`。注射 §8 A)、造影剤(`contrast_medium_category`)。
- 看護ワークシートへの注射予定の表示(注射 §8 D、化学療法 §7.6 E-4)も種別をまたぐが、これは
  看護指示側の設計(`docs/nursing-order-design.md`)で扱う。

### 3.1 投与量の単位が混在するようになった(2026-09-07 に対応済み)

化学療法レジメンのオーダーは投与量を力価(mg)や容量(mL)で持ち(`docs/chemo-regimen-design.md` §8.5)、
手入力の注射・処方は製剤数(薬価算定単位)で持つ。「投与量 = 製剤数」を前提に mL の係数を掛けていた
経過表の水分出納と注射フォームの総投与量が力価のオーダーで桁違いになっていたので、
`fhir/doseConversionHelpers.ts` の `toMilliliters` に寄せて単位を見るようにした(同 §8.13 N-3 / N-4)。
**投与量を数量として扱う処理を新しく書くときは `doseQuantity.unit` を必ず見る**(払出は `toPackQuantity`、mL は `toMilliliters`)。
外用薬は包装単位(枚・本)でも入る(`docs/features/medication.md`「包装単位での用量」)。換算マスタの行は種類 `kind` で
力価・容量・包装単位を見分け、払出は包装単位のまま、レセコン連携だけが薬価算定単位に直す。
残り: 院外処方箋 QR の単位変換レコード(211)、包装情報つきの HOT(HOT13)からの包装単位の自動生成、一般名処方での包装単位、
薬歴で同じ薬を違う単位で出した処方の合算(単位を見ずに足している)。

---

## 4. 処方オーダーの不足機能(2026-09-11 に洗い出し)

処方オーダーの不足機能を調べた結果。**§4.1 は対応済み**、§4.2 以降は未対応。
薬剤の安全性チェック(§3)と定期処方の日付(§1.2)は既出なのでここでは繰り返さない。

### 4.1 頓用の分岐が発火していなかった(2026-09-11 に対応済み)

> フォーム・調剤登録・カードの表示が `basic_usage_category === "頓服"` で分岐していたが、
> 用法マスタの実値は **内服 / 外用 / 注射 / 注入 の 4 種だけで「頓服」が無い**(開発 DB で確認)。
> 頓用の内服(用法コード 3 桁目 `5`。マスタに 585 件)を選ぶと、投与回数の欄が出ずに投与日数が
> 必須になり、`asNeededBoolean` も `timing.repeat.count` も付かず、調剤数量も 1 日量 × 日数で
> 計算されていた。判定を `medicationScheduleHelpers.isAsNeededUsage`(3 桁目)に統一し、
> 「頓用でない内服だけが日数を持つ」を `prescriptionHelpers.hasDoseDays` に切り出して、
> フォーム・調剤モーダル・カード・詳細パネルの 6 か所が同じ関数を通るようにした。
> **外用の頓用も回数入力・1 回量 × 回数の調剤数量に変わる**(従来は全量)。
>
> 併せて直したもの: `MedicationDispense` を `/fhir` プロキシの `ALLOWED_RESOURCE_TYPES` に追加
> (登録は transaction で通るが単独の検索が 404 だった)、入院の処方 `ServiceRequest` に
> `encounter` を焼く(与薬の実施記録が `order.encounter` を写すのに常に undefined だった)、
> 処方の `category` を添字ではなく system で読む(`shared.categoryCoding`)。

### 4.2 処方箋に出せない項目(入力欄が無い)

`docs/prescription-report-design.md` §2 の「枠はあるが常に空欄」がそのまま残っている。

- ~~後発品の**変更不可・患者希望**~~ — **対応済み(2026-10-12)**。`substitution.allowedCodeableConcept`(JP Core の
  変更可否コード 1)+ `reason`(医療上必要 / 患者希望)。処方箋の列に「レ」、調剤登録で銘柄変更を止める。
- **リフィル・分割調剤**(`dispenseRequest.numberOfRepeatsAllowed` / `validityPeriod`)。
- ~~**一包化・粉砕**などの調剤指示~~ — **対応済み(2026-10-12)**。RP 単位で選び、明細の `dispenseRequest` に
  JP Core の `instructionForDispense` 拡張(JAMI 調剤方法コード)。処方箋は用法の次の行に刷る。
- **時刻指定用法(`Z`)の時刻入力**。入れると経過表の与薬予定が展開できるようになる
  (`docs/prescription-order-design.md` §5 と対)。
- **`priority`**(緊急・至急)。処方と注射だけ `shared.ts` の `PRIORITY_OPTIONS` を使っていない。
- **外用の全量**。「用量 = 1 日量」の暗黙の運用なので、本数・g 数の総量を持つ場所が無い。

### 4.3 調剤結果を読み戻す画面が無い

`MedicationDispense` は登録するだけで、**表示・訂正・削除の画面が無い**(注射の払出も同じ。
`docs/injection-order-design.md` §8 D)。プロキシは §4.1 で通したので、あとは処方詳細
(`RxOrderViewModal` / `PrescriptionDetailPanel`)に調剤内容(代替調剤・数量・調剤者)を出す。

### 4.4 RP 単位の頻用薬・約束処方マスタが無い

検体検査のセット(`master_lab_panel_items`)、放射線の頻用コード、細菌・病理の `frequent` に
相当する器が医薬品だけ無い。オーダーセット(`order_sets`)は**処方オーダー 1 件まるごと**の
粒度なので、「RP 1 つぶんの定型(薬剤 + 用法 + 用量 + 日数)をフォームから呼ぶ」には使えない。

> 薬剤の組み合わせと量の定型は **約束処方で対応(2026-11-18)**。マスタメンテの「約束処方」に登録した組み合わせを
> 処方の医薬品検索から名前で選べる(`docs/features/medication.md`)。用法・日数は持たない。
>
> 薬剤の選択については **院内フォーミュラリで対応(2026-09-29)**。薬効群ごとの推奨順位を施設マスタで
> 持ち、処方・注射・レジメン・持参薬の代替薬の医薬品検索でフォーミュラリから選べ、載っている薬には順位の印が出る
> (`docs/formulary-design.md`)。用法・用量・日数まで含む RP 単位の定型はまだ無い。

### 4.5 持参薬(MedicationStatement) — **入院の持参薬は対応済み(2026-09-26)**

> 登録・薬剤部の鑑別(鑑別一覧・通知)・医師の継続/休止/中止・継続分の院内処方化(処方区分
> 「持参」。調剤・処方箋・請求の対象外)・退院での終了・重複チェックへの参加まで。
> 設計は `docs/brought-medication-design.md`。上流は MedicationStatement に対応済みだった
> (JP_MedicationStatement)ので、プロキシの許可リストに足しただけ。
> **残り**: 外来の他院処方・お薬手帳の服用薬、持参薬の返却・廃棄の記録、退院処方で休止中の
> 持参薬を再開する導線(設計書 §8)。代替薬の選択はフォーミュラリから選べるようにした(2026-09-29、
> `docs/formulary-design.md`)。院内採用の印は薬剤付加情報に持つ(`docs/lot-number-design.md` §1.4)が、持参薬の代替薬の選択には使っていない。

### 4.6 そのほか

- **病棟の与薬ワークリスト**と**頓用・臨時の与薬入力**(`docs/prescription-order-design.md` §5)。
- **薬袋ラベル・薬剤情報提供書**。注射ラベル(`injection_label.tlf`)と同じ器で作れる。
- カルテのカードから**中止**と**処方箋 PDF**ができない(どちらも処方一覧だけ)。カードに
  進捗バッジも出ない(`KarteTimeline.tsx` の status 表示に `prescription` が無い)。
- 医薬品・用法マスタの**参照画面**が無い(取込だけ。`/master-import`)。

---

## 5. オーダー削除で Task と実施記録が孤児になる — **対応済み(2026-10-15)**

> 削除の transaction を共通の `postOrderDeleteBundle`(`api/queries/orderDelete.ts`)に通すようにした。
> オーダーを指す Task(進捗・通知)と MedicationDispense は同じ transaction で消し、実施記録・結果の付いた
> オーダーは削除を止める(実施の取消・結果の削除が先)。画面の説明は `docs/features/orders-common.md`
> 「オーダーの削除」。
>
> **残り**: 削除で `Provenance` の target が消える件(§2 残っている課題)。食事の入退院同期
> (`fhir/mealEncounterSync.ts`)が消すオーダーはこの経路を通らない。
