# 治療効果判定(RECIST)と病変の追跡の設計

`docs/functional-gap-backlog.md` §9.0 #17・§9.4「治療効果判定(RECIST)と病変の追跡」。
**状態: 第 1 段(2026-12-22)・第 2 段(2026-12-23)を実装済み。第 3 段(判定方式の追加)は未実装。**
がんの治療(化学療法・放射線治療)の効き目を、画像検査のたびに「病変の大きさ」と「判定(CR・PR・SD・PD)」で残し、
治療をまたいで時系列で読めるようにする。レジメンの中止理由「病勢進行」の根拠と、奏効率・無増悪生存期間の材料になる。
画面の表記は「治療効果」。コードやパスの識別子は `tumor-response`(病変は `tumor-lesion`)。

- **［事実］** = FHIR 仕様、このリポジトリ・上流(`../fhir-server`)の実装で確認した内容
- **［設計］** = 本ドキュメントの決めごと
- **［要確認］** = 一次資料・運用で確かめていないこと

---

## 0. 現状

- ［事実］治療の効き目を構造で残す場所は無い。残っているのは、レジメン適用の中止理由の区分「病勢進行」
  (`REGIMEN_DISCONTINUATION_REASON_OPTIONS`、`docs/chemo-regimen-design.md` §8.6)と、放射線治療の治療終了サマリーの
  自由文(`docs/radiotherapy-order-design.md` §6.2)、読影レポートの所見・診断(自由文。`docs/exam-report-design.md`)だけ。
- ［事実］有害事象(CTCAE Grade)は `Observation` で持つ(`fhir/adverseEventHelpers.ts`)。独自の category `adverse-event`、
  治療のヘッダを `basedOn`、治療の種別と名前の写しを拡張 `treatment-context`、記録者を `performer` に置く。本書はこの形を雛形にする。
- ［事実］上流に `BodyStructure` と `AdverseEvent` は無い。`Observation` は中継の許可リストに入っている。
- ［事実］上流の `Observation` の検索(`search_definitions/observation.rb`)は `identifier` / `category` / `code` / `date` /
  `based-on` / `derived-from` / `value-concept` / `component-code` / `performer` / `problem` などに対応する。
  `has-member` と `method` の検索、`_include=Observation:has-member` は無い。`category` の索引は先頭の 1 件だけ。
- ［事実］§2 の形の `Observation` を開発環境の上流に書いて確かめた(2026-12-22。`Prefer: handling=strict`。確認後に削除済み)。
  - 独自 category・`hasMember`・`component`・`basedOn`・`identifier`・`bodySite`・拡張つきの POST は 201。
  - transaction の中で `hasMember` に置いた `urn:uuid:` は、保存時に `Observation/<id>` に書き換わる。
  - `category=tumor-response,tumor-lesion`(カンマ OR)、`identifier=<system>|<a>,<system>|<b>`(カンマ OR)、
    `code=<system>|baseline`、`based-on=ServiceRequest/<id>`、`based-on.category=<order-type>|chemo-regimen`、
    `based-on:missing=true`、`value-concept=<system>|SD,<system>|PD`、`_sort=date` はどれも効く。
- ［事実］DICOM ビューアは持ち込み画像を見るだけで、計測・注釈は保存しない(`docs/imaging-design.md`)。
- ［事実］定期実行の仕組みは無い(`backend/app/jobs` は `application_job.rb` だけ)。
- ［事実］frontend にユニットテストは無い。

## 1. 範囲

入れるもの:

- 評価(画像検査 1 回ぶんの判定)の登録・編集・削除。病変の計測は任意で、臨床判断だけの記録もできる
- 病変(標的・非標的・新病変)の登録と、評価をまたいだ追跡
- RECIST 1.1 による径和・変化率・標的と非標的の効果・総合効果の計算。**計算結果は提案で、確定するのは医師**
- 系列(1 つの治療の流れ)ごとの最良総合効果と増悪日
- 追跡表とグラフ(カルテの新しいタブ「治療効果」)
- 治療(レジメン適用・放射線治療コース)との結び付けと、治療の側からの入口

