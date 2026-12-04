# 文書作成のデータ構造と仕様

文書作成(カルテ右ペインの「文書作成」と、マスタメンテの文書テンプレート)が持つデータの形を 1 か所にまとめた文書です。
なぜその形にしたかは [document-template-design.md](document-template-design.md)、画面の操作は
[features/templates.md](features/templates.md) の「文書作成(文書テンプレート)」を読みます。

---

## 1. 全体像

テンプレートは 2 種類あり、どこに何を保存するかが違います。

| | Word / Excel(`office`) | 様式(`form`) |
|---|---|---|
| 元ファイル | .docx / .xlsx | PDF / PNG / JPEG |
| テンプレートの本体 | backend `document_templates.data` | backend `document_template_pages`(ページ画像)+ `layout`(項目の配置) |
| 項目の定義 | ファイル内の `{{ }}` プレースホルダー | `layout.fields`。そこから `Questionnaire` を自動生成して上流に登録 |
| 作成した文書 | `Binary`(.docx / .xlsx)+ `DocumentReference` | `Binary`(PDF)+ `DocumentReference` + `QuestionnaireResponse` |
| 構造化データ | 残らない(ファイルだけ) | 回答として残る(データ抽出・変数・前回値複写に使う) |
| 下書き | 無い | `QuestionnaireResponse`(`in-progress`)だけを保存 |
| 直し方 | ダウンロードして手元で直し、「差し替え」で戻す | 「内容編集」で同じ画面を開き直し、PDF を作り直す |

保存先は 2 つです。実線は FHIR の参照、点線はテンプレートの `code` などの値による対応です。

```mermaid
flowchart TB
  subgraph BE["backend の DB(本アプリ固有のマスタ)"]
    DT["document_templates<br/>code / layout<br/>questionnaire_url|version"]
    DTP["document_template_pages<br/>様式のページ画像"]
    FC["file_categories<br/>code"]
    DT -->|"has_many"| DTP
    DT -->|"file_category_id"| FC
  end
  subgraph UP["上流 FHIR サーバー"]
    Q["Questionnaire<br/>様式ごと・版ごとに 1 件"]
    QR["QuestionnaireResponse<br/>様式の回答"]
    DR["DocumentReference<br/>作成した文書"]
    B["Binary<br/>.docx / .xlsx / PDF の本体"]
    QR -->|"questionnaire(url|version)"| Q
    QR -->|"拡張 questionnaire-response-document"| DR
    DR -->|"context.related"| QR
    DR -->|"content.attachment.url"| B
  end
  DT -.->|"questionnaire_url|version"| Q
  DR -.->|"type = テンプレートの code"| DT
  DR -.->|"category = ファイルカテゴリの code"| FC
```

backend の DB と上流を結ぶのは **テンプレートの `code`(UUID)** とファイルカテゴリの code だけです。backend の id は上流に書きません。
Word / Excel の文書は `DocumentReference` と `Binary` だけで、`Questionnaire` と `QuestionnaireResponse` は様式だけが持ちます。

## 2. backend のテーブル

```mermaid
erDiagram
  file_categories ||--o{ document_templates : "file_category_id"
  document_templates ||--o{ document_template_pages : "document_template_id"
  document_templates {
    string code UK
    string kind
    string name UK
    bigint file_category_id FK
    string file_name
    string content_type
    integer byte_size
    binary data
    jsonb layout
    string questionnaire_url
    string questionnaire_version
    integer display_order
    boolean active
  }
  document_template_pages {
    bigint document_template_id FK
    integer page_number
    string content_type
    binary data
    integer byte_size
    integer width_px
    integer height_px
    decimal width_pt
    decimal height_pt
  }
  file_categories {
    string code UK
    string name
  }
```

### 2.1 `document_templates`

