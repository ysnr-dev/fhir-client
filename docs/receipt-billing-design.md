# 医事会計(診療行為送信)の設計 — 種別ごとの送り方

2026-09-22 に、`docs/receipt-billing-backlog.md`(棚卸し)の「送っていない診療行為」を種別ごとに
どう送るかを決め、土台になる 2 つ(**実施記録ベースの収集**と**診療行為マスタの章からの区分導出**)を
実装した記録。連携全体の方針は `docs/receipt-computer-integration.md`。

決めたこと(2026-09-22):

- 対象は外来。入院中の診療行為は 2026-12-15 に足した(§6)。食事と入院料は別の API で、`docs/receipt-admission-design.md`。
- **初診・再診料は日レセの自動算定(`Medical_Fee_Auto`)のまま**。医学管理料(指導料など)は
  各種別の実施記録の明細として送る。
- **加算は実施入力で明細に足す**(データセットの既定・診療行為マスタの検索で足せる画面が既にある)。
  採血料のように機械的に決まるものだけ送信時にルールで付ける。

- **［事実］** = このリポジトリの実装、または API 仕様書・実機で確認した内容
- **［決定］** = 本設計で決めたこと

---

## 1. 収集の軸 = 実施記録ファースト

［事実］オーダー種別は 3 つの表し方に分かれる(`receipt_computer/order_catalog.rb`)。

| source | 種別 | 集め方 |
|---|---|---|
| `:procedure` | rad / physio / endoscopy / treatment / surgery / injection(Phase 2〜: transfusion / rehab / radiotherapy / nutrition-guidance) | `Procedure?subject&date=当日&status=completed&_revinclude=Procedure:part-of&_revinclude:iterate=MedicationAdministration:part-of` → ハブ(`partOf` 無し、category = order-type)ごとに 1 剤 |
| `:order` | lab / micro(Phase 3: pathology) | ヘッダ SR を `occurrence=当日` で集め、明細 SR を `_revinclude=ServiceRequest:based-on`。細菌検査の検査項目は検体グループ明細の下なので `_revinclude:iterate` で辿る。レセ電算コードを持たない明細は中身に降りる(`OrderItemEntries`): 下に明細があればその明細(検体グループの検査項目、画面で展開したパネルの構成項目)、無ければ検体検査は項目マスタのパネル構成(オーダーセットなどで入ったセット、セットの中のセット)。コードを持つパネル(末梢血液一般など)は 1 行で送り、包括はレセコンが算定する。同じ項目が 2 つのセットに入っていても 1 回 |
| 処方 | prescription | 同じ検索の `_revinclude:iterate=MedicationRequest:based-on`。処方のヘッダは `order-type|prescription`。RP 番号ごとに 1 剤 |

［事実］上流への往復は Procedure 1 回 + ServiceRequest 1 回。Task の照会は「実施記録が無いのに
実施入力不要の項目だけのオーダー」があるときだけ 1 オーダー 1 回。

［決定］二重計上と未実施の扱い:

- `:procedure` 種別はオーダー明細 SR を読まない。当日 `occurrence` のオーダーに実施記録が無ければ
  `skipped`「実施記録がありません(未実施のため送りません)」。
- 例外は項目マスタ `requires_perform_input=false` の項目だけのオーダー。部門は記録を作らず Task を
  実施済にするだけなので(`RadWorklistPage.tsx` の `needsPerformInput`)、Task が `completed` なら
  明細 SR + `receipt_code` で組む。Task が開いていれば「部門で実施済になっていません」。
- 子 Procedure / MedicationAdministration / usedCode は `partOf` で属するハブにだけ載せる。
  帰属先が当日に無いものは `skipped`。
- 手技コードを持つ種別(生理・内視鏡・放射線・処置・手術・指導・管理料)で、ハブにも子にも手技が無い
  実施記録(実施入力で手技を 0 行のまま保存したもの)は、薬剤・材料だけを送り `skipped`「実施記録に
  手技がありません」。手技料を算定しない処置もあるので、入力側では止めない。
- `category = anesthesia-chart` のツリーは拾わない(麻酔チャートの薬剤は算定しない。麻酔の手技は
  手術の実施記録の手技行で送る)。
- 日付は日本の暦日で判定する(`local_date.rb`)。上流の `date=` はタイムゾーン無しの値を Asia/Tokyo で
  解釈するので検索はそのままでよいが、返ってきた `performedDateTime` を UTC の日付で比べると深夜の
  実施が前日に寄る。
- Procedure と Encounter の日付検索は `date=<日付>`(等価)ではなく **`date=sa<前日>&date=le<日付>`**
  (その日に始まった)。等価は期間の終了が無いリソース(注射の実施は開始だけ、診察中の Encounter)に
  当たらない。会計の日付判定も開始の日なので意味が揃う。`status=completed,in-progress,stopped,not-done` で
  日時を持たない計画中の Procedure を除く。投与中の点滴(in-progress)は送らず、理由を出す。
