# 所見レポートのテンプレート(心電図・心臓超音波・腹部超音波・上部内視鏡・大腸内視鏡・ERCP)

生理検査・内視鏡の所見レポート(`docs/exam-report-design.md`)の「**所見**」に貼るテンプレート。

| ファイル | テンプレート | name / canonical |
|---|---|---|
| `backend/db/seed_data/templates/physio-ecg-report-01.questionnaire.json` | 心電図 所見 | `PHY_ECG_RPT_01` / `http://fhir-client.local/Questionnaire/physio-ecg-report-01\|1.0.0` |
| `backend/db/seed_data/templates/physio-tte-report-01.questionnaire.json` | 心臓超音波 所見 | `PHY_TTE_RPT_01` / `http://fhir-client.local/Questionnaire/physio-tte-report-01\|1.0.0` |
| `backend/db/seed_data/templates/physio-abdus-report-01.questionnaire.json` | 腹部超音波 所見 | `PHY_ABUS_RPT_01` / `http://fhir-client.local/Questionnaire/physio-abdus-report-01\|1.0.0` |
| `backend/db/seed_data/templates/endoscopy-egd-report-01.questionnaire.json` | 上部内視鏡 所見 | `END_EGD_RPT_01` / `http://fhir-client.local/Questionnaire/endoscopy-egd-report-01\|1.0.0` |
| `backend/db/seed_data/templates/endoscopy-cs-report-01.questionnaire.json` | 大腸内視鏡 所見 | `END_CS_RPT_01` / `http://fhir-client.local/Questionnaire/endoscopy-cs-report-01\|1.0.0` |
| `backend/db/seed_data/templates/endoscopy-ercp-report-01.questionnaire.json` | ERCP 所見 | `END_ERCP_RPT_01` / `http://fhir-client.local/Questionnaire/endoscopy-ercp-report-01\|1.0.0` |

心臓超音波・腹部超音波・ERCP の 3 本は `docs/report-mappings/gen_exam_reports.py` で生成する(部品は `gen_template_parts.py`)。
レイアウト(`.tlf`)・マッピング定義は無し。テンプレート一覧の「標準テンプレート」から取り込む。カテゴリは
**「検査」**(code `25675b10-0ef3-4425-83c4-c1f8c3015cca`)。

## 使い方

検査項目マスタ(`/physio-items`・`/endoscopy-items` の編集モーダル「既定のテンプレート」→ 所見)に設定しておくと、
所見レポートの「所見」の「テンプレート」でそれが最初から開く。記入して反映すると回答が平文になって所見欄に入る。
**記入しなかった項目は出力に現れない。**

開発環境では、心電図12誘導(生理 000001)に `PHY_ECG_RPT_01`、心臓超音波(000004・160072510)に `PHY_TTE_RPT_01`、
腹部超音波(000003・160072210)に `PHY_ABUS_RPT_01`、内視鏡の上部(種別 01)の全項目に `END_EGD_RPT_01`、
大腸(種別 03)の全項目に `END_CS_RPT_01`、ERCP(000028)に `END_ERCP_RPT_01` を設定してある。

判定・診断はレポートの「判定」「診断」欄に書く(テンプレートには持たない)。

## 心電図(PHY_ECG_RPT_01)

調律・心拍数 → 電気軸 → 間隔(PR・QRS・QT・QTc)→ 異常所見(伝導障害・期外収縮・ST-T・Q波・電位)の順。
判読の手順に合わせた並び。異常所見は当てはまるものを複数選び、誘導や前回との比較は「補足」に書く。

## 上部・大腸内視鏡(END_EGD_RPT_01 / END_CS_RPT_01)

| 群 | 項目 | 由来 |
|---|---|---|
| 検査時情報 | 挿入経路(上部)・到達部位(大腸)・挿入時間(大腸)・腸管前処置(大腸)・鎮痙剤使用・鎮静・鎮痛・麻酔・送気・観察範囲(上部)・画像強調観察 | JED 用語集[基本情報] Ver.5.0.3 の統一表記を転記 |
| 部位別所見 | 上部: 咽頭・食道・胃・十二指腸 / 大腸: 回腸・盲腸・結腸・直腸・肛門 | 自由文 |
| 処置 | 生検(あり → 個数・部位) | - |
| 偶発症 | 手技中偶発症(あり → 種類・対応・転帰) | JED 用語集[基本情報] |