| 列 | 型 | 内容 |
|---|---|---|
| `code` | string(一意) | UUID。作成した文書と Questionnaire が指す不変のコード。office は backend が採番、form はフロントが先に採番して送る(Questionnaire の url に使うため) |
| `kind` | string | `office` / `form`(既定 `office`) |
| `name` | string(一意) | 名称。100 文字まで。office と form をまたいで重複不可 |
| `file_category_id` | bigint | 作成した文書を入れるファイルカテゴリ(`file_categories`)。未設定可 |
| `file_name` | string | 元ファイルの名前 |
| `content_type` | string | office は拡張子から backend が決める。form は元ファイルの種類(`application/pdf` / `image/png` / `image/jpeg`) |
| `byte_size` | integer | office は本体、form はページ画像の合計。backend が計算する |
| `data` | binary | office の本体(5MB まで)。form は null |
| `layout` | jsonb | form の項目の配置(§3)。office は null |
| `questionnaire_url` | string | form の Questionnaire の url。office は null |
| `questionnaire_version` | string | form の Questionnaire の現在の版(整数の文字列) |
| `display_order` | integer | 並び順。登録時に指定が無ければ末尾 |
| `active` | boolean | 無効にすると文書作成の選択肢から外れる |

検証(`DocumentTemplate`)。

- office: 拡張子が .docx / .xlsx、中身が ZIP、5MB 以下。
- form: `content_type` が上の 3 種類、`questionnaire_url` と `questionnaire_version` が必須、ページが 1〜10 枚で連番、
  ページ画像の合計が 5MB 以下、`layout` が §3 の形。

### 2.2 `document_template_pages`

様式のページ画像。1 ページ 1 行で、(`document_template_id`, `page_number`) が一意です。

| 列 | 内容 |
|---|---|
| `page_number` | 1 からの連番 |
| `content_type` / `data` / `byte_size` | ページ画像(PNG、大きいページは JPEG) |
| `width_px` / `height_px` | 画像の大きさ。項目の座標の基準 |
| `width_pt` / `height_pt` | PDF にするときのページ寸法(150dpi 相当。pt = px × 72 / 150) |

元の PDF は保存しません。ページを差し替えるときは全ページを置き換えます。

## 3. 様式の `layout`

```jsonc
{
  "schema_version": 1,
  "fields": [
    {
      "id": "f_pt_name",                    // 項目 id。Questionnaire の linkId になる
      "type": "text",
      "label": "患者氏名",                  // Questionnaire の item.text になる
      "page": 1,
      "x": 276,                             // 位置と大きさはページ画像の px(整数)
      "y": 148,
      "w": 320,
      "h": 36,
      "font_size": 10.5,                    // pt(6〜72)
      "align": "left",                      // left / center / right
      "required": false,
      "mask": true,                         // 枠内を白で塗り、雛形の印字を隠す
      "initial_expression": "%patientName"  // 初期値式
    },
    {
      "id": "f_sex",
      "type": "select",
      "label": "性別",
      "page": 1,
      "x": 640,
      "y": 148,
      "w": 120,
      "h": 36,
      "font_size": 10.5,
      "align": "left",
      "required": false,
      "options": ["男", "女"]               // select のみ
    },
    {
      "id": "f_issue_date",
      "type": "date",
      "label": "発行日",
      "page": 1,
      "x": 820,
      "y": 96,
      "w": 280,
      "h": 36,
      "font_size": 10.5,
      "align": "right",
      "required": true,
      "initial_expression": "%today",
      "date_format": "wareki"               // date のみ(slash / iso / wareki)
    },
    {
      "id": "f_rx",
      "type": "textarea",
      "label": "現在の処方",
      "page": 1,
      "x": 180,
      "y": 900,
      "w": 920,
      "h": 240,
      "font_size": 9,
      "align": "left",
      "required": false,
      "transfer_kinds": ["prescription", "injection"]  // text / textarea のみ
    }
  ]
}
```

項目の種類と、種類ごとに持てるキー。

