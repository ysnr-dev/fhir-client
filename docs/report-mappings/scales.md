# 評価尺度のテンプレート(意識レベル・NIHSS・ECOG PS・PHQ-9)

点数を選ぶと合計を計算し、合計に付けた項目コードから Observation を作るテンプレート 4 本。Observation になるので、
経過表やチャートで推移を追える(`docs/features/templates.md`「テンプレート回答からの Observation 生成」)。

| ファイル | テンプレート | name / canonical | Observation(項目コード・category) |
|---|---|---|---|
| `backend/db/seed_data/templates/scale-consciousness-01.questionnaire.json` | 意識レベル(JCS・GCS) | `CONSCIOUS_01` / `http://fhir-client.local/Questionnaire/scale-consciousness-01\|1.0.0` | JCS(ローカル `observation-item\|JCS`)、GCS 合計(LOINC 9269-2)・exam |
| `backend/db/seed_data/templates/scale-nihss-01.questionnaire.json` | NIHSS | `NIHSS_01` / `http://fhir-client.local/Questionnaire/scale-nihss-01\|1.0.0` | 合計(LOINC 72089-6)・exam |
| `backend/db/seed_data/templates/scale-ecog-01.questionnaire.json` | ECOG PS | `ECOG_PS_01` / `http://fhir-client.local/Questionnaire/scale-ecog-01\|1.0.0` | 点数(LOINC 89247-1)・exam |
| `backend/db/seed_data/templates/scale-phq9-01.questionnaire.json` | PHQ-9 | `PHQ9_01` / `http://fhir-client.local/Questionnaire/scale-phq9-01\|1.0.0` | 合計(LOINC 44261-6)・survey |

4 本とも `docs/report-mappings/gen_scales.py` で生成する(部品は `gen_template_parts.py`)。帳票(.tlf)は無い。
カテゴリ **「評価尺度」**(code `a16b9492-e4bf-4549-b99f-63432a652bde`)を拡張に持たせてある。

## 計算の約束

- 点数のある選択肢は **code を点数**にし、合計は対象の設問を `where(linkId = … or …)` で集めて `code.toInteger()` を足す。
  FHIRPath の `|` は重複を除く和集合なので、同じ点数が 2 つあると片方が消える。合計には使わない。
- 点数の無い選択肢(NIHSS の UN、GCS の V の T)は `toInteger()` が空になり、和に入らない。
- 1 つも答えていなければ合計は空(0 点と区別する)。
- 項目コードは合計(と JCS)だけに付け、個々の設問には付けない(推移を見るのは合計のため)。

## 意識レベル(CONSCIOUS_01)

- JCS: 0・I-1〜3・II-10〜30・III-100〜300 から 1 つと、付加の R(不穏)・I(失禁)・A(自発性喪失)。JCS の選択から
  Observation(`valueCodeableConcept`、code は桁の数字)を作る。
- GCS: E(1〜4)・V(1〜5 と T)・M(1〜6)を選ぶと「GCS 表記」(E3V4M6)と「GCS 合計」(3〜15)を計算する。V が T(挿管・気管切開)の
  ときは表記を E3VTM5 とし、合計は出さない。

## NIHSS(NIHSS_01)

1a 意識水準〜11 消去現象と注意障害の 15 項目。上下肢の運動(5a・5b・6a・6b)と運動失調(7)に UN(切断・関節癒合)、
構音障害(10)に UN(挿管・身体的障壁)を置き、点数に数えない。合計 0〜42。

## ECOG PS(ECOG_PS_01)

0〜4 を選ぶと「PS(点数)」に数値が入り、その数値から Observation を作る(LOINC 89247-1 は数値の尺度のため、選択肢そのもの
ではなく点数に項目コードを付けた)。5(死亡)は選択肢に入れていない。

## PHQ-9(PHQ9_01)

この 2 週間の 9 項目を「全くない(0)/ 数日(1)/ 半分以上(2)/ ほとんど毎日(3)」で選び、合計(0〜27)と重症度
(0〜4 なし・最小限 / 5〜9 軽度 / 10〜14 中等度 / 15〜19 中等度から重度 / 20〜27 重度)を計算する。10 の生活への影響は点数に入れない。

- 設問の文言は日本語版の趣旨に沿って起こしたもので、公式の日本語版(「こころとからだの質問票」)の文言と一字一句同じとは限らない。
  妥当性の確かめられた文言で使う施設は、テンプレートを複製して公式版の文言に差し替える(linkId と選択肢の code は変えない)。
- 項目 9(希死念慮)は合計点に関わらず個別に確かめる。テンプレートは警告を出さない。

## 使用条件

GCS・JCS・NIHSS・ECOG PS・PHQ-9 は、いずれも許諾なしで臨床に使えるものとして広く使われている(PHQ-9 は作成元が複製・翻訳・配布に
許諾を要しないとしている)。MMSE・CAM-ICU・DST・Braden など使用許諾や利用条件のある尺度は同梱していない。

## 検証済みの内容

- 4 本とも上流の `POST /Questionnaire/$validate`(JASPEHR)を通る。
- 開発環境で取り込み、テスト太郎で記入して計算を確認: GCS E3V4M6 → 合計 13、NIHSS 1a=1・4=2・5a=3・5b=UN・9=2 → 8、
  PHQ-9 の 7 項目 → 12(中等度)、ECOG 2 → 2。意識レベルを登録すると JCS と GCS 合計(13 点)の Observation が `final` でできる。
