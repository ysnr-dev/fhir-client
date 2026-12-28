# マスタデータ API・マスタメンテ

## マスタデータAPI（処方オーダー基盤）

処方オーダー機能のための国内参照マスタ3種を管理する API です。**FHIR リソースではなく通常の
JSON REST**（snake_case、`OperationOutcome` は使わず `{error: ...}` / `{errors: [...]}` 形式）として
`/master` 配下に実装しています。データは fhir-server へは中継せず、**backend 自身の DB
(`master_*` テーブル)に永続化**します。

| マスタ | エンドポイント | ソースファイル形式 |
|---|---|---|
| HOTコード | `/master/hot_codes` | MEDIS HOT9マスタ（CSV, Shift_JIS） |
| 医薬品 | `/master/medicines` | レセプト電算 医薬品マスター 全件 `y_ALL*.csv` / `.zip`（Shift_JIS, ヘッダーなし。世代を持つ） |
| 用法 | `/master/medicine_usages` | 電子処方箋用法マスタ（xlsx） |
| 薬効分類 | `/master/medicine_types` | 薬効分類番号(4桁)→名称。`db/seed_data/medicine_types.csv` を `db:seed` で投入（日本標準商品分類「87」由来） |
| 成分 | `/master/medicine_ingredients` | コードの上 7 桁・上 9 桁 → 成分(ATC コード・配合剤の含量つき)。`bin/rails medicine_ingredients:generate` で作った `medicine_ingredients.csv`（UTF-8, ヘッダーあり）。検索は全件、編集なし（`docs/drug-check-master-design.md` §1.1） |
| ATC分類 | `/master/atc_classes` | ATC 分類(2〜4 階層目)の名称。同じ rake が作る `atc_classes.csv`（UTF-8, ヘッダーあり）。検索は全件、編集なし |
| 医療機器標準コード | `/master/medical_device_codes` | MEDIS-DC 医療機器標準コードマスタの表 1・表 2（ZIP か CSV, Shift_JIS, ヘッダーあり）。取り込んだ表だけを入れ替える。取込のみで、植込み機器の読み取りが `/master/implant_products/lookup` から引く（`docs/implant-device-design.md` §1.5） |
| 口腔診査コード | `/master/oral_exam_codes` | 口腔診査情報標準コード仕様(JDAOES)のコード表。配布 xlsx から rake で作った `db/seed_data/oral_exam_codes.csv` を seed と migration で投入。読み取り専用（`docs/features/oral-exam.md`） |

### 薬効分類（薬効検索）

薬効分類番号は **YJコード（`medicines.yakka_code`, 12桁）の上4桁**で、日本標準商品分類「87 医薬品」の細分類に対応する。
`master_medicine_types`（`code`=4桁, `name`=名称）がその名称マスタで、`db/seed_data/medicine_types.csv`（`code,name`, ヘッダー無し）を `bin/rails db:seed` で投入する。

医薬品検索(`GET /master/medicines`)は薬効での絞り込みに対応する:

- `yakko_code`（薬効分類番号の完全一致）/ `yakko_name`（薬効名の部分一致）で絞り込み
- レスポンス各件に `yakko_code`（YJ上4桁）と `yakko_name`（薬効分類名称）を付与
- `available_on`（YYYY-MM-DD）を渡すと、その日にもう使えない薬（廃止年月日・経過措置年月日がその日より前）を外す。
  処方・注射オーダーの検索モーダルが投与開始日（未入力なら今日）を渡す。一般名検索では、使える銘柄が残る一般名だけを返す。
  過去の薬も探す用途（アレルギー・持参薬・抽出条件・マスタメンテなど）は渡さない
- 選定療養の行（選定療養区分 `selective_treatment_category` が 2。名称の末尾が「（選）」）は検索に出さない。
  `medicine_code` を指定した照会では返す

```bash
curl -G "http://localhost:3001/master/medicines" --data-urlencode "yakko_name=消化性潰瘍"
curl -G "http://localhost:3001/master/medicines" --data-urlencode "yakko_code=2325"
curl -G "http://localhost:3001/master/medicine_types" --data-urlencode "name=降圧"
```

以下、`{master}` は `hot_codes` / `medicines` / `medicine_usages` のいずれかに読み替えてください。

| メソッド | パス | 説明 |
|---|---|---|
| `GET` | `/master/{master}` | 検索（`{ total, page, per, items }`。`page`/`per`指定可、`per`上限100） |
| `GET` | `/master/{master}/:id` | 参照 |
| `POST` | `/master/{master}` | 作成 |
| `PATCH`/`PUT` | `/master/{master}/:id` | 更新 |
| `DELETE` | `/master/{master}/:id` | 削除（204） |
| `POST` | `/master/{master}/import` | ファイル一括インポート（**総洗い替え**：既存全件削除→全件挿入） |