- 同じ内容の剤(同じ処置を 2 回)は 1 剤にまとめて回数にする。処方(日数を持つ)は対象外。

## 2. 剤の中身と区分

［事実］実施記録のハブ 1 件が 1 剤。行の並びは 手技(ハブの code → 子の code)→ 薬剤 → 材料 → コメント
(`performed_item_builder.rb`)。

| 行 | 出どころ | コード | 数量 |
|---|---|---|---|
| 手技・加算 | `Procedure.code`(`.../CodeSystem/{種別}-procedure-code`) | レセ電算 診療行為コード | 1 |
| 薬剤 | `MedicationAdministration.medicationCodeableConcept`(`medicine-code`) | レセ電算 医薬品コード | `dosage.dose.value` + unit |
| 材料 | `Procedure.usedCode`(`medical-material`。放射線だけ `rad-material` → `master_rad_materials.receipt_material_code`) | 特定器材コード | 拡張 `{種別}-material-quantity` |
| コメント | `Procedure.note` | `810000001`(フリーコメント) | — |

［決定］**中立層は区分を決めない**。手技の行に点数表の区分番号 `section`(章記号 + 3 桁。例 `K920`)を
`master_medical_procedures` から一括で載せ(`procedure_sections.rb`)、日レセの区分はアダプタが決める
(`orca/medical_message.rb`)。区分体系は日レセ固有で、`records.rb` の「レセコンの言葉を外に出さない」
方針に沿う。

［事実］章 → 診療種別区分(実機 `tbl_tensu.srysyukbn` で確認):

| 章 | 区分 | 章 | 区分 |
|---|---|---|---|
| A 初・再診 | 送らない(自動算定) | H リハビリ | 800 |
| B 医学管理 | 130 | I 精神科専門療法 | 830 |
| C 在宅 | 140 | J 処置 | 400 |
| D 検査 | 600 | K 手術 | 500(K920〜K924 輸血は 510) |
| E 画像診断 | 700 | L 麻酔 | 540 |
| F 投薬 | 処方経路(210/220/230) | M 放射線治療 | 840 |
| G 注射 | 経路で 310〜350(Phase 2) | N 病理診断 | 640 |

9 桁コードの先頭桁は当てにならない(外来化学療法加算 130013990 は G 章 → 330)。

［決定］薬剤・材料・コメントの行は**直前の手技の区分**に付く。1 つのハブの中で区分が変わったら剤を切る
(手術の実施記録に K 章と L 章が並ぶと 500 と 540 の 2 剤になり、麻酔薬は 540 側に付く)。
手技の行が無い剤(区分番号が引けない)は種別の既定(`MEDICAL_CLASS`)に落ちる。
加算は同じ剤の明細として送る(電子画像管理加算 E → 700、外来迅速検体検査加算 D → 600、
時間外加算(麻酔)L → 540)。

［事実］コメントの送り方はコードの先頭 3 桁で決まるので、中立の行は `kind: :comment` + コードだけを持つ。
842 → `Medication_Number` に数値、850 → `Medication_Number` に年月日(`YYYY-MM-DD`。西暦 4 桁可で
展開時に和暦になる)、851 → `HH-MM`、852 → 分、831 → 診療行為コード(日レセ API 仕様 comment85-831-api)、
830 → `Medication_Name` に文だけ(全角 50 文字ごとに行を分ける)、820 → コードだけ(名称は参考)、
810000001 → 80 バイト(全角 2 バイト)で切る。日レセは中途終了データの登録時にコメントの中身を検査しない
(形式の誤りはレセプト点検で出る)。

## 2-1. 診療報酬用コメントの自動生成(2026-09-23)

［決定］コメントは UI から入力させず、**カルテが既に持つデータからルールで生成する**。作れないものは
送らず「送れない項目」に理由を出し、医事側(日レセ)で入力する。日レセのレセプト点検が欠落を拾う。

| コメント | コード | 値の出どころ | コードの置き場 |
|---|---|---|---|
| 撮影部位(単純撮影・CT など) | 820 選択式 | 放射線項目マスタ `site_comment_code`(項目ごと) | マスタの列 |
| 疾患名(疾患別リハ) | 830 | リハオーダーの対象疾患名(拡張) | 施設設定 `receipt_codes.rehab[区分].disease_name_comment` |
| 発症年月日(疾患別リハ) | 850 | リハオーダーの起算日(拡張) | 施設設定 `receipt_codes.rehab[区分].onset_date_comment` |
| 照射部位(放射線治療管理料) | 830 | 治療処方の標的(名称：部位)を「、」で並べる | 施設設定 `receipt_codes.radiotherapy.site_comment` |
| 実施時の自由記載 | 810000001 | 実施入力の備考 | 固定 |