入れないもの:

- **DICOM ビューアの計測からの取り込み(2026-12-22 決定)。** 径は読影レポートを読んで手で入れる
- 読影レポートの自由文から径を読み取る処理(所見は自由文で、病変と数値の対応が取れない)
- 治験の提出形式(CDISC の TU・TR・RS)、中央判定、判定の確定(4 週以上あけた再評価)の強制
- 腫瘍マーカーによる判定(値の推移はマルチチャートで読む)
- 評価の時期が来たことの通知(定期実行の仕組みが無い。§7)

## 2. FHIR の構造

評価 1 回を `Observation` 1 件、その時点の病変 1 つを `Observation` 1 件で持つ。上流の改修は要らない。

```text
Observation(評価)
  status               final
  category             observation-category|tumor-response
  code                 tumor-response|baseline(ベースライン) / tumor-response|overall-response(効果判定)
  identifier           tumor-response-series|<系列の鍵 uuid>(同じ系列の評価はすべて同じ値)
  subject              患者
  effectiveDateTime    評価日(判定の根拠にした画像の検査日)
  valueCodeableConcept 確定した総合効果(tumor-response|CR / PR / SD / PD / NE / non-CR-non-PD)。ベースラインは持たない
  method               tumor-response-criteria|recist-1.1 / clinical(臨床判断)
  basedOn              治療のヘッダ 0..*(レジメン適用 / 放射線治療の治療処方)
  hasMember            その時点の病変の計測 0..*
  performer            判定した医師
  component            計算の写し(RECIST のときだけ)
    target-response / non-target-response   標的・非標的の効果(valueCodeableConcept)
    new-lesion                              新病変の有無(valueBoolean)
    sum-of-diameters                        径和(valueQuantity mm)
    suggested-response                      計算した総合効果(valueCodeableConcept)
    override-reason                         計算と違う総合効果にした理由(valueString)
  extension[treatment-context] 0..*   治療の種別と名前の写し(basedOn と同じ順)
  extension[observation-problem]      対象の病名(Condition)
  extension[tumor-response-source] 0..*  根拠の読影レポート(valueReference → DiagnosticReport)
  note                 コメント

Observation(病変の計測)
  status               final
  category             observation-category|tumor-lesion
  code                 LOINC 21889-1(Size Tumor)、text に病変の名前(「肝 S6」)
  identifier           tumor-lesion|<病変の鍵 uuid>(同じ病変は全時点で同じ値)
  subject              患者
  effectiveDateTime    評価日(評価と同じ)
  bodySite             部位(tumor-lesion-site|liver など、text に病変の名前)
  component
    LOINC 33728-7      長径(valueQuantity mm)
    LOINC 33729-5      短径(valueQuantity mm)
    lesion-status      その時点の状態(valueCodeableConcept。§3.2)
  extension[tumor-lesion]   role(target / non-target / new)、number(区分ごとの連番)
```

コード体系はすべて `http://fhir-client.local/CodeSystem/` の下(`observation-category` は有害事象と共用)。

### 2.1 Observation にする理由

- ［事実］上流に `BodyStructure` が無く、病変そのものを表すリソースを持てない。`Observation` は患者コンパートメントの検索が効き、
  上流改修が要らない(有害事象と同じ事情)。
- ［設計］category を独自の 2 つに分ける。検体検査・バイタルの一覧は category で読んでいるので混ざらない。
  上流の索引は先頭の category だけなので、category は 1 件だけにする。
- ［設計］病変の径は評価の `component` に並べず、別の `Observation` にする。病変ごとに部位・2 方向の径・状態があり、
  `component`(コードと値の組)1 つには収まらない。病変 1 つの経過(同じ鍵の `identifier`)としても読める。
- ［事実］mCODE(HL7 の腫瘍領域の実装ガイド)の TumorSize も、`Observation`(LOINC 21889-1)の `component` に
  長径(33728-7)と他方向の径(33729-5)を置く。病変の径のコードはこれに合わせる。

