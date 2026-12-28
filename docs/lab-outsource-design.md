# 検体検査の外注の設計メモ

`docs/lab-backlog.md` §B-2「外注(外部ラボ)」の設計。院内で測る項目と外部の検査センターへ出す項目を
オーダーから結果まで区別し、外注分の提出と結果の未着を追えるようにする。

調査日: 2026-11-23。段階 1(マスタ)・段階 2(オーダーへの焼き付け)・段階 3(採取管の分割)・段階 4(提出と未着)・段階 5(結果の実施施設)は同日に実装済み。

- **［事実］** = FHIR R4 の仕様、またはこのリポジトリ・上流の実装で確認した内容
- **［提案］** = 本ドキュメントの設計提案

---

## 1. スコープ

1. 外注先を登録し、検査項目ごとに行き先(院内 / どの外注先)を決める
2. オーダーに行き先を焼き付け、入力画面・一覧・ラベルで外注と分かるようにする
3. 同じ検体でも行き先が違えば採取管を分ける
4. 外注分の提出を記録し、外注伝票を刷り、結果の未着を一覧する
5. 結果の実施施設に外注先を残す

### 含めないもの

- **外注先への依頼ファイルの出力と CSV の結果取込**。相手先の仕様が決まってから(`docs/lab-result-import-design.md` §9-1)。
- **外注締切・依頼可能曜日のチェック**(`docs/functional-gap-backlog.md` の運用チェック)。
- **同一検体の複数本採取の一般化**(`docs/lab-backlog.md` C-4)。分けるのは行き先の違いだけで、本数の指定は持たない。

## 2. 段階

| 段階 | 内容 | 状態 |
|---|---|---|
| 1 | 外注先の登録、項目ごとの外注先、施設の既定の外注先 | 実装済み(2026-11-23) |
| 2 | オーダーの明細に行き先を焼き付け、入力画面・カード・詳細・検体検査一覧に表示 | 実装済み(2026-11-23) |
| 3 | 採取管を行き先で分ける、ラベルに外注先を刷る | 実装済み(2026-11-23) |
| 4 | 外注検査の画面(提出待ち / 結果未着)、提出の記録、外注伝票 | 実装済み(2026-11-23) |
| 5 | 結果の実施施設(取込元の外注先・手入力の初期値・内容表示) | 実装済み(2026-11-23) |

## 3. 外注先(段階 1)

**［事実］** 連携先(他院)は上流の Organization で、自院は施設設定の `self_organization_id` が指す 1 件
(`docs/features/facility.md`)。HL7 の `organization-type` に検査センターを表すコードは無い。上流の
`Organization?type=` は `Organization.type` のどの要素のどの coding にも当たる(`resource_tokens`)。

**［提案］** 外注先は連携先の Organization に**検査委託先の印**を付けたもの。専用のテーブルは作らない。

- 印は `Organization.type` の 2 つ目の要素に、ローカルの
  `http://fhir-client.local/CodeSystem/organization-role` / `clinical-lab` で持つ。1 つ目の種別
  (`organization-type`)とは独立で、医療機関が検査を受託する場合も表せる。
- 画面は連携先医療機関の登録・編集の「検査委託先」のチェック。自院の画面には出さない。
- 選択肢は `Organization?type=…|clinical-lab&active=true`(`useClinicalLabOptions`)。

## 4. 項目ごとの行き先(段階 1)

オーダー項目マスタ(`master_lab_order_items`)が持つ。

| 列 | 内容 |
|---|---|
| `execution_type` | `in_house`(院内)/ `outsourced`(外注)/ 空(未設定 = 院内として扱う) |
| `outsource_organization_id` | 外注先の Organization.id。空なら施設の既定の外注先。外注以外では保存時に空にする |

施設設定 `lab_outsource.default_organization_id` が既定の外注先。行き先は
`outsourceOrganizationIdOf`(`fhir/labOutsourceHelpers.ts`)で決まる: 外注でなければ空、外注なら
項目の外注先、無ければ施設の既定。どちらも無い外注項目は行き先が空になり、院内と同じ扱いで登録する
(既定の外注先を決めていない施設で、外注の印だけ付いた項目のオーダーを止めないため)。

