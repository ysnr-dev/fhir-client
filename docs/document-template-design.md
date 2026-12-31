# 文書作成(Word / Excel テンプレートへの差し込み、様式への入力)の設計

**状態: 実装済(Word / Excel: 2026-10-01、様式: 2026-10-24)。**

本文中の区別は他の設計書と同じ(［事実］/［導出］/［提案］)。
テーブル・FHIR リソース・API の形の一覧は [document-template-data-model.md](document-template-data-model.md)。

---

## 1. 何を解く機能か

［事実］文書を作る手段は、テンプレート(`Questionnaire`)に回答して帳票レイアウト(.tlf)で
PDF にする経路だけだった。様式を作るには項目定義とレイアウトの両方が要る。

［導出］診断書や各種証明書のように、**院内で Word / Excel の様式のまま運用している文書**を
そのまま使う手段が無い。様式ファイルを登録しておき、カルテの内容を差し込んだファイルを
患者ごとに作れるようにする。

要件は 3 つ。

1. カルテ右ペインの「文書作成」から、登録済みの様式を選んで文書を作れる
2. 様式ファイルは Word(.docx)/ Excel(.xlsx)のまま登録できる
3. 様式に書いたプレースホルダーへ、作成時点のカルテの内容が自動で入る

## 2. 全体の流れ

```
マスタメンテ > テンプレート > 文書テンプレート      様式ファイルを登録(backend の DB)
        │
カルテ右ペイン「文書作成」                        様式を選ぶ → 値を確認 →「作成」
        │  ブラウザで差し込み
        ├─ 患者のファイルとして保存(Binary + DocumentReference)
        └─ ダウンロード → 手元の Word / Excel で開いて続きを書く
        │
カルテ「ファイル」タブ >「差し替え」               書き上げたファイルを同じ文書に戻す
```

［提案］ブラウザから Word / Excel を直接は起動できないので、「開く」はダウンロードで行う。
作成した時点でカルテに残し、書き上げたものは差し替えで戻す。

## 3. プレースホルダー

様式ファイルの本文に `{{ }}` で書く。書き方は 2 通り。

| 書き方 | 例 | 意味 |
|---|---|---|
| 変数一覧の名前 | `{{患者番号}}` | `POPULATE_EXPRESSION_OPTIONS` の label |
| 式 | `{{%patient.birthDate}}` | テンプレートの初期値式と同じ FHIRPath(`%` で始める) |

［事実］値の出どころはテンプレートの初期値式と同じ `usePopulateSources` →
`buildPopulateContext`(`fhir/populateContext.ts`)。変数一覧は 1 つで、初期値式と文書の両方から使う。
使える名前は文書テンプレート画面の「変数一覧」で確認・コピーできる。

［提案］どちらでもない名前は FHIRPath に流さず「一覧にありません」とする。日本語の名前は
FHIRPath としても読めてしまい、書き間違いがエラーにならず空欄になるため。

解決の結果は 4 通り(`fhir/documentPlaceholders.ts`)。

| 状態 | 文書への反映 |
|---|---|
| 値あり | 値を入れる |
| 該当なし(入院していない等) | 空欄にする |
| 一覧に無い名前 | `{{名前}}` のまま残す |
| 式を評価できない | `{{式}}` のまま残す |

［提案］解決できないものがあっても作成は止めない。作成前の表で赤く示し、残った箇所は
Word / Excel で直せる。

文書用に足した変数(初期値式からも使える)。

- 自院: 医療機関名・郵便番号・住所・電話番号・FAX・保険医療機関番号(施設設定の自院)
- 作成者: 氏名・カナ・職種・診療科(ログイン中の医療従事者。紐付く医療従事者が無いログインでは空)
- 和暦: 今日の日付・生年月日・入院日(`lib/dates.ts` の `toWareki`。1 年目は「元年」)
- 検査項目の最新値: `%labs`(`fhir/populateLab.ts`)。結果項目コードごとの最新 1 件を `{code, name, value, unit, date, interpretation, text}` で並べた
  配列で、`%labs.where(code = '160010010').value` のように結果項目コードで引く。名前だけでは項目が決まらないので、変数一覧の名前
  (`{{検査項目の最新値}}`)では解決せず、式で書く。