### 2.2 系列と病変の鍵は identifier に置く

系列 = ベースラインとそれに続く評価の並び。径和の最小値・最良総合効果・増悪日は系列の中で数える。

- ［設計］系列の鍵(uuid)を評価の `identifier` に、病変の鍵(uuid)を計測の `identifier` に置く。
  拡張の中は検索できない。
- ［設計］データ抽出は系列の鍵では読み直さない。径和の変化率と提案は病変の計測から数え直すので(§3.6)、
  期間で引いた評価の患者について、評価と病変の計測を `subject=` に 100 人ずつ並べて読む(`docs/data-extract-design.md` §26)。
- ［設計］系列を治療のヘッダ(`basedOn`)で代用しない。治療に結び付かない評価(手術後の経過観察・内分泌療法)があり、
  有害事象でレジメンを替えても同じベースラインで評価を続けることがある。`basedOn` は「その評価のとき受けていた治療」、
  系列は「どのベースラインと比べるか」で、別のものとして持つ。
- ［設計］系列はベースラインが無くても成り立つ。臨床判断だけを残す運用では、最初の記録が効果判定になる。
- ［設計］ベースラインか効果判定かは入力させず、系列の状態から決める。病変を計測する判定方式で、系列に
  ベースラインがまだ無ければベースライン、あれば効果判定。ベースラインは径和だけを写し、効果は持たない。
- ［設計］病変は系列の中のもの。新しい系列では病変を登録し直す(別の治療ラインでは標的病変を選び直すため)。
- ［設計］病変の定義(区分・部位・名前・連番)は、系列で最初に現れた評価のものを読む。定義を直したときは、
  後ろの評価の計測にも同じ定義を書く(同じ transaction の PUT)。

### 2.3 治療との結び付け

- ［設計］有害事象と同じく、治療のヘッダを `basedOn`、種別と名前の写しを `treatment-context` に置く。
  種別は `chemo-regimen` と `radiotherapy`。データ抽出は `based-on.category` で治療の種別を絞れる。
- ［設計］治療は 0 件以上。化学放射線療法ではレジメン適用と治療処方の両方を指す。`treatment-context` は治療の数だけ並べ、
  `basedOn` と同じ順にする(1 件目が、評価を開いた側の治療)。
- ［設計］根拠の読影レポートは拡張 `tumor-response-source` に置く。R4 の `Observation.derivedFrom` は `DiagnosticReport` を
  指せない。逆引き(このレポートを根拠にした評価)は、患者の評価をすべて読んだ中から探す。
- ［設計］対象の病名は、既存の拡張 `observation-problem`(上流の検索 `problem`)に置く。
  レジメン適用から開いたときは、適用の対象プロブレムが初期値。

### 2.4 記録者・承認・楽観ロック

- ［設計］判定した医師は `performer`。臨床上の観察なので、有害事象と同じく Provenance・代行入力の承認・
  カウンターサインの対象にしない。登録・編集・削除は医師の役割だけ(`isDoctorRoleCode`)。
- ［設計］1 回の保存は transaction Bundle 1 本(評価 1 件 + 病変の計測 N 件。行を消したぶんは DELETE)。
  編集は開いた時点の版に固定し(`useEditSnapshot`)、`withVersionLock` で版違いを 412 にする。
- ［設計］削除は評価とその時点の計測をまとめて消す。後ろに評価が続いているベースラインは消せない
  (径和の基準が無くなる。ボタンを無効にする)。

### 2.5 読み出し

- ［設計］患者 1 人ぶんを `Observation?patient=&category=tumor-response,tumor-lesion&_sort=date` の 1 回で読む
  (`searchAllPages`、`complete: true`。最小値と最良総合効果は全件が要る)。評価と病変は `hasMember` を手元でたどる。
  タブ・レジメン詳細・次クール登録・タイムラインは同じ query を使い、治療ごとの絞り込みは手元で行う(読み直しを足さない)。

## 3. 判定の規則(RECIST 1.1)

