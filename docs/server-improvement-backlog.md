# fhir-server 改善バックログ（将来課題）

fhir-client のワークアラウンド調査で見つかった「fhir-server 側を直した方が効率がよい」
項目のうち、**未実装のもの**の記録。

- 調査履歴: 2026-08-01（初回、6 項目）、2026-08-23（frontend/backend 全面再調査で拡充）、
  2026-08-30（他科依頼の実装で C-6 を追加）、2026-09-01（オーダー横断の課題整理で C-7 を追加し、同日実装）、
  2026-09-09（パフォーマンス観点の再調査で 6 項目を追加し、C-6・C-8 と合わせて同日サーバー側を実装。
  クライアント側の追随 F-4〜F-9 も同日実装）、2026-09-15（リファクタリング観点の再調査。上流が対応済みなのに
  クライアントが使っていない検索と C-9 を `refactoring-plan.md` にまとめた）、2026-09-27（第 2 回の再調査。
  `Encounter.appointment` を同日実装し、C-10〜C-16 を追加）、2026-10-04（第 3 回。記録の `department` 検索と
  transaction PATCH の `ifMatch`、QuestionnaireResponse の `author-name` を同日実装し、C-17〜C-19 を追加）、
  2026-10-06（特定生物由来製剤のロット番号の実装で、MedicationAdministration の `lot-number` 検索を同日実装。
  薬剤と輸血の両方のロット拡張を索引し、既存データを backfill する migration
  `20261006000001_add_lot_number_to_medication_administrations.rb` 付き。`docs/lot-number-design.md`）。
  2026-10-06（データ抽出の実装で、Observation の `value-quantity`(数値の比較、検索型 `:quantity`)を同日実装。
  既存の測定値を backfill する migration `20261007000001_add_value_quantity_to_observations.rb` 付き。
  同時に C-23〜C-25 を追加。`docs/data-extract-design.md`）。
  2026-10-08（データ抽出の有害事象の実装で、Observation の `date` を `effectivePeriod.start` でも索引するよう同日実装。
  期間で持つ有害事象(発現日〜回復日)を発現日で検索できるようにした。既存の記録を backfill する migration
  `20261008000001_backfill_observation_effective_period_start.rb` 付き）。
  2026-11-07（留置物管理の実装で C-28〜C-30 を追加。`docs/line-drain-design.md`）。
  2026-11-29（上流が token の `:below` を実装し、ICD10 と感染症の検査結果の検索を寄せた）。
- 実装済みの項目（日付のみ dateTime の受理、qualification[].identifier の索引化、
  Questionnaire canonical の一意制約、canonical `_include`、チェーン検索・`_sort`×`_include` の
  回帰 spec、プロブレム単位の絞り込み検索と `Observation.derived-from`、
  ServiceRequest の `based-on` 検索と `_revinclude`〔2026-08-09〕、オーダー日付の統一に伴う
  `occurrenceDateTime` の backfill migration `20260901000001`〔2026-09-01、client 側は
  `features/orders-common.md`「オーダーの日付」〕）については両リポジトリのコミット履歴を参照。
- **2026-08-23 に優先度 A（5 件）・B（operation 系）・C-1（日付／期間検索）・C-2
  （`_sort` と `AllergyIntolerance.onset`）をサーバー・クライアント両側とも実装済み**
  （下記の「対応済み」節を参照）。**C-7（Provenance）も 2026-09-01 に実装済み**。残るは C-3・C-4 と長期のみ（C-5・C-9 は上流実装済み）。

各項目は「現状のワークアラウンド → 望ましいサーバー機能 → 影響範囲」の形式。
**残っているのは優先度 C の C-3・C-4 と長期のみ**（優先度 A・B と C-1・C-2 は
2026-08-23 に、C-7 は 2026-09-01 に、C-6・C-8 と 2026-09-09 追加分は同日に対応済み）。

---

## 2026-09-09 に対応済み（サーバー側・クライアント側とも）

fhir-client のパフォーマンス監査で「上流を直した方が効率がよい」と判定した項目。サーバー側の
実装と回帰 spec は完了。migration 3 本（`service_requests.order_end` / `procedures.performed_end`、
どちらも既存データの backfill 付き。`requisition` token の再索引）は entrypoint の `db:prepare` で
起動時に自動適用される。
デプロイ時の手動操作は無い。**上流を fhir-client より先にデプロイすること**（クライアントが
新パラメータを使い始めた時点で上流が旧版だと、lenient 既定では黙って全件が返る）。

1. **`_count` の上限を 100 → 500 に**（`Fhir::Search::MAX_COUNT`）。クライアントの逐次
   `_offset` ループ 13 箇所の主因。なおクライアントは `_count=500` を 3 箇所で指定しており
   （`fetchByPatientChunks`・患者番号の走査）、これまでは黙って 100 に切られていた
   （検査結果を患者 5 人分まとめて取る `fetchByPatientChunks` は 100 件超が無言で欠落していた）。
2. **`ServiceRequest?performer=`**（C-6、R4 標準）。0..* 参照を jsonb 包含で引く。型を省いた id は
   `Organization`。`_include=ServiceRequest:performer` も可（Organization / Practitioner / PractitionerRole）。
3. **`ServiceRequest?requisition=`**（C-8、R4 標準）。Identifier を `system|value` の token として索引。
   `requisition:missing=true` も効く。resource_tokens は書き込み時にしか埋まらないので、既存データは
   migration `20260909000003` が再索引する（Organization の type と同じ方式。開発 DB で 83 件を確認）。
4. **`ServiceRequest?order-period=`**（ローカル）。開始 = `occurrenceDateTime`、終了 = ローカル拡張
   `nursing-order-end` / `meal-order-end` / `rehab-order-end` / `nutrition-guidance-order-end` / `dialysis-order-end`
   （`valueDate` / `valueDateTime`）を `order_end` 列に抽出し、`Encounter.date` と同じ期間検索の
   意味論で引く。終了の無い指示は継続中（開いた区間）。
   `order-period=ge{日}&order-period=le{日}` が「その日に効いている指示」。
5. **`Procedure?date=` が `performedPeriod` を索引**。`performedDateTime` は開始 = 終了の点として
   同じ 2 列に入るので、既存の点検索の結果は変わらない。手術（Period）は `ge`+`le` で重なり、
   終了なしは進行中。`_sort=date` は開始順。
6. **`GET /{Type}/$next-identifier?system=`**（ローカル operation）。`resource_identifiers` の
   数字だけの値を数値として比べ、「払い出し済みの最大値（(型, system) ごとの Postgres シーケンス）」と
   「登録済みの最大値（論理削除済みを含む）」の大きい方 + 1 を advisory lock の下で返す。
   同時に呼んでも同じ番号は返らず、手入力で飛ばした番号の先から続く。払い出したが登録されなかった
   番号は欠番になる（番号に意味を持たせない前提）。write スコープ。応答は `Parameters`
   （`value` = valueString、`system` = valueUri）。

### クライアント側の追随（2026-09-09 実装済み。`tsc -b` 通過、開発環境のブラウザで確認済み）

確認した画面: 指示簿（病棟の看護指示一覧）・他科依頼一覧・化学療法タブ（3 クール分の日オーダー）・
経過表（看護・食事の order-period と手術の date 範囲）・食事タブの暦・リハビリ一覧・栄養指導一覧。
いずれも新パラメータの検索が 200 で返り、コンソールエラー無し。患者登録の採番は上流への直接
呼び出しで確認（登録済み最大 16 に対し 17）。