［事実］`%labs` に入るのは、テンプレートが式の中で参照している結果項目コードだけ。呼び出し側が式を集めて
`usePopulateSources(patientId, { expressions })` に渡し(Questionnaire は `questionnaireExpressions`、様式は項目の
`initial_expression`、Word / Excel は届いたファイルのプレースホルダーを `placeholderExpression` で式にしたもの)、
`collectLabCodes` で集めたコードごとに
`Observation?patient&code=<施設コード>&status:not=entered-in-error,cancelled&_sort=-date&_count=1` を 1 本ずつ引く。
上流の code 検索は完全一致なので、施設コードを持たない旧結果(JLAC11 だけ)は拾わない(チャートと同じ制約)。

［設計］変数一覧の分類は様式の用途ではなくデータの種類で分ける(患者・傷病名・腫瘍・病理・手術・記入など)。院内がん登録・
NCD・感染症発生届のために足した変数も同じ一覧に置き、どの画面でも使える。読み込みに検索が要る変数(腫瘍・病理・手術・
口腔診査・最終来院日・記入回数)は、`usePopulateSources` が式の参照を見て(`usesVariables`)その元データだけを読む。
口腔診査(`fhir/populateOralExam.ts`)は患者の最新の口腔状態スナップショット(見出しを 1 件引いて identifier で全体を読む)から、
診査日・現在歯数・未処置歯数・処置歯数・喪失歯数・未処置歯の部位・歯数のまとめ・所見を出す(歯科疾患管理料の管理計画書用)。
記入回数(`%responseSequence`)は記入しているテンプレートの canonical(`canonicals`)が要るので、Word / Excel では入らない。

## 4. 差し込み(`fhir/officeTemplate.ts`)

［事実］.docx / .xlsx は ZIP に入った XML。`fflate` で開き、本文の XML から `{{ }}` を探して
値に置き換え、ZIP に戻す。依存は足していない。

［提案］XML は DOM に通さず、タグ単位に切って必要な文字だけを書き換える。DOM で読んで
書き戻すと XML 宣言や名前空間の書き方が変わり、触っていない部分まで別物になるため。

［事実］Word はプレースホルダーを書式の境目や校正の印で複数の run に割る。段落ごとに文字を
つなげてから探し、値は `{{` のあった run に入れる(その run の書式で表示される)。
段落をまたぐプレースホルダーは拾わない。

対象にする場所。

| 形式 | 場所 |
|---|---|
| docx | 本文・ヘッダー・フッター・脚注・文末脚注(表・テキストボックスの中を含む) |
| xlsx | セルの文字列・ヘッダー・フッター・図形の中の文字 |

対象にしないもの: Word のフィールドコードと変更履歴の削除部分、Excel の数式とシート名。

そのほかの扱い。

- 複数行の値は、Word では改行、Excel ではセル内改行になる(セルの「折り返して全体を表示」は様式側で設定する)
- Excel のふりがなは、置き換えたセルから取り除く(プレースホルダー名のふりがなが残るため)
- Excel は開いたときに数式を計算し直させる(差し込んだ値を参照する数式のため)
- Excel に入る値は文字列のセルになる

［提案］対応しないもの: 旧形式(.doc / .xls)、PowerPoint、表の行をデータ件数ぶん増やす繰り返し、
条件分岐。複数件の値(病名・処方など)は改行区切りの 1 つの文字列として入る。

## 5. 文書テンプレートのマスタ

［提案］backend の `document_templates` に本体ごと持つ(帳票レイアウトと同じ考え方)。
Active Storage は DICOM 専用のまま(`docs/imaging-design.md`)。

| 列 | 内容 |
|---|---|
| `code` | 自動採番の UUID。作成した文書から参照される不変のコード(様式はフロントが先に採番して送る。§7) |
| `kind` | `office`(Word / Excel)か `form`(様式。§7) |
| `name` | 名称(一意) |
| `file_category_id` | 作成した文書を入れるファイルカテゴリ(`file_categories`)。未設定可 |
| `file_name` / `content_type` / `byte_size` | 種類とサイズはファイル名と本体から backend が決める(様式は元ファイルの名前と種類、ページ画像の合計) |
| `data` | 本体(office のみ)。5MB まで(差し込み後に患者ファイルの 7MB へ収めるための余白) |
| `layout` / `questionnaire_url` / `questionnaire_version` | 様式のフィールド配置と、回答を保存する Questionnaire の canonical(§7) |
| `display_order` / `active` | 並び順と有効・無効。無効にすると文書作成の選択肢から外れる |