［事実］数値と表は RECIST 1.1 の原典(Eisenhauer ら、Eur J Cancer 2009;45:228-247)に当てた(2026-12-22)。
§3.1 は原典の §3.1.1 と §4.2、§3.2〜§3.4 は §4.3.1〜§4.3.3、§3.3 の 1 は §4.4.2、§3.5 は Table 1・Table 2。
JCOG の日本語訳には当てていない。

### 3.1 病変の区分と上限

| 区分 | 条件 | 径和に入れる径 |
|---|---|---|
| 標的(リンパ節以外) | 長径 10 mm 以上 | 長径 |
| 標的(リンパ節) | 短径 15 mm 以上 | 短径 |
| 非標的 | 標的にしなかった病変、測れない病変(短径 10 mm 以上 15 mm 未満のリンパ節を含む) | 入れない |
| 新病変 | ベースラインより後に現れた病変 | 入れない |

- 標的は全体で 5 個まで、1 臓器 2 個まで。リンパ節は部位 `lymph-node` で判定する(リンパ節かどうかの項目は別に持たない)。
  部位 `lymph-node` をまとめて 1 臓器に数える(原典の本文には無く、RECIST の作業部会の FAQ の扱い)。
- ［設計］上限や径の条件から外れた入力は保存を止めない。行に印を出す(日常診療では基準どおりに選べないことがある)。

### 3.2 病変の状態

| 区分 | 状態 | 計算での扱い |
|---|---|---|
| 標的 | `measured` 計測あり | 入力した径 |
| 標的 | `too-small` 小さすぎて測れない | 5 mm |
| 標的 | `absent` 消失 | 0 mm |
| 標的 | `not-evaluable` 評価不能 | 径和を出せない |
| 非標的 | `present` 残存 / `absent` 消失 / `progression` 明らかな増悪 / `not-evaluable` 評価不能 | 非標的の効果 |
| 新病変 | `present` 残存 / `absent` 消失 | 残存が 1 つでもあれば新病変あり |

- ［事実］病変が分かれたときは断片の長径を合計し、合わさったときは合わさった病変の最長径を使う(原典 §4.3.2)。
  ［設計］分かれた・合わさった病変は行を増やさず、元の病変の行にその値を入れる(合わさったときは片方を消失にする)。

### 3.3 標的の効果

径和 = 標的の径の合計。ベースライン径和 = ベースラインの径和。最小径和 = その評価より前の径和(ベースラインを含む)の最小値。
上から順に当てる。

1. 評価不能の標的がある → 測れたぶんの径和だけで 3 を満たせば PD、満たさなければ NE
2. リンパ節以外がすべて消失、かつリンパ節がすべて短径 10 mm 未満 → CR
3. 径和が最小径和より 20% 以上増え、かつ 5 mm 以上増えた → PD
4. 径和がベースライン径和より 30% 以上減った → PR
5. それ以外 → SD

### 3.4 非標的の効果

明らかな増悪が 1 つでもあれば PD、評価不能があれば NE、すべて消失なら CR、それ以外は Non-CR/Non-PD。

### 3.5 総合効果

| 標的 | 非標的 | 新病変 | 総合効果 |
|---|---|---|---|
| CR | CR(または非標的なし) | なし | CR |
| CR | Non-CR/Non-PD または NE | なし | PR |
| PR | PD 以外 | なし | PR |
| SD | PD 以外 | なし | SD |
| NE | PD 以外 | なし | NE |
| PD | すべて | すべて | PD |
| すべて | PD | すべて | PD |
| すべて | すべて | あり | PD |

標的が無い系列(非標的だけ): 新病変ありか非標的 PD なら PD、非標的 CR なら CR、NE なら NE、それ以外は Non-CR/Non-PD。

### 3.6 提案と確定

- ［設計］計算した総合効果は `suggested-response` に写し、医師が選んだ総合効果を `valueCodeableConcept` に置く。
  初期値は提案。提案と違う値で確定するときは理由(component `override-reason`)を必須にする。
- ［設計］追跡表の径和・変化率・提案は、読むたびに計算し直す。前の評価を後から直すと最小径和が変わり、
  保存してある提案と食い違うことがある。食い違った評価には印を出し、開いて確定し直してもらう(一括の書き換えはしない)。