コメントコードの一覧と形式は **コメントマスタ**(`master_comments`、配布ファイル c_ALL*.csv の全置換取込。
マスタ取込画面)で参照する。

**コメント関連テーブル**(`master_comment_relations`、ck_ALL*.csv)は「必須コメントの表」ではなく、
診療行為ごとに条件つきで関係するコメントの候補表(条件区分 01 = 算定したら要る / 02 = 入外 /
03 = 複数回 / 00 = 記載要領の文言で決まる)。用途は **設定画面での候補提示**: 施設設定のリハの
コメント欄はその行の療法士のコード、照射部位コメントは照射技法マスタの放射線治療管理料のコード、
放射線項目マスタの撮影部位コメントはその項目のレセ電算コードに関係するコメントを datalist で出す
(`CommentCandidates`。絞り込みではなく案内で、表に無いコードも入力できる)。自動生成の根拠には
使わず(値の出どころは表に無い)、送信も止めない。送信前の「要るのに無いコメント」の注意表示は
条件区分 01 と入院外の 02 に限って出せるが、日レセのレセプト点検が同じ表で拾うので後回し。

## 3. 中立の値オブジェクト(`records.rb`)

```
BillingClaim  + time                                   Perform_Time(Phase 4)
BillingItem   + count, route, method, usage_type, performed_at, source_ref
BillingLine   + kind(:procedure/:medicine/:material/:comment), section, generic
PreviewItem   画面用。区分(class_code/class_name)を添えて剤を分けたもの
```

`days`(内服の日数)と `count`(回数)は分け、アダプタは `count || days || "1"` を `Medical_Class_Number` に。

## 3-1. 送り直し・状態・警告の扱い(2026-09-23、バックログ A 系)

- 外来の送り直しは **class=02(削除)→ class=01(再登録)**。置換 class=03 は入院用に残す。再登録で
  落ちたときは「医事会計側のデータは消えています。もう一度送ってください」と伝える。
- 日レセが 2 度目の登録を `Api_Result=80` で弾くのは保険組合せまで同じときだけで、組合せを変えると
  別の中途データとして並ぶ(W02 でゼロのまま登録された後の送り直しなど)。そのため送信のたびに
  先に `tmedicalgetv2` で同日・同じ診療科の分を引いて消し切ってから登録する。`Medical_Uid` の無い分
  (日レセ画面で再保存された分)が残っていれば登録しない。
- `billing_status` は **none / sent / opened / settled**。会計済み(`acceptlstv2` class=02)と
  日レセ画面で展開・再保存された中途データ(`tmedicalgetv2` の `Medical_Mode` / `Medical_Mode2`、
  または `Medical_Uid` が消えたもの)は画面で送信・取消を止める。
- `W02`(保険組合せゼロ登録)/ `W04` / `W05` は `Api_Result` がゼロでも失敗。応答の
  `Insurance_Combination_Number` が送った番号と違えば失敗。`M01`〜`M05` は「送れなかった項目」に並べる。
- `Perform_Time` は当日の外来 Encounter の `period.start`。時間外・休日・深夜の判定は日レセに任せる。
- 病名の転帰は `resolved` → `F`(治ゆ)、`inactive` → `N`(不変)。

## 3-2. 会計結果の取り込み(2026-09-23、C-2)

［決定］レセコン側の会計結果は**引き直す**(控えを持たない。`docs/receipt-computer-integration.md` の方針)。
中立の語彙は `Settlement`(date / department_code / invoice_number / issued_on / charge 請求額 / paid 入金額 /
unpaid 未収額 / self_pay 自費 / copay_rate 負担割合 / points 点数)と `ReceptionState`(患者番号・診療科・状態)。

- 状態照会(`billings/status`)が :settled のとき `settlements` を同梱する。日レセでは
  `incomeinfv2`(患者 + 診療日。外来の伝票だけ、未収は伝票番号で突き合わせ)。
- その日の受診ごとの状態(`billings/states?date=`)は §4-1 を参照。
- 画面は「会計済 / 請求額 / 入金額 / 未収額 / 点数 / 負担割合」だけを出し、レセコンの語(伝票区分など)は出さない。

## 3-3. 病名だけの送信と主病名(2026-12-12、D-3)

［決定］病名も控えを持たず、送るたびにレセコンの登録済み病名と突き合わせる(`ReceiptComputer::DiagnosisSync`)。
カルテの病名の削除は物理削除なので「消した」という記録が残らず、entered-in-error を拾う形では消した病名を送れない。
突き合わせで「レセコンにだけある病名」を出し、消すかどうかは利用者が選ぶ(医事課がレセコンで付けた病名と区別できないため)。

