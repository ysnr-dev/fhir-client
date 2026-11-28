# 輸血療法の説明・同意書 テンプレート・帳票一式

輸血療法(血液製剤・血漿分画製剤・自己血)の説明内容を記録し、患者が署名する同意書を PDF で出すための 3 ファイル。
手術説明・同意書(`sur-consent-01.md`)と同じ「テンプレート + ThinReports レイアウト + マッピング定義」方式。
説明の欄は「輸血療法の実施に関する指針」のインフォームド・コンセントの項目(必要性・製剤の種類と使用量・
副作用・救済制度・自己血輸血・感染症検査と検体保管・記録の保管と遡及調査・その他)に沿う。

| ファイル | 用途 |
|---|---|
| `backend/db/seed_data/templates/transfusion-consent-01.questionnaire.json` | テンプレート(name: `TF_CONSENT_01`、`http://fhir-client.local/Questionnaire/transfusion-consent-01\|1.0.0`) |
| `backend/db/seed_data/templates/transfusion-consent-01.tlf` | A4 縦の説明・同意書レイアウト |
| `backend/db/seed_data/templates/transfusion-consent-01.mapping.json` | 使用する血液製剤の □ を ■ にするマッピング定義 |

3 ファイルとも `docs/report-mappings/gen_transfusion_consent.py` で生成する(部品は `gen_template_parts.py`)。
カテゴリ **「輸血」**(code `f4fdd205-3ae5-483a-a1e1-ecbc76e578d6`)を拡張に持たせてある。

## 使い方

1. テンプレート一覧の「標準テンプレート」で取り込む(帳票レイアウトとマッピング定義も一緒に登録される)。
2. カルテ →「テンプレート」→ 輸血 → 輸血療法の説明・同意書で記入して登録し、カードの「PDF」から帳票を出す。
   紙の上で同意・不同意に印を付けてもらい、署名をもらう。

**説明した医師はメタ情報の記入者(`qr_author`)、説明日は記入日時(`qr_authored`)が持つ**ので項目に置いていない。
同意・不同意(「次の製剤を除いて同意」を含む)と署名欄はレイアウト側の静的な印字で、紙の上で記入する。

輸血オーダーのヘッダの「輸血同意書の確認」(`transfusion-consent` 拡張)は申込時の確認で、この文書はその根拠になる
説明の記録。二つは自動では連動しない(手術説明・同意書と手術オーダーの関係と同じ)。

## 項目と帳票の対応

linkId = レイアウトのアイテム ID。

| グループ | 項目 | linkId | 型 |
|---|---|---|---|
| 輸血の対象 (`grp_target`) | 病名 | `disease_name` | 短文(初期値式 `%conditions`) |
|  | 輸血の必要性 | `purpose` | 長文 |
|  | 使用する血液製剤 | `products` | 複数選択 rbc 赤血球製剤 / ffp 新鮮凍結血漿 / pc 血小板製剤 / alb アルブミン製剤 / fraction その他の血漿分画製剤 / autologous 自己血 |
|  | 予定使用量 | `volume` | 短文 |
|  | 輸血の予定期間 | `period` | 短文(この同意が及ぶ一連の輸血治療の範囲) |
| 説明内容 (`grp_explain`) | 副作用・合併症 | `risks` | 長文(初期値の文あり) |
|  | 健康被害の救済制度 | `relief` | 長文(初期値の文あり) |
|  | 自己血輸血 | `autologous` | 長文(初期値の文あり) |
|  | 感染症検査と検体の保管 | `infection_test` | 長文(初期値の文あり) |
|  | 記録の保管と調査への使用 | `record_keeping` | 長文(初期値の文あり) |
|  | 輸血を行わない場合の見通し | `no_transfusion` | 長文 |
|  | その他の注意点 | `other_notes` | 長文(初期値の文あり) |
| 説明の記録 (`grp_record`) | 同席者 | `attendees` | 短文 |
|  | 質問と回答 | `questions` | 長文 |
|  | 備考 | `remarks` | 長文(帳票には出さない) |

**メタ情報**: 患者氏名 → `pt_name`、患者番号 → `pt_id`、生年月日 → `pt_birthdate`、説明日 → `qr_authored`、説明医師 → `qr_author`。

- 患者ごとに変わらない説明は初期値の文(`initial.valueString`)で入れ、記入時に直せる。施設の説明文に合わせるときは
  テンプレートを複製して初期値を書き換える(linkId は変えない)。
- 帳票の説明欄は 3〜4 行で切れる(`overflow: truncate`)。初期値の文は 1 欄 130 字程度に収めてある。

## 検証済みの内容

- 上流の `POST /Questionnaire/$validate`(JASPEHR)を通る。
- `Reports::ThinreportsRenderer` で、製剤 3 つ選択・説明欄は初期値のままの記入例と、完全未記入の 2 パターンを PDF にして、
  値の流し込み・■ の出し分け・未記入時に ■ も初期値も出ないことを確認。