- **F-4. 患者番号の採番**: `fetchNextPatientNumber`（`queries.ts`）を
  `GET /Patient/$next-identifier?system={DEFAULT_IDENTIFIER_SYSTEM}` 1 回に置き換えた。最大 80 往復 → 1 往復。
  `nextPatientNumber`（`patientHelpers.ts`）は不要になったので削除。
- **F-5. 継続的な指示の一覧**: `setOrderPeriod(params, from, to)`（`queries.ts`）で
  `order-period=ge{from}&order-period=le{to}` を付け、取得後の終了判定を外した。対象は
  `useActiveMealOrders` / `useMealOrderMonth` / `usePatientMealIntake` / `usePatientNursingFlowsheet` /
  `useActiveRehabOrders` / リハビリ・栄養指導・看護の部門一覧 / `useActiveNursingOrders` の 9 箇所。
  不要になった `isMealOrderRunningOn` / `mealOrderEndsOnOrAfter` / `isRehabOrderRunningOn` /
  `rehabOrderEndsOnOrAfter` / `isNutritionGuidanceOrderRunningOn` / `nutritionGuidanceOrderEndsOnOrAfter` を
  削除（`isNursingOrderRunningOn` は経過表の日ごとの判定で使うので残置）。
- **F-6. 他科依頼一覧**: `useConsultWorklist(view, targetDepartmentId)` が `performer=Organization/{id}` を
  上流に渡す。依頼先科の選択肢は診療科マスタ（`useSelfDepartments`）から出しているので、サーバーで
  絞っても候補は痩せない。他の絞り込み（依頼種別・入外・病棟・依頼元科・進捗）は画面側のまま。
- **F-7. レジメンの日オーダー**: `useRegimenDayOrders(patientId, instanceIds)` が
  `requisition={REGIMEN_INSTANCE_SYSTEM}|{id},...`（カンマ OR）で患者の全適用ぶんを 1 検索で引く。
  呼び出し側（`useRegimenApplication` / `KarteChemoTab`）は「いちばん早い開始日」ではなく適用の
  `instanceId` 一覧を渡す。
- **F-8. 手術の実施記録**: `usePatientSurgeryPerforms(patientId, from, to)` が `date=ge{from}&date=le{to}` で
  引く。経過表は術後日数の行のために `from` を `POST_OP_DAY_LIMIT`（90 日）ぶん前にずらして呼ぶ。
- **F-9. ページ定数**: `INPATIENT_PAGE` / `OUTPATIENT_PAGE` / `WORKLIST_PAGE` / `LAB_ORDER_CANDIDATE_PAGE` /
  `LAB_RESULT_ORDER_PAGE` / `LAB_TIMELINE_PAGE` / `VITAL_FLOWSHEET_PAGE` を 100 → 500 にし、`*_MAX_PAGES` を
  読み切れる総件数が減らないように下げた。リハビリ・栄養指導・他科依頼の一覧が独自に持っていた 100 は
  `WORKLIST_PAGE` に揃えた（`fetchWorklistBundles` の打ち切り判定と食い違っていた）。
  麻酔チャートの `fetchAllByPartOf` は 1 ページ目の `total` から残りページ数を決めて並列に読む。
  医療機関・Questionnaire・傷病名の「全件 1 ページ」取得も 500 に上げた。

### 見送り（理由つき）

- **`MedicationRequest` の投与期間終端の索引**（内服の予定表示が「期間開始 − 92 日」の経験則で下限を
  引いている件）: 投与日数は明細（`MedicationRequest.dispenseRequest.expectedSupplyDuration`）にあり、
  検索の主軸はヘッダ（`ServiceRequest`）なので、ヘッダ側に終端を持たせるには書き込み時に明細の
  最大値を写す必要がある。サーバーだけでは閉じないため、クライアントのデータ設計と合わせて別途判断する。

---

## 2026-08-23 に対応済み（旧・優先度 A）

サーバー側の実装とクライアント側の追随がどちらも完了。デプロイ時の手動操作は不要:
migration 3 本（service_requests.occurrence_date_time / organizations.identifier_value /
Organization の type token バックフィル）が entrypoint の `bin/rails db:prepare` で
起動時に自動適用される。Render 無料枠には Shell も cron も無く rake タスクを流せないため、
token 再索引もマイグレーションに畳み込んである（`fhir:reindex_tokens` は開発用に残置）。

1. **`Prefer: handling=strict`** — 未知の検索パラメータ・未対応 modifier・未知の
   `_include`/`_revinclude` トークン・未知の `_sort` キーを 400 + OperationOutcome
   （問題を全件列挙）で拒否。既定は従来どおり lenient。
   **クライアント**: backend プロキシ（`fhir_proxy_controller.rb`）が開発環境でのみ
   strict を付ける（`FHIR_STRICT_HANDLING=1/0` で明示的に上書き可）。本番を lenient の
   ままにしたのは、検索が 1 つ通らないだけで画面が壊れるより従来どおり動く方を
   優先したため。導入時にクライアントが投げる全パラメータ・`_include` トークン・
   `_sort` キーを strict で検査済み（取りこぼしは無かった）。
2. **Organization の `type` 検索・`_sort=identifier`**
   **クライアント**: 診療科一覧を `_sort=identifier,name` + `_count`/`_offset` の
   サーバーページングに変更（`useDepartmentPage`）。全件取得→画面側ソート→画面側
   ページングが消えた。
   なお**判別条件は `partof:missing` のまま**にした。診療科を診療科たらしめているのは
   「所属医療機関を持つこと」（フォームが必須にしている不変条件）で、`type` は
   冗長なメタデータに過ぎないため。施設側も 1 件だけ `type=prov` を持たない
   データがあり、`type` に寄せると取りこぼす。
3. **token 検索の `:not` 修飾子**（`_id` 含む。カンマ値は「どれでもない」、値を
   持たないリソースも一致）
   **クライアント**: 連携先医療機関一覧と医療機関検索モーダルの自院除外を
   `_id:not` に変更（取得後に間引いていたので `total` とページ内件数がずれていた）。
   外来一覧の取消・誤登録の除外も `status:not=cancelled,entered-in-error` に変更。
   - 診察室検索（`useLocationSearch`）は `type` の OR 列挙のまま。`type:not=HU,...` より
     「許可する種別を挙げる」方が、未知の種別が増えても混ざらず正確なため。
   - 連携先医師一覧の自院除外は連携先 id のカンマ OR のまま。除外対象が
     `organization`（reference）で、`:not` は token 専用だから。
4. **ServiceRequest の `occurrence` / `department` / `ward` 検索**
   **クライアント**: 放射線・検体検査のワークリストを `occurrence`（実施予定日 =
   撮影日・検査日）で引くように変更。日付境界は外来一覧と同じくローカル 0 時を
   タイムゾーン付きで渡す `ge`/`lt` 形式（撮影時刻を持つオーダーが UTC 比較で
   前日に落ちるのを防ぐ）。処方は実施予定日を持たないので `authoredon` のまま。
   - 診療科・病棟・進捗（`_has:Task:focus:status`）での絞り込みは**画面側のまま**に
     した。絞り込みの選択肢をその日のオーダーから組み立てているため、サーバーで
     絞ると選んだ値しか候補に出なくなる。1 日ぶん数十件なので実害も無い。
   - 撮影日・検査日を `authoredOn` にも重複記載する書き込みは**そのまま**。廃止すると
     編集フォームの日付復元（`parseRadOrderForm` ほか）とカルテの日付軸に影響するので、
     別途判断する（下の F-3）。