- 鎮静の「BZD」は、JED の表記 BZP が BZD に改められた後の表記(END_EGD_01 と同じ)。
- 偶発症を「なし / あり」の 2 択にして、種類・対応・転帰を「あり」の下に置いたのは、表示条件を選択肢の直下の
  グループにしか付けられない(jsp-1 / jsp-9、条件は `=` のみ)ため。JED では種類ごとに対応・転帰を持つが、
  1 回の検査で偶発症が 2 種類以上起きることはまれなので 1 組にした。
- 所見の質的診断(JED 診断処置用語)は手元に用語集が無いため選択肢にしていない。取り寄せたら改版する
  (`docs/exam-report-design.md` §6-2)。
- 数値の単位は、テンプレートのインポートが code と表示を同じ値にそろえるため、表示の文字列(個・分・回/分・ms)を
  code にしてある(`oral-function-01` と同じ)。

## 心臓超音波(PHY_TTE_RPT_01)

検査条件(描出・調律・心拍数)→ 左室(LVDd・LVDs・IVSTd・LVPWTd・LVEF と計測法・壁運動)→ 拡張能(E・A・DcT・e')→
左房・大動脈(LAD・LAVI・AoD)→ 右心系(TAPSE・TRPG・IVC 径と呼吸性変動)→ 弁 → 心膜・その他の順。

- E/A と E/e' は入力した E・A・e' から計算する(`calculatedExpression`。どちらかが空なら出ない)。
- 壁運動が「局所壁運動異常」のときだけ部位の欄が出る。
- 弁は狭窄(なし / 軽度 / 中等度 / 高度)と逆流(なし / 微量 / 軽度 / 中等度 / 高度)の重症度を選ぶ。大動脈弁狭窄の
  計測(最大血流速度・平均圧較差・AVA)は狭窄の選択の下に置いたが、表示条件にはしていない(JASPEHR は表示条件を 1 件しか
  持てず、軽度〜高度の 3 値で出す条件が書けない)。
- 経食道・負荷心エコーは項目が違うので対象外(施設で複製して直す)。

## 腹部超音波(PHY_ABUS_RPT_01)

検査条件(描出と制限)→ 肝臓・胆嚢・胆管(総胆管径)・膵臓(主膵管径)・脾臓・右腎・左腎・膀胱 / 前立腺 / 子宮・腹部大動脈(最大短径)
→ 腹水・リンパ節の順。臓器ごとに所見を複数選び(「異常なし」も選択肢)、大きさ・部位は「詳細」に書く。
記入しなかった臓器は出力に現れないので、見ていない臓器を「異常なし」にしない。

## ERCP(END_ERCP_RPT_01)

| 群 | 項目 | 由来 |
|---|---|---|
| 検査時情報 | 鎮痙剤使用・鎮静・鎮痛・麻酔・送気・到達部位・画像強調観察・乳頭部までの到達時間・全施行時間・全照射時間・施行前の治療の有無 | JED 用語集[基本情報]～ERCP～ |
| 挿管 | ERCP難度・胆管挿管・膵管挿管・最初の胆管へのアプローチ法・深部挿入までの乳頭へのアプローチ回数・最終的な深部挿入時のアプローチ方法 | 同上 |
| 造影所見 | 胆道造影範囲・膵管造影範囲・胆管径(最大・上部・中部・下部)・膵管径(最大・頭部・体部・尾部) | 同上 |
|  | 乳頭・胆管 / 胆嚢・膵管の所見 | 自由文 |
| 処置 | 処置 | 自由文 |
| 偶発症 | 偶発症(あり → 種類・合併症が確認された日数・転帰・詳細) | JED 用語集[基本情報]～ERCP～(転帰の値は上部・大腸と同じ) |
| 検査後情報 | 翌日のamylase値 | 同上 |

- 表記は用語集の更新履歴の訂正(⇒)を当てたもの(BZP → BZD、結石陥頓 → 結石嵌頓、「その他（レポートコメントに記載してください）」→「その他」)。
- 偶発症の種類は重症度つきの値(出血(軽度) など)をそのまま複数選択にした。
- 患者背景(抗血栓薬・ASA など)・依頼情報・実施者・手技の開始と終了の時刻、専攻医の完遂率、30 日以内の死亡は、
  オーダーと実施記録が持つか所見の範囲外なので入れていない。