- ［設計］判定方式が臨床判断(`clinical`)の評価は病変を持たず、医師が総合効果を直接選ぶ。径和の計算からは外す。
  系列の中で方式が混ざってよい。
- ［設計］最良総合効果 = 系列の効果判定のうち最も良いもの(CR > PR > SD > Non-CR/Non-PD > PD > NE)。
  増悪日 = 系列で最初に PD と確定した評価日。どちらも保存せず、読むときに数える。
- ［設計］規則は純粋関数(`fhir/tumorResponseRules.ts`)にし、判定方式ごとの定義を表(`TUMOR_RESPONSE_CRITERIA`)に並べる。
  第 3 段の派生基準は表に 1 要素足す。

### 3.7 確定した奏効

- ［事実］RECIST 1.1 の原典 §4.4.4 は、奏効率を主要評価項目にする非ランダム化試験で、CR・PR を 4 週以上あけた再評価で確定することを求める。
- ［設計］確定は入力させず、保存もしない。系列の効果判定の並びから数える(`confirmedResponse`)。
  奏効の評価から 28 日以上あけた後ろの評価でも奏効が続いていれば確定とする(CR は CR、PR は PR か CR)。
  間の評価は奏効か NE だけを許し、それ以外(SD・PD・Non-CR/Non-PD)をはさんだら、その後ろの奏効から数え直す。
  CR は確定せず PR は確定した系列は、確定した奏効を PR とする。
- ［設計］最良総合効果(§3.6)は確定前の判定をそのまま数える。確定した奏効はデータ抽出の「系列ごと」の表に別の列で出し、
  奏効率に「確定」の割合を添える(§4.4)。日常診療の記録では再評価の間隔がそろわないので、確定した奏効だけに絞る入力は置かない
  (列で分けられるので、内訳と CSV で足りる)。
- ［要確認］原典の Table 3(1 回目と 2 回目の判定の組み合わせ → 最良総合効果。SD の最短期間はプロトコルが決める)は写していない。
  治験の集計に使うときは、プロトコルの定義で数え直す。

## 4. 画面

### 4.1 タブ「治療効果」(新規)

カルテの「診療情報」グループ、「化学療法」の次(`karteUrl.ts` の `KARTE_TABS`・`KARTE_TAB_GROUPS`、`KarteTabPanel.tsx`)。

```text
治療効果                                   [系列: 2026-09-01〜 mFOLFOX6 ▼] [評価]
最新 PR(2026-11-26)  最良 PR  径和 52 mm(ベースライン比 -35%)  増悪日 -
┌ 径和のグラフ ───────────────────────────────┐
│ 折れ線 = 径和、破線 = ベースライン比 -30% と最小値比 +20%、評価日に判定、帯 = 治療の期間  │
└─────────────────────────────────────────┘
                 ベースライン 09-01   10-13   11-26
標的 1 肝 S6            32            26      20
標的 2 肝 S8            28            22      18
標的 3 リンパ節(短径)   20            16      14
非標的 1 肺 多発        残存          残存    残存
径和                    80            64      52
ベースライン比          -             -20%    -35%
最小値比                -             -20%    -19%
総合効果                -             SD      PR
```

- 系列の選択は新しい順で、既定は最新。名前は「最初の評価日〜 + 治療の名前」。
- 「評価」は §4.2 のモーダルを開く。列見出しの行メニューから編集・削除。右ペインは開かない。
- 表の下に、判定医・根拠・理由・コメントの行を出す(どの評価にも無い行は出さない)。
- 臨床判断だけの系列は、表が総合効果とその下の行だけになり、グラフは出さない。
- 前の評価を直して計算が変わった評価には、総合効果の横に印を出す(§3.6)。計算と違う確定は「計算 PD」のように添える。
- 表は検査結果の時系列と同じ見た目にそろえ、グラフは既存の目盛りの部品(`components/chartScale.ts`)で描く。