様式のページ画像は `document_template_pages`(1 ページ 1 行。`page_number`・`content_type`・`data`・`byte_size`・
`width_px` / `height_px`(フィールド座標の基準)・`width_pt` / `height_pt`(PDF のページ寸法))に持つ。

API は `/admin/document_templates`(認証はアプリ本体のログイン。カルテから読むため)。
一覧は本体を返さず、本体は `GET /admin/document_templates/:id/file`(office)と
`GET /admin/document_templates/:id/pages/:number`(様式のページ画像)で取る。
登録・更新は本体を base64 にして JSON で送る(`file_data` / `pages`。省けば本体は据え置き)。

選択肢の「頻用」と「最近」は、`document_template_usages` に医療従事者 × テンプレートの `code` で 1 行ずつ持つ
(`favorite` と `used_at`)。上流の DocumentReference は作成者で検索できないので、使った日時は作成・下書き保存のときに記録する。

## 6. 作成した文書の保存と差し替え

［事実］保存は患者ファイルと同じ `Binary` + `DocumentReference`(`docs/patient-file-design.md`)。
「ファイル」タブにそのまま並ぶ。

- カテゴリ: テンプレートのファイルカテゴリ
- 表示名: 「テンプレート名 + 拡張子」(ダウンロード時のファイル名になる。画面からは変えない)
- 登録者: ログイン中の医療従事者(`author`)
- どのテンプレートから作ったか: `DocumentReference.type` に
  `http://fhir-client.local/CodeSystem/document-template` の code(テンプレートの `code`)を書く。
  上流は `type` で検索できる

［提案］保存できてからダウンロードさせる。カルテに無い文書が手元にだけ残らないようにするため。

入院中に作った文書(診療日が入院日以降)は `DocumentReference.context.encounter` で入院を指す。様式の回答には付けない
(入院に結び付いた回答はカルテの時系列に出ないため)。

差し替えは `DocumentReference` を同じ id のまま、指す `Binary` だけを替える。旧版は上流の
`_history` に残る。文書作成で作ったものに限らず、すべてのファイルで使える。様式文書(`context.related` が回答を指すもの)を
差し替えたときは拡張 `http://fhir-client.local/StructureDefinition/document-reference-content-replaced`(valueBoolean)を付ける。
回答は差し替え前のままなので、「内容編集」で更新する前に、差し替えたファイルが作り直した PDF に替わることを確かめ、更新で印を外す。
印が無くても本体が PDF でなければ差し替えたものとして扱う。

差し込みの元の記録を 1 つでも読めなければ値を作らない(読めなかった記録が「該当なし」と同じ空欄になるため)。「再読込」で失敗した
読み込みだけをやり直す。

## 7. 様式(PDF / 画像)テンプレート

［事実］紙の様式(同意書・証明書・届出)は Word / Excel で持っていないことも多く、PDF やスキャン画像しか無い。
そこで PDF / 画像をそのまま登録し、その上にフィールドを置いて、様式の見た目のまま入力できるようにした。
Word / Excel と違い、表示用 PDF と構造化データ(回答)の両方を残す。

### 7.1 ページ画像

［提案］PDF はブラウザで **pdfjs-dist** によりページ画像(PNG、150dpi 相当。A4 で 1240×1754px)にして登録する
(`fhir/documentFormRaster.ts`。デザイナを開いたときだけ読み込む)。画像(PNG / JPEG)は長辺 2500px に縮め、
150dpi のスキャンとして扱う(pt = px × 72 / 150)。ページ画像が正本で、元の PDF は保存しない(差し替えは再アップロード)。

PDF と画像を同じ「ページ画像」にすることで、デザイナ・入力画面・PDF 生成が 1 本の座標系(ページ画像の px)で済む。
ベクタの品質は落ちるが、印刷用途では 150dpi で足りる。上限は 10 ページ、1 ページ 1.5MB、合計 5MB
(合成した PDF がページ画像の合計とほぼ同じ大きさになり、患者ファイルの 7MB に収まる)。
PNG が 1.5MB を超えるページ(写真)は JPEG に落とす。