- 中立の語彙は `Diagnosis#main`(主病名)と `RecordedDiagnosis`(key / name / start_date / end_date / outcome /
  main / department_code / source)。outcome は `Diagnosis` の語に `:dead` を足したもの。
- アダプタが足すのは `recorded_diagnoses(patient_number:)`・`diagnosis_key(diagnosis)`・
  `write_diagnoses(patient_number:, date:, coverage_set_key:, updates:, deletions:)` の 3 つ。key は不透明な値で、
  日レセでは「`Disease_Single` のコードの並び @ 開始日」(日レセが同じ病名として更新する条件。実機で確認)。
- 日レセへの書き戻しは diseasev2 1 本で、更新は登録済みの病名の診療科・保険組合せを写し、削除は取得値を写して `O`。
  診療科は電文に 1 つなので診療科ごと・50 件ごとに分けて送る。新しい病名は診療科を付けない。
- 主病フラグ `Disease_Category=PD` は、空欄で送ると外れる(実機で確認)。会計送信の病名も同じ電文なので、
  主病名はカルテの印が正になる。
- 日付は `FacilityClock.today` を `Perform_Date` にする(病名は診療日に結び付かない)。

## 4. 画面

プレビューは「実際に送る剤の並び」を見せる。アダプタの `describe_billing` が区分ごとに分けた剤を
区分名つきで返し(`PreviewItem`)、`BillingSendModal.tsx` は剤の見出しに区分名・回数/日数・実施時刻、
行に種類(手技/薬剤/材料/コメント)と数量 + 単位を出す。接続設定が無いときは区分名なしで出す。
アダプタが置けない行(初診料など)は「送れない項目」に並ぶ。

## 4-1. 送り忘れの見える化(2026-12-12、バックログ D-1)

［決定］送信済みかどうかの控えは持たない方針のまま、**日付で 1 回ずつ**レセコンに訊いて外来一覧に出す。

- `GET billings/states?date=` は、その日の受診ごとの状態(`sent` / `opened` / `settled`)を返す。日レセでは
  受付一覧 `acceptlstv2` class=02(会計済み)と、患者を指定しない中途終了データ一覧 `tmedicalgetv2`
  (`Perform_Date` だけ。`Medical_Uid` が無いか `Medical_Mode` / `Medical_Mode2` が 1 なら `opened`)を 1 回ずつ引く。
  未送信の受診は並ばない。患者番号はカルテの形、診療科はカルテのコードに読み替える。
- 外来一覧は行(患者番号 + 診療科。どちらかに診療科が無ければ患者番号だけ)で突き合わせ、
  会計済 > 展開済 > 送信済 の順に採る。どれにも当たらず診察終了済みの行は「未送信」(送り忘れ)。
  状態が読めないうちは「未送信」と言わない。展開済みは「送信済」と同じ印で、ツールチップで区別する。
- 「医事」の絞り込み(未送信 / 送信済 / 会計済)を URL に持ち、要約に未送信の件数を出す。日送りで前日の送り忘れも見える。
- 一括送信は作らない(2026-12-12 決定)。送り忘れは「未送信」で絞り、行の「医事送信」で内容を確かめて送る。

## 4-2. 送信後の変更の検知(2026-12-12、バックログ D-2)

［決定］レセコンからは送った中身も送信日も読めない(`tmedicalgetv2` の `Medical_Time` は時刻だけ、中身を返す
公開 API は無い)ので、**送った内容の指紋を backend に控え、今の送信内容から作り直した指紋と比べる**。

- 控えは `receipt_billing_submissions`(`ReceiptBillingSubmission`)。1 行 = 患者(上流の Patient の id)+ 診療日 +
  診療科(カルテのコード。無ければ空)で、送り直すたびに上書きし履歴は持たない。列は指紋・登録キー・送信日時と、
  外来一覧が使う `checked_at`(最後に指紋を作り直した時刻)・`content_changed`(そのとき違っていたか)。
- 書くのは会計の送信が成功し、レセコンが登録キーを返したとき。会計が失敗したときは前の控えを残す(登録キーが
  合わなくなれば使われない)。病名だけが落ちたときは、指紋に入れた病名がレセコンに届いていないので控えを消す。
  取消が成功したら消す。送信日時は送信内容を組み始めた時刻にする(組んでいる間の更新も「送信後」に数える)。
- 指紋は `ClaimFingerprint`。材料はカルテの記録から組んだ中立の剤(区分・コード・数量・回数・コメントなど)と病名
  (主病名の印を含む)だけで、送信のときに選ぶもの(保険・担当医)と診療開始時刻は入れない。剤・明細・病名の
  並び順は検索結果の順に左右されるので並べ替えてから計算する。「送れない項目」は入れない(コードが付いて送れる
  ようになれば送信内容が変わる)。マスタのレセ電算コードを直したときも指紋は変わるが、送る内容が変わるので
  「変更あり」でよい。