## 5. オーダーへの焼き付け(段階 2)

明細の `ServiceRequest.performer` に外注先の Organization(`reference` と名称の `display`)を入れる。
院内は空のまま。既存のオーダーは `performer` が無いので院内として読める(移行は要らない)。未着の一覧を
1 回の検索で読めるよう、ヘッダにも明細の外注先を重複なしで写す(§7)。

- 行き先を決めるのはオーダー入力フォーム(`LabOrderForm` の `routedItems`)。新しく登録する明細(id 無し)に
  限り、登録時点のマスタと施設設定で決める。セット・パス・DO から来た明細も id が無いので同じ経路を通り、
  保存してあった行き先ではなく現在のマスタに従う。
- 登録済みの明細(id あり)は焼き付けた行き先を保つ。編集で項目を足すと、足した明細だけ現在のマスタで決まる。
- マスタ・施設設定・外注先の一覧を読み終えるまでは登録を止める(読み込み前に登録して院内扱いになるのを防ぐ)。
- 読み出しは `labOrderItems` が `outsourceOrganizationId` / `outsourceOrganizationName` に入れる。
  表示は `LabOutsourceBadge`、絞り込みは検体検査一覧の「実施区分」(画面側。1 日ぶんを読んだ後に絞る)。

## 6. 採取管の分割(段階 3)

採取管 1 本 = 検体グループ(GP)1 つ。グループのキーは「検体 + 採取管 + 行き先」で、同じ検体でも院内で測る分と
外注に出す分、外注先が違う分は別の GP・別の管・別のラベルになる。

- **グルーピング**は frontend の `groupBySpecimen` と backend の `LabLabelReport#build_groups` が同じ規則で行う。
  行き先は末端の明細の `performer` で決める(規則の全体は `docs/lab-label-design.md` §2)。並びは検体コード順、同じ検体は
  院内の管が先、外注は外注先の id 順。
- **パネルの構成項目**は項目ごとの行き先を持つ。外注に出すパネルの構成項目だけは、パネルの外注先に合わせる
  (`labOrderSelection` の `resolveLabLines`)。
- **管の行き先**は管(ラベルの `Specimen`)の `identifier`
  (`http://fhir-client.local/IdSystem/lab-tube-destination`、値は外注先の Organization.id)に持つ。
  院内の管には付けない。識別子の無い既存の管は院内の管として読める(移行は要らない)。
- **二重発行の防止**は管の鍵(`identifier` の `http://fhir-client.local/IdSystem/lab-tube-key`、値は
  「オーダー id/検体/採取管/外注先 id」)を `If-None-Exist` の条件にする。上流は `Specimen` を採取管で検索できないため、
  鍵を管に持たせる。
- **発行済み・到着の判定**は検体・採取管・行き先で管を突き合わせる(`tubeMatchesGroup`)。到着確認で
  実施済へ進むのは、院内の管も外注の管も全部そろったとき。
- **ラベル**は外注の管に「外注」の印を刷り、項目の並びの頭に外注先の名称を付ける
  (`docs/report-mappings/lab-label-01.md`)。
- **見出し**は「血清（生化学用分離剤入り管）外注: 検査センター」の形(`specimenGroupLabel`)。

### 既に発行した管があるオーダー

外注先の焼き付け(段階 2)より前のオーダーは明細に行き先が無いので、これまでどおり検体ごとに 1 本。
段階 2 と段階 3 の間に登録して発行まで済ませたオーダーだけ、発行済みの管(識別子なし)が院内の管として
読まれ、外注分は未発行の管として新しく発行される。

結果登録がラベルの管を引くとき(`labResultHelpers` の `planSpecimens`)も材料と行き先の両方で突き合わせる
(段階 5。§8)。

## 7. 提出と未着(段階 4)

**［事実］** 上流の `Specimen` 検索は `identifier` / `accession` / `status` / `type` / `subject` /
`request` / `collected` で、拡張は引けない。`ServiceRequest?performer=` は対応している。

- **画面**は「部門業務 > 臨床検査部門 > 外注検査」(`/lab-outsource`、`pages/LabOutsourcePage.tsx`)。
  外注に出す管を 1 本 1 行で並べる。
