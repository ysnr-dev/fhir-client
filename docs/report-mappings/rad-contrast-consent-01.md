# 造影剤使用検査の説明・同意書 テンプレート・帳票一式

造影剤を使う検査(造影 CT・造影 MRI・血管撮影など)の説明内容を記録し、患者が署名する同意書を PDF で出すための 3 ファイル。
輸血療法の説明・同意書(`transfusion-consent-01.md`)と同じ「テンプレート + ThinReports レイアウト + マッピング定義」方式。

| ファイル | 用途 |
|---|---|
| `backend/db/seed_data/templates/rad-contrast-consent-01.questionnaire.json` | テンプレート(name: `RAD_CONSENT_01`、`http://fhir-client.local/Questionnaire/rad-contrast-consent-01\|1.0.0`) |
| `backend/db/seed_data/templates/rad-contrast-consent-01.tlf` | A4 縦の説明・同意書レイアウト |
| `backend/db/seed_data/templates/rad-contrast-consent-01.mapping.json` | 使用する造影剤の □ を ■ にするマッピング定義 |

3 ファイルとも `docs/report-mappings/gen_rad_contrast_consent.py` で生成する(部品は `gen_template_parts.py`)。
カテゴリ **「検査」**を拡張に持たせてある(CT・MRI の特別指示テンプレートと同じ)。

## 使い方

1. テンプレート一覧の「標準テンプレート」で取り込む(帳票レイアウトとマッピング定義も一緒に登録される)。
2. カルテ →「テンプレート」→ 検査 → 造影剤使用検査の説明・同意書で記入して登録し、カードの「PDF」から帳票を出す。
   紙の上で同意・不同意に印を付けてもらい、署名をもらう。
3. 放射線検査オーダーの「造影同意書取得済」にチェックを付ける(`docs/rad-result-design.md` §10.1)。
   この文書とオーダーの印は自動では連動しない。

説明した医師はメタ情報の記入者(`qr_author`)、説明日は記入日時(`qr_authored`)が持つ。同意・不同意と署名欄は
レイアウト側の静的な印字で、紙の上で記入する。

## 項目と帳票の対応

linkId = レイアウトのアイテム ID。

| グループ | 項目 | linkId | 型 |
|---|---|---|---|
| 検査 (`grp_exam`) | 病名 | `disease_name` | 短文(初期値式 `%conditions`) |
|  | 検査名 | `exam_name` | 短文 |
|  | 検査予定日 | `exam_date` | 短文 |
|  | 使用する造影剤 | `agents` | 複数選択 iodine ヨード造影剤 / gadolinium ガドリニウム造影剤 / other その他 |
|  | 造影剤を使う理由 | `purpose` | 長文 |
| 説明内容 (`grp_explain`) | 副作用 | `risks` | 長文(初期値の文あり) |
|  | 副作用が起こりやすい方 | `risk_factors` | 長文(初期値の文あり) |
|  | 造影剤の血管外への漏れ | `extravasation` | 長文(初期値の文あり) |
|  | 検査の前後の注意 | `care` | 長文(初期値の文あり) |
|  | 造影剤を使わない場合 | `without_contrast` | 長文(初期値の文あり) |
| 説明の記録 (`grp_record`) | 同席者 | `attendees` | 短文 |
|  | 質問と回答 | `questions` | 長文 |
|  | 備考 | `remarks` | 長文(帳票には出さない) |

初期値の文は一般的な説明の例で、施設の説明文書に合わせて記入時に直すか、テンプレートを複製して書き換える。