### 4.2 評価のモーダル(`TumorResponsePanel`)

タブ・レジメン詳細・放射線治療のカードから同じものを開く(`TreatmentRecordModal` の種別に 1 つ足す)。

| 項目 | 内容 |
|---|---|
| 系列 | 新規か既存。開いた治療に系列が 1 つだけあればそれ |
| 評価日 | 根拠の画像の検査日 |
| 判定方式 | RECIST 1.1 / 臨床判断。編集では変えられない |
| 治療 | 患者のレジメン適用と放射線治療コースから選ぶ(複数可)。開いた側の治療が初期値 |
| 病名 | 対象のプロブレム |
| 根拠 | 読影レポートを選ぶ(複数可) |
| 複写元 | 新しい系列のベースラインのときだけ。ほかの系列を選ぶと、その病変(区分・部位・名前)を行に足す |
| 病変 | 行ごとに区分・部位・名前・長径・短径・状態。行の追加と削除(ゴミ箱アイコン)。効果判定では系列の病変が前回の値つきで並ぶ |
| 計算結果 | 径和・ベースライン比・最小値比・標的・非標的・新病変・提案(表示のみ) |
| 総合効果 | 初期値は提案 |
| 理由 | 提案と違う総合効果のときだけ |
| コメント | 自由文 |

- ［設計］根拠の読影レポートを選ぶと、モーダルを広げ、フォームの右にレポートの検査日時・検査内容・所見・診断を並べる
  (複数なら縦に積む。スクロールしても上に留まる)。径を読みながら入力するための表示で、画像と重要所見は出さない。
- ［設計］「複写元」は、別の治療ラインで同じ病変を追い直すときに登録の手間を減らす。径は測り直すので空にし、
  最後の計測で消失していた病変は写さず、新病変は非標的として写す。同じ区分・部位・名前の行がすでにあれば足さない。
  写した行は新しい病変の鍵を持つ(系列をまたいで同じ鍵にはしない。§2.2)。

### 4.3 既存の画面に足すもの

| 場所 | 足すもの | 段階 |
|---|---|---|
| レジメン詳細(`RegimenDetailView`)の概要 | 行「治療効果」(最新の判定・評価日・径和の変化率)と補助ボタン「評価」 | 1 |
| タイムラインの放射線治療カードの行メニュー(`KarteTimeline`) | 項目「治療効果」(「週次レビュー」「有害事象」の並び) | 1 |
| 次クール登録(`RegimenApplyPanel`) | 前クールの有害事象の下に最新の判定(表示のみ) | 1 |
| タイムライン・マトリックスビュー・カルテ印刷 | 評価日のカード(種別 `tumor-response`。総合効果・径和・根拠・コメント。行メニューの「治療効果表示」でタブ「治療効果」を開く。編集・削除はタブで行う) | 1 |
| レジメン中止(`RegimenRevokeModal`) | 理由が「病勢進行」のときだけ入力欄「根拠の評価」 | 2 |
| 読影レポートのタブ(`KarteExamReportTab`)の行メニュー | 項目「治療効果」(そのレポートを根拠に選んだ状態でモーダルを開く) | 2 |
| マルチチャートの帯 | 種別「治療効果」(評価日に印。§4.4) | 2 |
| データ抽出 | タブ「治療効果」(§4.4) | 2 |

- ［設計］読影レポートから開いたモーダルは、根拠にそのレポート、評価日にその検査日を入れる。系列は最新のものを選んでおく
  (続きの評価が多い。新しい系列にするときは「系列」で「新規」を選ぶ)。項目は放射線の読影レポートだけに出し、医師以外は押せない。
- ［設計］レジメン中止の「根拠の評価」は、患者の効果判定(ベースラインを除く)を新しい順に並べ、その適用に結び付く最新の PD を
  初期値にする(無ければ空。選ばなくても中止できる)。選んだ評価は適用の `regimen` 拡張に
  `discontinuationEvidence`(valueReference → 評価の `Observation`、display は「評価日 総合効果」の写し)で残し、
  レジメン詳細の「中止理由」と治療歴に「根拠 2026-12-09 PD」と出す。評価を後から消しても中止の記録は写しで読める。

