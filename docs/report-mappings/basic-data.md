# 基礎データ(POMR Database)テンプレート

POMR(問題志向型診療録)の 5 要素のうち **基礎データ(Data Base)** にあたるテンプレート。
プロブレムリストは「収集した基礎データから異常所見を抽出して立てる」ものなので、その
入口にあたる部分を、専用の構造化フォームを作らずテンプレート(Questionnaire)で用意した。

| ファイル | テンプレート | name / canonical |
|---|---|---|
| `backend/db/seed_data/templates/social-01.questionnaire.json` | 社会歴 | `SOCIAL_01` / `http://fhir-client.local/Questionnaire/social-01\|1.0.0` |
| `backend/db/seed_data/templates/family-01.questionnaire.json` | 家族歴 | `FAMILY_01` / `http://fhir-client.local/Questionnaire/family-01\|1.0.0` |
| `backend/db/seed_data/templates/ros-01.questionnaire.json` | システムレビュー | `ROS_01` / `http://fhir-client.local/Questionnaire/ros-01\|1.0.0` |

レイアウト(`.tlf`)・マッピング定義は無し(帳票出力は対象外)。テンプレート一覧の
「標準テンプレート」から取り込む。3 件ともカテゴリ **「基礎データ」**
(code `6f3a9c14-5d02-4e7b-9a83-2c6e1b40d7f5`)を拡張に持たせてあるので、取り込む前に
同じ code のカテゴリを作っておくとカテゴリマスタ側の並び順が効く(未登録でも拡張の
表示名でグループ化されるため、取り込み自体は先でもよい)。

## 既往歴をここに含めていない理由

既往歴は「後からプロブレムへ昇格しうる」情報で、MEDIS 病名マスタのコードが要る。
テンプレートの選択肢(`answerOption`)は固定値の直書きでマスタ検索ができないため、
既存の「病名」タブ(`Condition` + MEDIS 検索 + 修飾語 + 転帰)に区分を足す方が安く、
プロブレムリストとの連続性も保てる。テンプレートで平文の既往歴を別に持つと、
同じ情報が 2 経路に増えて後で整理が必要になるため、あえて作っていない。

**実装済み**: 「病名」タブの区分ラジオに「既往歴」がある(`../features/patient-profile.md`「病名の区分」を参照)。
基礎データの既往歴はそちらで登録する。

## 社会歴(SOCIAL_01)

設問は **JP Core の `JP_Observation_SocialHistory`**
(`JP_ObservationSocialHistoryCode_CS`、25 項目)に 1 対 1 で対応させ、各項目の
**`item.code`** に持たせてある(18 項目)。編集画面の「詳細設定 > 項目コード」で確認・変更できる。
SDC の Observation 抽出を実装すれば、この code がそのまま `Observation.code` になる。

| グループ | 項目 | 対応コード |
|---|---|---|
| 喫煙 | 喫煙歴 → (有の場合)現在の喫煙 / 喫煙種類 / 1 日の喫煙本数 / 通算喫煙年数 / 喫煙指数 | MD0012870・880・890・900・910・920 |
| 飲酒 | 飲酒歴 → (有の場合)現在の飲酒 / 種類 / 1 日の飲酒量 / 通算飲酒年数 | MD0012930・940・950・960・970 |
| 職業・環境 | 職業歴 / 化学物質・放射線物質の取り扱い歴 / 海外渡航歴(いずれも有の場合のみ詳細) | MD0012810・820・830・850 |
| 生活習慣 | 運動習慣 / 睡眠時間 / 常用薬剤・サプリメント / その他 | MD0012990・860・980 |

- **喫煙指数(ブリンクマン指数)は自動計算**。SDC の `calculatedExpression` に
  `descendants().where(linkId='smoke_num').answer.value.first() * descendants().where(linkId='smoke_yrs').answer.value.first()`
  を書いてある(1 日の喫煙本数 × 通算喫煙年数)。入力欄は読み取り専用になり
  「自動計算」と表示される。このリポジトリで `calculatedExpression` を使う最初の
  テンプレートなので、式の書き方の実例としても使える。
