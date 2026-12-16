# モダリティ連携と PACS の設計

**状態: 設計のみ(未実装、2026-12-17)。** `docs/rad-backlog.md` の F-1(ImagingStudy と PACS 連携)・
D-4(線量の自動取得)・G-7(Accession Number の採番)と、`docs/imaging-design.md` §6-1(オーダー・
読影レポートとの紐付け)をまとめて解く。

本文中の区別:
- **［事実］** = DICOM / FHIR R4 / JP Core の仕様、製品の公式文書、またはこのリポジトリ・上流の実装で確認した内容
- **［導出］** = 事実から論理的に導ける内容
- **［提案］** = 本ドキュメントの設計提案
- **［未確認］** = 公式文書で確かめられなかった内容。実装の前に実機で確かめる

---

## 1. 何を解く機能か

［事実］いまの放射線は「撮影装置・PACS とは接続しない」前提で動いている(`docs/order-flows/rad.md`)。

- 撮影装置には、技師が患者番号・氏名・検査内容を手で打ち込む。
- 院内で撮った画像の置き場が無い。「DICOMビューア」タブは持ち込みの CD だけを扱い、オーダーと結び付かない。
- 線量は実施入力に手で入れる。記録率は運用しだいになる(`docs/rad-result-design.md` §8.4-1)。
- 読影レポートの `imagingStudy` は空で、レポートから画像を開けない。

［提案］次の 4 つを足す。

| # | 足すもの | 解けること |
|---|---|---|
| 1 | **ワークリスト(MWL)**: オーダーを撮影装置に配る | 患者・検査の手入力と取り違えが無くなる。画像に Accession Number が載る |
| 2 | **PACS**: 院内で撮った画像を保管し、DICOMweb で配る | 画像の置き場ができる |
| 3 | **画像の到着の取込**: 届いたスタディを `ImagingStudy` にしてオーダーに結ぶ | カルテのカード・放射線検査一覧・読影レポートから画像を開ける |
| 4 | **線量レポート(RDSR)の取込** | 実施入力の線量欄に実測値が初期値で入る |

範囲外(§12 に申し送り):

- MPPS(撮影の開始・終了の通知)。§9 に理由を書く。
- 読影ビューアとしての機能(ハンギングプロトコル・MPR・比較読影の同期)。ビューアは今の部品のまま。
- 他院への画像提供(PDI の書き出し)、匿名化、Q/R(他の PACS からの取り寄せ)。
- 放射線以外の画像(内視鏡・超音波・生理検査)。器は共用できるが、対象の種別は放射線だけで始める。

---

## 2. 全体の形

```
┌─ 院内 LAN ───────────────────────────────────────────────────────────┐
│                                                                       │
│  撮影装置 ──C-FIND(MWL)──▶ ┌──────────────┐                           │
│           ──C-STORE─────▶ │   Orthanc    │◀─ REST(/worklists・/changes) │
│                           │ (PACS + MWL) │        │                    │
│                           └──────┬───────┘   fhir-client-agent         │
│                     DICOMweb     │           (AGENT_ADAPTER=pacs-orthanc)│
│  ブラウザ ◀──HTTPS(TLS+CORS)── リバースプロキシ      │                    │
│     │                                             │ 外向き HTTPS のみ   │
└─────┼─────────────────────────────────────────────┼────────────────────┘
      │ カルテの画面                                  ▼
      ▼                              GET  /integrations/pacs/worklist
  fhir-client(frontend / backend) ◀─ POST /integrations/pacs/studies
      │
      ▼
  上流 FHIR(ServiceRequest / Task / ImagingStudy / Procedure / Observation)
```

守っていること:

- **画像の実体は院内から出さない。** クラウド(backend・上流)へ行くのはメタ情報だけ。
- **エージェントは待ち受けない。** DICOM の待ち受け(MWL・Storage)は Orthanc が持ち、エージェントは
  Orthanc の REST とカルテの間を運ぶだけ。`fhir-client-agent` の原則(外向きのみ・待ち受けポート無し)は変わらない。
- **変換は backend、運搬はエージェント。** FHIR ⇄ DICOM 属性の対応づけ、患者・オーダーの照合、RDSR の読み取りは
  マスタと rspec がある backend に置く(SS-MIX2 と同じ分担、`docs/ssmix2-export-design.md` §1)。
- **上流に置く FHIR リソースを backend の表に写さない。** backend が持つのは、到着したスタディの照合の台帳だけ(§6.3)。

---

## 3. 構成の判断

### 3.1 PACS は Orthanc を置く(作らない)

［事実］Orthanc は DICOM の保管(C-STORE の受け口)と REST API を持つオープンソースの PACS。公式の Docker イメージ
(`orthancteam/orthanc`)に次のプラグインが入っており、環境変数で有効にできる。