| `type` | 入力 | 追加のキー | 入力値(画面内の文字列) |
|---|---|---|---|
| `text` | 1 行 | `initial_expression`、`transfer_kinds` | そのままの文字列 |
| `textarea` | 複数行 | `initial_expression`、`transfer_kinds` | そのままの文字列 |
| `select` | 選択 | `options`(1〜50 件、重複不可)、`initial_expression` | 選んだ選択肢の文字列 |
| `checkbox` | チェック | `initial_expression`(条件式) | チェックありは `"1"`、なしは空 |
| `date` | 日付 | `initial_expression`、`date_format`(`slash` / `iso` / `wareki`) | `YYYY-MM-DD` |
| `image` | 入力不可 | `initial_expression`(画像の data URL を返す式) | data URL(PNG / JPEG) |

- `transfer_kinds` は「転記」ボタンの出どころで、`prescription` / `injection` / `order` / `condition` / `lab` から選びます。
- `initial_expression` は 500 文字まで。`%` で始まる式だけを評価します。
- 上限は項目 300 件、ラベル 100 文字、選択肢 1 件 100 文字。項目はページの中に収まっている必要があります。
- 既知のキー以外は backend が弾きます。型は `frontend/src/fhir/documentFormLayout.ts`、検証は `DocumentTemplate#layout_shape`。

## 4. 様式の Questionnaire

様式を保存するとき、`layout.fields` から機械的に作って上流に登録します(`fhir/documentFormQuestionnaire.ts`)。
項目の定義は layout が正で、Questionnaire はその写しです。入力画面と PDF は layout から描き、Questionnaire は使いません。

### 4.1 リソースの形

```jsonc
{
  "resourceType": "Questionnaire",
  "meta": {
    "profile": [
      "http://www.hosp.ncgm.go.jp/JASPEHR/fhir/StructureDefinition/jaspehr-questionnaire"
    ]
  },
  "url": "http://fhir-client.local/Questionnaire/document-form/<テンプレートの code>",
  "version": "1",
  // "DF" + code のハイフンを除いた先頭 12 桁(JASPEHR の 15 文字制限)
  "name": "DF2732a0daa42c",
  "title": "<テンプレートの名称>",
  "status": "active",
  "subjectType": ["Patient"],
  "code": [
    {
      "system": "http://fhir-client.local/CodeSystem/questionnaire-kind",
      "code": "document-form"
    }
  ],
  "extension": [
    {
      "url": "http://fhir-client.local/StructureDefinition/questionnaire-document-form",
      "valueString": "<テンプレートの code>"
    }
  ],
  // layout.fields と同じ順の平らな 1 階層(§4.2)
  "item": []
}
```

`code` の印は、通常のテンプレート選択から外すためのものです(一覧の検索に `code:not=` を足す)。

### 4.2 項目の対応

| layout の `type` | `item.type` | 付くもの |
|---|---|---|
| `text` | `string` | |
| `textarea` | `text` | |
| `date` | `date` | |
| `select` | `choice` | itemControl `drop-down`、`answerOption` は選択肢の数だけ |
| `checkbox` | `choice` | itemControl `check-box`、`answerOption` は 1 件(表示はラベル) |
| `image` | `text` | 回答には data URL の文字列が入る(JASPEHR が attachment 型を許さないため) |

共通して `linkId` = 項目 id、`text` = ラベル、`required` = 必須。`initial_expression` があれば
`sdc-questionnaire-initialExpression`(`text/fhirpath`)として写します。

選択肢のコードは `http://fhir-client.local/CodeSystem/document-form-option` の `<項目 id>-<n>`(n は 1 からの順番)です。

初期値式を持つテキストの項目。

```jsonc
{
  "linkId": "f_pt_name",
  "text": "患者氏名",
  "type": "string",
  "extension": [
    {
      "url": "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression",
      "valueExpression": {
        "language": "text/fhirpath",
        "expression": "%patientName"
      }
    }
  ]
}
```

選択の項目。