5. **`MedicationRequest.based-on` 検索＋条件付き削除の複数マッチ**
   （CapabilityStatement は `conditionalDelete: "multiple"`）
   **クライアント**: backend の処方箋帳票が `MedicationRequest?based-on=` で明細を直接
   取得するようになった（`ServiceRequest?_id=...&_revinclude=...` の迂回を廃止）。
   処方の削除と医療従事者の削除は、事前 GET をやめて transaction 内の条件付き DELETE
   （`MedicationRequest?based-on=...` / `PractitionerRole?practitioner=...`）で 1 往復に。
   - 検体検査・細菌検査のオーダー削除は事前 GET のまま。明細が
     ヘッダ → パネル → 構成項目の 2 段で、条件付き削除では孫まで辿れないため。

---

## 2026-08-23 に対応済み（旧・優先度 B）

サーバー側の実装とクライアント側の追随が完了したもの。デプロイ時の手動操作は不要
（migration は entrypoint の `db:prepare` で自動適用）だが、**Render の環境変数
`SPECIMEN_ACCESSION_SYSTEM` の追加が要る**（render.yaml に定義済み。Blueprint を
再適用しない場合はダッシュボードで手動設定。上流を fhir-client backend より先に
デプロイすること — 未設定のまま新 backend が動くとラベル発行が失敗する）。

1. **`$distinct-dates` operation（B-1・B-2 の集計部分）** — ある date 検索パラメータが
   取る値の重複なし集合(新しい順)を返す独自 operation。`date-param` / `precision=day|full` /
   `timezone=±HH:MM`(day の日境界) / `limit`。通常の検索パラメータ・コンパートメント・
   strict handling がそのまま効く。
   **クライアント**: 3 箇所を置き換えた。
   - カルテの診療日インデックス: 4 リソース種別の全履歴フルスキャン → `$distinct-dates` ×4
     (「日付なし」は応答の `undated` フラグで表現)
   - 検査結果時系列: 「採取日が N+1 個揃うまで全件ページング」→ 直近 N 個の採取日を集計
     してから期間下限付きの 1 検索(通常 2 リクエスト)
   - バイタル経過表: 同型(`precision=full` で測定日時の実値を列にする)
2. **多段チェーン検索（B-4 の 1）** — `Encounter?location.partof.partof=Location/<病棟>`
   のような 3 セグメントまでのチェーンに対応(それ以上は unsupported 扱い、strict なら 400)。
   **クライアント**: 入院患者一覧は**あえて全件取得のまま**(「別病棟に既入院」の判定に
   全件が要る・件数はベッド総数上限。queries.ts の fetchInpatients コメント参照)。
   病床数が増えて truncated が出るようになったらチェーン検索で絞る作りに変える。
3. **`_include:iterate` の多段の回帰 spec 固定（B-4 の 3）** — ベッド→病室→病棟の
   2 段 include が返ることを spec で固定した。クライアントの読み足しフォールバック
   (`queries.ts` の fetchPatientAdmission)はデータ異常への防御として残置。
4. **検体ラベル番号のサーバー採番（B-5）** — `Fhir::AccessionAssigner`。
   `SPECIMEN_ACCESSION_SYSTEM` の accessionIdentifier が値なしで POST されたとき、
   作成時に連番 10 桁 + M10W3 チェックデジットを払い出す(Postgres シーケンス)。
   conditional create が既存に合流したときは採番しないので番号の空振り消費が無い。
   **クライアント**: backend の `LabLabelNumber`(モデル・テーブル)を削除し、
   ラベル発行は system だけ送って応答の番号を使う。
5. **参照検索のカンマ OR の確認と N+1 解消（B-6 の即効部分）** —
   `Observation?derived-from=QR/a,QR/b` を回帰 spec で固定し、経過記録保存前の
   回答ごと 1 検索(N+1)を 1 検索にまとめた。

### 見送り（理由つき）

- **B-2 の統合タイムライン検索**（4 リソースのマージ済みフィード）: 診療日インデックスの
  フルスキャンが消えた時点で主要な痛みは解消。safe cutoff 機構は残るが、設計としては
  安定して動いている。`Patient/$everything` の type+date 絞り込み版は必要になったら。
- **B-3 のカーソル検索**: 調査の結果、id 列の走査は「検体採取日ペイン」(全件表示が必要)と
  共用になっており、前後移動だけを operation 化しても要約一覧の取得は消えない。
  ペイン自体をページングする設計に変えるときに再検討。
- **B-4 の 2（入院系拡張の検索パラメータ化）と 4（カウント facet）**: タブ絞り込みの
  選択肢を手元のデータから組み立てる作りのため、サーバーで絞ると候補が痩せる
  (ワークリストと同じ理由)。病室数・ベッド数のカウントは `_revinclude` 1 往復で
  実用上十分。規模が増えたら batch の `_summary=count` 一括か facet を検討。
- **B-6 の `QuestionnaireResponse/$extract`**: 抽出ロジック(observationExtract.ts)は
  テンプレートのローカル拡張仕様と密結合で、サーバーに移すと二重管理になる。
  保存は transaction Bundle で既に原子的なので、往復数の問題も残っていない。

---

## 2026-08-23 に対応済み（旧・優先度 C-1 / C-2）

デプロイ時の手動操作は不要（migration は `db:prepare` で自動適用、`FHIR_LOCAL_TIMEZONE`
はアプリ側の既定も `Asia/Tokyo` なので未設定でも同じ挙動。render.yaml には明示済み）。

1. **タイムゾーンを持たない検索値のローカル解釈** — FHIR の検索仕様は「検索値に
   タイムゾーンが無ければサーバーのタイムゾーンを使う」と定めている。`Fhir::LocalTimeZone`
   を追加し、既定 `Asia/Tokyo`（`FHIR_LOCAL_TIMEZONE` で上書き可、タイムゾーン名か
   `+09:00` 形式）で解釈するようにした。現在の設定は `/metadata` の
   `implementation.description` に出る。
   **補正を掛けるのは timestamp 列（`:datetime`）だけ**で、`date` 型の列（生年月日）は
   タイムゾーンを持たない日付なのでそのまま比べる。
   **クライアント**: 「日付を渡すときは `ge<当日00:00+09:00>` & `lt<翌日00:00+09:00>` に
   展開する」という暗黙のルールを廃止し、外来一覧・部門ワークリスト・検査時系列の
   下限をすべて日付そのものに戻した（パラメータが 2 本から 1 本になった）。
2. **`Slot.end` 検索パラメータ** — R4 に定義が無いローカル追加（`end_time` 列）。
   `start=lt…&end=gt…` で「その期間に掛かる枠」を正確に引ける（start だけだと期間の頭を
   またぐ枠を取りこぼす）。
3. **`$distinct-dates` の件数モード（`count=true`）** — 日付ごとの件数を返す。
   **クライアント**: 予約枠の月カレンダーの「空き◯」バッジが、1 か月ぶんの Slot を
   全ページ読んで数える作りから 1 リクエストになった（15 分枠なら 1 か月で数百件）。
   `timezone` の既定もサーバーのローカルゾーンに揃えた。

### 訂正: 期間への `eq` は仕様どおり