| プラグイン | 環境変数 | 使うもの |
|---|---|---|
| DICOMweb | `DICOM_WEB_PLUGIN_ENABLED` | WADO-URI / WADO-RS / QIDO-RS / STOW-RS。既定の根は `/dicom-web/`、WADO-URI は `/wado` |
| Worklists | `WORKLISTS_PLUGIN_ENABLED` | MWL の C-FIND に答える。ワークリストは REST(`POST /worklists/create`)で作れる |
| Authorization | `AUTHORIZATION_PLUGIN_ENABLED` | REST 要求ごとに外部の Web サービスへ可否を問い合わせる |
| PostgreSQL | `POSTGRESQL_PLUGIN_ENABLED` | 索引を PostgreSQL に置く |

既定のポートは HTTP 8042 / DICOM 4242。

［提案］PACS は Orthanc をそのまま使い、このプロジェクトでは**書かない**。書くのは「カルテと Orthanc の間」だけ。
［導出］`docs/imaging-design.md` §2.1 が「将来ほんものの PACS に繋ぐときは、画像の取得先を差し替えればよい」と
していた、その差し替え先になる。

採らなかった案:

- **エージェント(Go)に DICOM の通信(DIMSE)を自前で持つ**。MWL の応答・Storage の受け口・保管・索引・DICOMweb を
  すべて書くことになり、PACS を 1 つ作るのと同じになる。エージェントが院内 LAN で待ち受けることにもなる。
- **dcm4chee-arc**。MWL・MPPS・保管がそろうが、WildFly・LDAP・PostgreSQL の構成で、開発環境にも導入先にも重い。
  MPPS が必須になったときの乗り換え先としては残す(§9)。
- **画像をすべてクラウド(今の backend の B2)に上げる**。ビューアは今のまま動くが、CT 1 件で 150MB 前後
  (`docs/imaging-design.md` §2.1)、1 日あたり数 GB〜数十 GB が上り回線とストレージに載る。撮影から表示までの
  遅れも回線しだいになる。
- **施設が既に持っている他社 PACS に直接繋ぐ**。ワークリストの受け渡し方が製品ごとに違う(HL7 の ORM を受ける、
  DB に書く、など)。必要になったらエージェントのアダプタを足す(§10)。カルテ側は変えない。

### 3.2 連携はエージェントのアダプタにする

［提案］`fhir-client-agent` に `AGENT_ADAPTER=pacs-orthanc` を足す(1 プロセス 1 連携。日レセ・SS-MIX2 とは別プロセス)。
向きは 2 つある。

| 向き | やること | 既存の雛形 |
|---|---|---|
| カルテ → Orthanc | ワークリストを取りに行き、Orthanc のワークリストと差分で揃える | `ssmix2-storage`(取りに行く) |
| Orthanc → カルテ | `/changes` を追い、届いたスタディの要約をカルテへ送る | `orca-push`(送れなければ spool) |

［事実］上流は Subscription に未対応(`docs/functional-gap-backlog.md` §5.5)。［導出］オーダーの変化を
外へ押し出す仕組みは無いので、ワークリストは「取りに来てもらう」形になる。

### 3.3 backend の入口

［提案］`Integrations::ExternalSystems::DEFINITIONS` に `pacs`(ラベル「画像管理(PACS)」、`sections: %i[inbound_token]`)を
1 要素足す。有効・無効と設定値は施設設定 `pacs` に持つ(SS-MIX2 と同じ切り分け)。

| キー | 既定 | 内容 |
|---|---|---|
| `enabled` | false | 連携するか |
| `viewer_base_url` | "" | **ブラウザから見た** DICOMweb の URL(例 `https://pacs.hospital.example/`)。有効のとき必須 |
| `worklist_scope` | `accepted` | ワークリストに載せる状態。`accepted`(受付済だけ)/ `scheduled`(依頼済も) |
| `worklist_days` | 0 | 撮影日が当日から前後何日のオーダーを載せるか |
| `patient_name_charset` | `iso2022` | 患者名の出し方。`iso2022`(ローマ字 = 漢字 = カナ)/ `ascii`(ローマ字だけ) |

新しいトップレベルパスは増えない(`/integrations/` と `/imaging` は `vite.config.ts` と `render.yaml` に既にある)。

---

## 4. Accession Number と Study Instance UID

### 4.1 Accession Number(G-7)

［事実］オーダーの `identifier` は明細の連番(`rad-order-item-number`)だけで、検査 1 件を外に示す番号が無い。
DICOM の Accession Number(0008,0050)は VR が SH で、16 文字まで。

［提案］**ヘッダの ServiceRequest に採番する。** system は `http://fhir-client.local/IdSystem/rad-accession-number`、
`type` は `ACSN`(`http://terminology.hl7.org/CodeSystem/v2-0203`)。値は上流の `$next-identifier` の連番を
前ゼロ 10 桁にしたもの(数字だけ。バーコードと古い装置の入力制限に合わせる)。

- 採番は**オーダーの登録時**。番号を取ってから transaction を送る(病理の受付番号と同じ流れ)。
- 連携より前に登録されたオーダーは番号を持たない。**受付のとき**に無ければ採番して、Task の更新と同じ transaction で書く。
- 連携が無効の施設でも採番する。検査依頼票(`docs/rad-backlog.md` C-3)のバーコードが同じ番号を使える。

### 4.2 単位の対応

［事実］ヘッダ 1 件に GP(単独で選んだ撮影項目、またはセットの親)が 1 つ以上ぶら下がる。CT・MRI は 1 ヘッダ 1 GP、
複数の GP が同居するのは単純撮影だけ(`master_rad_items.groupable`)。