```jsonc
{
  "linkId": "f_sex",
  "text": "性別",
  "type": "choice",
  "extension": [
    {
      "url": "http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl",
      "valueCodeableConcept": {
        "coding": [
          {
            "system": "http://hl7.org/fhir/CodeSystem/questionnaire-item-control",
            "code": "drop-down"
          }
        ]
      }
    }
  ],
  "answerOption": [
    {
      "valueCoding": {
        "system": "http://fhir-client.local/CodeSystem/document-form-option",
        "code": "f_sex-1",
        "display": "男"
      }
    },
    {
      "valueCoding": {
        "system": "http://fhir-client.local/CodeSystem/document-form-option",
        "code": "f_sex-2",
        "display": "女"
      }
    }
  ]
}
```

チェックの項目(選択肢は 1 件で、表示はラベルと同じ)。

```jsonc
{
  "linkId": "f_caries_no",
  "text": "むし歯：なし",
  "type": "choice",
  "extension": [
    {
      "url": "http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl",
      "valueCodeableConcept": {
        "coding": [
          {
            "system": "http://hl7.org/fhir/CodeSystem/questionnaire-item-control",
            "code": "check-box"
          }
        ]
      }
    }
  ],
  "answerOption": [
    {
      "valueCoding": {
        "system": "http://fhir-client.local/CodeSystem/document-form-option",
        "code": "f_caries_no-1",
        "display": "むし歯：なし"
      }
    }
  ]
}
```

### 4.3 版

- `version` は 1 からの整数。版ごとに別の Questionnaire リソースを POST し、旧版は消しません(既存の回答が `url|version` で指すため)。
- 版を上げるのは、項目の id・種類・ラベル・選択肢・初期値式・必須のどれかが変わったとき、または項目が増減したときだけです
  (`fieldSetChanged`)。位置・大きさ・文字サイズ・寄せ・塗りつぶし・転記の出どころ・日付の表示形式では上げません。
- 保存は Questionnaire → テンプレートの順。途中で止まっても、次の保存で同じ `url|version` を見つけて作り直しません。
- 複製・インポート・標準テンプレートの取込は、新しい code と新しい url の 1 版として作ります(無効で登録)。

## 5. 作成した文書

### 5.1 DocumentReference(office・form 共通)

患者ファイルと同じ形です([patient-file-design.md](patient-file-design.md))。

```jsonc
{
  "resourceType": "DocumentReference",
  "status": "current",
  "subject": {
    "reference": "Patient/<id>"
  },
  // 診療日の 0 時(オフセット付き)
  "date": "2026-11-28T00:00:00+09:00",
  "type": {
    "coding": [
      {
        "system": "http://fhir-client.local/CodeSystem/document-template",
        "code": "<テンプレートの code>",
        "display": "精神科特別訪問看護指示書"
      }
    ],
    "text": "精神科特別訪問看護指示書"
  },
  "category": [
    {
      "coding": [
        {
          "system": "http://fhir-client.local/CodeSystem/file-category",
          "code": "<ファイルカテゴリの code>",
          "display": "指示書"
        }
      ],
      "text": "指示書"
    }
  ],
  "author": [
    {
      "reference": "Practitioner/<id>",
      "display": "<氏名>"
    }
  ],
  "content": [
    {
      "attachment": {
        "contentType": "application/pdf",
        "url": "Binary/<id>",
        "title": "精神科特別訪問看護指示書.pdf",
        "size": 178126
      }
    }
  ],
  // form のみ
  "context": {
    "related": [
      {
        "reference": "QuestionnaireResponse/<id>"
      }
    ]
  }
}
```

- `type` がどのテンプレートから作ったかを表します。上流は `type` で検索できます。
- `category` はテンプレートのファイルカテゴリ(未設定なら付かない)。
- `attachment.title` は表示名で、ダウンロード時のファイル名になります。office は「テンプレート名 + 拡張子」、form は「表示名 + .pdf」。
- `context.related` は form だけが持ち、回答を指します。これの有無で「内容編集」ができる文書かを見分けます。
- 本体の上限は患者ファイルと同じ 7MB です。