### 7.2 レイアウト(`document_templates.layout`)

フィールドは 5 種類: テキスト(`text`)・複数行(`textarea`)・選択(`select`)・チェック(`checkbox`)・日付(`date`)。
座標と大きさはページ画像の px、文字サイズは pt(画面は `width_px / width_pt` で px に換算し、PDF は逆に pt に換算する)。

```jsonc
{ "schema_version": 1,
  "referral": "outbound",                                // 紹介台帳に載せる様式(任意。outbound 紹介 / reply 返書)
  "fields": [{ "id": "f_xxxx", "type": "text", "label": "患者氏名", "page": 1,
               "x": 276, "y": 148, "w": 320, "h": 36, "font_size": 10.5, "align": "left", "required": false,
               "mask": true,                             // 枠内を白で塗って雛形の印字を隠す(任意)
               "options": ["男", "女"],                  // select のみ
               "initial_expression": "%patientName",     // 初期値式(変数一覧の式)。checkbox は条件式、image は画像の data URL を返す式
               "transfer_kinds": ["prescription"],       // text / textarea。転記ボタンの出どころ
               "partner_field": "name",                  // text / textarea。「宛先」で入れる内容(任意。§7.7)
               "calculation": { "kind": "sum", "fields": ["f_a", "f_b"] },  // text のみ。計算で入れる(sum / difference。§7.8)
               "group": "服薬",                          // checkbox のみ。同じ名前のグループでは 1 つだけ選べる(§7.8)
               "date_format": "wareki" }] }              // date のみ(slash / iso / wareki)
```

種別は text / textarea / select / checkbox / date / image。image は手で入力できず、初期値式が返す画像(PNG / JPEG の data URL。
いまは口腔診査の歯式図 `%oralExamChart`、`fhir/oralExamChartImage.ts` が canvas で描く)を箱に収めて出す。Questionnaire では
text 型の項目にし、回答には data URL の文字列をそのまま残す(JASPEHR が attachment 型を許さないため。再編集で同じ画像が出る)。

`mask` は雛形の印字(「年 月 日」のような既定の文言)と値が重なる欄のためのもの。入力画面は項目の枠を紙の色で塗り、
PDF は値を描く前に枠内を白で塗る(値が空でも塗る)。見た目だけの設定なので Questionnaire の版は上げない。

形の検証は backend(`DocumentTemplate#layout_shape`)が担う(既知のキーだけ、id の一意、ページ内に収まること、
フィールド 300 件まで)。フロントの純粋関数は `fhir/documentFormLayout.ts`。

デザイナ(`components/documentForm/DocumentFormDesigner.tsx`)は病棟マップ編集と同じ DOM 方式
(絶対配置 + CSS `scale`、`useCardDrag` で移動・8 方向リサイズ、`useUndoableState` で取り消し)。
種別ボタンを押してからページを押すとその位置に置く。Delete で削除、矢印で 1px 移動(Shift で 10px)。

### 7.3 Questionnaire の自動生成

［提案］回答の構造化データは **QuestionnaireResponse** にする。既存のテンプレート回答の表示(カルテ時系列のカード)・
データ抽出がそのまま使え、新しい保存先を増やさない。項目の定義はデザイナ(layout)が正で、保存時に Questionnaire を
機械的に作る(`fhir/documentFormQuestionnaire.ts`)。

- url は `http://fhir-client.local/Questionnaire/document-form/<テンプレートの code>`。code はフロントが先に採番する
  (Questionnaire → テンプレートの順に書くため)。`name` は JASPEHR(jsp-5)の 15 文字制限に収めた `DF` + code の先頭 12 桁。
- 項目は text→`string`、textarea→`text`、date→`date`、select→`choice` + drop-down(選択肢は
  `http://fhir-client.local/CodeSystem/document-form-option` の `<id>-<n>`)、checkbox→`choice` + check-box + 1 選択肢。
  初期値式は `initialExpression`。既存のエディタと同じ `buildQuestionnaire` に通し、プロファイルの要件(subjectType 等)を満たす。
