# 植込み機器の台帳(UDI・MRI 対応・回収時の逆引き)

`docs/functional-gap-backlog.md` §6.0 #4・§6.1「植込みデバイス・インプラントの UDI 台帳」。
**状態: 第 1 段階(台帳)・第 2 段階(回収時の逆引き)・第 3 段階(手術実施との連動)・第 4 段階(医療機器の不具合報告)・第 5 段階(外部の製品マスタ)を実装済み(2026-12-08)。**
患者の体内に植え込んだ機器(ペースメーカー・ICD・人工関節・ステント・眼内レンズ・人工内耳など)を 1 個ずつ台帳で持ち、
製品(GTIN)・ロット・シリアル・MRI 対応を記録する。製品の回収のときにロット・シリアルから患者を引き、MRI のオーダーで植込み機器の注意を出す。
医療機器の不具合報告(バックログ §8.0 #4)の被疑機器の出どころにもなる。
画面・カルテ種別の表記は「植込み機器」。コードやパスの識別子は `implant`。

- **［事実］** = FHIR 仕様、このリポジトリ・上流(`../fhir-server`)の実装で確認した内容
- **［設計］** = 本ドキュメントの決めごと
- **［要確認］** = 制度・運用で確かめていないこと

## 0. 現状

- ［事実］体内の機器は注意区分 `implant`「体内金属・ペースメーカー」(`backend/db/seed_data/patient_cautions.csv`)の Flag に手で書く文言だけ。
  製品・ロット・シリアルは持たない。MRI のオーダーでは `buildRadSafetyNotes`(`fhir/radSafetyHelpers.ts`)がピクトグラム `implant` の Flag を
  強い注意として出す。撮影前の確認は MRI 安全確認の問診(`RAD_MRI_01`)で行う。
- ［事実］手術実施の使用材料は `Procedure.usedCode`(レセプト電算の特定器材コード `MEDICAL_MATERIAL_SYSTEM`、数量は拡張
  `surgery-material-quantity`)。算定のための記録で、GTIN・ロット・シリアルは持たない(`docs/surgery-result-design.md`)。
- ［事実］留置物管理(`docs/line-drain-design.md`)が `Procedure`(`category = procedure-category|line-drain`、`focalDevice` で Device を指す)+
  `Device`(JP_Device)の形をすでに使っている。中継の `ALLOWED_RESOURCE_TYPES` に Device は入っている。
- ［事実］上流の Device の検索は `identifier` / `status` / `type` / `patient` / `organization` / `location` / `manufacturer` / `model` /
  `device-name` / `url`。`udiCarrier` は索引していない(`extraction_definitions/device.rb` のコメント)。`lotNumber` / `serialNumber` の検索も無い。
- ［事実］上流の Procedure にはローカルの検索パラメータ `focal-device` があり、`_include=Procedure:focal-device` と
  `_revinclude=Procedure:focal-device` も効く(`search_references.rb`)。
- ［事実］ロット管理(`/lot-management`、`LotManagementPage`)は薬の投与と予防接種のロットを引く画面。GS1 バーコードの分解はしていない
  (`docs/lot-number-design.md` §6 の残り)。
- ［事実］手術のハブ Procedure の子(2 件目以降の術式)は `partOf` で結ばれ、`_revinclude=Procedure:part-of` や
  `_has:Procedure:part-of:code`(`api/queries/surgeryExtract.ts`)で術式として読まれる。

## 1. リソースの構造

### 1.1 植込み 1 件 = 植込みの `Procedure` 1 件

- ［設計］留置物と同じく、正体は **植込みの Procedure** にする。`performedPeriod.start` が植込み、`end` が取り出しで、
  体内にある間は `end` を持たない。患者の台帳・取り出し・期間の重なりがすべて Procedure の検索で済む。
- ［設計］`category` は `procedure-category` 体系に `implant` を足す(留置物・輸血の出庫と同じ体系)。オーダー由来の実施記録と混ざらない。

```text
Procedure
  meta.profile          = JP_Procedure
  status                = in-progress(体内にある)/ completed(取り出し済)
  category              = procedure-category | implant 「植込み機器」
  code.coding[0]        = http://fhir-client.local/CodeSystem/implant-type | <種別マスタの code>(display = 登録時点の名称の写し)
  code.coding[1]        = http://fhir-client.local/CodeSystem/implant-kind | <区分(§3)>
  subject               = Patient
  encounter             = 入院中なら今の入院(自院で植え込んだときだけ)
  performedPeriod.start = 植込み日時(他院・申告は日付だけでよい)
  performedPeriod.end   = 取り出し日時
  bodySite[0].text      = 部位(自由記載。「左前胸部」「右股関節」「LAD #6」)
  focalDevice[0].action = http://hl7.org/fhir/CodeSystem/device-action | implanted
  focalDevice[0].manipulated = { reference: Device, display: 「製品名 型式」の 1 行 }
  performer[0].actor    = 植え込んだ医師(自院のとき)
  extension[implant-performed-elsewhere] = valueBoolean true(他院で植え込んだもの・申告。自院の記録には付けない)
  outcome               = http://fhir-client.local/CodeSystem/implant-removal | 取り出しの区分(取り出し時のみ。§2)
  note[0].text          = 植込み時のコメント(他院なら施設名もここ)、note[1].text = 取り出し時のコメント
  extension[implant-source-procedure] = 手術実施のハブ Procedure(手術実施から登録したときだけ。§4.2)
  extension[order-department]         = 登録した診療科
```

- ［設計］体内にある機器の状態(MRI 対応を含む)は 1 患者で有限なので、患者の台帳は `_include=Procedure:focal-device` で Device まで 1 回で読む。
  `focalDevice.manipulated.display` にも製品名を写し、カルテのカードと患者帯は Procedure だけで描けるようにする(留置物と同じ)。
- ［設計］手術のハブには `partOf` でつながない。`partOf` で結ぶと、手術実施の読み込みとデータ抽出が植込みの Procedure を術式の子として拾う。
  代わりにローカル拡張 `implant-source-procedure`(`valueReference`)で指す。手術実施の画面は、患者の台帳をこの拡張で絞って
  「この手術で植え込んだ機器」を出す(台帳は 1 患者で有限なので、検索を足さない)。
- ［事実］R4 の Procedure には `reported[x]` が無い(R5 から)。
- ［設計］他院で植え込んだもの・本人の申告はローカル拡張 `implant-performed-elsewhere`(`valueBoolean`)で区別する。一覧の「実施」列は自院 / 他院で出し分ける。

### 1.2 機器の実体 = `Device`(同じ transaction で POST)

```text
Device
  meta.profile   = JP_Device
  status         = active(取り出し後も変えない。体内にあるかどうかは Procedure が持つ)
  type           = implant-type | <種別マスタの code>(Procedure.code.coding[0] と同じ)
  udiCarrier[0]  = {
    deviceIdentifier = GTIN(AI 01、14 桁)
    issuer           = http://hl7.org/fhir/NamingSystem/gs1-di
    carrierHRF       = 読み取った文字列(括弧付きの読める形に整えたもの)
    entryType        = barcode(読み取り)/ manual(手入力)
  }
  lotNumber      = ロット(AI 10)
  serialNumber   = シリアル(AI 21)
  expirationDate = 有効期限(AI 17)
  manufactureDate = 製造日(AI 11。あれば)
  deviceName[0]  = { name: 製品名, type: "user-friendly-name" }
  manufacturer   = 製造販売業者
  modelNumber    = 型式
  safety[0]      = http://fhir-client.local/CodeSystem/implant-mri-safety | safe / conditional / unsafe / unknown
  note[0].text   = MRI の条件(条件付きのとき。静磁場強度・SAR・撮影部位など)
  patient        = Patient
```

- ［設計］1 個植え込むごとに Device を 1 件作る(同じ製品を 2 個植えても別の Device)。
- ［設計］MRI 対応は R4 の `Device.safety`(CodeableConcept 0..*)に置く。値は MR Safe / MR Conditional / MR Unsafe(ASTM F2503 の区分)と
  「不明」の 4 つを自前の体系で持つ。不明は他院・申告で製品が分からないときの既定値で、MRI のオーダーでは不可と同じ強さの注意を出す。
- ［要確認］R4 の `Device.safety` に標準の値セットは無い。実装ガイドに載せるときに SNOMED CT の対応コードを確かめる。
- ［設計］GTIN が無いもの(古い製品・他院の申告)は `udiCarrier` を持たず、製品名と種別だけで登録できる。

### 1.3 院内の製品台帳(backend、`implant_products`)

- ［設計］GTIN をキーに、製品名・製造販売業者・型式・種別・MRI 対応・MRI の条件・特定器材コードを backend に持つ。
  植込み機器を登録すると GTIN ごとに 1 行を作るか更新し、次に同じ GTIN を読んだときにこれらを初期値に入れる。
  同じ製品を繰り返し使う院内では、2 件目から読み取りだけで登録が済む。
- ［設計］製品台帳はマスタメンテの「手術」グループに一覧・編集の画面(`/implant-products`)を置き、
  誤って覚えた値を直せるようにする。
- ［設計］列: `gtin`(unique)・`name`・`manufacturer`・`model_number`・`implant_type_code`・`mri_safety`・`mri_condition`・`material_code`
  (特定器材コード、任意)・`updated_by`。

### 1.4 検索

| 用途 | 式 |
|---|---|
| 患者の台帳(植込み機器タブ・カード・患者帯・MRI の注意) | `Procedure?patient=&category=procedure-category\|implant&status:not=entered-in-error&_include=Procedure:focal-device&_sort=-date&_count=500` |
| 患者の体内にある機器 | 上の結果を `status === "in-progress"` で絞る(別クエリを足さない) |
| 回収時の逆引き(§4.6) | `Device?udi-di=&lot-number=&serial-number=`(§5 で上流に足す)に `_revinclude=Procedure:focal-device&_include=Device:patient` |
| 製品名での逆引き | `Device?device-name=&type=`(既存)に同じ `_revinclude` / `_include` |

- ［設計］逆引きは `searchAllPages` に `complete: true` を付ける。回収の対象患者が欠けた一覧は使えないので、読み切れないときは
  表を出さずに「読み切れていない」と出す。
- ［設計］逆引きの結果のうち、Procedure が `entered-in-error` のもの・植込みの Procedure を持たない Device(留置物の管など)は外す。
  留置物の Device も同じ検索に当たるので、`type` の体系(`implant-type`)で見分ける。

### 1.5 外部の製品マスタ(backend、`master_medical_device_codes`)

- ［事実］MEDIS-DC の医療機器データベース(https://www.kikidb.jp/ )が公開する「医療機器標準コードマスタ」を使う。特定保険医療材料として償還される製品の
  GTIN14・商品名・入数・JMDN コード・医事コード(特定器材コード)・機能区分コード・製造販売業者の表で、Shift_JIS・ヘッダーあり・12 列。
  表 1 は特定保険医療材料名が 1 つに決まる製品、表 2 は複数ある製品。**MRI 対応・型式・承認番号は無い。**
- ［事実］公開されているのは 2023-05-16 時点のデータ(2026-12-08 に確認)。サイトには「毎月 1 日に更新」とあるが、それより新しい版は無い。
  それ以後の製品は引けず、製品台帳だけのときと同じ動きになる。特定器材コードもその時点の対応なので、改定で区分が変わった製品は実施入力で材料を直す。
- ［事実］同サイトの電子データ利用規約は、医療機関は無料・自己利用のみ・再配布禁止で、データを利用したシステムを提供する企業は有償。
  ［要確認］この規約がコードマスタにも及ぶか。配布ファイルはリポジトリにも seed にも入れず、施設がマスタ取込で入れる。
- ［設計］取り込むのは入数 1 で、医科の材料(機能区分コード `B002…`)か機能区分の無いもの(手技料に含まれる眼内レンズなど)の行。GTIN ごとに 1 行に畳み、
  医事コードは配列で持つ。約 37 万行・84 MB。表ごとに入れ替えるので、主キーは GTIN と表の番号の組。
- ［設計］読み取りは `GET /master/implant_products/lookup?gtin=` の 1 本で引く。院内の製品台帳の値を使い、台帳に無い製品と空の項目を外部のマスタで補う。
  応答の `in_ledger` が台帳にある製品か。
  - 特定器材コードは、特定器材マスタで有効なものが 1 つに決まるときだけ入れる。決まらなければ材料の検索が開く。
  - 種別は種別マスタの `jmdn_codes` で決める(§3)。人がすでに選んだ種別は変えない。
  - **MRI 対応は入れない。**種別の初期値も自動では入れず、はじめて使う製品は添付文書で確かめて選ばせる。選んだ値は製品台帳が覚える。
- ［設計］別の GTIN を読み直したときは、前の製品の製品名・製造販売業者・型式・MRI 対応・条件を消してから入れる。

## 2. 状態

| 画面の状態 | `status` | `performedPeriod.end` | `outcome` |
|---|---|---|---|
| 体内にある | in-progress | 無し | 無し |
| 取り出し済 | completed | 取り出し日時 | 取り出しの区分 |

取り出しの区分(`implant-removal`): `replacement` 交換 / `infection` 感染 / `malfunction` 不具合 / `planned` 予定どおり /
`death` 死亡時 / `other` その他。

- ［設計］取り出しは読んだ Procedure を書き換えて `postBundle`(版が `ifMatch` に付く)。
- ［設計］取り出し取消は「取り出し済 → 体内にある」(`end`・`outcome`・`note[1]` を落として in-progress)。ケバブに畳む。
- ［設計］編集はフォームから組み直すので `withVersionLock(bundle, 元の Procedure, 元の Device)`、元データは `useEditSnapshot` で開いた版に固定する。
- ［設計］誤って登録したものは削除する。カルテのカードと同じ `KarteDeleteModal` で理由を入れ、Procedure と Device を 1 つの
  transaction で DELETE する(中継が削除の来歴を添える。`FhirDeleteProvenance` の対象に Device を含む)。消したものは
  「履歴を印刷」で、Device の版から製品・ロットを戻して取り消し線付きで出す(`kartePrint.ts`)。留置物と同じ扱い。
  検索の `status:not=entered-in-error` は、以前の誤登録の記録を外すために残す。
- ［設計］交換(電池交換を含む)は、古い機器の取り出し(区分「交換」)と新しい機器の植込みの 2 件にする。1 操作にまとめる画面は持たない。
- ［設計］区分が「不具合」の取り出しは、安全性情報報告の一覧に医療機器の不具合報告の候補として出す(`docs/safety-report-design.md` §2.2・§2.5)。
  取り出しのコメントが不具合の内容の初期値になる。取り出しを取り消すと候補から外れる。

### 2.1 記録者

- ［設計］自院の植込みは `performer` に植え込んだ医師。既定はログイン中の医療従事者(`useOrderEnterer()`)で、選び直せる。
  他院・申告(`implant-performed-elsewhere`)は `performer` と `encounter` を持たない。管理者ログインでも登録できる(留置物と同じ)。
- ［設計］Provenance は付けない(留置物・有害事象と同じく、記録そのものの属性)。

## 3. 種別マスタ(`master_implant_types`)

- ［設計］単純マスタ(留置物の種別と同じ作り)。列は `code`(unique)・`name`・`kind`・`default_mri_safety`(null 可)・`jmdn_codes`・`enabled`・`display_order`。
  区分 `kind` は固定の値:

| `kind` | 名称 | 例 |
|---|---|---|
| `cardiac-rhythm` | 心臓律動管理 | ペースメーカー・ICD・CRT-D・植込み型心電図記録計 |
| `cardiovascular` | 心血管 | 冠動脈ステント・人工弁・ステントグラフト・IVC フィルター |
| `orthopedic` | 整形外科 | 人工股関節・人工膝関節・脊椎インプラント・骨接合材 |
| `neuro` | 神経 | 脳深部刺激装置・脊髄刺激装置・脳動脈瘤クリップ・シャントバルブ |
| `sensory` | 感覚器 | 人工内耳・眼内レンズ |
| `other` | その他 | 乳房インプラント・植込み型ポート・その他 |

- ［設計］`default_mri_safety` は種別を選んだときの MRI 対応の初期値(製品台帳に無い製品のとき)。例: 脳動脈瘤クリップは `unknown`、眼内レンズは `safe`。
- ［設計］`jmdn_codes`(カンマ区切り)は種別に当たる JMDN コード。外部の製品マスタ(§1.5)で引いた製品の種別を決める。初期値は seed と migration で入れ、
  1 つの種別に揃う JMDN だけを載せた。両室ペーシング機能付き植込型除細動器(ICD か CRT か)・人工弁輪・組織拡張器・CV ポートは載せず、人が選ぶ。
- ［要確認］種別ごとの MRI 対応の初期値は、製品で変わる。初期値は目安とし、確定は製品の添付文書で行う運用を前提にする。
- ［設計］植込み型ポート(CV ポート)は留置物の種別にもある。体内にある期間を留置日数で見るなら留置物、製品・ロットで追うなら植込み機器で、
  どちらで登録するかは施設の運用に任せる(両方には登録しない)。
- 画面はマスタメンテの「手術」グループに `/implant-types`(`SimpleMasterPage`、`kind` と `default_mri_safety` は select)。

## 4. 画面

### 4.1 登録・編集(カルテ右ペイン)

- 右ペインの登録メニューに「植込み機器」(`karteMenu.ts`)。カードの「編集」から同じフォームを右ペインで開く(`implant-edit`)。
- 項目: バーコード・種別・部位・製品名・製造販売業者・型式・GTIN・ロット・シリアル・有効期限・MRI 対応・MRI の条件・植込み日時・
  他院(チェック)・植え込んだ医師・コメント。ボタンは「登録」「更新」。
- バーコードの欄で読み取ると、GS1 を分解して GTIN・ロット・シリアル・有効期限を埋め、製品台帳(§1.3)にある GTIN なら製品名・種別・
  MRI 対応も埋める。読み取りを繰り返すと 1 個ずつ行が増え、同じ手術で複数の機器を 1 回で登録できる(行の削除は `TrashIcon`)。
- 「他院」にチェックすると、植え込んだ医師を外し、植込み日は日付だけにする。
- 同じ GTIN・ロット・シリアルの組がすでに台帳にあれば、行のエラーにして登録させない(同じ箱を 2 回読んだ取り違え)。

### 4.2 手術実施からの登録(第 3 段階)

- 手術の実施入力(`SurgeryPerformModal`)の使用材料の行に「植込み」の印を付け、印の付いた材料はバーコードの読み取りを求める
  (GTIN と、ロットかシリアルのどちらかが無ければ実施登録できない。種別・MRI 対応の必須と重複の検証は右ペインの登録と同じ)。
  印を付けてもモーダルは開かず、行に「未読取」と出る。機器の項目は行の「機器」で開くモーダル(`SurgeryImplantModal`。右ペインと同じ入力欄)で直す。
- 使用材料の見出しの「バーコード」で読むと、まだ読んでいない植込みの行があればその行に入る。無ければ、製品(製品台帳か外部のマスタ)の `material_code` の
  材料を植込みの印つきで 1 行足す。`material_code` が決まらない製品は材料の検索が開き、選んだ材料に読み取った機器が付く。
- 実施の transaction に植込みの Procedure と Device を同じく入れ、`implant-source-procedure` でハブを指す(ハブは同じ transaction の
  `urn:uuid`。`partOf` は術式の子と混ざるので使わない)。植込み日時は入室時刻、植え込んだ医師は執刀医、診療科と受診は手術の申込から取る。
  材料 1 行が機器 1 個で、数量が 2 以上でも台帳に入るのは読み取った 1 個(複数個は行を分ける)。
- 実施登録のあと、製品を製品台帳に覚えさせる。このとき材料の特定器材コードを `material_code` に入れる(次に同じ GTIN を読んだときの材料の初期値)。
- 実施取消では、その手術のハブを指す植込み(Procedure と Device)も同じ transaction で消す。植込みはオーダーから辿れないので、
  患者の台帳を読んでハブで絞る。実施後に取り出しを記録した機器も消えるので、取り出しまで進んだ手術の実施は取り消さない運用にする。
- 特定器材コードは使用材料の `usedCode` に残り、算定はこれまでどおり手術実施の材料から行う。植込み機器の台帳は算定に使わない
  (右ペインからの登録や他院の機器を、二重に算定しないため)。

### 4.3 カルテのカード

- 記録種別 `implant`(`karteTimeline.ts` の `KARTE_RECORD_KINDS`)。日付は植込み日。見出しは「種別 部位」、本文に製品・ロット / シリアル・
  MRI 対応。取り出し済は取り出し日と区分を添える。ケバブは「編集」「削除」(取り出しは植込み機器タブで行う)。
  MRI の条件は括弧書きで本文に出す(カードは本文の高さで「続き表示」を判定するので、隠れた吹き出しを置かない)。

### 4.4 カルテの「植込み機器」タブ

- タブ行の「患者情報」の中の独立したタブ(`karteUrl.ts` に `{ key: "implant", label: "植込み機器" }`、`ImplantSection`)。留置物の隣に置く。
  プロファイルの区画にはしない(プロファイルは属性といまの状態だけを置き、台帳・履歴は独立タブにする線引き。`docs/features/patient-profile.md`)。
- 既定は体内にあるものだけ表示し、「取り出したものも表示」で切り替える。
- 行は留置物のタブと同じ並びの一覧。見出しに種別・部位、本文に製品・MRI 対応と植込み日〜取り出し日・実施(自院 / 他院)・
  取り出しの区分、下段に製造販売業者・ロット / シリアル・植え込んだ医師
  (MRI 対応は体内にあるものだけ、不可・不明を危険色、条件付きを注意色にする。取り出し済みは色を付けない。条件は `HelpTip`)。
  行のボタン「取り出し」(compact)、ケバブに「編集」「取り出し取消」(取り出し済のみ)「削除」。
- 取り出しモーダル: 取り出し日時(既定いま)・区分・コメント。ボタン「取り出し」。取り出し日時 ≥ 植込み日時を検証する。

### 4.5 患者帯と MRI の注意

- 患者帯: ピクトグラム `implant` を、Flag(注意区分 `implant`)に加えて台帳の体内にある機器からも出す。同じピクトグラムを 2 つ並べず 1 つにまとめ、
  吹き出しに Flag の文言と台帳の「種別 製品 MRI 対応」を並べる。不可・不明が 1 件でもあれば危険色。リンクは植込み機器タブ。
- MRI のオーダー: `buildRadSafetyNotes` に体内にある機器を渡し、MRI 対応で出し分ける。
  不可・不明は強い注意(`high`)、条件付きは条件を添えた注意、MR Safe は出さない。警告の種類は既存の `implant` を使う。
- 注意区分の Flag「体内金属・ペースメーカー」は、製品の分からない金属片・他院の申告のための逃げ道として残す。台帳に登録したものを Flag にも書く必要は無い。
- 初期値変数 `%implants`(体内にある各件 `{ code, name, kind, product, mriSafety, implantedAt }`)を `populateContext` に足し、
  式が参照するときだけ台帳を読む。MRI 安全確認の問診(`RAD_MRI_01`)の「体内金属・植込み機器」に初期値を入れられる。
  `%devices`(留置物)とは別の変数にする。

### 4.6 回収時の逆引き(ロット管理の「植込み機器」タブ、第 2 段階)

- ロット管理(`LotManagementPage`)に 3 つ目のタブ「植込み機器」を足す。検索欄はバーコード・GTIN・ロット・シリアル・製品名
  (バーコードを読めば GS1 を分解して GTIN・ロット・シリアルを埋める)。結果は植込み日・患者・状態(体内 / 体内(他院) / 取り出し済と取り出し日)・
  機器(種別の下に製品)・ロット・シリアル・MRI 対応と、カルテの植込み機器タブへのリンク。CSV では実施(自院 / 他院)・製造販売業者・型式・GTIN・取り出し日も出す。
- 回収の連絡はロット単位で来ることが多いので、既定はロットの完全一致(「完全一致」を外すと前方一致)。GTIN・シリアルは完全一致。
  入れた条件はすべて AND で絞る。
- 読み込みは `searchAllPages` の `complete: true`(対象の患者が欠けた一覧は使えないので、上限で切れたら失敗にする)。
- ［要確認］ロット管理のメニューの位置は「部門業務 > 薬剤部門」のまま。機器の回収を受けるのは臨床工学・手術部・医事のこともあるので、
  運用で困るならメニューの置き場所を見直す。

## 5. 上流

- ［事実］Device・Procedure の CRUD、`_include` / `_revinclude=Procedure:focal-device` は揃っている。第 1 段階(台帳・タブ・MRI の注意)は上流の変更なしで組める。
- 第 2 段階(逆引き)で上流に足したもの(2026-12-06):
  - Device の検索 `udi-di`(string。`udiCarrier[0].deviceIdentifier`)。R4 の標準の検索パラメータ。
  - Device の検索 `lot-number` / `serial-number`(string。ローカル)。R4 の Device に標準の検索パラメータは無い。
  - 列の追加と既存 Device の backfill は migration `AddUdiLotSerialToDevices`。`udiCarrier` は 0..* だが、1 Device = 1 個の運用なので先頭だけを索引する。
  - **本番は fhir-server を先にデプロイする**(上流の検索は既定で lenient なので、旧版では条件が黙殺されて全件が返る)。
- 第 4 段階(不具合報告)で上流に足したもの(2026-12-07): Procedure の検索 `outcome`(token。ローカル)。取り出しの区分で横断して引く。
  既存の Procedure の索引は migration `BackfillProcedureOutcomeTokens` で起こす。これも fhir-server を先にデプロイする。
- client 側は `fhir_proxy_controller.rb` の変更なし(Device は許可済み)。

## 6. 段階と今後

1. **台帳**: 種別マスタ・製品台帳・GS1 の分解(`lib/gs1.ts`。ロット管理の残りと共有)・右ペインの登録と編集・取り出し・
   植込み機器タブ・カード・患者帯・MRI の注意・`%implants`。
2. **回収時の逆引き**: 上流の検索の追加、ロット管理のタブ。
3. **手術実施との連動**: 使用材料の「植込み」の印と読み取り、特定器材コードの初期値。
4. **医療機器の不具合報告**: 医療機器安全性情報報告書(実施要領の別紙2)のテンプレート `PMDA_DEV_01` と施設設定 `safety_report.device_template`。
   区分「不具合」の取り出しを候補にし、患者の台帳から被疑機器(製品名と型式・製造販売業者・ロット・シリアル・JAN コード・植込み日時)を
   `%suspectDevice` で初期値に入れる(`docs/safety-report-design.md` §2.5)。
5. **外部の製品マスタ**: 医療機器標準コードマスタの取込と、製品台帳に無い製品の初期値(§1.5)。

今後:

- **新しい製品**: 医療機器データベースの全件データ(毎日更新)はダウンロード ID が要り、レイアウトは問い合わせないと分からない。施設が ID を取ったら取込を足す。
- **国の製品データベース**: 厚生労働省の検討会の最終報告(2026-03-30、https://www.mhlw.go.jp/content/001737200.pdf )は、GTIN・販売名・製造販売業者・承認番号・
  レセプト電算コードを登録項目とし、ファイルの取得を無料とする。MRI 対応可否は「検討中」。2026 年度から設計・開発で、公開の時期は示されていない。公開されたら入れ替える。
- **複数の特定器材コードがある製品**: いまは材料の検索から選ぶ。候補だけを並べることもできる(`material_codes`)。

### 6.1 GS1 の分解

- ［設計］`lib/gs1.ts` に純粋関数 `parseGs1(text)` を置き、`{ gtin, expirationDate, lot, serial, manufactureDate }` を返す。
  受ける形は、括弧付きの読める形(`(01)…(17)…(10)…`)、区切り文字 GS(`\x1d`)入りの生の文字列、シンボル識別子(`]C1` / `]d2`)付きの文字列。
- ［設計］固定長の AI 01(14 桁)・11 / 17(6 桁)は位置で切り出す。可変長の AI 10・21 は GS か文字列の終わりまでとする。
  GS が届かずに 10 と 21 が続いたときは境目が分からないので、分解した結果を欄に入れたうえで行に注意を出し、目で直させる。
- ［設計］有効期限の日が `00` のときは月末にする(GS1 の規則)。
- ［要確認］院内のバーコードリーダーが GS(FNC1)をキーボード入力として送れるか。送れない機種では可変長の AI が 2 つ続く製品で境目を失うので、
  リーダーの設定(GS を別の文字に置き換える)を導入時に確かめる。

### 6.2 対象外

- **SS-MIX2**: 植込みの Procedure はオーダー由来でないので、メッセージを起こさない(留置物と同じ)。
- **データ抽出の種別「植込み機器」**: 抽出条件に Procedure(category `implant`)と種別を足せば「ペースメーカーのある患者」を出せる。必要になったら足す。
- **医療機器(ME)の台帳**(輸液ポンプ・人工呼吸器などの院内の機器の保守点検。バックログ §6.2)は別の機能。患者に植え込まない機器はこの台帳に入れない。