### 5.2 QuestionnaireResponse(form のみ)

```jsonc
{
  "resourceType": "QuestionnaireResponse",
  "meta": {
    "profile": [
      "http://www.hosp.ncgm.go.jp/JASPEHR/fhir/StructureDefinition/jaspehr-questionnaireresponse"
    ]
  },
  "identifier": {
    "value": "<保険医療機関番号>^<患者番号>^<UUID>"
  },
  "questionnaire": "http://fhir-client.local/Questionnaire/document-form/<code>|1",
  // 下書きは in-progress
  "status": "completed",
  "subject": {
    "reference": "Patient/<id>"
  },
  "authored": "2026-11-28T19:35:16+09:00",
  "author": {
    "reference": "#practitioner"
  },
  "contained": [
    {
      "resourceType": "Practitioner",
      "id": "practitioner",
      "name": [
        {
          "text": "<氏名>"
        }
      ]
    }
  ],
  "extension": [
    {
      "url": "http://fhir-client.local/StructureDefinition/questionnaire-response-document",
      "valueReference": {
        "reference": "DocumentReference/<id>"
      }
    }
  ],
  "item": [
    {
      "linkId": "f_pt_name",
      "text": "患者氏名",
      "answer": [
        {
          "valueString": "テスト 太郎"
        }
      ]
    },
    {
      "linkId": "f_pt_birth",
      "text": "生年月日",
      "answer": [
        {
          "valueDate": "1990-01-01"
        }
      ]
    },
    {
      "linkId": "f_sex",
      "text": "性別",
      "answer": [
        {
          "valueCoding": {
            "system": "http://fhir-client.local/CodeSystem/document-form-option",
            "code": "f_sex-1",
            "display": "男"
          }
        }
      ]
    }
  ]
}
```

回答の値の形(`buildDocumentFormResponseItems`)。

| layout の `type` | `answer` |
|---|---|
| `text` / `textarea` | `valueString` |
| `date` | `valueDate`(`YYYY-MM-DD`) |
| `select` | `valueCoding`(Questionnaire の `answerOption` から、表示が一致するもの) |
| `checkbox` | チェックありは `valueCoding`(1 件だけの `answerOption`)。なしは項目ごと入れない |
| `image` | `valueString`(data URL) |

- 空の項目は `item` に入れません。`item` は平らな 1 階層で、順序は layout の順です。
- 再編集で値に戻すときは linkId で引き当て、layout に無い項目は捨てます(`documentFormValuesFromResponse`)。
  選択は `valueCoding.display` を選択肢の文字列として読みます。
- 診療科の拡張、受診(`encounter`)などは通常のテンプレート回答と同じ組み立て(`buildQuestionnaireResponse`)に従います。

### 5.3 回答に付く独自の拡張

| url(`http://fhir-client.local/StructureDefinition/` 以下) | 付く場面 | 内容 |
|---|---|---|
| `questionnaire-response-document` | 作成済みの文書 | `valueReference`: その文書の `DocumentReference` |
| `questionnaire-response-document-draft` | 下書き | 子の拡張 `title`(`valueString`、表示名)と `date`(`valueDate`、診療日) |

下書きの拡張の形。

```jsonc
{
  "url": "http://fhir-client.local/StructureDefinition/questionnaire-response-document-draft",
  "extension": [
    {
      "url": "title",
      "valueString": "精神科特別訪問看護指示書"
    },
    {
      "url": "date",
      "valueDate": "2026-11-28"
    }
  ]
}
```

どちらかを持つ回答を、カルテの時系列で「文書作成」のカードにします(`isDocumentFormResponse`)。
下書きがどの様式のものかは、`questionnaire` の url から code を取り出して決めます。