### 一括インポート

フロントエンドの「マスタ取込」画面（`http://localhost:5173/master-import`）からローカルファイルを
アップロードするか、`multipart/form-data` の `file` パラメータで直接 API を呼び出します。
文字コード（Shift_JIS/CP932）やxlsxのシート構成はサーバー側で自動処理します。

```bash
curl -X POST http://localhost:3001/master/hot_codes/import \
  -F "file=@MEDIS20260630_HOT9.TXT"
# => {"imported": 38364}

curl -X POST http://localhost:3001/master/medicines/import \
  -F "file=@y_r07_ALL20260317.csv"
# => {"imported": 19337}

curl -X POST http://localhost:3001/master/medicine_usages/import \
  -F "file=@001056865.xlsx"
# => {"imported": 1803}
```

- **総洗い替え**: 1トランザクション内で既存データを全削除後、全件再挿入します。ファイルの一部行が
  不正（列数不一致）な場合は**インポート全体を中断**し、既存データは変更されません（422 + `{error: ...}`）。
- 例外は **DPC 電子点数表**（`/master/dpc_tables/import`）で、全シートを 1 ファイルから取り込み、
  **同じ版（改定の開始日）の行だけ**を入れ替えます（改定をまたぐ入院を退院日の版で判定するため。下の「DPC」）。
  手術基幹コード（STEM7）の対応表（`/master/dpc_stem7_codes/import`。厚生労働省の改定ページの「（別表）Kコードに
  対応する手術基幹コード（STEM7）」）は総洗い替えです。
- もう 1 つの例外は **医科診療行為マスタ**(`/master/medical_procedures/import`)・**医薬品マスタ**
  (`/master/medicines/import`)・**特定器材マスタ**(`/master/medical_materials/import`)で、全件削除をせず、
  同じコードの行を適用開始日で区切った**世代**として持ちます(設計は `docs/medical-procedure-versioning-design.md`。
  医薬品・特定器材は §10)。
  - 取り込めるのは支払基金の全件ファイルだけで、ファイル名は配布のまま(診療行為 `s_ALL{YYYYMMDD}`、医薬品
    `y_ALL{YYYYMMDD}`・年度の最終版 `y_r07_ALL{YYYYMMDD}`、特定器材 `t_ALL{YYYYMMDD}`。`.csv` / `.zip`)にします。
    配布日はファイル名から、年度版(改定の施行日)は行の変更年月日の最頻値から決めます。改定分ファイル
    (`s_{YYYYMMDD}.csv` など)は 422 です。
  - 行の変更年月日が手元の世代の開始日と同じなら上書き(訂正)、後なら前の世代を前日で閉じて新しい世代を足します。
    全件から無くなったコードは消さずに終わらせます(年度版が替わったときは施行日の前日、同じ年度版なら配布日の
    前日にして警告)。まだ始まっていない世代は、日付が動けば開始日を付け替え、無くなれば取り下げます。
    医薬品の改定前の全件に載る廃止の行(廃止年月日が変更年月日より前)は、手元の世代をその日で終わらせます。
  - 応答は `{ imported, file_date, edition, counts, warnings }`。`counts` は `created`(追加)・`revised`(改定)・
    `corrected`(訂正)・`redated`(開始日の付け替え)・`closed`(終了)・`erased`(取り下げ)・`unchanged`。
  - 取込済みより古い年度版・古い配布日のファイルは 422。古い年度版から入れ直すときは `reset=true`
    (画面の「全世代を削除して入れ直す」)で全世代を消してから取り込みます。取り込んだファイルは
    `GET /master/{medical_procedures,medicines,medical_materials}/import_files` と取込画面の一覧で確かめられます。
  - 一覧(`GET /master/medical_procedures`)は基準日 `on`(YYYY-MM-DD、省略は今日)の世代を 1 コード 1 行で返します。
    `active=true` はその日に使える行だけ(実施入力の手技検索は実施日を渡します)。それ以外は、その日に有効な世代が
    無いコードも最も近い世代で返します(保存済みのコードから名称を戻すため)。指導・管理料の項目
    (`GET /master/management_fee_items`)も `on`(算定日)の世代から点数と回数の上限を添えます。
  - 特定器材の一覧(`GET /master/medical_materials`・`groups`)も同じ `on` / `active` で引きます。医薬品の一覧
    (`GET /master/medicines`)は基準日が `available_on`(投与開始日・実施日、省略は今日)で、検索はその日に有効な
    世代だけ、`medicine_code` の指定はその日に有効な世代が無い薬も最も近い世代で返します。実施入力の薬剤・器材の
    検索は実施日を渡します。
- `file` 未指定の場合は 422。

### 検索例