バックログには「上流の `eq` は『期間を完全に含む』で FHIR 仕様の overlaps と異なる」と
書いていたが、**これは誤り**。FHIR の date 検索は期間に対して `eq` を「検索値の範囲が
対象の期間を完全に含む」と定めており、重なりが欲しい場合は `ge` と `le` を組み合わせる
のが仕様どおりの書き方。上流の実装は正しく、クライアントの `ge`&`le` も回避策ではなく
標準的な書き方だった。回帰 spec（`search_features_spec.rb` の period comparison
semantics）で固定し、クライアント側のコメントも「上流の制限ではない」と直した。

---

### C-2. `_sort` の信頼性向上と `AllergyIntolerance.onset`

- **サーバー**: `AllergyIntolerance.onset` 検索パラメータ（R4 標準、`onsetDateTime` を
  索引。`onsetPeriod` / `onsetAge` などの他の onset[x] は点の時刻として比べられないので
  索引していない）を追加。あわせて **`_sort` は値を持たない行を方向によらず末尾に置く**
  （`NULLS LAST`）ようにした — Postgres の既定は DESC が NULLS FIRST で、「新しい順」に
  日付未設定のものが先頭に来てしまうため。並び順の保証（Appointment / Encounter の
  `date`、`_history` の新しい版が先）は回帰 spec で固定。`_sort` の規則は fhir-server の docs/setup.md に記載。
- **クライアント**: 「上流の `_sort` を信用せず画面側で並べ直す」防御を 3 箇所から撤去した
  （カルテの予約タブ、入院予定の一覧、診療記録の版履歴）。

#### 訂正: アレルギー一覧の「表示と並び順のずれ」は誤り

バックログには「アレルギー一覧は `onsetDateTime` を表示しつつ `date`（recordedDate）で
ソートしており基準がずれている」と書いていたが、**これは誤り**。一覧（`AllergyTable`）が
表示しているのは記録日で、`_sort=-date` と一致していた。発症日を出しているのは詳細
パネルの方。一覧の並び順は記録日のまま据え置き、追加した `onset` は「発症日で絞る／
並べる画面ができたときに使える標準パラメータ」として残している。

---

## 2026-09-01 に対応済み（旧・C-7）

### C-7. `Provenance` リソースの実装（代行入力・承認の記録）

- **背景**: オーダーの `requester` には指示医師しか入らず、代行入力した本人がどのリソースにも
  残っていなかった（`fhir-client` の `docs/order-common-backlog.md` §2）。
- **対応**: `Provenance` をレジストリに追加（34 リソース目）。`target`（0..* の異種参照、jsonb
  containment）/ `patient` / `agent` / `recorded` / `agent-type` / `signature-type` の検索、
  `_include` / `_revinclude`（`SearchReferences::MAP`）、手書きの `ProvenanceValidator`（`target` 1..*・
  `recorded` は instant・`agent.who` 必須・`occurred[x]` の choice・`signature` の `type`/`when`/`who`・
  `entity.role` の値セット）、`TokenExtractor` に `:coding_list_nested`（`signature[].type` が配列の中の
  配列のため）を追加。migration `20260902000001_create_provenances.rb` は起動時に自動適用される。
- **決めたこと**: 患者コンパートメントには入れない（`target` が 0..* なので `PatientCompartment` の
  対象外。`Group` / `Binary` と同じくシステムスコープ専用）。バージョン付き参照は文字列一致で
  照合するため引けないので、バリデータが警告を返す。
- **残っている課題**: `AuditEvent` は依然 OAuth クライアントしか記録せず、エンドユーザーを追えない。
  解消にはトークンかヘッダで操作者を上流へ渡す必要がある（認証回りの変更になるので別課題）。

---

## 2026-09-05 に対応済み

### `Flag` リソースの実装（患者の診療上の注意）

- **背景**: 患者の「転倒リスク」「体内金属」「DNAR」のような注意を持つ置き場所が無かった
  （`fhir-client` の `docs/patient-profile-design.md` §2.2）。
- **対応**: `Flag` をレジストリに追加（35 リソース目）。検索は `identifier` / `status` /
  `category` / `code`（token_or_text）/ `subject`（別名 `patient`）/ `encounter` / `author` /
  `date`（`period_start` + `end_column: period_end`）。`_include` / `_revinclude`
  （`SearchReferences::MAP`）と `Provenance.target` の対象にも追加。手書きの `FlagValidator`
  （`status` 必須＋値セット・`code` 必須・`subject` 必須・`period` の日時形式）。
  migration は `20260905000001_create_flags.rb`。
- **決めたこと**: JP Core に Flag のプロファイルが無いので、`Group` と同じく HL7 の基本定義
  （`http://hl7.org/fhir/StructureDefinition/Flag`）で登録し、プロファイル検証は走らせない
  （`known_profile?` が false のため `:enforce` でも読み飛ばされる）。`subject` は R4 では
  Patient 以外（Location / Group など）も許すので、Patient 以外の参照は存在確認せず通す
  （`on_non_patient: :skip`）。`subject` が Patient を指す単一列参照なので、患者コンパートメント
  （`Patient/$everything`）には自動で入る。

---

## 2026-10-04 に対応済み

### `Composition.ward` と `CarePlan.condition`(看護サマリー・看護計画)

- `Composition` に `ward`(ローカル。オーダーと同じ `order-ward` 拡張を引く)を追加。病棟単位の看護サマリー承認一覧で使う。
- `CarePlan` に R4 標準の `condition`(`addresses`)と `_include=CarePlan:condition` を追加。看護計画の読み込みで
  看護問題を同じ応答に添える。

### 記録の `department` 検索(Composition / QuestionnaireResponse / Observation)

- **背景**: カルテの「自科」絞り込みは、オーダー以外の記録に診療科の検索が無いため、ページングの後に
  手元で絞っていた。疎な絞り込みだとタイムラインの番兵が読み込みを繰り返し、診療日ペインにも自科の記録が
  無い日が並んでいた。
- **対応**: 3 つの `search_definitions` に `department`(reference、0..*、jsonb 包含、`order-department` 拡張の
  `valueReference`、target Organization)を追加。ServiceRequest の `department` と同じ定義で、migration・再索引は
  不要。`$distinct-dates` にも効く。spec を 4 件追加(上流の rspec 2142 件通過)。
- **クライアント**: `api/queries/karte.ts` の 4 本の無限クエリ・先読み・診療日の索引が `department=` を送る。
  **上流を先にデプロイする**(旧版だと lenient で黙殺され、自科を選んでも全件が出る)。

### transaction の PATCH エントリで `ifMatch` を効かせる

- **背景**: `bundle_processor.rb` が PATCH エントリの `request.ifMatch` を `Operation.patch` に渡しておらず、
  版違いでも黙って適用されていた(PUT は渡していた)。
- **対応**: `if_match: req["ifMatch"]` を渡す。spec を 2 件追加。

### QuestionnaireResponse の `author-name` 検索(記入者名)

- **背景**: カルテの「個人」絞り込みは、ページングの後に手元で絞っていた(自科と同じ問題)。診療記録は
  `author`、オーダーは `requester` で上流が引けるが、テンプレート回答は記入者を contained の Practitioner
  (氏名だけ)で持つので `author` では引けない。
- **対応**: 抽出列 `author_name_key`(contained の Practitioner の `name[0].text` から空白を除いた値)と、
  それを引く string 型の `author-name` を追加。検索値も空白を除いて比べる(`compact: true`。Patient の
  `phone` の `digits_only` と同じ仕組みを `string_fragment` の `reduce` にまとめた)。migration で列と索引を
  足し、既存の回答を content から埋め戻す。spec を 5 件追加(上流の rspec 2147 件通過)。