- **読み込み**(`useLabOutsourceWorklist`)はヘッダの `ServiceRequest?performer={外注先}` を検査日の期間
  (`occurrence=ge…&occurrence=le…`)で引き、検体検査一覧と同じく明細・管・進捗・結果を添えてもらう。
  外注先が「すべて」のときは検査委託先の id をカンマ OR で渡す。期間の初期値は今日までの 30 日。
- **提出**は管の `Specimen` のローカル拡張に書く(`lab-outsource-shipped-at` = 日時、
  `lab-outsource-shipment-recorder` = 記録したユーザー)。選んだ管を 1 つの transaction で書き、取消は
  拡張を外す。到着の記録(`receivedTime`)とは独立で、到着を待たずに提出できる。
- **状況**は読んだ後に画面側で決める(`labOutsourceTubes`)。中止のオーダーは出さない。

  | 状況 | 条件 |
  |---|---|
  | ラベル未発行 | 管の `Specimen` が無い(提出を記録できない) |
  | 提出待ち | 発行済みで、提出の記録が無い |
  | 結果未着 | 提出済みで、オーダーの検査結果が確定していない(結果なし・登録中・中間報告) |
  | 結果済 | オーダーの検査結果が確定している(`final` / `amended` / `corrected` / `appended`) |

- **結果が着いたか**は管ごとに見る。読み込みに `_include:iterate=DiagnosticReport:result` を足して結果の
  項目(Observation)を添えてもらい、その管の `Specimen` を参照する確定した項目(`final` / `amended` /
  `corrected` / `appended`)があれば結果済。院内の項目だけ先に確定しても、外注の管は結果未着に残る。
  外注先が一部の項目だけ先に返したときも、1 項目でも着けば結果済になる(項目単位の未着は追わない)。
- **外注伝票**は印刷用の別タブ(`/lab-outsource-slip`、`pages/LabOutsourceSlipPage.tsx`)。外注先 1 つ・
  提出日 1 日ぶんの提出済みの管を並べる(採取番号・患者・検査日・検体・検査項目)。A4 縦。
  PDF の帳票(`.tlf`)にしなかったのは、行数が日によって変わる一覧で、様式も外注先ごとに決まっていないため。
**［事実］** `ServiceRequest?performer=` はカンマ OR が効き、型を省いた id は Organization として引ける
(2026-11-23 に開発の上流で確認)。

## 8. 結果の実施施設(段階 5)

`DiagnosticReport.performer` は自院とログインユーザー(従来どおり)。1 件のオーダーに院内と外注の項目が
混ざるので、外注先は項目単位で持つ。

- **外注の項目**は `Observation.performer` に外注先の Organization(`reference` と名称の `display`)を入れる。
  院内の項目は `performer` を持たない(実施施設はレポートの自院に従う)。読み出しは `observationOutsourceOf`。
- **行の行き先**(`LabResultLineValues.outsourceOrganizationId` / `Name`)の出どころ:
  - 手入力でオーダーから展開した行は、明細に焼き付けた行き先(`useLabOrderResultLines`)。オーダーを選び直して
    展開し直したときも、行き先は展開側(オーダー)に合わせる。
  - 取込は取込バッチの外注先(`lab_result_imports.outsource_organization_id`。取込画面で「院内」か検査委託先を
    選ぶ)。既存の結果へ追記するときも、差し替えた行の行き先は取り込んだ側に合わせる。
  - 画面で足した行、オーダーに紐付かない結果、DO で作った結果は院内。
  - 編集は保存済みの `Observation.performer` を読み直して保つ。
- **検体**: 結果の項目が参照する `Specimen` は材料と行き先の組で決める。ラベルの管があれば検体と行き先が
  同じ管を参照し、無ければ結果側で作る Specimen にも行き先の `identifier` を付ける(更新時の使い回しも
  材料と行き先の組で引く)。これで同じ血清の院内の管と外注の管を取り違えない。
- **表示**: 登録画面と内容表示で、外注の項目の名前の後ろに「外注」の印を付ける(外注先の名称はツールチップ)。
  検査共通には何も足さない。実施者(ログインユーザー)は保存するが画面には出さない。
- **検査結果報告書(PDF)** にはまだ印を出していない。