- 有無は `boolean` ではなく **choice(01 無 / 02 有 / 09 不明)**。JASPEHR の
  item type に boolean が無いため(既存の perio-01 と同じ流儀)。
- 詳細項目は「有」を選んだときだけ出る条件付きグループ(`enableWhen`)に入れてある。

## 家族歴(FAMILY_01)

血縁者 1 人を 1 件として **繰り返しグループ(最大 10 件)** で記載する。

- 続柄の選択肢コードは **HL7 v3-RoleCode** に合わせてある(`FTH` 父 / `MTH` 母 /
  `BRO` 兄弟 / `SIS` 姉妹 / `GRFTH` 祖父 …)。将来 `FamilyMemberHistory` へ変換する
  場合、`FamilyMemberHistory.relationship` にそのまま移せる。
- 「現況=死亡」を選ぶと死亡時年齢・死因が出る。
- 繰り返しグループと `enableWhen` は併用できない(jsp-8)ため、「特記すべき家族歴
  (無/有/不明)」は繰り返しの外に単独で置き、繰り返しグループ自体は条件を持たせて
  いない(該当者がいなければ空のまま保存する)。

## システムレビュー(ROS_01)

器官系ごとに陽性の自覚症状をチェックボックスで選ぶ。全身・頭頸部・呼吸器・循環器・
消化器・腎/泌尿器・神経・筋/骨格・皮膚・精神の 10 系統。

- **チェックの無い項目は「陰性」ではなく「未チェック」**を意味する。陰性を明示したい
  場合は末尾の補足欄に書く運用にしている(器官系ごとに陰性を明示すると設問数が倍増し、
  ROS の網羅性より入力コストが勝ってしまうため)。

## 家族歴・システムレビューに `item.code` を入れていない理由

- **家族歴**の抽出先は `FamilyMemberHistory` で、Observation ではない。続柄・疾患を
  それぞれ `FamilyMemberHistory.relationship` / `condition.code` に割り当てる
  Definition-based extraction になるため、`item.code`(= Observation.code)は使わない。
  代わりに続柄の選択肢コードを v3-RoleCode に合わせてある。
- **システムレビュー**は器官系ごとの症状チェックで、症状 1 つずつに確度の高い標準コードを
  当てるには SNOMED CT の個別確認が要る。当てずっぽうのコードを入れる方が無コードより
  害が大きいので、必要になった時点で確認して入れる。

## Observation の生成(実装済み)

社会歴は「回答から Observation を生成する」を有効にしてあるので、回答を保存すると
`category=social-history` の Observation が同時に作られる。詳細は `../features/templates.md`「テンプレート回答からの Observation 生成」を参照。生成される内容は例えば次のとおり。

| 設問 | Observation.code | value |
|---|---|---|
| 喫煙歴 = 有 | MD0012870 | `valueCodeableConcept` 02「有」 |
| １日の喫煙本数 = 20 | MD0012900 | `valueQuantity` 20 本/日 |
| 通算喫煙年数 = 30 | MD0012910 | `valueQuantity` 30 年 |
| 喫煙指数(自動計算) = 600 | MD0012920 | `valueInteger` 600 |

家族歴・システムレビューは項目コードを入れていないので、有効にしても何も生成されない
(保存時のバリデーションで弾かれる)。

## 運用上の既知の制約

- **カルテのタイムラインに時系列のカードとして並ぶ**。基礎データは「その時点の
  出来事」ではなく患者に紐づく現在の状態なので、回答を重ねるとタイムラインに
  同じテンプレートのカードが積み上がる。左ペインの「種別」からテンプレートを
  選べば、そのテンプレートの回答だけを最新順に読めるので、最新値の確認と経過の
  確認はここで行う(`../features/karte.md` の「左ペイン(診療日 / 種別)」を参照)。