- `code` に `http://fhir-client.local/CodeSystem/questionnaire-kind|document-form` を付け、テンプレート一覧の検索に
  `code:not=` を足して通常のテンプレート選択から隠す(上流は extension を検索できないが `code` と `:not` は対応)。
  拡張 `http://fhir-client.local/StructureDefinition/questionnaire-document-form`(valueString = code)も付ける。
  データ抽出のテンプレートだけは回答を集計するために含めて読み(`useQuestionnaireOptions({ includeDocumentForms: true })`)、
  選択肢では表示用の写しにカテゴリ「様式」を付けて見出しの下にまとめる(`withDocumentFormCategory`)。
- **版**: `questionnaire_version` は整数。回答の意味が変わる差(項目の増減・種類・ラベル・選択肢・初期値式・必須)があるときだけ
  上げ、新しい版を新しい Questionnaire として POST する(旧版は既存の回答が `url|version` で指すので残す)。
  位置や大きさだけの変更では上げない。保存は Questionnaire → テンプレートの順で、途中で止まっても次の保存で同じ版を見つけて続きから進む。

### 7.4 入力と転記

カルテ右ペインの「文書作成」で様式を選ぶと、ページ画像の上にフィールドの入力欄を重ねて出す
(`components/documentForm/DocumentFormFill.tsx`。幅はペインに合わせて縮め、「最大化」で右ペイン全体、「全画面」で画面幅いっぱいに広げる)。

- 初期値: 開いた時点で `initial_expression` を `buildPopulateContext` の環境で評価して入れる(`fhir/documentPlaceholders.ts` の
  `documentFormInitialValues`。変数一覧の式と `%` の式のどちらも使える)。checkbox は結果に `false`・空以外の値が 1 つでもあれば
  チェックし、select は選択肢と一致する値だけを選ぶ。date は ISO・スラッシュ・和暦を読み(`parseDateText`)、読めなければ空にする。checkbox の条件式はデザイナの変数モーダルで
  `<変数の式>.exists(<比較>)` の形に組み立てる(`fhir/populateCondition.ts`。この形なら開き直したとき比較と値に読み戻す)。
  病名の判定用に `%diagnosisIcd10`(継続中で「の疑い」でない病名の ICD-10 の配列)がある。
- 転記: `transfer_kinds` を持つ text / textarea に「転記」ボタンを出し、患者の処方・注射・部門オーダー・病名・検査結果を
  一覧から選んで文字で追記する(`components/documentForm/OrderTransferModal.tsx`)。オーダーはカルテのタイムラインと同じ
  検索条件(`karteOrderParams`)に、転記に要る明細の `_revinclude`(MedicationRequest と ServiceRequest:based-on)だけを
  添えて最新 100 件を読み、`buildKarteTimeline` でカードの単位にする(`useTransferOrders`)。検査結果は `useTransferLabResults`
  (`date` 降順 200 件。同じ時刻の項目は、`_revinclude` で添えた DiagnosticReport の `result` の順に並べる。
  打ち切られたときは、途中で切れたいちばん古い日を出さない)。期間(1か月・3か月・6か月・1年・全期間、既定は 3か月)はオーダーが `authoredon=ge`、検査結果が
  `date=ge` で上流に絞らせ、病名は期間で絞らない。開いたタブのぶんだけ読む。
  処方・注射は Rp 形式(`prescriptionRpLines`)、部門オーダーは「【種別 日付】タイトル」の見出しの下に種別ごとの内容
  (`fhir/orderTransferLines.ts` の `ORDER_TRANSFER_LINES`。`Record<OrderKind, …>` なので種別の足し忘れは型エラー)、
  病名は 1 行、検査結果は採血日の見出しの下に 1 項目 1 行にする(`fhir/documentFormTransfer.ts`)。選んだ行はタブ・期間を
  替えても持ち続け、`transferLines` が種別の並び・日付の古い順にまとめる。一覧の各行は「▸」で転記される文字列をそのまま展開できる。

### 7.5 表示用 PDF と保存