- 指紋は上流 FHIR に置かない。組み立て方とマスタから作る連携の内部の値で、カルテの外では意味が無く、
  組み立て方を変えれば過去の値はすべて比べられなくなるため。
- 控えとレセコンの中途データが同じ登録かは、アダプタが返す不透明な「登録キー」(`Result#registration_key` /
  `BillingStatus#registration_key`)で確かめる。日レセでは最初の登録(class=01)の応答の `Medical_Uid` を控え、
  状態照会の `tmedicalgetv2` の `Medical_Uid` と比べる。会計済みでも `tmedicalgetv2` を引いて登録キーを返す。
  実機で次を確かめた(2026-12-12)。
  - 登録の応答の `Medical_Uid` は `tmedicalgetv2` の値と毎回一致する。
  - 時刻は使えない。応答の `Information_Time` は `Medical_Time` より 1 秒早いことがあり、`Medical_Time` には日付も無い。
  - 40 剤を超えて class=04 で追記しても、`tmedicalgetv2` の行は最初の登録の `Medical_Uid` と `Medical_Time` のまま。
- 登録キーは照合にだけ使い、送り直し・取消の `Medical_Uid` は今までどおりそのつど `tmedicalgetv2` で引く。

判定(`billing_status` が sent / opened / settled のときだけ):

| 状態 | 条件 |
|---|---|
| 変更なし | 控えの登録キーがレセコンの登録キーと一致し、指紋も同じ |
| 送信後に変更あり | 登録キーは一致し、指紋が違う |
| 判定できない | 控えが無い、または登録キーが一致しない(控える前に送った、病名の送信が落ちた、別の経路で送られた、日レセ画面で展開・再保存されて `Medical_Uid` が消えた、など) |

控えの扱いは `docs/receipt-computer-integration.md` の「状態はレセコンとカルテ本体にしか置かない」と両立させる。
送ったかどうかは控えで判断せず、控えが消えても食い違っても「判定できない」になるだけで、誤った「変更なし」は出さない。

API と画面:

- **医事送信モーダル**: プレビュー(`billings/preview`)が今の指紋 `fingerprint` を、状態照会(`billings/status`)が
  送ったときの指紋 `sent_fingerprint`(登録キーが一致したときだけ)を返し、画面が比べて「送信後の変更」を
  なし / あり / 判定できません で出す。プレビューを組むついでに作るので追加の読み込みは無い。内容で比べるので、
  オーダーの削除・取消、数量の修正、病名の変更も拾う。プレビューを組んだときは控えの `content_changed` も書き直す
  (外来一覧が拾えない物理削除のあとも、モーダルを開けば一覧が正しい値に戻る)。
- **外来一覧**: `billings/changes?date=`(`BillingChanges`)が控えのある受診ごとに `changed` を返す。送信済みの
  行すべてで送信内容を組むと上流の検索が行数 × 種別に増えるので、2 段で絞る。送信内容の材料になる型
  (ServiceRequest・MedicationRequest・Procedure・MedicationAdministration・Task・Condition)を、控えのある患者を
  カンマで束ねて(50 人ずつ)、最終更新が最も早い控え(`checked_at` か送信日時)より後で 1 回ずつ引き、
  その患者の控えより後に更新があった患者だけ指紋を作り直して `checked_at` と `content_changed` を書く。
  行の「送信済」「会計済」の印を「変更あり」に置き換え(元の状態はツールチップに出す)、「医事」の絞り込みに
  「変更あり」、要約に件数を出す。物理削除は最終更新の検索に出ないので一覧では拾えず、モーダルで拾う。

会計済み(settled)のときに中途データの行が `tmedicalgetv2` に残るかは未確認(日レセ画面で会計を打つ必要がある)。
残らなければ settled は常に「判定できない」になる。

## 5. 未対応種別の送り方(Phase 2〜)