### 5.4 リソース同士の参照

```mermaid
flowchart TD
  T["文書テンプレート<br/>(backend、code)"]
  Q["Questionnaire<br/>url|version"]
  QR["QuestionnaireResponse"]
  DR["DocumentReference"]
  B["Binary"]
  DR -->|"content[0].attachment.url"| B
  DR -->|"context.related[0]"| QR
  QR -->|"拡張 questionnaire-response-document"| DR
  QR -->|"questionnaire"| Q
  DR -.->|"type(document-template の code)"| T
  Q -.->|"url の末尾と<br/>拡張 questionnaire-document-form"| T
```

| 向き | 持ち方 |
|---|---|
| 文書 → 本体 | `DocumentReference.content[0].attachment.url` = `Binary/<id>` |
| 文書 → 回答 | `DocumentReference.context.related[0]` |
| 回答 → 文書 | 拡張 `questionnaire-response-document` |
| 回答 → 項目の定義 | `QuestionnaireResponse.questionnaire` = `url\|version` |
| 文書 → テンプレート | `DocumentReference.type`(`document-template` の code) |
| 項目の定義 → テンプレート | `Questionnaire.url` の末尾と、拡張 `questionnaire-document-form` |

## 6. 保存の単位(transaction)

どの保存も 1 本の transaction Bundle です。

| 操作 | entry |
|---|---|
| office の作成 | `Binary` POST、`DocumentReference` POST |
| form の作成 | `QuestionnaireResponse` POST、`Binary` POST、`DocumentReference` POST |
| form の下書き保存 | `QuestionnaireResponse` POST(開き直した下書きは PUT + `If-Match`) |
| form の下書きから作成 | `QuestionnaireResponse` PUT + `If-Match`(`completed` にする)、`Binary` POST、`DocumentReference` POST |
| form の内容編集 | `QuestionnaireResponse` PUT + `If-Match`、`Binary` POST、`DocumentReference` PUT + `If-Match` |
| 差し替え(すべてのファイル) | `Binary` POST、`DocumentReference` PUT + `If-Match` |
| form の削除 | `QuestionnaireResponse` DELETE、`DocumentReference` DELETE |
| form の下書きの削除 | `QuestionnaireResponse` の DELETE だけ(transaction にしない) |

様式の作成の流れ。

```mermaid
sequenceDiagram
  participant F as 画面
  participant B as backend
  participant U as 上流 FHIR サーバー
  F->>B: GET /admin/document_templates(様式・layout)
  F->>B: GET …/pages/:number(ページ画像)
  F->>U: Questionnaire を url と version で検索
  F->>U: 初期値式の元データを検索
  Note over F: 初期値を入れて入力
  F->>B: POST /reports/document_forms/:id/pdf(整形済みの値)
  B-->>F: PDF
  F->>U: transaction(QuestionnaireResponse・Binary・DocumentReference)
  U-->>F: 実 id に書き換えた結果
```

- 作成では回答と文書が互いを指すので、どちらも `fullUrl`(urn:uuid)を付けて送り、上流が実 id に書き換えます。
- 更新は開いた時点の版に固定します(`useEditSnapshot`)。版違いは 412。
- 古い `Binary` は消しません(`DocumentReference` の旧版が参照するため)。旧版は上流の `_history` に残ります。
- 内容編集では、回答をテンプレートの現在の版の Questionnaire に付け替えます(値は linkId で引き継ぐ)。
- 作成のとき、算定する指導・管理料と閉じる督促の entry を同じ transaction に足すことがあります
  ([medical-management-order-design.md](medical-management-order-design.md) §6)。下書きと内容編集では足しません。

## 7. 状態

```mermaid
stateDiagram-v2
  [*] --> 下書き: 下書き保存
  [*] --> 作成済み: 作成
  下書き --> 下書き: 下書き保存
  下書き --> 作成済み: 作成
  作成済み --> 作成済み: 内容編集
  下書き --> [*]: 削除
  作成済み --> [*]: 削除
```

