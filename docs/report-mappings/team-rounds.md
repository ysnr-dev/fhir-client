# チーム回診記録のテンプレート(NST・緩和ケア)

チーム医療(`docs/care-team-design.md`)の回診記録に挿入するテンプレート 2 本。AST 回診記録(`AST_ROUND_01`、
`docs/antimicrobial-stewardship-design.md`)と同じく「状況 → 評価 → 提案と主治医の受け入れ」の順に並べている。
次回回診日は回診記録のモーダルが持つので、テンプレートには置かない。

| ファイル | テンプレート | name / canonical |
|---|---|---|
| `backend/db/seed_data/templates/nst-round-01.questionnaire.json` | NST 回診記録 | `NST_ROUND_01` / `http://fhir-client.local/Questionnaire/nst-round-01\|1.0.0` |
| `backend/db/seed_data/templates/palliative-round-01.questionnaire.json` | 緩和ケア 回診記録 | `PALL_ROUND_01` / `http://fhir-client.local/Questionnaire/palliative-round-01\|1.0.0` |

2 本とも `docs/report-mappings/gen_team_rounds.py` で生成する(部品は `gen_template_parts.py`)。帳票(.tlf)は無い。
カテゴリ **「チーム回診」**(code `513f43c9-d430-4bfa-a493-a89c53a3c8ab`)を拡張に持たせてある。

## 使い方

1. テンプレート一覧の「標準テンプレート」で取り込む。
2. マスタメンテ > 共通 >「チーム医療」で、チームの「回診記録の既定テンプレート」に選ぶ。`db:seed` が入れる栄養サポートチームには
   `NST_ROUND_01` が既定で付く(seed はチームが無い環境にだけ入れるので、既存のチームには画面で設定する)。緩和ケアチームは seed に無い。
3. チーム依頼一覧の「回診記録」で開くと、テンプレートが選択済みで出る。

## NST 回診記録(NST_ROUND_01)

| グループ | 項目 | linkId | 型・初期値 |
|---|---|---|---|
| 身体計測 (`grp_body`) | 身長 / 体重 | `height` / `weight` | 小数(`%bodyHeight` / `%bodyWeight`) |
|  | BMI | `bmi` | 小数(身長と体重から計算) |
|  | 体重の変化 | `weight_change` | 短文 |
| 栄養摂取 (`grp_intake`) | 現在の食事 | `diet` | 短文(`%mealDiet`) |
|  | 経口摂取量 | `intake_amount` | 選択 ほぼ全量 / 3/4 程度 / 半量程度 / 1/4 程度 / ほとんど摂れない / 絶食 |
|  | 投与経路 | `route` | 複数選択 経口 / 経鼻胃管 / 胃瘻・腸瘻 / 末梢静脈栄養 / 中心静脈栄養 |
|  | 現在の投与熱量 / 蛋白質 | `current_energy` / `current_protein` | 整数 kcal / 小数 g |
|  | 嚥下機能 | `swallowing` | 選択 問題なし / 軽度の障害 / 中等度以上の障害 / 未評価 |
|  | 消化器症状 | `gi_symptoms` | 複数選択 |
|  | 検査値 | `labs` | 長文(`%labResults`。最新の検体検査の全項目が入るので、栄養評価に使う値を残す) |
| 評価 (`grp_assess`) | 栄養状態 | `nutrition_status` | 選択 低栄養なし / 低栄養のリスクあり / 中等度の低栄養 / 重度の低栄養(GLIM の重症度の言い方) |
|  | 目標熱量 / 目標蛋白質 | `target_energy` / `target_protein` | 整数(`%targetEnergyMin` / `%targetProteinMin`。標準体重 × 25 kcal・× 1.0 g) |
|  | 評価 | `assessment` | 長文 |
| 提案 (`grp_proposal`) | 提案 | `proposal` | 複数選択 現行の継続 / 食種・食形態の変更 / 栄養補助食品の追加 / 経腸栄養の開始・変更 / 静脈栄養の開始・変更 / 投与量の調整 / 嚥下評価・訓練 / 追加の検査 / 薬剤の調整 |
|  | 提案の内容 | `proposal_detail` | 長文 |
|  | 主治医の受け入れ | `accepted` | 選択 受け入れ / 一部受け入れ / 受け入れず / 未確認 |

栄養サポートチーム加算の栄養治療実施計画書・報告書(別紙様式)の帳票は持たない。

## 緩和ケア 回診記録(PALL_ROUND_01)

| グループ | 項目 | linkId | 型・初期値 |
|---|---|---|---|
| 全身状態 (`grp_general`) | 対象疾患 | `disease` | 短文(`%conditions`) |
|  | ECOG PS | `ps` | 選択 0〜4 |
| 疼痛 (`grp_pain`) | 疼痛 NRS | `pain_nrs` | 整数 0〜10 |
|  | 部位・性状・パターン | `pain_detail` | 長文 |
|  | 鎮痛薬・症状緩和の薬剤 | `analgesics` | 長文(`%activeMedications`。投与中の処方薬が入るので関係するものを残し、注射は書き足す) |
|  | レスキューの使用回数(24 時間) | `rescue_count` | 整数 回 |
|  | 鎮痛薬の副作用 | `side_effects` | 短文 |
| 身体症状 (`grp_symptoms`) | 呼吸困難 / 悪心・嘔吐 / 倦怠感 / 食欲不振 / 便秘 / 不眠 | `dyspnea` / `nausea` / `fatigue` / `anorexia` / `constipation` / `insomnia` | 選択 なし / 軽度 / 中等度 / 高度 |
|  | 身体症状の詳細 | `symptoms_note` | 長文 |
| 精神症状 (`grp_mental`) | 不安 / 抑うつ | `anxiety` / `depression` | 選択 なし / 軽度 / 中等度 / 高度 |
|  | せん妄 | `delirium` | 選択 なし / 疑い / あり |
|  | 精神症状の詳細 | `mental_note` | 長文 |
| 意向と家族 (`grp_intention`) | 病状の理解(本人) | `understanding` | 選択 十分 / 一部 / 不十分 / 確認できない |
|  | 本人の希望・療養の目標 | `wishes` | 長文 |
|  | 希望する療養場所 | `place` | 選択 自宅 / 病院 / 緩和ケア病棟 / 施設 / 未定 |
|  | 家族の状況・ケア | `family` | 長文 |
| 評価 (`grp_assess`) | 評価 | `assessment` | 長文 |
| 提案 (`grp_proposal`) | 提案 | `proposal` | 複数選択 鎮痛薬の開始・調整 / オピオイドスイッチング / 症状緩和の薬剤の調整 / 非薬物療法 / 精神症状への対応 / 意思決定の支援 / 家族のケア / 退院・在宅移行の支援 / 他の職種・診療科への相談 |
|  | 提案の内容 / 主治医の受け入れ | `proposal_detail` / `accepted` | NST と同じ |

症状の強さは 4 段階の選択にしてある(使用許諾の要る評価尺度の項目立ては写していない)。緩和ケア診療加算の緩和ケア診療実施計画書の
帳票は持たない。

## 検証済みの内容

- 2 本とも上流の `POST /Questionnaire/$validate`(JASPEHR)を通る。
- 開発環境で取り込み、栄養サポートチームの既定テンプレートに設定。カルテのテンプレート登録で、初期値(身長・体重・食事・検査値・
  目標量・対象疾患)と BMI の計算が入ることを確認。