［提案］PDF は backend の Prawn(thinreports の依存、IPA P ゴシック同梱)で作る(`Reports::DocumentFormRenderer`、
`POST /reports/document_forms/:template_id/pdf`)。フロントは表示用に整形した文字列(選択肢の表示・チェックの ✓・和暦)を
送るだけにし、値の整形を `fhir/documentFormLayout.ts` の `displayTextOf` に一元化する。ページ画像を敷いて `text_box` で描き、
箱に収まらない文字は縮める(`shrink_to_fit`、5pt まで)ので、ブラウザと IPA フォントで折返しが違っても箱からはみ出さない。
いちばん小さくしても入り切らない文字は、`text_box` の戻り値で見つけ、PDF を作らずに 422 で項目名と超過の文字数を返す。
フォントに字形の無い文字は `Reports::PrintableText` が意味の変わらない字に置き換え(NFKC と対応表。異体字の指定は外す)、
置き換えられなければ(「𠮷」や絵文字)同じく 422 で項目名と文字を返す。黙って欠けた文書を残さないため。
上付き・下付きの数字は前後の数字とつながらない形にする(`10⁶`→`10^6`、`SpO₂98`→`SpO2 98`)。
入力中の表示は `POST /reports/document_forms/:template_id/check` が返す(`{ problems: [{ link_id, overflow, missing }] }`)。
PDF の作成と同じ `DocumentFormRenderer#problems` で描かずに測るので、画面の表示と作成の可否は食い違わない(ページ画像は読まず、
上流へもアクセスしない)。画面は入力が 0.5 秒止まるごとに問い合わせる(`useDocumentFormProblems`)。確認できなかったときは何も出さず、
作成のときの検査に任せる。
作成前のプレビューも同じ `pdf` の入口で作り、保存せずにモーダルで見せる(`DocumentFormPreviewModal`)。
ThinReports の帳票も同じ置き換えを使うが、置き換えられない文字は「〓」で刷る(処方箋やラベルは止めると診療が止まるため)。
画像項目は data URL(`image`)を受け、PNG / JPEG(2MB まで)だけを箱に収めて左上に寄せて描く(`fit`)。

保存は 1 本の transaction Bundle(`fhir/patientFileHelpers.ts` の `buildDocumentFormBundle`):
QuestionnaireResponse(POST、`fullUrl` は urn:uuid)+ Binary(PDF)+ DocumentReference(POST、`type` はテンプレートの code、
`context.related` で回答を指す)。回答からも拡張 `http://fhir-client.local/StructureDefinition/questionnaire-response-document`
(valueReference)で DocumentReference を指す。上流が urn:uuid を実 id に書き換える(互いを指すので依存順に並べられず
配列の順に処理されるが、id は先に振られるので参照は正しく入る)。

カルテ時系列では、この拡張を持つ回答のカードを「文書作成」のバッジで、見出しだけ(本文なし)で出す。カードの「PDF」は保存した PDF(文書の本体)を開き、
「編集」は右ペインの文書編集(`document-edit`)を開く(回答だけを直すと PDF と食い違うため)。削除はカードからでも
ファイルタブからでも、回答と DocumentReference を 1 本の transaction で一緒に消す(Binary は旧版が参照するので残す)。

回答の `authored` は診療日にそろえる(`documentFormAuthored`。過ぎた日ならその日の今の時刻)。更新では診療日を変えたときだけ替え、
記入者(contained の Practitioner)は元のまま残す。診療科は作成時に選んでいるものを拡張で持つ。

再編集はファイルタブの「内容編集」から右ペインで同じ画面を開き(`document-edit`)、保存済みの回答から値を復元する。
更新は QuestionnaireResponse を PUT(`If-Match`)、PDF を新しい Binary、DocumentReference を向け替え(`If-Match`)で、
文書も回答も開いた時点の版に固定する(`useEditSnapshot`)。旧 Binary は履歴が参照するので残す。
再編集はテンプレートの現在の版の Questionnaire に付け替える(値は linkId で引き継ぐ)。種類の変わった項目も前の値を読み、
選択肢に無くなった値は入力欄に残して、選び直すまで保存を止める(回答に入れられず消えるため)。
このため、作成済みの文書(`type`)か下書きのある様式テンプレートは画面から削除させず、無効化を促す(`useDeleteDocumentFormTemplate`)。

### 7.6 事務職の代行入力と指示医師の確認

職種が `clerk` / `medical-clerk` のログイン(`useProxyEntry`)が作る文書は、ヘッダーで選んだ**指示医師の文書**にする。
指示医師を選んでいなければ保存を止める。`%authorName` などの作成者の変数、回答の記入者、`DocumentReference.author` はどれも指示医師。