様式の文書がとる状態と、そのとき上流にあるもの。

| 状態 | QuestionnaireResponse | DocumentReference / Binary | カルテの表示 |
|---|---|---|---|
| 下書き | `in-progress`、拡張 `…-document-draft` | 無い | 「文書作成」のカード(入力中)。ファイルタブには出ない |
| 作成済み | `completed`、拡張 `…-document` | ある | 「文書作成」のカード、ファイルタブ |
| 削除 | 削除 | `DocumentReference` は削除、`Binary` は残る | 出ない |

下書きは必須の項目を問わず、算定も督促の完了もしません。

## 8. API

### 8.1 文書テンプレート(backend)

認証はアプリ本体のログイン(カルテからも読むため、管理者認証ではない)。

| メソッド・パス | 内容 |
|---|---|
| `GET /admin/document_templates` | 一覧(`{ total, items }`)。本体は含まない。`?active=true` で有効なものだけ |
| `GET /admin/document_templates/:id` | 1 件 |
| `POST /admin/document_templates` | 登録。office は `file_data`(base64)、form は `code`・`layout`・`questionnaire_url`・`questionnaire_version`・`pages` |
| `PATCH /admin/document_templates/:id` | 更新。`file_data` / `pages` を省けば本体は据え置き |
| `DELETE /admin/document_templates/:id` | 削除。作成済みの文書と Questionnaire は上流に残る |
| `GET /admin/document_templates/:id/file` | office の本体 |
| `GET /admin/document_templates/:id/pages/:number` | form のページ画像 |
| `POST /admin/document_templates/:id/copy` | form の複製(`code`・`name`・`questionnaire_url`・`questionnaire_version` を受け取り、無効で作る) |
| `GET /admin/document_templates/:id/export` | form の書き出し(§8.3) |
| `GET /admin/standard_templates`、`/:key` | 同梱の標準テンプレートの一覧と本体 |

一覧・1 件の応答は `id`・`code`・`kind`・`name`・`file_category_id`・`file_category_code`・`file_category_name`・`file_name`・
`content_type`・`byte_size`・`display_order`・`active`・`layout`・`questionnaire_url`・`questionnaire_version`・
`pages`(画像を除いた寸法)・`updated_at`。エラーは `{ errors: [...] }`(422)。

`pages` の 1 件は `{ page_number, content_type, data(base64), width_px, height_px, width_pt, height_pt }`。

### 8.2 表示用 PDF(backend)

`POST /reports/document_forms/:template_id/pdf`

```jsonc
{
  "fields": [
    {
      "link_id": "f_pt_name",
      "text": "テスト 太郎"
    },
    {
      "link_id": "f_check_1",
      "text": "✓"
    },
    {
      "link_id": "f_chart",
      "text": "",
      "image": "data:image/png;base64,…"
    }
  ]
}
```

- 画面が表示用に整形した文字列を送ります(選択肢は表示の文字列、チェックは `✓`、日付は `date_format` の形)。
  整形は `displayTextOf` の 1 か所です。空の項目は送りません。
- backend はページ画像を敷いて項目の箱に文字を描き(Prawn、IPA P ゴシック)、収まらない文字は縮めます。
  `mask` の項目は値が空でも枠内を白で塗ります。画像は PNG / JPEG、2MB まで。
- 上流にはアクセスしません。返った PDF を画面が `Binary` として保存します。
- エラーは `template_not_found`(404)、`not_form_template`(422)。

### 8.3 様式のエクスポートファイル

```jsonc
{
  "format": "document-form-template",
  "format_version": 1,
  "template": {
    "name": "精神科特別訪問看護指示書",
    "file_name": "psych-special-order.pdf",
    "content_type": "application/pdf",
    // 未設定は null
    "file_category": {
      "code": "<ファイルカテゴリの code>",
      "name": "指示書"
    },
    // §3 と同じ形
    "layout": {
      "schema_version": 1,
      "fields": []
    }
  },
  "pages": [
    {
      "page_number": 1,
      "content_type": "image/png",
      "width_px": 1240,
      "height_px": 1754,
      "width_pt": 595.2,
      "height_pt": 841.92,
      "data": "<base64>"
    }
  ]
}
```