| DICOM | カルテ | 値 |
|---|---|---|
| Accession Number | ヘッダ ServiceRequest | §4.1 の番号 |
| Requested Procedure | GP の明細 ServiceRequest | Requested Procedure ID = `<Accession Number>-<明細の連番>` |
| Scheduled Procedure Step | GP と 1 対 1 | SPS ID = Requested Procedure ID と同じ |
| Study | GP と 1 対 1 | Study Instance UID は §4.3 |

［導出］単純撮影で「胸部」「腹部」を 1 オーダーで出すと、同じ Accession Number のスタディが 2 つできる。
オーダーとの突き合わせは Accession Number で足り、GP との対応は Study Instance UID か Requested Procedure ID で付く。

### 4.3 Study Instance UID

［事実］ワークリストで Study Instance UID(0020,000D)を配り、装置がそれを画像に載せるのが IHE の予定検査の流れ。
この UID は発番する側(オーダーを持つシステム)が決める正規の値で、`docs/rad-backlog.md` F-1 が戒めた
「実機と突き合わせられない UID の捏造」には当たらない。UID は 64 文字までで、UUID を 10 進にして `2.25.` の
後ろに置く形は DICOM(PS3.5 付録 B.2)が認めている。

［提案］**GP の ServiceRequest の id(UUID)から `2.25.<10 進>` を導く。** 表を持たずに毎回同じ値が出るので、
ワークリストを作り直しても変わらない。

- 配った UID を使わず自分で振る装置がある。**照合の第一の鍵は Accession Number** とし、UID は GP を決める補助にする。
- `ImagingStudy` を作るのは画像が届いてから。UID を配っただけの段階では作らない(実体の無い `ImagingStudy` を置かない)。

---

## 5. ワークリスト(MWL)

### 5.1 何を載せるか

［提案］放射線オーダーのうち、次をすべて満たす GP を 1 行にする。

- 進捗 Task が `worklist_scope` の状態(既定は**受付済**だけ)。実施済・中止は載せない。
- 撮影日が当日(± `worklist_days`)。日付未定は載せない。
- 撮影項目に DICOM のモダリティが決まっている(§5.2)。

［導出］既定を受付済だけにするのは、「受付を飛ばして実施はできない」という今の約束と揃えるため。装置の一覧に
出るのは放射線部に来ている患者だけになり、選び違いが減る。受付を使わない運用の施設は `scheduled` にする。

### 5.2 マスタに足すもの

| 場所 | 足すもの | 理由 |
|---|---|---|
| `master_rad_items` | `dicom_modality`(`CT` / `MR` / `CR` / `DX` / `XA` / `RF` / `NM` / `MG` / `US` …) | ［事実］今あるのは JJ1017 の種別 1 桁(`modality_code`)で、DICOM のモダリティではない。空なら連携しない項目 |
| 撮影室の `Location` | `identifier`(system `http://fhir-client.local/IdSystem/dicom-ae-title`) | Scheduled Station AE Title。予約で押さえた撮影室の装置にだけ出すため |

- `dicom_modality` の初期値は JJ1017 の種別から埋める(対応表は backend に持ち、項目ごとに直せる)。
- 撮影室 1 つに装置 1 台の前提。1 室に複数の装置がある施設が出たら、装置を上流の `Device`(`location` = 撮影室)に移す。
- 予約の無い検査は撮影室が無いので AE タイトルを空にし、モダリティだけで絞らせる。

### 5.3 属性の対応

| DICOM 属性 | 出どころ |
|---|---|
| Patient ID (0010,0020) | 患者番号(`Patient.identifier`) |
| Patient's Name (0010,0010) | `ローマ字=漢字=カナ`(§5.4) |
| Birth Date / Sex | `Patient.birthDate` / `gender`(M / F / O) |
| Accession Number (0008,0050) | §4.1 |
| Study Instance UID (0020,000D) | §4.3 |
| Requested Procedure ID / Description | §4.2 / GP の `code.text` |
| Requested Procedure Code Sequence | GP の `code.coding` の JJ1017-16M |
| Requesting Physician / Referring Physician's Name | 依頼医 |
| Requesting Service | 依頼科 |
| Admitting Diagnoses Description | 依頼病名 |
| Requested Procedure Comments | 検査目的・特別指示 |
| Medical Alerts / Allergies / Pregnancy Status | 診療上の注意(Flag)・アレルギー・妊娠。放射線検査一覧のドロワーと同じ出どころ |
| **Scheduled Procedure Step Sequence** | |
| 　Modality (0008,0060) | `master_rad_items.dicom_modality` |
| 　Scheduled Station AE Title (0040,0001) | 撮影室の `Location.identifier` |
| 　SPS Start Date / Time | 撮影日・時刻(予約があれば枠の開始) |
| 　SPS ID / Description | §4.2 / GP の `code.text` |
| 　Scheduled Protocol Code Sequence | JJ1017-16M(前半 16 桁)。後半 16S は Protocol Context Sequence |
| 　Scheduled Performing Physician's Name | 空 |