- **クライアント**: `api/queries/karte.ts` の `KarteScope` が、個人のとき `author` / `requester` /
  `author-name:exact` を送る(バイタルは記録者を持たないので検索しない)。上流が旧版でも lenient で
  黙殺されるだけで、手元の絞り込み(`filterKarteGroupsByScope`)が残っているので表示は変わらない。

### 検索 Bundle の truncated(旧 C-16 / C-20)

- 上流の変更は不要だった。上流は一致の総数から `link[next]` を正確に返すので、クライアントの
  `searchAllPages` と手書きのページング(部門一覧・外来・入院)が、件数からの推測をやめて `next` の有無で
  続きを判定する。上限で切れた結果の扱いは `docs/refactoring-plan.md` 第 3 回の「上限で切れた読み込み」。

## 2026-11-01 に対応済み

### `MedicationDispense.part-of` 検索と `_revinclude=MedicationDispense:part-of`

輸血の出庫記録(`docs/transfusion-order-design.md` §2.7.1)で、払い出したバッグ(MedicationDispense)を
出庫記録ハブの Procedure に `partOf` でぶら下げる。MedicationAdministration の `part-of` と同じ定義
(jsonb 包含。migration 無し)を `search_definitions/medication_dispense.rb` と `search_references.rb` に足した。
**client の輸血(出庫記録の表示・出庫取消・実施入力の初期行)が依存**: 上流が旧版だと `_revinclude` が黙って
落ち、出庫記録のバッグが出ない(出庫取消ではバッグが消えずハブだけ消える)。本番は fhir-server を先にデプロイ。

## 2026-11-03 に対応済み

### `Task.focus` の `_include` / `_revinclude` 対象を ServiceRequest 以外へ(旧・C-13)

`search_references.rb` の Task `focus` の targets に、通知が指す記録の型(Provenance・DiagnosticReport・
Observation・Composition・Encounter など)を足した(migration 無し。`focus_reference` 列は既に索引済み)。
カルテカードの FHIRリソース表示が `_revinclude:iterate=Provenance:target,Task:focus` で、記録の来歴と
その来歴を `focus` にする承認待ちの通知を同じ Bundle に添える。上流が旧版でも検索は失敗せず、
来歴・記録を指す Task が Bundle に入らないだけ(必須依存ではない)。通知一覧はまだ対象を id だけ持って
カルテへ渡しており、`_include=Task:focus` で対象を添える形には寄せていない。

## 2026-11-29 に対応済み

### token の `:below`(コードの前方一致。旧・C-24 と C-10 の一部)

`code:below=system|E11` のように、`resource_tokens` で引く token 型すべてでコードの前方一致が使える
(system は完全一致。FHIR 仕様の階層の包含ではなく文字列の前方一致。前方一致用の索引を足す migration 付き)。
**クライアントの次の検索が依存**: 上流が旧版だと、strict の検索(データ抽出・がん登録・発生届)は 400 になり、
lenient の検索(感染症)は条件が黙殺されて検体検査の結果が全件返る。本番は fhir-server を先にデプロイ。

- データ抽出の病名の ICD10(`icd10Codes`)。条件のコードに `below: true` を持たせ、`code:below=` で引く。
  3 桁を 4 桁に広げた完全一致のコードを持つ保存済みの条件は、そのまま完全一致で動く。
- 院内がん登録と感染症の発生届の候補(`fetchConditionCandidates`)。
- 感染症の判定に使う検査結果(`useLabInfectionResults`・`useInfectionsForPatients`)。分析物コード 5 桁の
  前方一致で引くので、患者の検体検査の結果を 500 件ずつ読むのをやめ、一覧の塊も 5 人から 50 人にした。

## 2026-09-27 に対応済み

### `Encounter.appointment` 検索と `_include` / `_revinclude`

- **背景**: レセコンからの受付取消で「診察が始まっているか」を確かめるのに、患者の Encounter を
  100 件読んで `appointment` の参照を Ruby で突き合わせていた（100 件を超えると「未開始」に誤判定）。
- **対応**: `search_definitions/encounter.rb` と `search_references.rb` に `appointment`（reference、0..*、
  jsonb 包含、target Appointment）を追加。`_include=Encounter:appointment` / `_revinclude=Encounter:appointment`
  も効く。migration・再索引は不要。`spec/requests/encounters_spec.rb` に 3 件追加。
- **クライアント**: `reception_importer.rb` の `encounter_started?` が `Encounter?appointment=Appointment/{id}&_count=1`
  の存在確認になった。**上流を先にデプロイする**（旧版だと lenient で条件が黙殺され、全件が返って
  「診察開始済み」に倒れ、予約を取り消せなくなる）。2026-10-12 に外来一覧(`fetchOutpatientList`)も
  予約の検索に `_revinclude=Encounter:appointment` を添えて診察を同時に読む形にし、その日の Encounter を
  日付で別読みする検索をやめた。カルテの見出し(`fetchPatientOutpatientExam`)も `_include=Encounter:appointment`
  で予約を同時に読む。

## 優先度 C: 個別の検索パラメータ・仕様適合（残り）

### C-27. 型レベル `_history` を「いま削除されているもの」に絞る

- **現状**: カルテ印刷の「履歴を印刷」は、期間内に削除した記録を探すため、タイムラインと同じ条件の型レベル
  `_history` を全ページ読み、最後の版が削除のものを画面で拾っている(`api/queries/kartePrint.ts` の
  `readKartePrintDeleted`)。残っているリソースの版もすべて返るので、バイタルの多い入院患者で期間を長く取ると
  500 件 × 10 ページの上限に当たる(当たったら欠けていることを出す)。
- **望ましいサーバー機能**: 条件付きの型レベル `_history` に、削除済みのリソースだけを対象にするパラメータ
  (例: `_deleted=true`)。最後の版だけを返す指定(`_list=last` のようなもの)があればさらに軽い。

### C-28. Procedure の `focal-device` 検索と `_include=Procedure:focal-device`

- **現状**: 留置物台帳(`docs/line-drain-design.md`)は挿入の Procedure が `focalDevice.manipulated` で
  Device(管の種別・製品・サイズ・ロット)を指すが、上流は `focalDevice` を索引していない。一覧・カード・経過表が Device を
  引き直さずに済むよう、Device の内容を `manipulated.display` に写している(編集フォームだけ `Device/{id}` を read)。
- **望ましいサーバー機能**: `Procedure?focal-device=Device/{id}`(ローカル名でよい)と `_include=Procedure:focal-device`。
  `Device?_revinclude=Procedure:focal-device` も効くとロット・製品からの逆引き(回収時)ができる。
- **影響範囲**: 写しの `display` は表示のために残す。

### C-29. Observation の `device` / `focus` 検索

- **現状**: 刺入部観察の Observation は留置の Procedure を `partOf` で指している(上流に `part-of` の検索と `_revinclude` があるため)。
  R4 標準の `device`(Observation.device)と `focus` は索引が無い。
- **望ましいサーバー機能**: `Observation?device=` / `Observation?focus=` と対応する `_revinclude`。
- **影響範囲**: 今の `partOf` で足りているので急がない。Device を直接指す記録(デバイスの点検など)を持つときに要る。

### C-30. `Provenance:target` の対象に Device