```bash
curl -G "http://localhost:3001/master/medicines" --data-urlencode "name=ガスター" --data-urlencode "per=5"
curl -G "http://localhost:3001/master/hot_codes" --data-urlencode "sales_name=フローセン"
curl -G "http://localhost:3001/master/medicine_usages" --data-urlencode "usage_name=朝食"
```

### 注意点

- `hot_codes.hot_code` は**一意キーではありません**（MEDIS実データ上、同一HOTコードに異なる
  個別医薬品コード・販売名を持つ複数レコードが存在するため）。`medicines.medicine_code` /
  `medicine_usages.usage_code` は一意制約あり。
- 日付項目（`updated_on`, `changed_on` 等）は `"99999999"`（無期限）等の特殊値を含むため、
  すべて文字列（`YYYYMMDD`）で保持しています。

### 特定器材の検索

実施入力の使用材料や器材マスタで特定器材コードを選ぶモーダル(`MedicalMaterialSearchModal`)は、レセプト電算の特定器材マスタ
(`GET /master/medical_materials`)を引きます。収載名は製品名ではなく機能区分なので、左に告示の区分、右に器材を並べます。

- **名称・コード**: 語を収載名・カナ・基本漢字名称・特定器材コードに当てます(空白区切りはすべて含むもの。ひらがな・全角半角の違いは吸収)。
- **区分の欄(左)**: 告示の区分(別表番号と区分番号の組)が並び、上の選択で材料価格基準の別表(医科の「検査・処置・手術など」・在宅医療・
  歯科・調剤など)に絞れます。区分を押すと右がその区分の器材になり、もう一度押すと外れます。別表だけを選ぶと、その別表の器材が並びます。
  - 語で検索すると、当たった区分だけが残り、件数は当たった件数になります(「ペースメーカー」で 5 区分など)。区分を押すと語と区分の両方で絞ります。
  - 語が 1 件も当たらないときは区分がすべて残ります。区分を押すと語が外れ、区分の中がすべて出ます。
    マスタに無いのか語が合わないのかを、ここで確かめます。
- フィルムは大きさごとに区分が分かれているので別表ごと 1 つにし、別表に属さない器材(酸素・検査用フィルムなど)は「その他」にまとめます。
- 区分の一覧は `GET /master/medical_materials/groups`(`name` を渡すと区分ごとの当たった件数 `hits` が付く)。配布マスタは区分の名前を
  持たないので、区分に属する器材の基本漢字名称に共通する先頭の部分を名前にします。別表の名前と並び順は `Master::MedicalMaterial::TABLES`。

## マスタメンテ(マスタの一覧)

ヘッダーの「管理」>「マスタメンテ」は一覧のページ(`/masters`)を開きます。マスタの画面は数が多く、
ヘッダーのメニューに並べると画面の大きさによっては下の項目に届かないため、ページにしています。

- マスタを診療領域ごとのカードにまとめて並べます(どの領域にも属さないものは「共通」)。画面の幅に
  合わせて段の数が変わり、収まらないぶんは縦に送ります。
- 右上の入力欄で絞り込めます。項目名に当たればその項目だけ、領域名に当たればその領域をまるごと
  残します。ひらがな・カタカナ、英字の大小は区別しません(漢字の読みでは引けません)。
- 一覧とそこから入ったマスタの画面(登録・編集の画面も含む)にいる間は、「管理」メニューの
  「マスタメンテ」を強調します。
- マスタの画面の右上には「戻る」を出します。マスタの一覧の画面からはマスタメンテの一覧へ、
  登録・編集などの配下の画面からはそのマスタの一覧へ戻ります(`masterBackPath`)。
- 並べるマスタは `frontend/src/masterMenu.ts` に定義しています。マスタの画面を足すときは、ルートに
  加えてここに 1 行足します。

## 約束処方

マスタメンテの「医薬品」>「約束処方」(`/promised-prescriptions`)で、院内で決めた組み合わせと量に名前を付けて
登録します(軟膏の混合など)。処方オーダーの医薬品検索の候補「約束処方」に、運用期間内のものが並びます
(`features/medication.md`)。

- 持つもの: コード(空欄なら採番)・名称・カナ・**基準量と単位**(例 50 g)・混合・運用期間・表示順・備考と、
  構成薬(医薬品と、基準量あたりの量)。構成薬は銘柄で選び、同じ医薬品は 1 回だけ載せられます。
- 処方では基準量に対する比で構成薬の量を出します(基準量 50 g で A 25 g・B 25 g の約束処方を 100 g 出すと、
  A 50 g・B 50 g)。
- API は `/master/promised_prescriptions`(`name`・`active=true`・`page`/`per`)。一覧・詳細とも構成薬(`items`)を
  医薬品名つきで返し、登録・更新は `items: [{ medicine_code, amount, unit_name }]` を一緒に受けて差し替えます
  (`items` を渡さない更新では構成薬に触れません)。構成薬はレセプト電算コードで持つので、医薬品マスタを
  取り込み直しても残ります。