| 種別 | 区分 | 足りないもの | 送り方 |
|---|---|---|---|
| 注射 `injection` | 310 皮下筋注 / 320 静注 / 330 点滴 / 340 その他 / 350 中心静脈 | — | **対応済み(2026-09-23)**。実施記録(ハブ + MedicationAdministration)から薬剤行だけを送り、手技料は区分から日レセが算定する。区分は 手技 31 → 350、点滴(オーダーの usage-type)→ 330、手技 30 → 320、32/33/34 → 310、他の手技 → 340、手技が無ければ経路(IV 320 / IM・SC・ID 310 / 他 340)。1 施用(ハブ)が 1 剤で、同じ内容の施用は回数にまとめる。途中で中止・実施せずの記録は請求せず理由を出す |
| 輸血 `transfusion` | 510 | — | **対応済み(2026-09-23)**。製剤は `master_transfusion_products.medicine_code`(レセ電算の医薬品コード。seed は item_code と同じ 9 桁を写す)でバッグごとに 1 袋。手技は施設設定 `receipt_codes.transfusion`(保存血液輸血 1 回目 / 2 回目以降)で、1 単位 = 200mL 由来として 1 回目 ×1、2 回目以降 ×(単位数 − 1)。自己血は医薬品コードが無いので送れない項目として報告。交差適合試験の加算(K920 注 8)は 2026-12-13 に対応(バックログ B-17) |
| 細菌検査 `micro` | 600 | — | **対応済み(2026-12-13、バックログ B-16)**。`:order` 経路の resolver(`Resolvers::Micro`)。検査項目マスタの `billing_method`(smear / afb-smear / culture / anaerobic / fungal / susceptibility / afb-culture / none)で振り分け、検体グループ明細ごとに 1 剤。塗抹は 1 検体 1 回(afb-smear を優先)で項目の `receipt_code`、培養は 1 検体 1 回で検体種別の `culture_receipt_code`(材料別の D018)、嫌気性培養・真菌培養の加算は一般培養(culture)と一緒のときだけ、薬剤感受性は最終報告(final / amended / corrected / appended)の DiagnosticReport の結果のうち `derivedFrom` で指される分離菌の菌種の数で施設設定 `receipt_codes.micro` のコード。結果は送信の検索に `_revinclude=DiagnosticReport:based-on` と `_include:iterate=DiagnosticReport:result` で載せる。採取の記録(`Specimen.collection.collectedDateTime`)・部門 Task の受付(accepted 以降)・結果のいずれも無い検体は送らず、Task が cancelled のオーダーも送らない。血液(D018 血液のコード)の培養があれば採血料を足す |
| 病理 `pathology` | 640 | — | **対応済み(2026-09-23)**。施設設定 `receipt_codes.pathology`(検査区分 N000/N004/N003 → コード)。`:order` 経路で、数量 = 検体(明細)の数。判断料・診断料は日レセの自動算定 |
| リハビリ `rehab` | 800 | — | **対応済み(2026-09-23)**。施設設定 `receipt_codes.rehab`(疾患別区分 × 療法士 PT/OT/ST → コード。2024 年改定で担い手ごとにコードが分かれた)。回数 = 実施単位数(同じ日の同じコードは合算) |
| 放射線治療 `radiotherapy` | 840 | — | **対応済み(2026-09-23)**。`master_radiotherapy_techniques` の `receipt_code`(体外照射 1 回目)・`receipt_code_second`(同日 2 回目)・`management_receipt_code`(放射線治療管理料。コースの初回の照射だけ)。治療終了サマリーは送らない |
| 栄養指導 `nutrition-guidance` | 130 | — | **対応済み(2026-09-23)**。施設設定 `receipt_codes.nutrition_guidance`(初回 / 2 回目以降 / 集団 → コード) |
| 指導・管理料 `medical-management` | 130 / 140 | — | **対応済み(2026-10-29)**。登録と同時に書く実施記録のハブ(項目)と子(加算)のコードをそのまま送る。1 項目 1 剤で、区分は章から決まる(B 130・C 140)。`docs/medical-management-order-design.md` |
| 化学療法 `chemo-regimen` | 注射 + 加算 | — | **対応済み(2026-09-23)**。レジメン由来の注射(ヘッダの `requisition` が regimen-instance)の剤に、施設設定の外来化学療法加算(15 歳未満は別コード。患者の生年月日で判定)と無菌製剤処理料を 1 日 1 回足す |
| 麻酔(手術配下) | 540 | — | §2 の剤分割で自動(2026-09-23 に spec で固定)。麻酔時間の加算は実施入力で足す |
| 食事・看護・他科依頼・チーム依頼・紹介 | — | 出来高の項目が無い | 対象外(`OrderCatalog::IGNORED`。`skipped` にも出さない)。紹介の診療情報提供料は指導・管理料オーダーで入れる |

［決定］**施設で 1 値に決まるコードは `FacilitySettings.receipt_codes`**(項目表に足すだけで migration 不要)、
**製品・技法ごとのコードはマスタの列**。`FacilitySettings` を backend が読むのはこれが初めてになるので、
モデルのクラスコメント「backend は読まない」を直す。

段階:

- **Phase 2**(2026-09-23 済み)注射、輸血(`medicine_code` 列 + 管理画面 + CSV + 施設設定の手技)、麻酔(spec)、化学療法の加算。
- **Phase 3**(2026-09-23 済み)施設設定 `receipt_codes`(`FacilitySettings`。backend は
  `ReceiptComputer::ReceiptCodes` で読む)と病理・リハ・栄養指導・放射線治療の resolver
  (`receipt_computer/resolvers.rb`。実施記録の種別は `call(record, order) -> [lines, count]`、
  オーダーの種別は `call(header, details) -> BillingItem`(細菌検査は検体ごとの配列))、照射技法マスタの 3 列。
  採血料(血液の検体があれば `receipt_codes.lab.blood_draw` を最初の検体検査の剤末尾に 1 回。
  細菌検査の血液培養も 2026-12-13 から数え、検体検査が無ければ最初の細菌検査の剤に足す)と
  化学療法の加算もここで入れた。