［事実］JJ1017 の 32 桁を 16M / 16S に分けて併記してあるのは、DICOM の符号値が 16 バイト上限で、受け手が前半を
予約済みプロトコル符号、後半をプロトコルコンテキストに載せるため(`docs/rad-order-master-design.md` §9.1)。
［導出］ワークリストはこの併記をそのまま使える。

### 5.4 患者名の文字

［事実］カルテの患者名は漢字とカナ(`iso21090-EN-representation` の IDE / SYL)で、ローマ字は持たない。
DICOM の PN は `英字=漢字=カナ` の 3 成分で、日本語は Specific Character Set に `ISO 2022 IR 87` などを指定して載せる。

［提案］

- ローマ字はカナからヘボン式で起こす(backend。姓^名)。
- 既定は `\ISO 2022 IR 87` を指定して 3 成分を出す。カナは全角で出す(半角カナの IR 13 は使わない)。
- 日本語を表示できない装置のために、`patient_name_charset = ascii` でローマ字だけにできる。

［未確認］Orthanc のワークリスト作成 API が ISO 2022 の文字集合をどう受け、C-FIND の応答でどう符号化するかは、
公式文書に記載を見つけられなかった。**第 1 段階の最初に実機で確かめる**(§13)。通らなければ `ascii` を既定にする。

### 5.5 受け渡し

`GET /integrations/pacs/worklist`(Bearer = 受信トークン)が、**いま載せるべき全量**を返す。

```json
{ "enabled": true, "generation": "2026-12-17T10:16:03+09:00",
  "items": [ { "key": "0000001234-1", "tags": { "PatientID": "00002", "AccessionNumber": "0000001234",
               "StudyInstanceUID": "2.25.…", "ScheduledProcedureStepSequence": [ { "Modality": "CT", … } ] } } ] }
```

- エージェントは Orthanc の `GET /worklists/` と突き合わせ、無いものを作り、消えたものを消す。
  ［事実］Orthanc の API に更新は無い(作成・取得・一覧・削除)。内容が変わった行は消して作り直す。
- エージェントは状態を持たない。突き合わせの鍵は `key`(= Requested Procedure ID)と `tags` の内容。
- Orthanc 側は `SaveInOrthancDatabase: true`。`SetStudyInstanceUidIfMissing` は使わない(UID はカルテが決める)。
  `DeleteWorklistsOnStableStudy` は切る(消すのはカルテの状態が決める。実施済になれば全量から外れる)。
- ［事実］`FilterIssuerAet` を入れると、照会してきた装置の AE タイトルで絞れる(Scheduled Station AE Title を
  条件に入れない装置がある)。施設の装置に合わせて決める。

上流への負荷:

［事実］本番のレート制限は 1,500 件/分を全利用者で共有する。［提案］ポーリングは 10 秒間隔のまま、backend は
**放射線の書き込みが中継を通ったとき**か**前回から 60 秒たったとき**だけ上流を読み直し、それ以外は前回の結果を返す
(印は `FhirProxyController#relay` で付ける。SS-MIX2 の `Recorder` と同じ場所)。読み直しは Task の検索 1 本に
オーダー・患者・予約を `_include` で添える。

---

## 6. 画像の到着

### 6.1 エージェントが送るもの

［事実］Orthanc の `/changes` は変更の通し番号つきの記録で、`since` で続きから読める。スタディにしばらく新しい
インスタンスが届かないと `StableStudy` が載る(待ち時間は `StableAge`)。

［提案］エージェントは `StableStudy` を追い(読んだ番号は spool のフォルダに保存)、スタディごとに要約を作って
`POST /integrations/pacs/studies` へ送る。送れなければ spool に退避して順に送り直す(`orca-push` と同じ)。

```json
{ "study_instance_uid": "2.25.…", "accession_number": "0000001234", "requested_procedure_id": "0000001234-1",
  "patient_id": "00002", "patient_name": "TEST^TARO=テスト^太郎=テスト^タロウ", "patient_birth_date": "1970-01-01",
  "study_date": "2026-12-17", "study_time": "101603", "description": "胸部CT",
  "series": [ { "uid": "…", "number": 1, "modality": "CT", "description": "…", "body_part": "CHEST",
                "instances": [ { "uid": "…", "sop_class": "…", "number": 1, "frames": 1 } ] } ],
  "dose_reports": [ { "sop_instance_uid": "…", "sop_class": "1.2.840.10008.5.1.4.1.1.88.67", "dataset": { … } } ] }
```

- 同じスタディにあとから画像が足されると `StableStudy` がもう一度載る。送り直しは同じ形の全量で、backend は置き換える。
- `dose_reports` は §7。

### 6.2 照合

backend は次の順に確かめる。

1. **患者**: Patient ID を患者番号としてカルテの患者を引く。生年月日が違えば別人とみなす(レセコン取込の
   本人確認と同じ考え方)。
2. **オーダー**: Accession Number でヘッダを引く。患者がオーダーの患者と同じこと。
3. **GP**: Requested Procedure ID、無ければ Study Instance UID で明細を決める。決まらなければヘッダまで。