- **様式**は「作成」の代わりに「確認依頼」を出す。必須・選択肢の確認は「作成」と同じ。確認が済むまで PDF と文書は作らず、
  回答は下書き(`in-progress`)のまま置く。確認前の PDF がファイルに並ばず、算定も督促の完了も医師の「作成」まで動かない。
- **状態は回答の拡張** `questionnaire-response-document-review` に持つ(`fhir/documentReviewHelpers.ts`)。`state`
  (`draft` / `requested` / `returned` / `approved`)・`author`(指示医師)・`enterer`(入力した本人)。カルテのカードは通知を引かずに
  「確認待ち」「差戻し」と「代行入力：氏名」を出せる。作成後と再編集でも拡張を残す。
- **通知**は 2 種類で、回答と同じ transaction で動かす(`buildDocumentReviewEntries`)。`document-review`(文書確認。指示医師あて)と
  `document-returned`(文書差戻し。入力した本人あて。理由を持つ)。新しい通知を出すとき・作成したときに前の未対応を閉じるので、
  1 つの文書の未対応は 1 件まで。下書きを削除すると取り下げる。
- **できること**(`documentFormActions`):

| | 下書き・差戻し | 確認待ち | 作成済み |
|---|---|---|---|
| 事務職 | 下書き保存・確認依頼 | 確認依頼(出し直し) | – |
| 指示医師 | 下書き保存・作成 | 下書き保存・差戻し・作成 | 内容編集 |
| ほかの人 | 下書き保存・作成(差戻しでは下書き保存だけ) | 下書き保存 | 内容編集 |

- 指示医師の「作成」で `DocumentReference.authenticator` に確認した医師を入れる。差戻しは、そのとき画面にある入力も保存する。
- ヘッダーの指示医師を替えると、作成者の変数で入れた項目を替えた医師の値にする(`replaceAuthorValues`。手で書き換えた項目は残す)。
  前と違う指示医師で保存するときは確かめる。確認する医師が不在なら、事務職が指示医師を選び直して確認依頼を出し直す。
- 確認依頼には来歴(`Provenance`。`author` = 指示医師、`enterer` = 入力した本人、`target` = 回答)を添える。
- **Word / Excel** は確認の対象にしない(続きを手元で書くファイルなので、作った時点の内容を確認しても意味が薄い)。作成者と医師氏名だけ
  指示医師にし、来歴を文書(`DocumentReference`)に付ける。
- 確認の要否は様式ごとに分けていない。研修医が作る文書は対象にしていない。

### 7.7 宛先と紹介台帳

項目の `partner_field`(`name` 医療機関名 / `institutionNumber` / `addressFull` / `address` / `postalCode` / `phone` / `fax` /
`department` / `practitioner` / `purpose` 紹介目的)で、宛先のどの内容をどの欄に入れるかを決める。レイアウトの `referral` は
その様式を紹介台帳(`referral-design.md`)に載せるかで、`outbound`(紹介)と `reply`(返書)がある。`referral` を持つ様式には
`name` の項目が要る。どちらも入力欄の形を変えないので Questionnaire の版は上げない。同梱の様式で割り当て済みなのは
診療情報提供書(`referral-form-01`)と紹介状の返書(`referral-reply-form-01`)。

- **宛先**: `purpose` 以外の割り当てがある様式に「宛先」を出す(`DocumentPartnerModal`)。連携先医療機関と医師をマスタから選び、
  診療科は手で書く。登録の無い内容は空にする(前の宛先の電話番号などを残さないため)。返書では患者の紹介受を選ぶと紹介元と医師が入る。
  マスタに無い宛先は、これまでどおり欄に直接書く。
- **どの医療機関かは回答の拡張** `questionnaire-response-document-partner` に持つ(`fhir/documentPartner.ts`)。欄には文字しか残らないため。
  医療機関名の欄に選んだ連携先の名称が含まれなくなったら、連携先を選んでいないものとして扱う(「御中」の書き足しはよい。`livePartner`)。
