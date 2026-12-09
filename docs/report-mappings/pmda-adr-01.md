# 医薬品安全性情報報告書(PMDA_ADR_01)

医薬関係者の副作用報告(別紙1 様式①)のテンプレートと帳票。安全性情報報告の一覧(`docs/safety-report-design.md`)から、
報告の候補の記録を指して記入する。

| ファイル | 用途 |
|---|---|
| `backend/db/seed_data/templates/pmda-adr-01.questionnaire.json` | テンプレート。name `PMDA_ADR_01`、`http://fhir-client.local/Questionnaire/pmda-adr-01\|1.0.0` |
| `backend/db/seed_data/templates/pmda-adr-01.tlf` / `pmda-adr-01.mapping.json` | 帳票(A4 縦 1 枚)と、□ を ■ に・被疑薬の ○・判定基準の番号を出し分けるマッピング定義 |
| `gen_pmda_adr_tlf.py` | 帳票とマッピング定義を生成する(`python3 gen_pmda_adr_tlf.py`) |

テンプレート一覧の「標準テンプレート」から取り込む(帳票も一緒に登録される。取込済みなら「帳票未登録」の行で帳票だけを取り込む)。
項目と初期値は `docs/safety-report-design.md` §2.1・§3。

## 帳票

紙面は様式①の表面の並びに、裏面の報告者意見・検査値を続けた 1 枚(帳票は 1 ページ。`docs/safety-report-design.md` §4.1)。
text-block の id は linkId を ItemIdMapper の規約で変えたもの(`-` → `_`)。

| 様式の欄 | linkId | 出し方 |
|---|---|---|
| 医療用・要指導・一般用医薬品 | `adr_product-type` | `mark_adr_product_type_<code>` |
| 患者情報 | `adr_initials` `adr_sex` `adr_age` `adr_height` `adr_weight` `adr_pregnancy` `adr_pregnancy-weeks` `adr_conditions` `adr_history` `adr_past-adr` `adr_past-adr-detail` `adr_alcohol` `adr_smoking` `adr_allergy` `adr_patient-note` | 選択肢は `mark_<linkId>_<code>` |
| 副作用等 1・2 | `adr_event` `adr_seriousness` `adr_serious-criteria` `adr_onset` `adr_outcome-date` `adr_outcome` `adr_sequela`(2 は末尾に `2`) | 判定基準は番号の文字 `mark_adr_serious_criteria<n>_<code>` |
| 死亡の場合・胎児への影響 | `adr_death-causality` `adr_fetus` | |
| 被疑薬 1〜3 | `adr_drug<n>` と `-maker` `-informed` `-route` `-dose` `-start` `-end` `-reason` | 最も関係が疑われる被疑薬(`adr_primary-drug`)は行頭の ○ `mark_adr_primary_drug_<n>` |
| その他使用医薬品・経過 | `adr_concomitant` `adr_course` | |
| 影響を及ぼす処置・診断 | `adr_other-factor` `adr_factor-radiation` `adr_factor-transfusion` `adr_factor-surgery` `adr_factor-anesthesia` `adr_factor-other` | 処置は「有」のときだけ ■ |
| 再投与・再発・ワクチン・購入経路 | `adr_rechallenge` `adr_recurrence` `adr_vaccine-lot` `adr_otc-route` | |
| 報告日・報告者 | `adr_report-date` `adr_followup`(続報の □) `adr_reporter` `adr_reporter-role` `adr_facility` `adr_postal-code` `adr_address` `adr_phone` `adr_fax` | |
| 救済制度 | `adr_relief` | |
| 報告者意見・検査値(裏面) | `adr_opinion` `adr_labs` | 自由記載 |

報告状況(`adr_status`)・報告方法(`adr_method`)・その他(`adr_note`)は出さない。