| 結果 | 扱い |
|---|---|
| 患者もオーダーも決まった | `ImagingStudy` を置く(§6.4)。台帳は `matched` |
| 患者は決まったがオーダーが無い(緊急で手入力した撮影など) | `ImagingStudy` を患者だけに結んで置く。台帳は `patient_only`。放射線検査一覧の「未照合」に出す |
| 患者が決まらない・食い違う | `ImagingStudy` を作らない。台帳は `unmatched`。通知「画像の患者が不一致」を放射線部のチームあてに出す |

### 6.3 台帳(backend `pacs_studies`)

1 行 = PACS に届いたスタディ 1 件。`study_instance_uid`(一意)、`accession_number`、`requested_procedure_id`、
DICOM 側の患者 ID・患者名(`encrypts`)、`state`、`patient_id`・`service_request_id`(照合の結果)、
`doses jsonb`(§7 で読み取った値)、`received_at`。

［導出］backend に表を持つ理由は 2 つ。患者が決まらないスタディは上流に置けない(`ImagingStudy.subject` は 1..1)。
読み取った線量は、実施記録ができる前に届くことがあり、置き場が要る(§7)。FHIR リソースの写しではない。

「未照合」の行からは、患者とオーダーを選んで結べる(`ImagingStudy` を置き直すだけ。**PACS の中の DICOM のタグは
書き換えない**)。

### 6.4 `ImagingStudy`

［提案］`ImagingStudyBuilder` に「PACS から届いた要約」を入力にする経路を足す。置き方は今と同じ
`PUT /ImagingStudy?identifier=urn:dicom:uid|urn:oid:<Study UID>`。`docs/imaging-design.md` §2.4 の表との差分だけを書く。

| 要素 | 値 |
|---|---|
| `identifier` | Study Instance UID と Accession Number(type `ACSN`、system は §4.1) |
| `basedOn` | ヘッダの ServiceRequest。GP が決まればその明細も |
| `procedureReference` | そのオーダーの実施のハブ(あれば)。無ければ実施入力の登録時に足す |
| `extension` | `http://fhir-client.local/StructureDefinition/imaging-store` = `pacs`(実体が院内の PACS にある印)。持ち込みの `imaging-source` は付けない |

- ［事実］R4 で Procedure と ImagingStudy を直接つなぐ経路は `procedureReference` だけ(`docs/rad-result-design.md` §7-1)。
- ［事実］上流に `Endpoint` は無い。［提案］実体の所在は URL でなく印で持ち、URL は施設設定の `viewer_base_url` から
  組む(URL の体系を変えても `ImagingStudy` を書き直さない。`docs/imaging-design.md` §2.4 と同じ判断)。
- 読影レポートの `DiagnosticReport.imagingStudy` は、レポートを保存するときに画面が入れる。届いたときに backend が
  既存のレポートを書き換えることはしない(版が上がり、編集中の画面と衝突する)。表示は `ImagingStudy?basedon=` で
  引けるので、古いレポートに参照が無くても画像は開ける。

### 6.5 進捗は自動で変えない

［提案］画像が届いても、進捗 Task は**実施済にしない**。

［導出］実施入力には造影剤・器材・コメントという人が入れる内容があり、実施済は会計送信の起点でもある。
画像の到着は「撮った」ことは示すが「入力が終わった」ことは示さない。代わりに、放射線検査一覧の行に
「画像あり」の印を出し、受付済のまま画像が届いている行を見分けられるようにする。

［提案］例外は、撮影項目マスタで「実施入力なし」の項目だけのオーダー。到着で実施済にしてよい(第 3 段階)。
このとき実施のハブ Procedure も作れば、照射録の欠け(`docs/rad-result-design.md` §8.4-4)も解ける。

---

## 7. 線量(RDSR)

［事実］装置は線量レポートを DICOM の SR として、画像と同じスタディに C-STORE で送る。SOP Class は
X-Ray Radiation Dose SR(`1.2.840.10008.5.1.4.1.1.88.67`)と Radiopharmaceutical Radiation Dose SR(`…88.68`)。

［提案］エージェントはこの SOP Class のインスタンスだけ、データセットを JSON のまま `dose_reports` に載せる。
**読み取りは backend**(`Pacs::DoseReport`)で、内容の木から次を取り出して台帳の `doses` に入れる。

| 実施入力の項目(`rad-dose`) | RDSR の値(DCM のコード) | 単位の換算 |
|---|---|---|
| `dlp` | CT Dose Length Product Total(113813) | mGy·cm のまま |
| `ctdivol` | 照射イベントごとの Mean CTDIvol(113830)の最大 | mGy のまま |
| `dap` | Dose Area Product Total(113722) | RDSR は Gy·m²。実施入力は Gy·cm² なので 10⁴ 倍 |
| `fluoroscopy-time` | Total Fluoro Time(113730) | 秒のまま |
| `activity` | Administered activity(核医学の RDSR) | MBq |

コードの値と単位は、実装のときに PS3.16 と実機のレポートで確かめる。

実施記録への入れ方:

- **実施入力を開いたとき**、台帳に値があれば線量欄の初期値にする。保存すると今と同じ `Observation`(`partOf` = ハブ)に
  なり、`code.coding` に DCM のコードを**追加**し、`method` に「線量レポート」を入れる(手入力と区別する)。
  ローカルコードは残すので、線量履歴・集計・照射録はそのまま読める(`docs/rad-backlog.md` D-4 の方針)。
- **実施済のあとで届いたとき**は書き換えない。一覧の行に「線量未反映」を出し、実施の編集で取り込む。
- 手入力欄は残す(RDSR を出さない装置がある)。

［導出］届いた時点で `Observation` を書かないのは、実施記録(ハブ)がまだ無いことが多く、あとで実施入力が
同じ線量をもう 1 組作ると集計が二重になるため。

---

## 8. 画像を見る

### 8.1 取得先

［提案］ビューア(`DicomViewerModal`)は、`ImagingStudy` の `imaging-store` で取得先を決める。

| 印 | 取得先 |
|---|---|
| 無し(持ち込み) | 今のまま backend の `/imaging/instances/<SOP UID>` |
| `pacs` | `<viewer_base_url>/wado?requestType=WADO&studyUID=…&seriesUID=…&objectUID=…&contentType=application/dicom` |

［導出］WADO-URI は「インスタンス 1 つを `.dcm` のまま返す」ので、今の `wadouri:` の読み込みを URL の差し替えだけで
使える。フレーム単位の取得(WADO-RS)は、大きなマルチフレームで要るようになってから足す
(`docs/imaging-design.md` §6-5 と同じ課題)。

### 8.2 ブラウザから院内の PACS へ届くための条件

［事実］カルテの画面は HTTPS で配られる。ブラウザは HTTPS のページから HTTP の URL を読ませない(混在コンテンツ)。
オリジンも別になるので、PACS 側が CORS のヘッダを返す必要がある。

［提案］Orthanc の前に**リバースプロキシ**(nginx か Caddy)を置き、次の 3 つを任せる。

1. **TLS**。院内の名前で証明書を持つ(院内 CA か、公開の証明書と院内 DNS)。
2. **CORS**。カルテのオリジンだけを許す。［未確認］Orthanc 自体が CORS のヘッダを返せるかは公式文書で
   確かめられなかった。プロキシで付ける前提にする。
3. 外に出すのは `/wado` と `/dicom-web/` の GET だけ。Orthanc の管理用の REST は院内サーバーの中に閉じる。

### 8.3 認可

［提案］短命のトークンで絞る。

1. ブラウザが `POST /imaging/pacs_tokens`(ログインセッション、`patient` を指定)でトークンをもらう。
   backend はその患者のカルテを開ける利用者にだけ出す。有効は数分、対象はその患者のスタディ。
2. ブラウザは WADO の URL にトークンを付ける(Orthanc の `TokenGetArguments`)。
3. Orthanc の Authorization プラグインが、要求ごとに `WebServiceTokenValidationUrl`(カルテの
   `POST /integrations/pacs/tokens/validate`)へ問い合わせる。backend はトークンと `dicom-uid`(スタディ)を見て
   `{ "granted": true, "validity": 60 }` を返す。

［事実］プラグインは、トークンを HTTP ヘッダか GET 引数から読み、DICOM リソースへの要求では `dicom-uid`・`level`・
`method`・`token-value` を JSON で送り、`granted` と `validity`(結果を覚えておく秒数)を受け取る。

［未確認］プラグインがカルテへ問い合わせるときに Bearer を付けられるか。付けられなければ、トークンを backend の
鍵で署名した形にして、検証をプロキシの中で完結させる(問い合わせ自体を無くす)。

［導出］院外(院内 LAN に届かない場所)からは、PACS の画像は開けない。カード・一覧の「画像」は出るが、
ビューアは「院内のネットワークからのみ表示できます」と出す。

### 8.4 画面

| 画面 | 足すもの |
|---|---|
| カルテの放射線オーダーのカード | 「画像」ボタン(そのオーダーの `ImagingStudy` があるとき)。ビューアを開く |
| 放射線検査一覧 | 行に「画像あり」「線量未反映」の印、ドロワーに「画像」。タブ「未照合」(§6.3) |
| 読影レポートの入力・表示 | 「画像」ボタン。保存時に `imagingStudy` を入れる |
| 「DICOMビューア」タブ | 持ち込みと院内の撮影を同じ表に並べる。「取込元」の列に院内 / 他院名。院内ぶんは削除できない |
| 管理 > 外部システム連携 > 画像管理(PACS) | 受信トークン、エージェントの最終アクセス、未照合の件数 |
| 施設設定 | §3.3 の `pacs` |
| マスタ > 放射線の撮影項目 / 場所 | §5.2 の `dicom_modality` / AE タイトル |

---

## 9. MPPS を第 1 段階に入れない理由

［事実］MPPS は、装置が撮影の開始と終了を通知する仕組み(N-CREATE / N-SET)。［未確認］Orthanc の公式文書
(機能一覧・DICOM の解説・ワークリストの FAQ)に MPPS の記載は見つからなかった。対応していない前提で設計する。

［導出］MPPS が無くても、ここで解きたいことは解ける。

