# 身体的拘束 テンプレート(開始時の記録・観察と評価)

身体的拘束を始めるときの記録と家族への説明書、拘束中の観察と継続・解除の判断を残すテンプレート 2 本。
2024 年度改定で入院料の基準になった身体的拘束の最小化のうち、記録の要件(拘束の態様と時間・患者の心身の状況・
緊急やむを得ない理由)と 3 要件(切迫性・非代替性・一時性)の判断を書く器。拘束の行為の区分は「身体拘束ゼロへの手引き」の
例示に沿う。精神科病棟の隔離・身体的拘束(精神保健指定医の指示と法定の記録)は対象外。

| ファイル | テンプレート | name / canonical |
|---|---|---|
| `backend/db/seed_data/templates/restraint-start-01.questionnaire.json` | 身体的拘束 開始時の記録 | `RESTRAINT_01` / `http://fhir-client.local/Questionnaire/restraint-start-01\|1.0.0` |
| `backend/db/seed_data/templates/restraint-start-01.tlf` | 身体的拘束に関する説明書(A4 縦) | |
| `backend/db/seed_data/templates/restraint-start-01.mapping.json` | 3 要件・危険な行動・代替手段・拘束の方法の □ を ■ にするマッピング定義 | |
| `backend/db/seed_data/templates/restraint-review-01.questionnaire.json` | 身体的拘束 観察・評価 | `RESTRAINT_RV_01` / `http://fhir-client.local/Questionnaire/restraint-review-01\|1.0.0` |

4 ファイルとも `docs/report-mappings/gen_restraint.py` で生成する(部品は `gen_template_parts.py`)。
カテゴリ **「身体的拘束」**(code `8b555dbc-1241-4bae-be70-193973baf1a0`)を拡張に持たせてある。

## 使い方

1. テンプレート一覧の「標準テンプレート」で 2 本を取り込む(開始時の記録は帳票レイアウトとマッピング定義も一緒に登録される)。
2. 拘束を始めるとき: カルテ →「テンプレート」→ 身体的拘束 → 開始時の記録。カードの「PDF」で説明書を出し、
   説明を受けた家族に署名をもらう(電話で説明したときは説明日時と方法を記録し、来院時に渡す)。
3. 拘束中: 同じカテゴリの「観察・評価」を勤務帯ごと・日ごとに書く。判断を「解除」にしたら解除日時を入れる。

記録した職員はメタ情報の記入者、観察した時刻は記入日時が持つ。拘束の期間(開始と解除)と継続中の患者の一覧・病棟の集計は
このテンプレートの範囲外(`docs/functional-gap-backlog.md` §4.3)。

## 開始時の記録(RESTRAINT_01)

| グループ | 項目 | linkId | 型 |
|---|---|---|---|
| 緊急やむを得ない理由 (`grp_reason`) | 切迫性 / 非代替性 / 一時性 | `urgency` / `non_substitutability` / `temporariness` | 選択 yes 該当 / no 非該当 |
|  | 各要件の根拠 | `urgency_note` / `non_substitutability_note` / `temporariness_note` | 短文 |
| 患者の状態 (`grp_state`) | 心身の状況 | `mental_state` | 長文 |
|  | 防ぎたい危険な行動 | `behaviors` | 複数選択 self_removal / fall / wound / violence / other |
|  | 危険な行動の詳細 | `behaviors_note` | 短文(帳票には出さない) |
| 代替手段 (`grp_alternative`) | 試みた代替手段 | `alternatives` | 複数選択 watch / sensor / low_bed / line_fix / line_review / discomfort / environment / drug_review / other |
|  | 代替手段の結果 | `alternatives_note` | 長文(帳票には出さない) |
| 拘束の方法 (`grp_method`) | 拘束の方法 | `methods` | 複数選択 trunk / upper_limb / lower_limb / mitten / jumpsuit / chair_belt / bed_rail / other |
|  | 部位・用具の詳細 | `site_detail` | 短文 |
|  | 開始日時 / 見直しの予定日時 | `start_datetime` / `planned_review` | 日時 |
|  | 指示医師 / 判断に加わった職員 | `physician` / `decision_members` | 短文(帳票には出さない) |
| 説明 (`grp_explain`) | 説明を受けた方 | `explained_to` | 短文(帳票には出さない。署名欄に手書き) |
|  | 説明の方法 | `explain_method` | 選択 face 対面 / phone 電話 / other その他 |
|  | 説明日時 | `explain_datetime` | 日時 |
|  | 拘束中の観察と解除の方針 | `care_policy` | 長文(初期値の文あり) |
|  | 本人・家族の意向 | `family_response` | 長文(帳票には出さない) |

**帳票のメタ情報**: 患者氏名 → `pt_name`、患者番号 → `pt_id`、生年月日 → `pt_birthdate`、説明者 → `qr_author`。
3 要件は「該当」を選んだものだけ ■ になる(非該当は印字しない)。署名欄(日付・氏名・続柄)はレイアウト側の静的な線。

## 観察・評価(RESTRAINT_RV_01)

| グループ | 項目 | linkId | 型 |
|---|---|---|---|
| 実施中の拘束 (`grp_current`) | 拘束の方法 | `methods` | 複数選択(開始時の記録と同じコード) |
|  | 部位・用具の詳細 | `site_detail` | 短文 |
| 観察 (`grp_observe`) | 拘束部位の観察 | `findings` | 複数選択 none / redness / abrasion / edema / circulation / contracture / distress / other |
|  | 観察の詳細 | `findings_note` | 短文 |
|  | 患者の状態 | `patient_state` | 長文 |
|  | 一時解除 | `temporary_release` | 選択 done 実施 / not_done 未実施 |
|  | 一時解除中のケア | `release_note` | 長文(一時解除が「実施」のときだけ) |
| 継続の判断 (`grp_reassess`) | 3 要件と根拠 | 開始時の記録と同じ linkId | 選択・短文 |
|  | 判断 | `decision` | 選択 continue 継続 / reduce 一部解除・方法の変更 / end 解除 |
|  | 変更後の方法 | `change_detail` | 短文(判断が「一部解除・方法の変更」のときだけ) |
|  | 解除日時 | `end_datetime` | 日時(判断が「解除」のときだけ) |
|  | 判断の理由 / 判断に加わった職員 | `decision_reason` / `decision_members` | 長文 / 短文 |

JASPEHR は `enableWhen` を group にしか置けず(jsp-1)、その group は choice の子に置く(jsp-9)ので、条件付きの項目は
`grp_release`・`grp_change`・`grp_end` で包んである。

## 検証済みの内容

- 2 本とも上流の `POST /Questionnaire/$validate`(JASPEHR)を通る。
- `Reports::ThinreportsRenderer` で開始時の記録の記入例と完全未記入を PDF にして、値・日時の流し込み・■ の出し分け・
  未記入時に ■ も初期値も出ないことを確認。