- ［設計］治療に結び付かない評価は、タブ「治療効果」の「評価」から入れる。カルテの右ペインに登録ボタンは足さない
  (評価は治療の経過に付く記録で、タブの中の操作にそろえる)。
- ［設計］レジメン詳細の操作行とクール一覧は変えない。常に見えるボタンが増えるのは概要の「評価」1 つだけ。

### 4.4 マルチチャートとデータ抽出

- ［設計］マルチチャート(`docs/patient-chart-design.md` §5.4)は、帯の種別に `tumor-response`(治療効果)を足す。
  評価日に印を置き、名前は総合効果と径和(「PR 52 mm」。余地が無ければ「PR」、ベースラインは「BL」)。PD の評価日は各レーンに縦線を落とす。
  径和をグラフのレーンにはしない(系列が替わると標的病変が替わり、1 本の線でつなぐと読み違える。径和の推移はタブ「治療効果」のグラフで読む)。
- ［設計］データ抽出(`docs/data-extract-design.md` §26)は、タブ「治療効果」を足す。評価日の期間・治療の種別・総合効果で引き、
  行は「評価ごと」か「系列ごと」。系列ごとは最良総合効果・増悪日・確定した奏効(§3.7)を出し、件数に奏効率を添える。

## 5. 段階

1. **第 1 段**: §2 の保存形式、§3 の規則、タブ「治療効果」、評価のモーダル、§4.3 の段階 1 の 4 か所。
2. **第 2 段**(実装済み): 読影レポートからの入口と、モーダルの横に根拠レポートの所見・診断を並べる表示。レジメン中止の「根拠の評価」
   (適用の `regimen` 拡張に評価への参照を足す)。データ抽出にタブ「治療効果」(期間・治療の種別・総合効果で引き、
   系列ごとに最良総合効果と増悪日を出す。奏効率は件数に添える)。マルチチャートに帯の種別(判定と径和)。前の系列から病変を写す操作。
3. **第 3 段**: 判定方式の追加(mRECIST・iRECIST・Lugano・RANO)。

## 6. 実装の当たり

| 層 | ファイル |
|---|---|
| 組み立て・解釈 | `fhir/tumorResponseHelpers.ts`(Observation ⇔ 画面の型、系列の組み立て) |
| 規則 | `fhir/tumorResponseRules.ts`(§3。純粋関数) |
| 読み書き | `api/queries/tumorResponse.ts`(患者ぶんの読み出し、保存・削除の transaction) |
| 画面 | `components/KarteTumorResponseTab.tsx`、`TumorResponsePanel.tsx`(モーダルの中身)、`TumorResponseTable.tsx`、`TumorResponseChart.tsx`、`TumorResponseBadge.tsx`、`karteCardBodies/TumorResponseCardBody.tsx` |
| 既存への追加 | `karteUrl.ts`、`KarteTabPanel.tsx`、`TreatmentRecordModal.tsx`、`RegimenDetailView.tsx`、`KarteChemoTab.tsx`、`RegimenPreCheck.tsx`、`RegimenApplyPanel.tsx`、`KarteTimeline.tsx`、`fhir/karteTimeline.ts`、`hooks/useKarteTimelineFeed.ts`、`hooks/useIsDoctorLogin.ts` |
| 文書 | `docs/features/orders-common.md`(化学療法)、`docs/features/karte.md`(タブ) |
| 第 2 段 | `KarteExamReportTab.tsx`・`KarteLinkMenu.tsx`(入口)、`TumorResponsePanel.tsx`(根拠レポートの表示・複写元)、`RegimenPanels.tsx`・`fhir/regimenOrderHelpers.ts`(中止の根拠)、`fhir/chartDefinitionHelpers.ts`・`KarteChartTab.tsx`・`PatientChartPanel.tsx`(帯の種別)、`fhir/tumorResponseExtractHelpers.ts`・`api/queries/tumorResponseExtract.ts`・`components/extract/TumorResponseExtractPanel.tsx`・`fhir/extractTabRunners.ts`(データ抽出) |