- seed にサンプル 2 件(`db/seed_data/promised_prescriptions.json`、コード 900001〜)があります。

## 祝日・休診日

「マスタメンテ」>「共通」>「祝日・休診日」(`/holidays`)。1 日 1 行で、区分は「祝日」(国民の祝日)と
「休診日」(施設の年末年始・創立記念日など)の 2 つです(`master_holidays`)。

- 国民の祝日は内閣府の「国民の祝日」CSV(`syukujitsu.csv`、Shift_JIS)をマスタ取込(`holidays`)で入れます。
  ファイルが覆う期間の祝日だけを入れ替え、休診日には触れません。休診日と同じ日の祝日は取り込みません(休診日の名称を残す)。
  毎年 2 月ごろに内閣府が翌年分を公表するので、そのつど取り込みます。初期値(1955〜2027 年)は
  `db/seed_data/holidays.csv` に同梱し、migration と `db:seed` で入れます(`db:seed` は祝日が 1 件も無いときだけ)。
- 休診日は画面の「休診日追加」で開始日〜終了日(31 日まで)と名称を入れると、日ごとに登録します。行を押すと名称の変更と削除ができます。
- 読む側(`useHolidays` で表示期間の年をまとめて引き、年単位でキャッシュ):
  - カレンダーの色分け: 祝日・休診日を日曜と同じ色にし、見出しの title に名称を出す。予約枠カレンダー・手術カレンダー(週)・
    放射線治療カレンダー(週)・予約の月カレンダー・カルテの注射・食事・化学療法・薬歴(日単位)・経過表
  - 予約枠の一括生成: 「祝日・休診日を除く」(既定でオン)。祝日に診療する施設は外して生成する
  - 放射線治療の予定登録: 割り付けで祝日・休診日を飛ばす。確認表の曜日に祝日名を添える
- パス・レジメンの Day、督促期限(退院サマリーなど)は暦日のままで、祝日を見ません。

## 国公費マスタ・地単公費マスタ

厚生労働省が配布する医療費助成の制度マスタです。カルテの公費・医療費助成の登録で、公費負担者番号から
制度の内容を引いて入力欄に入れるために使います(`docs/features/patient-profile.md`「保険・公費」)。
どちらも配布 CSV の項目をそのまま持つ参照表で、画面からの編集はありません。マスタ取込で全件を入れ替えます。

| マスタ | 取込(`/master/{master}/import`) | 配布ファイル |
|---|---|---|
| 国公費マスタ(国の公費負担医療の制度) | `national_public_expenses` | `Kunikohi_km_all_*.csv`(UTF-8、ヘッダなし・70 列。列は「国公費マスター 設定項目一覧」の項番順) |
| 地単公費マスタ(自治体の医療費助成の制度) | `regional_public_expenses` | `m_regional_publicly_funded_all_*.csv`(UTF-8、ヘッダなし・94 列。列は項目定義の項番(新)の順。枝番のある項番は枝番ごとに 1 列で、参考情報(項番 79)は無い) |

- コード値・金額・日付(`YYYYMMDD`)は配布どおりの文字列で持ちます。値の無い文章の欄の「-」「ー」は空にします。
- どちらも 1 つの制度が対象者の条件(所得区分・患者の状態・年齢など)ごとに複数行になります。
- 公費負担者番号で引きます(`GET /master/{master}?payer_number=8桁&on=YYYY-MM-DD`。`on` は制度が有効かを見る日で、
  無ければ今日)。当たる行をページに分けずにすべて返します。
  - **国公費マスタ**: 法別番号(先頭 2 桁)が合い、その日に行われている事業の行。実施機関番号(5〜7 桁目)が
    国で決まっている事業は、その番号を持つ行だけにします。番号を持つ行が無ければ実施機関番号を決めていない行、
    それも無ければ、法別番号の合う行が 1 つの事業だけのときはその行すべてを返し、複数の事業にまたがるときは何も返しません。
    実施機関番号を自治体が決める事業(法別 86 など)は自治体の単独事業と法別番号を共有するので、地単公費マスタにある番号は
    その事業の行に当てません。
  - **地単公費マスタ**: 公費負担者番号が一致し、その日が助成内容の有効期間に入る行。`birth_date` を渡すと、
    対象者の年齢の条件(項番 12〜15)に合う行だけにします。年齢の条件は、その年齢の誕生日から基準ごとに決まる日
    (「以上」は対象になる最初の日、「未満」は対象である最後の日。例: 未満の基準 7 は、誕生日の前日の属する年度の
    末日まで)と比べます。同じ事業・事業内区分コードで有効期間が重なる行は、有効開始日の新しい版だけを返します。
    1 つの番号を複数の事業が使うことがあるので、事業ごとにまとめて事業内区分コードの順に返します。