- **Phase 4**(2026-09-23 済み)外用の日数(総量 × 1)、一般名処方(一般名コード → 薬価最安の
  銘柄 + `Medication_Generic_Flg=yes`)、院内 / 院外の区分(211/212 系)、40 剤超の class=04 追記、
  処方区分「持参」(患者の持参薬を使う処方)は送らない(2026-09-26。skipped にも積まない)、
  `Perform_Time`(外来 Encounter の `period.start`)。コメント(842・830 を含む)は実施入力で手入力させず、
  §2-1 のとおりカルテのデータから生成し、作れないものは医事側で入力する。外来迅速検体検査加算は
  「当日結果説明」を backend で判定できないので送らない(バックログ B-15)。
- **Phase 5** 放射線のフィルム(枚数-分画。実施入力に分画数を足す。特定器材のフィルムは
  `material_category` では区別できないので名称/コード帯で見分ける)。撮影部位コメントと
  コメントの自動生成は 2026-09-23 に §2-1 で対応。コメント関連テーブルの取込と設定画面での
  コメントコード候補も同日に対応済み。
- **Phase 6** 画面の仕上げ(skipped の種別畳み)と C 系(A-2 と B-12 は済み)。

## 6. 入院中の診療行為(2026-12-15)

入院・移動・退院・外泊・食事を送る設計は `docs/receipt-admission-design.md`。入院料は入退院登録(`hsptinfmodv2`)側の
自動算定に委ねる。ここは入院中の診療行為(`medicalmodv2` の `InOut=I`)。

［決定］外来と同じ部品で、**入院中の 1 日ぶん**を送る。集める単位は外来と同じ「患者 + 診療日」で、`BillingSender` の
`preview` / `status` / `call` / `cancel` に入院の `encounter_id` を渡すと入院の送信になる。

- **宛先は入院から決める**(`InpatientBillingVisit`)。画面からは診療科・担当医・保険を受け取らない。
  - 診療科: その日の居場所の診療科(`AdmissionTimelineBuilder` の経過。転科した日は移った先)。
  - 担当医: 主治医。医師コードに対応付いていなければ、レセコンの入院の担当医。
  - 保険: レセコンの入院の保険(入院の保険は医事会計システムで決める)。
- **送れないとき**は送らずに理由を出す: 診療日が入院期間の外、医事会計に入院が無い(先に入院情報を送る)、保険が仮のまま、
  担当医が決まらない、仮番号の患者。
- **組み立て**は外来と同じ `BillingClaimBuilder`(`inpatient: true`)。違いは、初診・再診料の自動算定を付けない
  (`Medical_Fee_Auto=No`)ことと、外来でしか算定しないもの(血液採取、外来化学療法加算)を足さないこと。無菌製剤処理料は足す。
  その日の診療行為はすべて入院の分として組む(入院した日の、入院前の外来の分も入る)。
- **状態**は none / sent / opened。入院の診療行為は受付を通らないので、会計済み(settled)は見ない。
- **送信後の変更**は外来と同じ控え(`receipt_billing_submissions`。診療科はその日の入院の診療科)と指紋で出す。
- **画面**: 入院患者一覧の「入院患者」「退院患者」の行のメニュー「会計送信」(`InpatientBillingSendModal` → `BillingSendModal`)。
  診療日を入院日から今日(退院していれば退院日)までの中で選び、その日の内容を確かめて送る。保険の欄は出さない。
  入院情報を揃える「医事送信」(`AdmissionSendModal`)とは別の項目。

［事実］実機(WebORCA オンプレ receipt 20261207-1、患者 00002)で確かめた日レセの挙動(2026-12-15):

| 確かめたこと | 結果 |
|---|---|
| `InOut=I` + `Admission_Date` の class=01 | `00`。`Admission_Date` は無くても通るが、その入院の入院日でないと `24 入院日付が入院日ではありません` |
| 同じ日・同じ保険の 2 度目の class=01 | **弾かれずに重なる**(外来は `80`)。`Medical_Uid` の違う中途終了データが 2 件になる |
| class=03(置換) | `Medical_Uid` で指した 1 件だけを置き換え、新しい `Medical_Uid` を返す。重なった分は残る |
| `tmedicalgetv2` | 入院の分は `InOut=1` を付けたときだけ返る(外来の照会には出ない)。1 患者・1 診療科につき 1 件で、消すと次が現れるのは外来と同じ |
| class=02(削除) | `InOut=I` + `Medical_Uid` + 診療科で消える |
| 入院期間の外の診療日 | 登録されたうえで `W05 入院中ではありません。入院で展開できません`(失敗として扱う) |