| MPPS で分かること | 代わりの手段 |
|---|---|
| 撮影が終わった | 画像の到着(`StableStudy`) |
| 線量 | RDSR(§7)。MPPS の線量は要約で、RDSR のほうが詳しい |
| 撮影中である | 使わない。進捗に「撮影中」を足さない判断を維持(`docs/rad-backlog.md` E-6) |
| 中止された撮影 | 技師が一覧で中止にする(今のまま) |

［提案］必要になったときの入れ方は 2 つ。エージェントとは別の小さな常駐(MPPS の受け口だけ)を足すか、
PACS を dcm4chee-arc に替える。どちらもカルテ側の API は `POST /integrations/pacs/studies` と同じ形の
イベントを 1 種類足すだけで済むようにしておく。

---

## 10. エージェント(`../fhir-client-agent`)

`internal/adapter/pacsorthanc/` を足す。

| 変数 | 既定 | 内容 |
|---|---|---|
| `AGENT_ADAPTER` | — | `pacs-orthanc` |
| `KARTE_PACS_URL` | (必須) | `https://<カルテ>/integrations/pacs` |
| `KARTE_INBOUND_TOKEN` | (必須) | 管理 > 外部システム連携 > 画像管理(PACS) で発行 |
| `ORTHANC_URL` | `http://localhost:8042` | Orthanc の REST |
| `ORTHANC_USER` / `ORTHANC_PASSWORD` | — | Orthanc の Basic 認証 |
| `PACS_POLL_INTERVAL` | `10s` | ワークリストを取りに行く間隔と、`/changes` を読む間隔 |

- ワークリストの同期と `/changes` の追跡は、同じプロセスの中の 2 つのループ。
- `/healthz` には Orthanc への到達・最後に同期した時刻・spool の件数を出す。
- 他社の PACS に繋ぐときは、同じ 2 つの API(`worklist` を取りに行く・`studies` を送る)を使う別のアダプタを書く。
  カルテ側は変わらない。

---

## 11. 上流(`../fhir-server`)の変更

| # | 変更 | 理由 |
|---|---|---|
| 1 | `ImagingStudy` の検索に `basedon`(参照、ServiceRequest) | オーダーから画像を引く。［事実］今あるのは `identifier` / `status` / `modality` / `subject` / `encounter` / `started` |
| 2 | (任意)`Endpoint` | `ImagingStudy.endpoint` で実体の所在を標準の形で持てる。当面は拡張で足りるので `docs/server-improvement-backlog.md` に載せるだけ |

［事実］上流の検索は既定で lenient で、未対応のパラメータは黙殺されて全件が返る。［導出］`basedon` が入る前の
上流に対して使うと、患者をまたいだ全スタディが返る。**本番は fhir-server を先にデプロイ**する。

プロキシの許可リストは変えない(`ImagingStudy` は読み出し用に登録済み。書くのは backend)。

---

## 12. 段階分けと申し送り

| 段階 | 中身 | これだけで得られること |
|---|---|---|
| 0 | Accession Number の採番(§4.1) | 依頼票のバーコード。連携が無くても意味がある |
| 1 | 開発環境(§13)、ワークリスト(§5)、エージェントの片方向 | 装置での手入力が無くなる |
| 2 | 画像の到着(§6)、ビューアの取得先(§8)、上流の `basedon` | オーダー・レポートから画像を開ける |
| 3 | 線量(§7)、実施入力なしの項目の自動実施済(§6.5) | 線量の記録率が上がる。照射録の欠けが埋まる |

申し送り:

1. **持ち込みの画像を PACS に寄せるか**。今は backend(B2)に置いている。院内に PACS がある施設では、取込先を
   STOW-RS に替えれば置き場が 1 つになる。クラウドだけで使う施設は今のままがよいので、施設設定で選ぶ形になる。
2. **PACS のバックアップと容量**。Orthanc の運用(ディスク・退避)は施設の持ち物で、カルテは関知しない。
   導入の手引きに書く。
3. **患者の番号の付け替え**。仮番号から医事会計の番号に替わった患者(`docs/features/admin-integration.md`)は、
   PACS の中の画像が古い番号のままになる。`ImagingStudy` は患者の参照で結んでいるので表示は変わらないが、
   装置側の過去検査の検索では別人に見える。
4. **放射線以外の種別**。内視鏡・超音波・生理検査の装置も同じワークリストに載せられる。種別ごとに
   `dicom_modality` に当たる列を足すより先に、対象の決め方を `fhir/orderKinds.ts` の 1 列にできないかを考える。
5. **キー画像**(`docs/rad-backlog.md` A-4)。PACS の画像を読影レポートに貼る経路。ビューアの「画像保存」は
   取得先によらず動くので、まずはそれを使う。
6. **Storage Commitment**。装置が「保管された」ことを確かめてから自分の画像を消す仕組み。［未確認］Orthanc が
   受け側として対応しているかは公式文書で確かめられなかった。装置の設定で要るかを導入時に確かめる。

---

## 13. 開発環境と検証

［提案］`docker-compose.yml` に profile `pacs` を足す(日レセの `orca` と同じ扱いで、通常の開発では起動しない)。