- **確認**: 「作成」「確認依頼」「更新」の前に「紹介台帳」を挟む(`DocumentReferralModal`、要否は `documentReferralStep`)。既定は登録で、
  その場で外せる。連携先を選んでいなければ挟まず、台帳にも載せない。算定の確認はこのあとに出る。
  - 紹介: 区分・紹介先医師・紹介元診療科・受診予定日・紹介目的。区分の初期値は、同じ医療機関からの紹介受があれば逆紹介。
    文書の付いていない同じ宛先の紹介があれば「登録先」で選べる。初めから選んでおくのは、紹介日が診療日の前後 14 日以内で
    完了していないものだけ(離れた日の紹介は別の紹介のことが多い)。
  - 返書: 紹介受・区分・受診日。区分の初期値は、1 通目が受診報告、2 通目からは最終報告。最終報告なら紹介受は完了になる。
- **保存**は文書と同じ transaction(`documentReferralEntries`)。紹介は `supportingInfo`、返書は `referral-reply` の `document` から
  文書を指す。書く直前に対象の紹介を読み直して重ね、版違いは 412 になる。
- **内容編集**は、文書の結び付いた紹介をそのまま更新し、新しい紹介は作らない。宛先・医師名・紹介目的・診療日を直したときだけ
  確認を挟み、直した欄だけを台帳に写す(台帳の側で直した内容を様式の古い値で戻さないため)。返書の紹介受を替えると、前の紹介受から
  返書を外して(完了していれば進行中に戻す)、選んだ紹介受に記録する。
- **作成前の内容**(下書き・確認依頼)は、台帳に載せる内容も宛先と同じ拡張に残す。代行入力では指示医師の「作成」で台帳に載る。
  作成したあとは台帳が正なので、拡張には宛先だけを残す。
- **文書を消しても紹介は残す**。文書への結び付きだけを同じ transaction で外す(`referralUnlinkEntries`)。
- Word / Excel は対象にしない(欄の位置が無く、手元で書き換えるため)。

### 7.8 入力の補助(チェックのグループと計算)

規則は `fhir/documentFormRules.ts` の純粋関数。どちらも回答の形を変えないので Questionnaire の版は上げない
(必須のチェックをグループに入れたときだけは、項目としての必須が外れるので版が上がる)。

- **グループ**(`group`): 同じ名前のグループのチェックは 1 つだけ選べる。付けるとほかが外れ、付いているものをもう一度押すとどれも選ばない状態に戻る。
  - 必須は、グループのどれか 1 つが選ばれていればよい。Questionnaire の項目は 1 チェック 1 項目なので `required` にせず、保存前の検査で見る。
  - 初期値の条件が 2 つ以上に当てはまったら、配置の並びで最初のものだけを付ける(`withFirstChecks`)。
  - 前回値複写は、もう選んであるグループには写さない。控えの復元はグループを 1 つの項目として重ねる。
  - 作成済みの文書で 2 つ以上付いているものは、そのまま開く。次に付けたときに 1 つになる。
  - 「無」とほかの複数が並ぶ欄(「無／口腔乾燥／咬合力…」など)は、1 つだけ選ぶ欄ではないのでグループにしない。
- **計算**(`calculation`): `sum` は合計、`difference` は 1 つ目 − 2 つ目。元にできるのはテキストと、数字の選択肢を持つ選択。
  計算の項目を別の計算の元にもできる(小計 → 合計)。循環は保存前に止める(`calculationError`)。
  - 元の項目がすべて数字になったときだけ計算し、その間は手で直せない。1 つでも空なら計算せず、手で書ける(途中までの合計を文書に残さないため)。
    そろわなくなったら、計算で入れた値は消す。
  - 入れ直すのは、元の項目が変わって結果の変わったときだけ(`withCalculations`)。作成済みの文書に手で書いてある合計は、元の項目を直すまで変えない。
  - 小数の桁は、元の値のいちばん多い桁にそろえる。
- 自由な計算式は書けない。体重・BMI などカルテから入る値は初期値式で入れる。

同梱の様式のグループ・計算・宛先(§7.7)は `docs/report-mappings/form_rules.py` の一覧に持ち、生成スクリプトが書き出すときに当てる。
一覧だけを直したときは `python3 form_rules.py` で、紙面を作り直さずに同梱の JSON へ当てられる。

### 7.9 対応しないもの

ベクタのままの PDF 背景、繰り返し行、条件分岐、丸囲み(チェックか選択に置き換える)、電子署名、手でアップロードする画像(画像項目は式から入るものだけ)。
フォントの一致(ブラウザの表示と PDF で折返しが多少違う)。