上流の変更は無い。backend は第 2 段で、保存する条件の形(`ExtractRecordDefinition` のタブ `tumor-response`)と
チャートの定義の種別(`ChartDefinition::EVENT_KINDS`)に 1 つずつ足した(migration は無い)。実装ガイド(`../fhir-ig`)と利用者向け資料への反映は、指示があったときに行う。

## 7. 検証

- 規則は Node で直接呼べる純粋関数にし、§3.3〜§3.5 の表の全行と境界(-30% ちょうど、+20% で 5 mm 未満、
  リンパ節の短径 10 mm、評価不能あり、標的なし)を入力の表で流して確かめる(`src/demo-seed` と同じ実行の形)。
- 画面は開発環境の患者番号 16「大腸 太郎」(mFOLFOX6 の適用あり)で通す。
  ベースライン(肝 2 個 + リンパ節 1 個 + 非標的 1 個)→ SD → PR → 最小値から 20% 以上増えて PD、の 4 回を入れ、
  追跡表・グラフ・レジメン詳細・次クール登録・タイムラインの表示を見る。
- 前の評価を直して提案が食い違う印、提案と違う確定の理由の必須、後ろに評価が続くベースラインの削除不可、
  版違いの 412、臨床判断だけの系列、治療に結び付かない系列を確かめる。
- 検体検査・バイタル・有害事象の一覧とマルチチャートに、評価と病変の `Observation` が混ざらないことを確かめる。

［事実］上の 4 項目は 2026-12-22 に開発環境で確かめた(規則は表の全行と境界、画面は「大腸 太郎」の 4 回と、
「テスト 太郎」の放射線治療コースに付けた臨床判断の 1 回)。

［事実］第 2 段は 2026-12-23 に開発環境で確かめた。確定した奏効の規則は Node で 13 通り(間隔 27 日・28 日、間に SD・NE・PD、
CR と PR の混在)。画面は「テスト 太郎」の読影レポートからの入口(根拠・評価日・系列の初期値と、横のレポート表示)、
「大腸 太郎」の複写元(標的 3・非標的 1 が径なしで並ぶ)、レジメン中止の根拠(初期値が 12-09 の PD、保存後の中止理由と治療歴の表示。
確認後に適用は「適用中」へ戻した)、マルチチャートの帯(4 回の印と PD の縦線)、データ抽出(評価ごと 5 件、系列ごと 2 行で
奏効率 50%(1/2)・確定 0%(0/2)、治療の種別・総合効果の絞り込み。どれも strict の検索)。

## 8. 残課題・要確認

- ［要確認］JCOG の日本語訳との照合(§3。原典には当てた)。
- ［要確認］確定した奏効の数え方(§3.7)。原典の Table 3 と SD の最短期間は入れていない。治験の集計に使う施設があれば決め直す。
- 読影レポートの側から、そのレポートを根拠にした評価へ戻る表示(逆引き)は無い。同じレポートから 2 回開くと、
  同じ系列・同じ評価日なら保存で止まるが、別の系列には入る。
- ［要確認］病変の計測を読影医や治験コーディネーターが入れる運用があるか。あれば計測の入力者と判定の医師を分ける。
- ［要確認］部位の選択肢(`tumor-lesion-site`)の粒度。臓器の単位(肺・肝・リンパ節・骨・脳・副腎・腎・膵・腹膜・胸膜・軟部・その他)を
  初期値にし、「1 臓器 2 個まで」の判定に使う。
- ［要確認］mCODE の CancerDiseaseStatus(改善・不変・悪化の区分)との対応。実装ガイドに載せるときに決める。
- 評価の時期の見張り。定期実行の基盤(バックログ §9.5 #20)ができるまでは、タブとレジメン詳細に前回の評価日を出すだけにする。
- 上流に `BodyStructure` を足して病変をリソースにする形(mCODE の Tumor)。病変を系列をまたいで同じものとして追う必要が出たら移す。
  いまは病変の鍵で足りる。