| サービス | 中身 |
|---|---|
| `orthanc` | `orthancteam/orthanc`。DICOMweb・Worklists・Authorization を有効、DICOM 4242 / HTTP 8042 |
| `pacs-proxy` | Orthanc の前のリバースプロキシ(CORS。開発は HTTP のまま `localhost` で受ける) |
| `agent-pacs` | `../fhir-client-agent` を `AGENT_ADAPTER=pacs-orthanc` で起動 |

装置の役は DCMTK のコマンドで行う(コンテナで実行)。

- ワークリストの照会: `findscu -W`(モダリティ・日付・AE タイトルを条件に)
- 撮影の送信: 試料の DICOM(pydicom のテストデータ)のタグを `dcmodify` でワークリストの値
  (Patient ID・Accession Number・Study Instance UID)に書き換え、`storescu` で送る

**最初に確かめること**(設計の前提。結果しだいで §5.4・§8 を直す):

1. 日本語の患者名のワークリストが作れ、`findscu` で `ISO 2022 IR 87` のまま返ること。
2. Orthanc のワークリストに 100 件前後を載せて、差分の同期(作成・削除)が 1 周 10 秒に収まること。
3. プロキシ越しに、カルテのオリジンから `/wado` が読めること(CORS・トークン)。
4. Authorization プラグインの問い合わせに認証を付けられるか(§8.3)。

検証の観点:

- backend(rspec): ワークリストの組み立て(状態・日付・モダリティでの出し分け、複数 GP、日付未定を出さない)、
  Study Instance UID の導出が毎回同じこと、照合の 3 つの結果、同じスタディの送り直しで `ImagingStudy` が
  1 件のままであること、RDSR の読み取り(CT・血管撮影の試料)と単位の換算、トークンの検証(別の患者のスタディを拒む)。
- agent(go test): ワークリストの差分、`/changes` の続きからの再開、カルテに届かないときの spool。
- 画面: 受付 → `findscu` に出る → 送信 → 一覧に「画像あり」→ カード・レポートからビューアが開く → 実施入力の
  線量欄に値が入っている、の一巡。実施済・中止でワークリストから消えること。患者 ID を変えて送ると「未照合」に
  出て通知が立つこと。
- RDSR の試料は pydicom のテストデータに無い。公開の試料を別に用意する(リポジトリには入れない)。

---

## 14. 実装の差し込み点

| 層 | ファイル | 内容 |
|---|---|---|
| 上流 | `app/lib/fhir/search_definitions/imaging_study.rb` ほか | `basedon` |
| backend | `app/services/integrations/external_systems.rb` | 定義 `pacs` |
| backend | `app/models/facility_settings.rb` | 施設設定 `pacs` |
| backend | `db/migrate/*`、`app/models/pacs_study.rb` | 台帳、`master_rad_items.dicom_modality` |
| backend | `app/services/pacs/worklist_builder.rb` / `study_matcher.rb` / `dose_report.rb` / `viewer_token.rb` | 組み立て・照合・RDSR・トークン |
| backend | `app/services/imaging_study_builder.rb` / `imaging_study_publisher.rb` | PACS の要約からの組み立て |
| backend | `app/controllers/integrations/pacs/*`、`app/controllers/imaging/pacs_tokens_controller.rb` | API |
| backend | `app/controllers/fhir_proxy_controller.rb` | ワークリストの読み直しの印 |
| frontend | `fhir/radOrderHelpers.ts` | Accession Number の採番 |
| frontend | `fhir/imagingHelpers.ts` / `components/DicomViewerModal.tsx` / `DicomThumbnail.tsx` | 取得先の出し分け、トークン |
| frontend | 放射線のカード・`/rad-worklist`・読影レポート・`KarteImagingTab` | §8.4 |
| agent | `internal/adapter/pacsorthanc/` | §10 |
| 配備 | `docker-compose.yml` | profile `pacs` |
| 文書 | `docs/order-flows/rad.md`・`docs/features/lab.md`・`docs/features/admin-integration.md`・`docs/features/facility.md`・`docs/rad-backlog.md` | 実装した段階ごとに更新 |

雛形にする既存実装: SS-MIX2(取りに行く API・受信トークン・施設設定)、レセコン取込(本人確認と不一致の通知)、
持ち込み DICOM(`ImagingStudyBuilder`・ビューア)、病理の受付番号(`$next-identifier` での採番)。

---

## 付録: 確認した資料(2026-12-17)

- Orthanc Book「Worklists plugin」 https://orthanc.uclouvain.be/book/plugins/worklists-plugin-new.html
- 同「DICOMweb plugin」 https://orthanc.uclouvain.be/book/plugins/dicomweb.html
- 同「Advanced authorization plugin」 https://orthanc.uclouvain.be/book/plugins/authorization.html
- 同「REST API of Orthanc」 https://orthanc.uclouvain.be/book/users/rest.html
- 同「Terminology of advanced features」 https://orthanc.uclouvain.be/book/faq/features.html
- 同「orthancteam/orthanc Docker image」 https://orthanc.uclouvain.be/book/users/docker-orthancteam.html
- 同「Understanding DICOM with Orthanc」 https://orthanc.uclouvain.be/book/dicom-guide.html