［決定］この挙動から、入院も外来と同じ **「`tmedicalgetv2` で引いて消し切ってから class=01」** にする(`MedicalApi`)。
置換(class=03)は重なった分を残すので使わない。40 剤を超える分は、外来追加(class=04。入院には使えない)ではなく
class=01 を重ねる(消し切るので送り直しても残らない)。

### 6-1. 入院会計送信の一覧(2026-12-16)

入院患者一覧は「いまの患者」の一覧で日付の軸が無く、送り忘れがどの日かを見せられない。送信の単位(患者 + 診療日)を
行にした別のページを置き、未送信の日をまとめて送る。

［決定］ページ「入院会計送信」(`/inpatients/billing`、メニューは「データ」)。`GET billings/inpatient_days?from=&to=`
(`InpatientBillingDays`)が、期間(62 日まで)に在院していた入院の **送る内容のある日** と **送ったことのある日** を返す。

- **送る内容のある日**は、送信内容を組まずに決める(日数 × 患者数の組み立ては上流のレート制限に当たる)。患者をまとめて
  期間で 2 回引く。
  - 実施記録: 会計の対象の種別の、完了したハブ(`Procedure`)の実施日。
  - オーダー: 処方(持参を除く)と実施入力を持たない種別(検体検査・細菌検査・病理)は実施日 `occurrence`。実施入力を持つ
    種別は、部門が実施済にした(`Task` が completed の)オーダーの実施日。続く種別(リハビリなど)はオーダーの日では数えない。
  - 組んでみると送れる項目が無い日(レセプト電算コードが無い項目だけの日など)も「未送信」に並ぶ。送ると理由が返る。
- **状態は控えで決める**(`receipt_billing_submissions` の `inpatient` が true の行)。控えが無ければ未送信、あれば送信済、
  指紋が今の内容と違えば変更あり(`BillingChanges#refresh`。外来一覧と同じく、最終更新が控えより後の患者だけ作り直す)。
  外来は送ったかどうかをレセコンに訊くが、入院の中途終了データは医事課が入院会計に取り込むと一覧から消え、
  「送っていない」と区別が付かないので、ここでは訊かない。送信取消をすると控えも消えて未送信に戻る。
  - 控えの `inpatient` は、指紋を作り直すときに外来と入院のどちらで組むかも決める(組み立てが違う)。
- **送れない理由**は、レセコンの入院を期間で 1 回引いて(`admissions_between`)分かるものだけを行に付ける: 患者が医事会計に
  居ない(仮番号)、入院が無い、保険が仮のまま、その日の診療科に診療科コードが無い。担当医の対応付けは入院ごとの照会が
  要るので、送ったときの結果で返る。
- **一括送信**は、選んだ行を画面から 1 行ずつ順に `POST billings`(`encounter_id` 付き)で送り、結果を行に出す
  (医事会計の API は同期・逐次なので並べない。途中で中止できる)。送れない理由のある行と送信済の行は選べない。
  内容を確かめたい行は「内容」から 1 日ぶんのモーダル(`BillingSendModal`)を開く。
- 期間の初期値は、前日の月の 1 日から前日まで(当日は実施が増えるので含めない。終了日は今日まで選べる)。

## 7. 検証

```
docker compose exec backend env RAILS_ENV=test ADMIN_TOKEN= bundle exec rspec spec/services/integrations
docker compose exec frontend npx tsc -b
docker compose exec backend bin/rails runner \
  'pp Integrations::ReceiptComputer::BillingSender.new.preview(patient_fhir_id: "<id>", perform_date: "2026-09-17")'
```

2026-09-22 に実機(WebORCA オンプレ receipt 20260825-1、患者 00002)で確かめたもの:

- テスト太郎 2026-09-17(CT 撮影 + コンピューター断層診断 + 電子画像管理加算、E 章 → 700)を
  class=01 で登録 → `Api_Result=00`、警告なし(M01/M05 が無い = 3 コードとも区分 700 で受理)。
- 同 2026-08-13(造影剤注入手技 + 造影剤(薬剤)+ エクステンションチューブ(材料)+ フリーコメント)も
  警告なしで登録して取消。
- 同 2026-08-20(内服 3 剤)は登録されたが薬剤 1 つが `M01`(点数マスタに登録がありません)。検証環境の
  点数マスタが古いだけで、警告として画面に出る(A-4 の扱いは据え置き)。
- 取消は class=02 で `Medical_Uid` が消えることを `tmedicalgetv2` で確認。

点数計算の正確性は検証対象外(無償ソース利用の前提)。