- **現状**: `_revinclude=Provenance:target` の対象型に Device が無い(`search_references.rb`)。Device を target にした来歴は
  書けるが、Device 側から 0 件になる。留置台帳は来歴を付けていない(記録者は `performer`)ので今は影響しない。
- **望ましいサーバー機能**: 対象型に Device を足す。
- **影響範囲**: 将来 Device を単独で更新する操作(UDI 台帳)に来歴を付けるとき。

### C-23. MedicationRequest のオーダー種別(処方 / 注射)の索引

- **現状**: データ抽出の「処方・注射」の区分は `MedicationRequest?based-on.category=order-type|prescription` の
  チェーンで引いている(区別はヘッダ ServiceRequest の category にしか無い)。0..* 参照のチェーンは内側の id を
  Ruby に取り出す作りなので、オーダーの多い施設では遅くなりうる(開発データでは 0.1〜0.2 秒)。
- **望ましいサーバー機能**: MedicationRequest に order-type の派生列(ヘッダの category を書き込み時に写す)か、
  `based-on` のチェーンを SQL のサブクエリで解く。

### C-25. 件数の内訳の operation(group-by)

- **現状**: データ抽出の内訳(性別 × 年齢階級、診療科別・月別)は患者を読んでから手元で数える。上流が返せる集計は
  `_summary=count` の総数と `$distinct-dates?count=true` の日付ごとの件数だけ。
- **望ましいサーバー機能**: 検索条件 + 集計キー(code / 性別 / 月など)で件数を返す operation。該当が多い統計
  (部門の月報など)を患者を読まずに出せる。

### C-26. Task の期限(`restriction.period`)の検索と並べ替え

- **現状**: 検査結果フォロー(`docs/result-followup-design.md`)は、フォロー推奨の未対応を全件読んでから画面で期限順に並べ、
  ホームのカードの期限超過の件数も手元で数える。文書作成の督促(`document-due`)の期限超過も表示時に判定している。
- **望ましいサーバー機能**: `restriction.period.end` の索引と、それを引く検索パラメータ(ローカルの `due` など)。
  `due=lt<今日>&_summary=count` で期限超過を数え、`_sort=due` で並べられる。

### C-17. `Composition:entry` の `_include`

- **現状**: `dpcForm1.ts` の `fetchDischargeDiagnoses` が退院時サマリーを引いてから病名を別に読む(2 往復)。
- **望ましいサーバー機能**: `search_references.rb` に Composition の `entry`(`nested_path` は既にある)。

### C-18. QuestionnaireResponse の `questionnaire` を版を問わず突き合わせる

- **現状**: カルテの種別絞り込み(テンプレート単位)は版違いを同じテンプレートとして扱うため、手元で絞る。
- **望ましいサーバー機能**: uri の `:below`、または版を落とした `questionnaire-url` の派生列。

### C-19. `Observation.performer` の検索

- **現状**: パス評価の「個人」絞り込みは記録者で手元で絞る(評価は全件読んでいるので実害は小さい)。
  ほかの記録の「個人」は 2026-10-04 に上流の検索へ寄せた。

### C-10. token の前方一致（`code:below`）か、成分 YJ 7 桁の派生 token

- **現状**: マルチチャートの「追う薬剤」の行は、期間内の処方・注射を全部読んでから YJ コードの先頭 7 桁
  （成分）で手元照合している（`chartDefinitionHelpers.ts` の `codingsMatchDrug`）。
- **上流**: token の `:below`（前方一致）は 2026-11-29 に実装済み。ヘッダ（ServiceRequest）を
  `_has:MedicationRequest:based-on:code:below=` で絞れる。
- **クライアントで使っていない理由**: 薬剤の行は処方帯・薬歴タブと同じ検索にしてキャッシュを分け合っている
  （`usePatientChartPrescriptions`）。薬剤で絞ると別の検索になり、帯や薬歴も開いているときは読み込みが増える。
  処方帯を出していないときだけ絞る形にするかは未判断。優先度は低。

### C-11. `Condition.abatement-date`（R4 標準）

- **現状**: 上流は `onset-date` と `recorded-date` だけ。医事送信の「その日に有効な保険病名」は
  onset / abatement を Ruby で判定している（`diagnosis_collector.rb`）。
- **望ましいサーバー機能**: `abatement-date` の索引。abatement 無し（継続中）との OR は 1 検索で書けないので、効果は部分的。

### C-12. 氏名検索のかな正規化をサーバー側で

- **現状**: 患者検索はクライアントがひらがなをカタカナに変換し、`name=入力,カタカナ` のカンマ OR で送る
  （`patientNameSearchValue`）。医療従事者検索には変換が無い。
- **望ましいサーバー機能**: `name_text` の索引時にひらがな→カタカナ・半角→全角に正規化し、検索値も同じ正規化を通す。
  空白の有無（「ヤマダタロウ」）も吸収できる。

### C-14. MedicationStatement の `dateAsserted` の索引と `_sort`

- **現状**: 持参薬の一覧は手元で `dateAsserted` 順に並べる（`sortByAsserted`）。件数が少ないので実害は無い。

### C-15. `Observation/$lastn` か間引き・統計 operation

- **現状**: マルチチャートは 5〜10 年の範囲を `_count=500` × 最大 4 ページで読む。遅くなってから検討する。

### C-3. `_elements` の choice 型対応（仕様適合）

- **現状**: 上流の `_elements` はトップレベルの JSON キー名の完全一致で切り出すため、
  choice 型は基底名（`effective`）ではなく実キー名（`effectiveDateTime`）で指定する必要が
  ある（`fetchLabResultSummaries` のコメント）。
- **望ましいサーバー機能**: FHIR 仕様どおり element 基底名での指定を受理する
  （実キー名も後方互換で受理し続けてよい）。
- **影響範囲**: 仕様適合のみ。クライアントの記述が素直になる。

### C-4. `Location.physical-type` 検索

- **現状**: 病棟/病室/ベッドの階層判別は `physicalType` で行っているのに検索できず、
  type コードの OR 列挙で代用（`useLocationSearch`）。
- **望ましいサーバー機能**: `Location?physical-type=`（R4 標準）。
- **影響範囲**: 診察室・病棟系検索の記述の単純化。`:not` 修飾子（実装済み）で
  `type:not=` と書けるようになったため、優先度はさらに低い。なお現状の
  「許可する種別を挙げる」書き方は、未知の種別が増えても混ざらない利点がある。

### C-5. `Schedule.specialty` 検索の実装 — **上流は実装済み（2026-09-15 確認）。クライアントは service-type だけ追随済み（`refactoring-plan.md` A10。specialty は全科共通の枠表を残すため手元で絞る）**

- **現状**: 予約枠セレクトは全 Schedule を取得後にコードで絞っている
  （`useScheduleOptions` のコメント「上流の specialty 検索に頼らず」）。
- **望ましいサーバー機能**: `Schedule?specialty=`（R4 標準）の実装（または対応済みなら
  CapabilityStatement での明示とクライアント側の移行）。
- **影響範囲**: 予約画面の転送量。Schedule 件数が少ないうちは軽微。

### C-6. `ServiceRequest.performer` 検索の実装 — **対応済み（2026-09-09、上の節を参照）**

- **現状**: 他科依頼(`docs/consult-order-design.md`)は依頼先の診療科を標準の
  `ServiceRequest.performer`(Organization)に持つが、上流が索引していないため
  (`handling=strict` で `Unsupported search parameter 'performer'` を確認済み)、
  他科依頼一覧は `status` で絞った全件を読んでからクライアントで依頼先科を絞っている
  (`fetchConsultWorklist` + `matchesFilters`)。
