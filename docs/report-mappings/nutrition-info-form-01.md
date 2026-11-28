# 栄養情報提供書 様式テンプレート

文書作成の「様式」(`../features/templates.md`「文書作成」)で使う、栄養情報連携料の栄養情報提供書。
紙面は令和 8 年度改定の様式(医科)の別紙様式 12 の 5 の項目立てに合わせて本アプリ用に起こしたもの(A4 縦 1 ページ)。

| ファイル | 用途 |
|---|---|
| `backend/db/seed_data/templates/nutrition-info-form-01.json` | エクスポートファイル(項目 67 件) |
| `gen_nutrition_info_form.py` | 生成スクリプト(紙面の部品は `form_sheet.py`) |

## 使い方

1. マスタメンテ > テンプレート > 文書テンプレートの「様式」タブ →「標準テンプレート」で取り込む。
   カテゴリは「紹介状」(code `1c504eb2-1abb-426a-810f-5102cae33628`、無ければ名称)に引き当てる。
2. 取り込んだ様式は無効で入るので、編集で有効にする。
3. 指導・管理料項目「栄養情報連携料」(seed の `MM0230`、入院のみ)の要件の文書に設定すると、文書作成の「作成」で算定の確認が出る。
4. 退院・転院の前に、カルテ右ペイン「文書作成」→「栄養情報提供書」で入力し、「作成」で PDF をファイルタブに保存する。

## 初期値

栄養スクリーニング(`NUT_SCREEN_01`)と栄養管理計画書(`NUT_PLAN_01`)の回答は、入院に結び付いた確定済みの回答を
`%admissionAnswers.where(linkId = '…').value` で写す(`nutrition-screening-01.md`・`nutrition-plan-01.md`)。

| 項目 | 初期値 |
|---|---|
| 記入日 | `%today`(和暦) |
| 患者氏名・性別・生年月日・年齢 | 漢字氏名 / `%gender` / `%patient.birthDate`(和暦) / `%age` |
| 身長・体重・測定日・BMI | `%bodyHeight` / `%bodyWeight` / `%bodyHeightDate` / `%bodyWeightDate` / `%bmi` |
| 栄養状態の評価と課題 | 栄養管理計画書の `assessment` |
| GLIM の非対応 | スクリーニングの判定 `glim_result` が無い |
| GLIM の判定 | `glim_result` が「該当なし」→ 低栄養非該当、「低栄養」→ 低栄養。重症度は `glim_severity`(1 中等度・2 重度) |
| GLIM の該当項目 | `glim_weight_loss`・`glim_low_bmi`・`glim_muscle`・`glim_intake`・`glim_inflammation` が「あり」 |
| 必要栄養量(エネルギー・たんぱく質) | 栄養管理計画書の `energy` / `protein` |
| 経口摂取の食事内容 | いまの食事 `%mealDiet`。食事オーダーが無ければ栄養管理計画書の `meal_content` |
| 経口摂取の留意事項 | `%allergies` |
| 経管栄養の経鼻・胃瘻 | 留置中の経鼻胃管(`ngt`)・胃瘻(`peg`) |
| 入院中の栄養管理に係る経過 | 栄養管理計画書の `discharge_evaluation` |
| 問合せ先 | `%facilityName` / 栄養管理計画書の `dietitian`(無ければ `%authorName`) / `%facilityPhone` / `%facilityFax` |

体重変化・摂取栄養量・嚥下調整食の学会分類コード・静脈栄養は手入力。

## 紙様式との差分

- 性別「男・女」、体重変化「変化なし・過去（ ）週間・カ月／増加・減少」の丸囲みは、チェック項目に置き換えた。
- 日付の「年 月 日」は和暦の日付の印字に置き換えた。