`code` と Questionnaire の canonical は含めず、取り込み先で採番し直します。ファイルカテゴリは code、無ければ名称で引き当てます。
標準テンプレート(`backend/db/seed_data/templates/*.json`)の様式も同じ形です。

## 9. 識別子の一覧

| 種類 | 値 |
|---|---|
| Questionnaire の url | `http://fhir-client.local/Questionnaire/document-form/<code>` |
| Questionnaire の印(`code`) | `http://fhir-client.local/CodeSystem/questionnaire-kind` \| `document-form` |
| Questionnaire の拡張 | `http://fhir-client.local/StructureDefinition/questionnaire-document-form` |
| 選択肢の CodeSystem | `http://fhir-client.local/CodeSystem/document-form-option` |
| 回答 → 文書の拡張 | `http://fhir-client.local/StructureDefinition/questionnaire-response-document` |
| 下書きの拡張 | `http://fhir-client.local/StructureDefinition/questionnaire-response-document-draft` |
| 文書の `type` | `http://fhir-client.local/CodeSystem/document-template` \| `<code>` |
| 文書の `category` | `http://fhir-client.local/CodeSystem/file-category` \| `<ファイルカテゴリの code>` |

## 10. 回答と Questionnaire を読む機能

| 機能 | 読み方 |
|---|---|
| 前回値複写・記入回数 | その url の 1 版から現在の版までの canonical を並べて回答を検索(`documentFormCanonicalsUpTo`)。値は linkId で引き当てる |
| 内容編集・下書きの再開 | 回答を読み、layout の項目に戻す |
| カルテの時系列 | §5.3 の拡張を持つ回答を「文書作成」のカードにする |
| データ抽出(テンプレート) | 様式の Questionnaire も選択肢に含め(カテゴリ「様式」)、回答を項目ごとに集計 |
| 施設の変数(テンプレートの回答) | 様式の Questionnaire と項目を選んで `%変数名` にできる |
| テンプレート回答の入力 | 選択肢に出さない(`code:not=`) |

## 11. 上限

| 対象 | 上限 |
|---|---|
| office の本体 | 5MB |
| 様式のページ | 10 ページ、1 ページ 1.5MB、合計 5MB |
| 様式の項目 | 300 件 |
| 作成した文書(患者ファイル) | 7MB |
| 画像項目の画像 | 2MB(PNG / JPEG) |
| PDF に描く 1 項目の文字 | 5,000 文字 |
| 名称 | 100 文字 |

## 12. 主なコード

| 役割 | 場所 |
|---|---|
| マスタのモデルと検証 | `backend/app/models/document_template.rb`、`document_template_page.rb` |
| マスタの API | `backend/app/controllers/admin/document_templates_controller.rb` |
| PDF の生成 | `backend/app/services/reports/document_form_renderer.rb`、`controllers/reports/document_form_pdfs_controller.rb` |
| layout の型と純粋関数 | `frontend/src/fhir/documentFormLayout.ts` |
| Questionnaire の生成・回答との変換 | `frontend/src/fhir/documentFormQuestionnaire.ts` |
| 文書の Bundle | `frontend/src/fhir/patientFileHelpers.ts` |
| 保存の hook | `frontend/src/api/queries/documentForms.ts` |
| Word / Excel の差し込み | `frontend/src/fhir/officeTemplate.ts`、`documentPlaceholders.ts` |
| エクスポートファイル | `frontend/src/fhir/documentFormExport.ts` |
| 画面 | `frontend/src/components/DocumentCreatePanel.tsx`、`components/documentForm/` |