- **望ましいサーバー機能**: `ServiceRequest?performer=`(R4 標準)。
- **影響範囲**: 他科依頼一覧。未回答の件数は「いま溜まっている仕事」に比例するので
  当面は破綻しないが、科ごとに絞ってページングしたくなった時点で必要になる。
  医師単位の受信箱(`performer=Practitioner/...`)を作るときも前提になる。


### C-8. `ServiceRequest` のローカル拡張(`regimen-order`)の検索 — **`requisition` 検索で対応済み（2026-09-09、上の節を参照）**

- **現状**: 化学療法レジメンの日オーダー(`docs/chemo-regimen-design.md` §7.1)は、通常の注射・処方の
  ServiceRequest に `regimen-order` 拡張(適用ヘッダへの参照・クール・Day)と `requisition`(適用の uuid)を
  持たせている。`basedOn` でヘッダを指すと既存画面が明細扱いにして消えるため、参照は拡張に置いた。
  上流は拡張も `requisition` も索引しないので、`useRegimenDayOrders` は「患者 + 最初の適用の開始日以降 +
  ヘッダのみ」を最大 10 ページ(1000 件)読んでクライアントで拡張を見ている。
- **望ましいサーバー機能**: `ServiceRequest?requisition=`(R4 標準の `requisition` 検索。オーダーセットの
  `requisition` でも使える)。あれば拡張を索引するカスタム検索パラメータ(`regimen=ServiceRequest/xxx`)。
- **影響範囲**: 化学療法タブ・投与日パネル・次クール登録。他のオーダーが非常に多い患者では読み切れない
  可能性がある(化学療法は 1 患者で多くても数十件なので、`requisition` で引ければ 1 リクエストで済む)。

### C-9. `Observation.based-on` 検索と `_include` / `_revinclude` — **対応済み（2026-09-15、`refactoring-plan.md` 第 2 段）**

- **現状**: 上流の Observation は `part-of` と `derived-from` を索引しているが、`based-on` は索引していない
  （Procedure は索引済み）。クリニカルパスの判定（`useKartePathwayEvaluations`）は Observation を取ってから
  CarePlan を `_id` で別に引く 2 往復になり、看護の実施記録（`fetchNursingPerforms`）は患者か日付で引いてから
  basedOn で指示に振り分けている。
- **望ましいサーバー機能**: `Observation?based-on=`（R4 標準、targets ServiceRequest / CarePlan）と、
  `_include=Observation:based-on` / `_revinclude=Observation:based-on`。
- **影響範囲**: カルテのパスタブ（2 往復 → 1）と看護の実施記録。詳細は `refactoring-plan.md` 第 2 段。


### C-10. canonical 検索で版を省いた url が版付きの値に当たらない

- **現状**: `QuestionnaireResponse?questionnaire=<url>`(版なし)が、`questionnaire` に `<url>|1.0.0` を持つ回答に
  当たらない(2026-10-10 に開発環境で確認。`<url>|1.0.0` で引くと当たる)。R4 の canonical 検索は、版を省いた値で
  すべての版に当たる決まり(Search §3.1.1.5.6 "Canonical References")。
- **望ましいサーバー機能**: canonical 型の検索パラメータで、版を省いた値は `url` 部分の一致にする
  (`|` 以降を比較しない)。
- **影響範囲**: 入退院文書の作成状況(施設設定の入院診療計画書のテンプレートは版を持たない url)。いまは
  `Questionnaire?url=` で版を引き、版ごとの canonical をカンマで並べて回避している
  (`api/queries/bedManagement.ts` の `templateCanonicals`)。テンプレートの版を上げるたびに件数が増えるだけで壊れはしない。

### C-20. 救急搬送の件数を年度で数える検索(Encounter の来院方法・`encounter-ambulance`・入院日)

- **現状**: 看護必要度の救急患者応需係数(`docs/nursing-acuity-design.md` §9)は、年度(4 月〜翌 3 月)の
  救急搬送受入件数(救急外来の Encounter のうち来院方法が救急車など)と救急搬送からの入院件数(入院 Encounter の
  `encounter-ambulance` 拡張が立つもの)を数える。来院方法(`hospitalization.admitSource` の独自 system)と拡張は
  索引されず、`date` は期間の重なりなので、年度に重なる Encounter を `_elements` で絞って全件読み、手元で
  `period.start` と来院方法・拡張で絞っている(年度で数千件。`complete: true` で欠けを隠さない)。
- **望ましいサーバー機能**: `Encounter?admit-source=<system>|ambulance`(R4 標準の `admit-source`)、
  `encounter-ambulance` 拡張の検索パラメータ、入院日(`period.start`)だけで引く検索。あれば `_summary=count` で
  年度の件数を 2 往復で取れる。
- **影響範囲**: 看護必要度の集計・届出タブ(係数を算入する区分があるとき)。件数の上書きは施設設定で補える。

### C-21. `Composition.event.detail` の検索(チーム依頼の回診記録)

- **現状**: チーム依頼の回診記録(`docs/care-team-design.md` §3)は経過記録の Composition で、`event[0].detail` に
  依頼の ServiceRequest を持つ。上流は `event` を索引していないので、依頼の回診記録の一覧は患者の回診記録
  (`category=…|team-round`)を引いて手元で `event.detail` を見ている。他科依頼の回答も同じ事情で、依頼側に
  ローカル拡張のキャッシュを持っている。
- **望ましいサーバー機能**: `Composition?event-detail=ServiceRequest/{id}`(ローカル名でよい)と
  `_revinclude=Composition:event-detail`。
- **影響範囲**: 回診記録モーダルの一覧(患者 1 人ぶんなので件数は有限)。依頼側のキャッシュ拡張は表示のために残す。

### C-22. `Patient?active:not=false` が strict で弾かれる

- **現状**: データ抽出の患者属性の条件(年齢・性別)は `Patient?birthdate=…&active:not=false` を strict で引くが、
  上流が `Unsupported search parameter 'active'` を返す(2026-10-10 に開発環境で確認。`active` は boolean の
  検索パラメータとして定義されているので、`:not` 修飾子が boolean に効いていない)。
- **望ましいサーバー機能**: boolean 型の検索パラメータに `:not` を許す(`active:not=false` = active が true か未設定)。
- **影響範囲**: データ抽出の患者属性の条件(スクリーニングで年齢を条件にできない)。

## 長期（アーキテクチャ）

### L-1. マスタ群のターミノロジーサーバー化の検討

- **現状**: backend の `Master::*` 名前空間（約 45 テーブル・約 50 コントローラ:
  HOT/YJ 医薬品、JLAC10/11 検査項目、JJ1017 放射線、JANIS、ICD 病名・修飾語、
  J-FAGY ほか）は、正規化検索（`Master::SearchNormalizer`）・LIKE ベースの関連度順・
  コード間マッピングを SQL で実装した、事実上の terminology service。
- **FHIR 的な対応**: CodeSystem / ValueSet / ConceptMap + `$expand`（filter= が文字列検索、
  property フィルタがカスケード facet に対応）、`$lookup`、`$validate-code`、`$translate`
  （HOT↔YJ↔レセ電マッピング）。
- **扱い**: 規模が大きく即時性は低い。方向性の記録に留め、移行判断は別途行う。

### L-2. その他（低優先で記録のみ）

- **削除時の参照整合性ガード**: 病棟削除などはクライアントが事前に `_summary=count` で
  子の存在を確認している。サーバー側の参照整合性チェック（409 応答）があれば確実になる。
- **QuestionnaireResponse 帳票での Binary の `_include`**: backend は QR の検索に患者と
  Questionnaire を `_include` し、シェーマ画像があるときだけ Binary を batch Bundle で読む（2 往復）。
  `_include` で添付 Binary まで返せれば 1 検索になる
  （`backend/app/services/questionnaire_response_report.rb`）。
- **バリデーションエラーの日本語化**: OperationOutcome の diagnostics が英語のため、
  クライアントが issue.code から日本語文言を組み立てている（`frontend/src/fhir/outcome.ts`）。
- **Task の担当者ごとの件数**: 未完了記録一覧(`docs/features/notifications.md`「未完了記録一覧」)は、担当者 × 種別の件数を出すために
  未対応の Task と下書きの診療記録(Composition)を `_elements` で全件読んで画面で数えている(500 件 × 20 ページまで)。`owner` と `code` で群ごとの件数を返す
  集計(例: `$count-by` のような操作)があれば読み込みが件数ぶんで済む。フォロー推奨の「期限を過ぎたものだけ」も
  `restriction.period` が検索できないので画面で落としている(`Task` に `restriction-period` の検索パラメータがあれば上流で絞れる)。

### L-3. 海外 EHR との照合で出た上流の要望(2026-10-18)

`functional-gap-backlog.md` §5 の候補のうち、上流の実装が先に要るもの。SMART は上流・client とも実装済み(`smart-app-launch-design.md`)、他は未着手で client 側の設計もまだ無い。

- **SMART App Launch 2.2 の EHR launch**(§5.3、中〜高)— **実装済み(2026-10-18)**。設計は `smart-app-launch-design.md` §2。上流に入れたもの:
  - `launch_contexts`(ダイジェスト保存・5 分・単回・client_id 束縛)と、管理トークン認証の発行 API `POST /admin/launch_contexts`
    (患者・Encounter・医療者・`need_patient_banner` を受け取る。Backend Services の Bearer ではなく管理トークンにする理由は設計書 §2.4)。
  - `GET /oauth/authorize` の launch 分岐: `launch` と `aud` パラメータ、`aud == issuer` の検証、launch トークンの検証と消費、
    ログイン・同意画面を出さず HTML もセッションも使わずに即 302 で code を返す。`offline_access` は拒否。
  - `user/` スコープ(コンパートメント制限なし、書き込みは登録スコープ次第、`require_system` の操作は不可)と `launch` 系 context scope。
    `patient/` と `user/` の混在禁止、`ehr_launchable?`。`access_context` の分岐を「patient_id あり かつ patient/ grant あり」に変更。
    `authorization_codes` / `refresh_tokens` の `user_id` を nullable にし `practitioner_id` `encounter_id` を追加。
  - トークン応答の `patient` `encounter` `need_patient_banner`、refresh での引き継ぎ、`id_token` の `fhirUser = Practitioner/{id}`、introspect の拡張。
  - `.well-known/smart-configuration` に `launch-ehr` `context-ehr-patient` `context-ehr-encounter` `permission-user` `context-banner` と `user/`・`launch` 系の scopes。
  - CORS(rack-cors、Bearer 専用パスのみ `*`・`credentials: false`。`/oauth/authorize|login|consent`・`/admin` は対象外)。
  - rack-attack の別枠(`admin-launch/ip`、`oauth-launch/client`)、`purge_expired`、`filter_parameters` に `launch` `code` `code_verifier`、
    `AuditEvent` の `agent_who_reference`。
  - (2026-10-18 追加)CDS Hooks 用: 起動文脈の `app_context` とトークン応答の `appContext`、委任クライアント(`user/` でリダイレクト URI なし)と
    `POST /admin/delegated_tokens`(`fhirAuthorization` 用の読み取り専用・5 分のトークン)。`cds-hooks-design.md` §2.5・§2.6。
- **`Consent`**(§5.4、中): ACP・コードステータスの構造化。JP Core プロファイルが無いので Flag と同じく HL7 基本定義 + 手書きバリデータ、
  患者コンパートメントに入れる。検索は `patient`・`category`・`status`・`date`。
- **`Immunization`**(§5.5、中)— **上流は実装済み**(`config/routes.rb`。Device / RelatedPerson / Group も同時に入っている)。client のプロキシ許可リストに無く未使用。Health Maintenance の入力源。
- **Subscriptions Backport IG 1.1**(§5.5、中〜低): SubscriptionTopic(Task の作成・更新、パニック値の Observation)と rest-hook / websocket 通知。
  ベル・病棟一覧のポーリングを置き換える。規格の普及が萌芽期なので急がない。
- **`Patient/$summary`(IPS IG 2.0.1)**(§5.5、低〜中): 電子カルテ情報共有サービス(JP-CLINS)の文書生成の後に、その派生として扱う。

---

## fhir-client 側の課題（サーバー改修不要・ついでに記録）

### F-1. `ServiceRequest.orderDetail` extension のレガシー整理

- **現状**: かつて「`MedicationRequest.basedOn` が検索できない」ために
  `ServiceRequest.orderDetail[].extension`（`prescription-medication-request`）へ
  MedicationRequest の id を埋め込んでいた。読み出しは `_revinclude` へ移行済みだが、
  **書き込み側は extension を今も付け続けている**（`prescriptionHelpers.ts`）。一覧の
  「薬品数」表示が `sr.orderDetail?.length` に依存しているため、単純削除はできない。
- **望ましい対応**: 薬品数を `_revinclude` で取った MedicationRequest の件数に変えたうえで
  extension の書き込みを廃止する。readme の該当記述も更新する。既存データには extension が
  残るため、読み出しの互換は当面維持する。

### F-2. `fetchOrderCandidates` の古いコメントと category 未使用 — **対応済み（2026-09-15、`refactoring-plan.md` A1）**

- **現状**: `queries.ts:2710` 付近のコメントは「上流の ServiceRequest には category
  検索パラメータが無い」と述べているが、これは**古い**（ワークリスト系の
  `worklistParams` は `category=` 検索を実運用している）。そのため検査結果の
  オーダー候補取得は患者の全オーダーヘッダを最大 5 ページ読んで手元で振り分けている。
- **望ましい対応**: `category=` をサーバーに渡して絞り込み、コメントを現状に合わせて更新する。

### F-3. 撮影日・検査日の `authoredOn` への重複記載の廃止

- **現状**: 放射線・検体検査のオーダーは、画面の「撮影日」「検査日」を
  `occurrenceDateTime`（実施予定日時）と `authoredOn`（オーダー発行日）の**両方**に
  書いている。ワークリストの検索は `occurrence` に移したので、読み出し側はもう
  `authoredOn` を日付軸に使っていない。
- **望ましい対応**: `authoredOn` を本来の意味（オーダーを書いた日時）に戻し、
  重複記載をやめる。そうすると「明日の撮影を今日オーダーする」が正しく表現できる。
- **影響範囲**: 編集フォームの日付復元（`radOrderHelpers` の `parseRadOrderForm`、
  `labOrderHelpers` の同等処理が `sr.authoredOn` から日付を取っている）と、カルテの
  タイムラインが `-authoredon` でオーダーを並べている点。既存データは両方に
  同じ日付が入っているので読み出しの互換は保たれるが、並び順の意味は変わる。
