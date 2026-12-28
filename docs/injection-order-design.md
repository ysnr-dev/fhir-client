# 注射オーダーの設計

医師が患者に出す注射(点滴・静注・皮下注など)のオーダー。FHIR 上の持ち方の全体は
`features/medication.md`「注射オーダー機能」に書いてあるので、ここでは **連日オーダー(期間展開)** を
中心に、設計判断とその理由を残す。

## 1. リソースの単位 = 1 施行日 1 オーダー

| | 処方 | 注射 |
|---|---|---|
| 伝票の単位 | 1 処方 = SR 1 本 + 薬剤の MR | **1 日分 = SR 1 本 + 薬剤の MR** |
| 期間 | 内服は「日数」を薬剤行に持ち、SR は 1 本 | **日数ぶんの SR に展開**して登録 |
| 束ね | (無し) | `requisition`(同じ uuid) |

注射は 1 施行ごとに実施入力(看護)・払出(薬剤部)・算定が起こる。「◯日間」の
指示をどう持つかは 2 案あった。

### 1.1 検討した 2 案

**A. オリジナルオーダー方式**: 期間付きのオーダーを 1 本置き、実施入力のたびに次の
1 施行分を展開する。

**B. 一括展開方式**: 登録時に期間ぶんのオーダーを 1 日 1 本生成する。修正・削除は
1 本ずつになるのが弱点。

### 1.2 B(一括展開)を採った理由

1. **翌日以降の予定が最初から存在する**。薬剤部の払出(通常は前日)、看護のワーク
   シート、経過表の予定欄はどれも「明日以降に何があるか」を見る。A は実施するまで
   次の 1 本が生まれないので、これらが成り立たない(実施していないから展開されない、
   展開されていないから払い出せない、の循環になる)。
2. **1 施行 = 1 SR** なら、この後に足す Task(進捗・中止)・MedicationDispense(払出)・
   MedicationAdministration(実施)を処方と同じ 1 対 1 の構造で付けられ、`rxTaskHelpers` /
   `rxDispenseHelpers` を流用できる。A は「何日目の施行か」を全リソースに別途持たせる
   ことになる。
3. 上流の検索は `occurrence` / `authoredon` が **日時 1 点**にしか効かない(Period は
   索引されない)。「その日の注射」を部門が引く用途には、日ごとに SR がある方が素直。
4. 国内の電子カルテ・注射システムの慣行も「注射は日単位、期間指定は展開」で、
   帳票(注射箋)やレセ(注射は日ごとに算定)がその前提で組まれている。

B の弱点(修正・削除が 1 本ずつ)は、展開した SR を `requisition` で束ね、編集・削除に
**「この日のみ / この日以降すべて」の範囲選択**を付けて吸収した(§3)。

## 2. FHIR の構造(連日に関わる部分)

```
ServiceRequest(1 日分)
  authoredOn         = オーダー登録日時(全日で同じ値。全種別共通の意味、`features/orders-common.md`「オーダーの日付」)
  occurrenceDateTime = その日の注射日(日付のみ)
  requisition  = injection-series|<uuid>       ← 同時に展開した全日で同じ値
  extension[injection-series-start]    = valueDate 開始日
  extension[injection-series-schedule] = valueTiming 実施パターン(毎日のときは付けない)
  (category・orderDetail・MedicationRequest の持ち方は `features/medication.md` のとおり)
```

- `http://fhir-client.local/Identifier/injection-series`(requisition の system)
- `http://fhir-client.local/StructureDefinition/injection-series-start`(valueDate)
- `http://fhir-client.local/StructureDefinition/injection-series-schedule`(valueTiming)

**単日で登録したものも 1 日ぶんの束ねを持つ**(requisition と開始日を必ず付ける)。
後から「この日以降」の操作をするときに、束ねの有無で分岐しなくて済む。

**「何日目」は開始日との差から計算する**(`injectionSeriesDay`)。総日数は保存しない。
後続日を削除・変更すると総日数は変わるため、焼き付けると必ず古くなる。総日数が要る
画面(編集・削除の範囲選択)は後続日を検索して数える。

**開始日を拡張に持つ理由**: requisition だけでも束ねは分かるが、「連日 3 日目」を出すのに
毎回束ね全体を引くのは重い。開始日は展開後に変わらない(先頭日を消しても、残りの
オーダーの「開始日から N 日目」という意味は保たれる)ので焼き付けてよい。

### 2.1 実施パターン(毎日 / N 日ごと / 曜日指定)

期間は **注射日(開始日)〜終了日**で指定し、その中のどの日にオーダーを立てるかを
実施パターンで間引く(`injectionDates`)。

| パターン | 展開する日 | Timing.repeat |
|---|---|---|
| 毎日 | 期間の全日 | (拡張を付けない) |
| N 日ごと | 開始日を 1 回目として N 日おき(2 なら隔日) | `period: N, periodUnit: d` |
| 曜日指定 | 期間内でその曜日に当たる日 | `period: 1, periodUnit: wk, dayOfWeek: [...]` |

いずれも `repeat.boundsPeriod` に開始日と(実際に展開した)終了日を入れる。

- **毎日だけ拡張を付けない**。「拡張が無い = 毎日」と読めるので、この機能より前に
  登録されたオーダーもそのまま毎日として扱える(`scheduleFromTiming`)。
- **曜日指定では開始日にオーダーが立たないことがある**(開始日が対象曜日でないとき)。
  最初のオーダーは最初に曜日が当たる日になる。開始日は「期間の起点」であって
  「1 回目の施行日」ではない。期間内に対象の曜日が 1 日も無ければ登録させない。
- `dayOfWeek` は FHIR の `days-of-week`(mon〜sun)をそのまま使う。看護指示の頻度
  (`nursingScheduleHelpers.ts`)と同じコード。

### 2.2 施用の開始・終了時刻

RP ごとに「その日の何時に始めて何時に終えるか」を複数組もてる。

| | 置き場所 | 備考 |
|---|---|---|
| 開始 | `dosageInstruction[0].timing.event`(dateTime の配列) | 日付は注射日。従来どおり |
| 終了 | `dosageInstruction[0].extension` の `injection-scheduled-period` | `start` と `end` の複合拡張 |

**終了をローカル拡張にした理由**: FHIR に置き場所が無い。`timing.event` は時点の配列で
終了を持てず、`repeat.duration` は施用ごとに違う長さを表せない(朝は 2 時間・夜は 6 時間が
書けない)。開始は `timing.event` に残したまま、**開始の値を鍵にして**終了を引き当てる
(配列の位置で対応させると、終了の無い施用が混ざったときにずれる)。終了を入れていない
施用には拡張を付けないので、この機能より前のオーダーもそのまま読める。

**終了が開始以下なら翌日**。夜からの持続点滴が日をまたぐのは普通なので、前後関係の
エラーにはしない。24 時間ちょうどは開始と同じ時刻になる。

**終了時刻の初期値は自動で入れる**(`infusionDurationHours` / `infusionEndTime`)。
投与時間を選んでいればその時間、選んでいなければ総投与量 ÷ 投与速度で 1 回ぶんの時間を
出し、開始時刻に足す。投与時間・投与速度・投与量を変えると追従するが、**手で直した
終了時刻は上書きしない**(変更前の条件での計算値と一致する行だけを差し替える)。
ワンショットに終了は無いので入力欄を伏せ、値も落とす。

### 2.3 展開の上限

一度に展開できるのは **14 件**(`MAX_INJECTION_ORDERS`)、期間は **90 日**まで
(`MAX_INJECTION_SPAN_DAYS`)。曜日指定は間引かれるぶん長い期間を張れるので、
日数ではなく**件数**を上限にしている。上限を超える指定は**黙って打ち切らず**、
「N 件を超えます。期間を短くしてください」と入力を止める(意図より少ない日数で
登録されてしまうのを防ぐ)。

登録フォームには展開結果のプレビュー(「隔日: 2026-09-07 まで 4 件のオーダーを
登録します(8/30、9/1、9/3…)」)を出し、登録前に日付が見えるようにする。

### 2.4 保存は 1 transaction

全日を 1 つの transaction Bundle で POST する(`buildInjectionBundle`)。途中の日で
失敗したときに「3 日目まで登録済み」のような半端な状態を作らないため。

### 2.5 同じ注射の二重登録

登録する日に同じ注射が既にあれば、登録の前に確認を求める(`fhir/injectionDuplicateHelpers.ts`、警告の種別
`injection-duplicate`)。新規・複写(DO)・編集・オーダーセットの適用(どれも `InjectionForm`)と継続(`InjectionContinueModal`)で見る。

- 注射は同じ日に同じ成分(生理食塩液・電解質など)が別の RP へ正当に並ぶので、成分ではなく **RP の薬剤の組**(医薬品コードの集合)で比べる。
  量・用法・投与速度の違いは問わない。
- 施用の開始時刻が 1 つでも重なる、またはどちらかに時刻が無ければ「確認を要する」。時刻が分かれていれば(朝と夕を別のオーダーで
  出したなど)表示のみ。
- 相手は患者の全オーダー(化学療法の日オーダーを含む)。実施済は数え、中止した日は数えない。外すのは編集中のオーダー自身だけで、
  同じ束ねの別のオーダーは外さない(継続を 2 回押したときに拾うため)。
- 既存の注射は薬剤チェックの「投与中の注射」と同じ読み込み(`useActiveInjections` の `dayRps`)を使う。
- フォームを通らない登録(クリニカルパスの適用、レジメンの適用)では見ない。フォームの中の RP どうしも比べない。

## 3. 編集・削除の範囲選択

後続日(同じ requisition で注射日 occurrence がその日より後)は
`useInjectionSeriesLater`(`api/queries.ts`)で引く。上流に `requisition` 検索が無いので、
`ServiceRequest?patient=&category=order-type|injection&authoredon=gt<日付>&_revinclude=MedicationRequest:based-on`
で引いてクライアントで requisition を突き合わせる(展開は 14 日までなので `_count=100`
で足りる)。

| 操作 | 後続日が無い | 後続日がある |
|---|---|---|
| 編集(`InjectionEditPanel`) | その日を更新 | 「この日のみ / この日以降すべて」を選ぶ |
| 削除(`InjectionDeleteModal`) | 削除確認 | 「この日のみ / この日以降 N 日分」を選ぶ |

「この日以降すべて」の編集は、編集中の日の内容を後続日に**注射日以外そのまま書き込む**
(`buildInjectionSeriesUpdateBundle`)。後続日の MedicationRequest は差し替え(編集中の日の
薬剤行 id は後続日には無いので新規作成し、元の行は DELETE)。一括更新も 1 transaction。

書き換えるどの日のヘッダにも、編集を開いた時点の版で楽観ロックをかける(後続日も `useEditSnapshot` で固定する)。
ほかの人が 1 日でも先に変えていれば全体が 412 で止まり、一部の日だけ書き換わることは無い。

**実施記録のある日は編集できない**(`実施せず` の記録も含む。削除と同じ条件)。編集は薬剤の
MedicationRequest を差し替えるので、実施記録の指す先が無くなる。カルテのカードと注射カレンダーの「変更」を
押せなくし、編集画面も開かせない。「この日以降すべて」では後続日のうち実施記録のある日を除く。実施登録は
オーダーの版を進めないので、保存の直前にも実施記録を引き直して確かめる(`useUpdateInjection`)。
一部の回だけ実施した日の残りを変えるときは、その日を中止して新しく登録する。

**過去日には遡らない**。今日以降を直す用途がほとんどで、実施済みの日を書き換える
のは実施記録との食い違いを生むため。前の日も直したいときは、その日を開いて「以降」を
選べば届く。

編集フォームでは期間・実施パターンを出さない(`mode="edit"`)。編集は常に 1 日分の
内容を直す操作で、期間を延ばす・パターンを変えるのは DO(流用)で新しく展開する
(既存の束ねの一部だけパターンを変えると、束ねに焼き付けた Timing と実際の日付が
食い違うため)。1 日分の更新では束ねの情報(requisition・開始日・パターン・期間)を
保存済みのものからそのまま書き戻す。

## 4. 画面

- 登録フォーム: 「注射日」の隣に「終了日」「実施パターン」(毎日 / N日ごと / 曜日指定)。
  N日ごとは間隔、曜日指定はチェックボックスが続けて出る。下に展開結果のプレビュー。
  注射日を動かすと、1 日だけの注射は終了日も一緒に動く。複数日の注射は終了日を残し、注射日が終了日を越えるときだけそろえる
  (`moveInjectionStart`)。セット・パスの適用日で動かすときは日数を保つ(`shiftInjectionPeriod`)。
- カルテのカード: メタ行に「連日 2日目(8/30〜)」。間引きのあるパターンでは回数が
  開始日からの日数と一致しないので「隔日(8/30〜)」「毎週 月・水(8/30〜)」と
  パターンだけを出す。毎日の 1 日目は単日の注射と見分けが付かないので出さない。
- 詳細モーダル: 注射日の横に同じラベル、「実施パターン」に期間付きで出す。
- DO(流用): 束ねは引き継がず(新しい requisition を採番)、単日・毎日で始める。

## 5. 進捗(Task)と中止

他部門と同じく、進捗を `Task` に持つ(`ServiceRequest` を動かすのは中止だけ。下記)。

```
ServiceRequest(1 日分) ← focus ── Task(進捗)
  Task.code   = task-code|injection
  Task.status = requested / accepted / in-progress / completed / cancelled
```

| Task.status | 表示 | 意味 | 進める導線 |
|---|---|---|---|
| requested | 依頼済 | まだ誰も触っていない | (Task を作らない状態) |
| accepted | 受付済 | 薬剤部が受け取った | 注射一覧(§5.3) |
| in-progress | 払出済 | 混注・払出が済んだ | 注射一覧の払出登録(§5.3) |
| completed | 実施済 | その日の枠をすべて施用した | 実施入力(§6) |
| cancelled | 中止 | 行わないことにした | カルテのカード → ケバブ「中止」 |

- **Task はオーダー登録時には作らない**。最初のステータス変更(いまは中止)で作り、
  それまでは「Task が無い = 依頼済」として扱う(この機能より前の注射もそのまま並ぶ)。
  実装は共通の `createTaskHelpers`(`fhir/taskHelpers.ts`)。
- **払出済を `completed` ではなく `in-progress` にする**のは、実施済(施用)を後から
  足すため。`preserveEnd: true` で、実施済へ進めても `executionPeriod.end`
  (薬剤部の手が離れた時刻)は動かさない(処方の調剤と同じ)。
- **受付・払出・実施では `ServiceRequest.status` を動かさない**(検体検査・放射線検査・処方と同じ)。
  部門一覧が進捗で絞るときは上流の `_has:Task:focus:status` を使う。他科依頼だけが
  SR の status も動かすのは、日付軸を持たず status でしか絞れないため
  (docs/consult-order-design.md §4)。注射は日付軸があるので要らない。
- **中止だけは `ServiceRequest` を `revoked`、`MedicationRequest` を `cancelled` にする**(処方と同じ
  `rxOrderCancelEntries`)。SS-MIX2 とレセコン送信がオーダーの status で中止を判定するため。読み手が
  Task で中止を見るのは変わらない(Task だけが `cancelled` の過去のオーダーがある)。

### 5.1 中止は「この日のみ / この日以降すべて」

注射の中止は「明日からやめる」という形で起きるので、削除と同じ範囲選択にする
(`InjectionCancelModal`)。後続日は `useInjectionSeriesLater` が Task ごと返し、
選んだ日ぶんの Task とオーダーの status を **1 つの transaction** で書く(途中の日だけ中止済み、という
半端な状態を作らない)。後続日のうち実施済の日は対象から除き、中止取消は中止した日だけを戻す。

- **実施済の注射は中止できない**(`canCancelInjection`)。中止は「これから行わない」
  という指示で、済んだ事実は消せない。訂正は実施記録側の取り消しで行う(§6.4)。
- 中止を取り消すと **依頼済に戻る**(`canRestoreInjection`)。受付済・払出済には戻さない
  — 中止の連絡を受けた薬剤部がどこまで戻したかはこちらから決められないため。
- カルテからの中止をカードのケバブに置いたのは、注射ワークリスト(部門画面)がまだ
  無いため。部門画面ができたら、受付・払出・実施はそちらに置く。

### 5.1.1 退院での中止

退院モーダル(`DischargeModal`)の「退院後の注射オーダーを中止する」(初めはチェック入り)で、退院の後に残る
入院の注射を中止にする。注射は 1 日 1 オーダーなので、リハビリのように終了日を入れるのではなく、日ごとに
カードの「中止」と同じ書き込みをする。退院の `Encounter` と同じ transaction。

- 対象は退院日より後の日と、退院日のうち開始時刻がすべて退院時刻より後の日。退院日で開始時刻の無い注射は、
  退院までに施用したか分からないので止めない。
- 外来の注射、実施記録のある日、実施済・中止の日は止めない。
- 化学療法の投与日は外来で続けることが多いので別のチェックに分け、初めは外しておく。止めるときはレジメンの
  日の中止と同じ書き込み(`useRegimenDayStopEntries`。化学療法室の予約も取り消す)。
- 退院取消では戻さない。続けるものはカードの「中止取消」で戻す。

### 5.2 表示

- カード: メタ行の先頭に進捗(`karte-card__status`)。中止だけ色を変える既存のスタイルに乗る。
- 詳細モーダル: 「進捗」の行。

## 5.3 注射一覧(部門ワークリスト)と払出

`/injection-worklist`(`pages/InjectionWorklistPage.tsx`)。作りは処方一覧(`RxWorklistPage`)と
同じで、注射日(`authoredon`)で 1 日ぶんを読み、入外区分・注射区分・病棟・診療科・進捗は
画面側で絞る。注射は 1 日 1 オーダーに展開済みなので、その日の施用ぶんがそのまま並ぶ。
連日オーダーは「連日 N日目」を添える(明日も同じものが出る、という段取りの手がかり)。

| 進捗 | 一覧の操作 |
|---|---|
| 依頼済 | 「注射箋発行」→ PDF を開くと同時に受付済(発行が受付を兼ねる。処方箋と同じ) |
| 受付済 | 「払出登録」→ 払出済(`InjectionDispenseModal`) |
| 照会中 | (疑義照会の回答待ち・処方変更待ち。「払出登録」は出さない) |
| 払出済 | (カルテの実施入力で実施済へ) |
| 依頼済・受付済・照会中 | 「疑義照会」→ 照会の送信・取下げ(`features/medication.md`「疑義照会」) |
| ケバブ | 注射箋再発行 / 注射ラベル発行 / 受付取消 / 払出取消 / 中止 / 中止を取消 |

### 払出(MedicationDispense)

`fhir/injectionDispenseHelpers.ts`。処方の調剤(`rxDispenseHelpers`)と同じ考え方:
薬剤(`MedicationRequest`)1 件につき `MedicationDispense` 1 件、`authorizingPrescription` で
紐付け、銘柄を変えたら `substitution.wasSubstituted`、疑義照会は処方と共通の通知(`rx-inquiry`。`features/medication.md`「疑義照会」)、
払出済の Task と 1 transaction。

処方と違うのは**数量の意味**。注射は 1 日 1 オーダーで RP の開始時刻の数だけ施用があるので、
払出数量の既定は投与量と、その日の施用回数(開始時刻が無ければ 1 回)から出す。瓶・管・袋のように
開けたら使い切る単位は、**施用 1 回ごとに切り上げてから**回数を掛ける(100 mg の瓶で 148.75 mg なら 2 瓶。
残液を次の施用に回さない)。mL などの単位は「投与量 × 施用回数」のまま。インスリンのペン・カートリッジは何日も
使い回し、その日に新しく出すかどうかを投与量から決められないので既定は空にする。0 も入力でき、0 の薬剤は
`MedicationDispense` を作らない。用法(経路・手技・速度)は医師の指示なので払出では変えない(出すだけ)。混注の準備(ミキシング)そのものは
記録しない — 払い出した薬剤と数量が記録の対象で、誰がいつ混ぜたかは実施記録側の関心事。

替えた銘柄は、オーダーの画面と同じ条件(アレルギー・相互作用・用量・病名禁忌など)で照合し、確認を要する警告には
理由を求める(`hooks/useInjectionMedicineSession.ts`)。オーダーのままの薬剤は登録のときに判断が済んでいるので
警告しないが、照合の相手には含める。理由は警告の台帳に残し、来歴(Provenance)には書かない(輸血の出庫と同じ)。

**払出コメント**は薬剤部から病棟への申し送り(溶解方法・遮光など)で、払出登録で RP ごとに書く。進捗の Task の `output`
(`type` = `injection-task-output|dispense-comment`、RP 番号は拡張 `injection-dispense-comment-rp`)に持つ
(`injectionDispenseComments` / `withInjectionDispenseComments`)。`MedicationDispense.note` に持たないのは、払出 0 の RP
(使い回すインスリン)には `MedicationDispense` が無く、払出をやり直すと前の `MedicationDispense` も残るため。進捗を読む画面は
追加の読み込みなしに出せる。カルテのカードと詳細・注射一覧の「表示」・実施入力・注射カレンダーのモーダルに出し、
看護ワークシートでは印の吹き出しに出す。払出取消(受付済に戻す)で消え、実施・実施の取消・中止では残る。

払出取消は進捗を受付済に戻し、払出コメントを消す。`MedicationDispense` は残す(処方の調剤取消と同じ。
払出結果の訂正・削除は別タスク)。

## 5.4 帳票(注射箋・注射ラベル)

処方箋(docs/prescription-report-design.md)と同じ基盤(ThinReports、同梱 `.tlf`、
`/reports/*` を Cookie セッションで GET)。プレースホルダーは docs/report-mappings/injection-01.md。

```
InjectionWorklistPage「注射箋発行」<a target="_blank">
  → GET /reports/injections/:order_id/pdf        → InjectionReport#generate_order
  → GET /reports/injection_labels/:order_id/pdf  → InjectionReport#generate_labels
      batch: ServiceRequest?_id&_include=ServiceRequest:subject&_revinclude=MedicationRequest:based-on / 自院 Organization
```

- **注射箋と注射指示票は 1 様式**(`injection_order.tlf`、A5、1 オーダー = 1 日分 = 1 枚)。
  どちらも「その日のこの患者の注射」の一覧で中身が同じ。薬剤部は払出の指示書として、
  病棟は下段の実施記録欄(時刻・実施者を手書き)を使って指示票として読む。様式を分けると
  同じ内容を 2 回刷ることになる。
- **注射ラベルは RP ごと 1 枚**(`injection_label.tlf`、80×60mm。点滴パックに貼るので検体ラベルより大きい)。
  混注したボトル・シリンジに貼る単位が RP だから。ベッドサイドの本人確認に使うので
  漢字氏名も出し、バーコードは患者番号と RP(ラベル番号の採番・台帳は持たない)。緊急の
  注射区分は「至急」を出す。薬剤欄(4 行)に入りきらない RP は続きのラベルに分け、各ラベルの最後の行に
  「1/2枚 全5剤」を出す。長い薬剤名は折り返すので、分け方は剤数ではなく折り返した後の行数で決める。
  バーコードはどのラベルも同じなので、どれを読んでも照合できる。
- **RP バーコード**は `INJ-{オーダー id のハイフンを除いた先頭 12 桁(大文字)}-{RP 番号}-{オーダーの版(meta.versionId)}`
  (例 `INJ-3F2A9C01B7D4-2-5`、Code128B)。版は、変更・中止の前に刷ったラベルを見分けるため(§6.5)。3点認証(§6.5)で読み、開いているオーダーと RP を照合する。
  id(UUID)を丸ごと入れると 42 文字でラベルの幅では読める太さにならないので縮める(照合は開いているオーダー 1 件との
  一致だけなので衝突は問題にならない)。キーボードウェッジは US 配列のキーを送り、JIS 配列の端末では
  記号が化けるので、英大文字・数字・ハイフンだけで組む。組むのは backend `Reports::InjectionMeta.rp_barcode` だけで、
  frontend は読んだ値を `parseScannedCode`(`fhir/injectionVerificationHelpers.ts`)で解き、オーダー id の縮め方
  (`injectionOrderKey`)を backend と同じにする。
  直下に同じ文字列を刷る(読めないときの目視・手入力用)。
- **発行が受付を兼ねる**(処方箋と同じ)。PDF エンドポイントは Task に触らず、受付の遷移は
  frontend のリンクが行う。再発行はケバブ。ラベルは進捗を動かさず、どの進捗でも刷れる
  (混注の準備で払出の前に使う)。
- 連日オーダーは**その日の分だけ**を刷る(1 日 1 SR なので自然にそうなる)。用紙に
  「※連日オーダーはこの日の分のみ」と入れ、「連日 3日目(8/30〜)」を添える。
- **一括発行**: 注射一覧の「注射箋一括発行」(`InjectionBatchIssueModal`)で、表示中の注射日の注射箋と注射ラベルを病棟・注射区分で
  まとめて刷る。`POST /reports/injections/pdf` と `POST /reports/injection_labels/pdf`(`order_ids` の順に 1 つの PDF)で先に PDF を作り、
  依頼済だったオーダーを 1 つの transaction で受付済へ進める(処方箋の一括発行と同じ順。`WardBatchIssueModal` を共用)。
  1 件でも刷れないオーダーがあれば全体を止める(一部だけ刷ると、受付済にしたオーダーと紙が食い違う)。
  用紙が違うので PDF は 2 つのまま、1 件の発行と同じ並べる画面(`/injection-print/batch`)に blob: の URL で渡す。
  URL は 1 分で消えるので、その画面の再読み込みでは出ない(注射一覧から再発行する)。
- 内容が枠を超えたら同じレイアウトで続紙(処方箋と同じ `lines_per_page` 方式)。

## 6. 実施記録(施用)

輸血(docs/transfusion-order-design.md)と同じ形。実施 1 回を `Procedure` のハブにし、
薬剤ごとの `MedicationAdministration` をぶら下げる(`fhir/injectionPerformHelpers.ts`)。

```
ServiceRequest(1 日分)
 └ basedOn ← Procedure (実施 1 回。施用のたびに 1 件)
      │  category        = order-type|injection(処置・手術・輸血の Procedure と振り分け)
      │  performedPeriod = 施用の開始/終了(ワンショットは開始だけ)
      │  performer       = 実施者(ログイン中の医療従事者。function = performer)とダブルチェックの確認者(function = verifier。§6.7)
      │  status          = completed(実施) / in-progress(投与中) / stopped(途中で中止) / not-done(実施せず)
      │  statusReason    = 中止・未実施の理由(text)
      │  extension       = injection-verification(3点認証の照合結果。§6.5)
      │                    injection-infusion-event(速度変更・中断・再開。§6.8)
      └ partOf ← MedicationAdministration (薬剤 1 件ごと。実施せず のときは作らない)
           request = その薬剤の MedicationRequest
           status  = completed / in-progress / stopped
           dosage  = 実施量(投与中はつないだ量)・開始の速度 + オーダーから写した経路・部位・手技
```

### 6.1 なぜ MedicationAdministration だけで持たないか

FHIR としては `request → MedicationRequest` を持つ `MedicationAdministration` だけで
足りる。それでも `Procedure` をハブに置くのは、このコードベースの実施記録がすべて
「Procedure(basedOn オーダー) + partOf の子」で揃っていて、カルテの読み出し
(`_revinclude=Procedure:based-on` → `_revinclude:iterate=MedicationAdministration:part-of`)
も実施取消もその形に乗っているため。注射だけ別の形にすると読み出しの経路が増える。
`request` は FHIR としての意味を保つために併記する(将来 MedicationAdministration を
薬剤単位で引く用途に使える)。

### 6.2 1 日に複数回の施用

RP の開始時刻が「10:00、20:30」のように複数あるので、ハブはオーダー 1 件に複数付く。
実施入力はそのたびに開き、カードには施用時刻の順に並ぶ。

その日の予定は **枠 = RP × 開始時刻**(開始時刻の無い RP は 1 枠)で数える(`fhir/injectionSlotHelpers.ts`)。
RP ごとに時刻が違うオーダー(毎食前の超速効型と眠前の持効型など)では、回数だけを数えると別の RP の
打ち残しが見えないため。ハブは、どの枠の施用かを拡張 `injection-perform-slot` で RP ごとに 1 つ持つ。

| 子拡張 | 値 | 意味 |
|---|---|---|
| `rp` | valueString | RP 番号 |
| `time` | valueTime(`HH:mm:00`) | 予定の開始時刻。開始時刻の無い RP では付けない |
| `unscheduled` | valueBoolean(true) | 予定外の施用。枠を埋めない |

**Task を実施済にするのは、「実施」または「途中で中止」の記録がすべての枠を埋めたとき**
(`buildInjectionPerformBundle`)。「実施せず」は枠を埋めない(その日の施用が済んだわけではない)。
「投与中」は枠を取る(同じ予定をもう一度施用にできない)が、終わるまでは Task を実施済にしない(§6.8)。
実施記録と Task は 1 transaction で書き、記録だけあって進捗が止まる状態を作らない。

拡張を持たない記録は、投与した薬剤の RP の、空いている早い枠から当てる(RP が分からなければすべての RP)。
Task が実施済でも枠が空いていれば、カレンダー・ワークシート・血糖インスリン一覧は未実施として出す。

### 6.3 入力

- **予定**: RP ごとに、どの枠の施用か(各開始時刻 / 予定外 / 施用しない)を選ぶ。済んだ枠は選べない。
  ワークシートと血糖インスリン一覧から開いたときは押した行の時刻、それ以外は開始時刻にいちばん近い
  空き枠を初期値にし、その時刻に枠のある RP だけを施用にする。選び直すまでは開始時刻の変更に合わせて動く。
  空き枠が無ければ予定外にする。
- **日時の確認**: 開始・終了時刻が注射日と違う日のとき、または未来のときは、登録の前に確認を出す
  (`performTimeWarnings`)。日をまたぐ施用や記録の後追いがあるので、止めはしない。
- **登録の直前の確認**: オーダーと実施記録を読み直し、入力を開いたあとに中止・変更・削除・ほかの実施登録が
  あれば登録しない(`injectionPerformConflict`)。実施記録は新しいリソースなので、楽観ロックでは止まらない。
  受付・払出が進んだだけなら、読み直した Task で登録する。
- 開始時刻の既定は「今」。オーダーの予定時刻にしないのは、実施入力は施用した直後に
  その場で入れる想定で、予定を既定にすると予定どおりでなかったときに直し忘れて予定が
  実績になるため。
- 薬剤の行はオーダーの薬剤を初期値にする。実施量は直せる、混注のうち一部を入れなかった
  なら「施用」を外す(オーダーの行は消せない — 施用しなかった記録として残す)。
- **オーダーに無い薬剤も RP ごとに追加できる**。注射は依頼時と実施時で内容が変わることが
  多い(側管からの追加、溶解液の変更、医師の口頭指示)ため、実施記録は「実際に入れたもの」を
  そのまま書けなければならない。追加した薬剤の `MedicationAdministration` は `request` を
  持たない(元になった `MedicationRequest` が無い)ので、カードでは「(追加)」と印を付け、
  **依頼と実施の差**が後から読めるようにする。追加した行は取り消せる(足したまま入力
  しなかった行を残さないため)。
- オーダー側は書き換えない。実施時の変更をオーダーに反映すると「何を依頼したか」が
  消えるので、差は実施記録側にだけ残す。
- 結果(実施 / 投与中 / 途中で中止 / 実施せず)は必ず選ぶ。途中で中止・実施せず は理由が必須。投与中は点滴の RP だけ。
- 点滴の RP には開始の速度(初期値はオーダーの投与速度)を置く。オーダーと違う速度にすると、投与速度の上限(用量規則)と比べる。
- 実施で足した薬は、払出で替えた銘柄と同じ照合(§5.3「払出」)に掛ける。

### 6.4 実施記録の訂正と取消

カードのケバブと注射カレンダーのモーダルの「実施記録」(`InjectionPerformListModal`)に、そのオーダーの実施記録を並べ、
1 件ごとに「訂正」「取消」を置く。2 件以上あれば「すべて取消」も出す。

- **訂正**: 実施入力と同じ画面を記録の内容で開き、同じ `Procedure`・`MedicationAdministration` を PUT で書き換える
  (id が変わらないので、前の内容は版の履歴に残る)。施用を外した薬は消し、足した薬は作る。実施者・確認者と 3点認証の結果は
  元の記録のまま(訂正した人は来歴の UPDATE に残る)。この実施入力で書いた血糖値は一緒に直し、看護指示の記録は触らない。
- **取消**: 記録を消す(輸血と同じ。放射線検査などが Task を戻すだけで記録を残すのとは違う)。注射の実施記録は
  「この薬をこの量入れた」という事実の記録で、取り消したのに残っているとその記録が嘘になる。来歴は「実施取消」。
- **進捗**: 書いた後の予定の枠で決める。すべて埋まれば実施済、実施済だったものに空きができれば依頼済に戻す
  (払出済だったかは分からないので、いちばん手前に戻す)。中止した注射は中止のまま。
- **競合**: 書く前に読み直し、開いたあとにその記録やほかの記録が変わっていれば書かない。

### 6.5 3点認証(照合)

施設設定「注射の3点認証」(`injection_verification.enabled`、既定は無効)を有効にすると、実施入力を
開いたときにまず照合(`components/InjectionVerifyStep.tsx`)を出す。RP バーコード付きの注射ラベルを
刷る運用が前提なので、既定では出さない(刷っていない施設で有効にすると全件スキップ理由を書くことになる)。

- **患者**: 注射ラベル(またはリストバンド)の患者番号のバーコードを読む。リストバンドの帳票はこのシステムでは
  刷らない。帳票は identifier の先頭(無ければ id)を刷るので、
  照合は患者の identifier の値すべてと id のどれかと一致すればよい。
- **薬剤**: 注射ラベルの RP バーコード(§5.4)を読む。別のオーダーのラベル・オーダーに無い RP は
  メッセージだけ出して状態を変えない。
  ラベルの版が開いているオーダーより古いときは「指示が変更されています。ラベルを発行し直してください。」、
  新しいときは「指示が変更されています。画面を開き直してください。」を出し、一致にしない。版の無いラベルは
  版 1(登録したまま)とみなす。中止して中止取消した注射も版が進むので、ラベルを刷り直す。
- **実施者**: 職員証は読まず、ログイン中の医療従事者で代替する(照合ステップは端末にログインした本人が開く)。
  医療従事者の紐づかないログイン(administrator・認証なし)は照合を完了できず、理由「ログインに医療従事者が無い」を
  選んだ状態でスキップだけができる。
- 読む順は問わない(1 つの読み取り欄で、`INJ-` で始まれば RP、それ以外は患者番号として振り分ける)。
  不一致のあいだは「照合完了」を押せない。読み直せば上書きされる。
- **読めた RP だけを施用にして入力へ進む**。完了の条件は 患者一致・実施者あり・RP が 1 つ以上。読まなかった
  RP の薬剤行は「施用」を外した状態で入力に渡す。入力で施用に戻した行の RP が未照合なら登録時にエラーにし、
  照合に戻って読むかスキップさせる。
- **スキップ**は理由を選ぶ(緊急・急変 / リストバンド未装着・読取不可 / ラベル未発行・読取不可 / リーダー不調 /
  ログインに医療従事者が無い / その他(自由記入必須))。理由の表は frontend の定数
  (`SKIP_REASON_OPTIONS`。検索・集計に使わず、表示名を coding に焼くので読む側に表が要らない)。
- 入力の先頭に「照合: 済(患者・RP1)」「照合: スキップ(緊急・急変)」と「照合へ戻る」を出す。
- 結果はハブの `Procedure` に拡張で残す(`MedicationAdministration` には付けない。1 回の施用の照合は 1 つ)。
  照合を出さなかった記録には付けない。カードの実施情報に「照合済」、スキップは「照合スキップ(理由)」を枠付きで出す。

```
extension[url=http://fhir-client.local/StructureDefinition/injection-verification]
  status    valueCode     verified | skipped
  patient   valueCode     matched | not-scanned
  performer valueCode     login | missing
  rp        valueString   一致した RP 番号(RP ごとに 1 つ)
  reason    valueCodeableConcept  スキップの理由(.../CodeSystem/injection-verification-skip-reason、text は自由記入)
  at        valueDateTime 照合を終えた・スキップした日時
```

### 6.6 注射バーコード実施

看護業務メニューの「注射バーコード実施」(`/injection-scan`、`pages/InjectionScanPerformPage.tsx`)は、
カルテを開かずにバーコードだけで実施入力に入る画面。

- 患者番号を読むと `Patient?identifier=`(system は問わない)で患者を引き、その患者の選んだ日(既定は今日)の
  注射を RP ごとに並べる。該当なし・同じ番号の患者が複数いるときは止める。
- 続けて RP バーコードを読むと、並べた注射の中から id の先頭 12 桁が一致するオーダーを探し、患者番号と RP を
  読んだ状態の照合(§6.5)を持って実施入力を開く。RP を読むたびに注射を引き直してから版を比べるので、
  画面を開いたままでも、変わった指示の古いラベルを止められる。ほかの RP も読めばそのまま照合に足せる。
- 患者番号より先の RP、その患者のその日に無いラベル、中止した注射は受け付けない。
- この画面から開いた実施入力は、施設設定「注射の3点認証」が無効でも照合を記録する(読んで入る画面なので)。

### 6.7 ダブルチェック(確認者)

施設設定「注射のダブルチェック」(`injection_double_check`、既定は対象なし)で指定した薬を施用する実施入力では、
実施者とは別の確認者を必須にする。

- 対象は「ハイリスク薬すべて」(`high_risk`。医薬品名の横の「ハイリスク」の印と同じ `HIGH_RISK_CODE_PREFIXES`)と、
  個別の薬(`medicines`。成分・薬効分類・ATC 分類・薬剤群。薬剤チェックの規則と同じ書き方)。どちらかに当たれば対象になる。
- 対象の薬の行に「ダブルチェック」の印を出し、確認者を医療従事者から選ぶ。実施者は選べない。
  対象の薬の「施用」を外したとき、結果が「実施せず」のとき、対象の薬の無い施用では求めない。実施入力で足した薬も対象になる。
- 判定に要るマスタを読み終えるまでは登録させない(読む前に登録すると、確認者なしで通るため)。
- 確認者はハブの `Procedure.performer` に、役割(`function`、`http://fhir-client.local/CodeSystem/injection-performer`)
  `verifier` で残す(輸血と同じ形)。実施者は `performer`。カードの実施情報に「確認 X」、実施記録の一覧に列で出す。
- 訂正では、記録済みの確認者は変えられない。確認者の無い記録に対象の薬を足したときだけ、確認者を選ぶ。
- **確認者の本人確認はしない**(輸血の確認者と同じ。実施者が選ぶだけ)。

### 6.8 持続点滴の投与経過(速度変更・中断・再開)

昇圧剤などの持続点滴は「投与中」で登録し、「投与経過」(`InjectionInfusionModal`)で速度変更・中断・再開を 1 件ずつ記録して、
「終了」で終了時刻と実施量を入れる。

**経過はハブの拡張 `injection-infusion-event`(0..*)に持つ。**

| 子拡張 | 値 | 意味 |
|---|---|---|
| `type` | valueCode | `rate`(速度変更) / `pause`(中断) / `resume`(再開) |
| `at` | valueDateTime | 時刻 |
| `rate` | valueQuantity(mL/h) | 変更後・再開後の速度。中断では付けない |
| `note` | valueString | コメント |
| `performer` | valueReference(Practitioner) | 記録した人 |

開始は `performedPeriod.start` と `MedicationAdministration.dosage.rateQuantity`、終了は `performedPeriod.end` で、拡張には書かない。

`MedicationAdministration` を速度の区間ごとに分ける(FHIR の `rate[x]` の注記が勧める形)ことはしない。

- 速度は RP(混注した 1 本)の値で、薬剤ごとの値ではない。3 剤の混注で速度を 5 回変えると 18 件になる。
- 会計・SS-MIX2・DPC・水分出納・実施記録の表示は「薬剤の記録 1 件 = その施用で入れた総量」として読む。

**扱い**

- 記録できるのは、点滴の RP を 1 つだけ施用した記録(`infusionRpOf`)。2 つ以上の点滴を「投与中」で一度に登録したときは、
  RP ごとの実施記録に分ける。ワンショットとスケールのインスリンは投与中にできない。
- 並びの検査(`infusionProblem`): 開始より後・終了より前、同じ時刻は 1 件、速度変更と中断は投与しているあいだ、再開は中断のあとだけ。
  1 件を消すとき、訂正で開始・終了時刻を変えるときも同じ検査をする。未来の時刻は記録できない。
- 積算(mL)は 速度 × 時間(中断を除く)。終了予定は、総量の残りをいまの速度で割った時刻。終了の画面にも積算を出すが、
  **実施量には写さない**(袋の残量と合わせて人が決める)。
- 速度を入れると投与速度の上限(用量規則の `max_rate`)と比べ、超えていれば理由を選ばせる(`useInfusionRateAdvisories`)。
  薬・量・濃度は登録時に確認が済んでいるので比べない。
- 書き込みはハブの PUT(版の照合つき)で、来歴は実施記録の訂正と同じ UPDATE。
- **オーダーを中止しても、投与中の記録は残る。** つないだままの点滴を終わらせられるよう、投与経過は中止した注射でも開け、
  看護ワークシートにも「投与中(中止)」で残る。
- 投与中のあいだは、会計の送信は「まだ終わっていない実施記録」として送らず、SS-MIX2 の実施通知も終わってから出す。

終わった点滴にも、実施記録の一覧の「経過」から後追いで記録できる。体重あたりの量(γ)の計算と、速度変更のダブルチェックは無い。

## 7. 変更の伝達

### 7.1 薬剤部への変更連絡

薬剤部が受け付けた後(受付済・照会中・払出済)に注射が変更・中止・削除されたら、薬剤部のチームあての通知
(`Task`、コード `injection-change-notice`)を作り、返品・再払出につなげる。

- **宛先**は「チーム医療」の区分「薬剤部」(`pharmacy`)の有効なチームの先頭。登録が無ければ作らない。
- **単位**は 1 オーダー(1 日)1 件。同じ注射の未対応の連絡があれば出し直し、変更が続いたときは前の変更も残す。
- **強度**は払出済が「注意」、受付済・照会中は「お知らせ」。
- **内容**は、変更なら前との差(`injectionContentDiff` と注射日)、中止・削除なら薬剤と量。
- **削除**されたオーダーは指せないので `focus` を患者にする。
- **中止取消**では、まだ見られていない連絡を取り下げる。
- 注射のオーダーを書く経路(編集・中止・削除・退院・化学療法の投与日の移動・中止・完了・クール取消・パスの取り消し)は、
  送る直前の Bundle を `withInjectionChangeNotices`(`api/queries/injectionNotice.ts`)に通す。進捗はそこで引き直す。
  注射一覧からの中止は薬剤部自身の操作なので通さない。
- 編集・中止・削除の画面に、対象のうち薬剤部が受け付けた後の日数(「薬剤部: 受付済 1日・払出済 1日」)を出す。

### 7.2 看護の指示受け

薬剤部の進捗とは別の `Task`(コード `injection-receipt`、`focus` = オーダー、`owner` = 受けた看護師)。受けたときに作り、
`input`「オーダーの版」に受けた版を残す。オーダーの版が進むと合わなくなるので、変更・中止・移動の側は何も書かずに未受けへ戻る。

| 状態 | 条件 |
|---|---|
| 未指示受け | Task が無い |
| 変更あり | 受けた版と今の版が違う |
| 中止あり | 受けた後に中止された(受けないまま中止されたものは出さない) |
| 指示受け済 | 受けた版と今の版が同じ |

- 実施済になった注射は受けなくてよい。オーダーを削除すると Task も消え、指示簿には出ない。
- 病棟の指示簿(`/nursing-worklist`)の下の「注射」に、基準日から先の注射を並べる。同じ束ねで内容と状態が同じ日は 1 行に
  まとめ(「12/26〜12/29(4日分)」)、1 回で受ける。病棟はオーダーに焼き付けた order-ward で絞る。
- 退院した患者の中止は出さない。
- ワークシートの印に「未指示受け」「変更あり」を出す。指示受けをしていなくても実施入力は止めない。

### 7.3 ファイル

| 役割 | ファイル |
|---|---|
| FHIR 変換・束ね・展開 | `frontend/src/fhir/injectionHelpers.ts` |
| 後続日の検索・一括削除 | `frontend/src/api/queries.ts`(`useInjectionSeriesLater` / `useDeleteInjectionSeries`) |
| 登録・編集パネル(反映範囲) | `frontend/src/components/InjectionPanels.tsx` |
| 削除確認(範囲選択) | `frontend/src/components/InjectionDeleteModal.tsx` |
| フォーム(投与日数) | `frontend/src/components/InjectionForm.tsx` |
| 日付演算 | `frontend/src/lib/dates.ts`(`addDays` / `diffDays`) |
| 進捗 Task | `frontend/src/fhir/injectionTaskHelpers.ts` |
| 中止(範囲選択) | `frontend/src/components/InjectionCancelModal.tsx` |
| 進捗の書き込み | `frontend/src/api/queries.ts`(`useUpdateInjectionTaskStatus`) |
| 実施記録の FHIR 変換・表示 | `frontend/src/fhir/injectionPerformHelpers.ts` |
| 実施入力 | `frontend/src/components/InjectionPerformModal.tsx` |
| 3点認証(照合) | `frontend/src/fhir/injectionVerificationHelpers.ts`、`components/InjectionVerifyStep.tsx`、`components/BarcodeScanField.tsx` |
| 注射バーコード実施 | `frontend/src/pages/InjectionScanPerformPage.tsx` |
| 持続点滴の投与経過 | `frontend/src/fhir/injectionInfusionHelpers.ts`、`components/InjectionInfusionModal.tsx`、`hooks/useInfusionRateAdvisories.ts` |
| ダブルチェック | `frontend/src/fhir/injectionDoubleCheckHelpers.ts`、`hooks/useInjectionDoubleCheck.ts`、`components/InjectionConfirmerSelect.tsx`、`components/InjectionDoubleCheckFields.tsx`(施設設定) |
| 注射箋の一括発行 | `frontend/src/components/InjectionBatchIssueModal.tsx`、`api/queries/injection.ts`(`useIssueInjections`)、`pages/InjectionPrintPage.tsx` |
| 実施記録の一覧(訂正・取消) | `frontend/src/components/InjectionPerformListModal.tsx` |
| 実施登録・訂正・取消 | `frontend/src/api/queries.ts`(`useRegisterInjectionPerform` / `useCancelInjectionPerforms`) |
| 替えた・足した薬の照合 | `frontend/src/hooks/useInjectionMedicineSession.ts`(処方の調剤登録と共通の芯は `useChangedMedicineSession.ts`) |
| 薬剤部への変更連絡 | `frontend/src/fhir/injectionChangeNoticeHelpers.ts`、`api/queries/injectionNotice.ts` |
| 看護の指示受け | `frontend/src/fhir/injectionReceiptHelpers.ts`、`components/InjectionReceiptSection.tsx` |
| 退院で止める注射 | `frontend/src/fhir/injectionDischargeHelpers.ts`、`components/DischargeModal.tsx` |
| 同じ注射の二重登録 | `frontend/src/fhir/injectionDuplicateHelpers.ts`、`hooks/useInjectionDuplicateAdvisories.ts` |
| 注射一覧 | `frontend/src/pages/InjectionWorklistPage.tsx`、`api/queries.ts`(`useInjectionWorklist`) |
| 払出 | `frontend/src/fhir/injectionDispenseHelpers.ts`、`components/InjectionDispenseModal.tsx`、`components/InjectionDispenseNote.tsx`(払出コメントの表示) |
| 一覧の内容表示 | `frontend/src/components/InjectionOrderViewModal.tsx` |
| 帳票 | `backend/app/services/injection_report.rb`、`reports/injection_renderer.rb`、`reports/injection_label_renderer.rb`、`reports/injection_meta.rb`、`lib/report_layouts/injection_{order,label}.tlf` |

## 8. 未実装・今後

2026-09-01 に不足機能を洗い出し、2026-11-01 に JAHIS 患者安全ガイドライン〈注射編〉Ver.1.0
(JAHIS 技術文書 13-102、2013 年 5 月。https://www.jahis.jp/standard/detail/id=198)と照らして見直した。
オーダー種別をまたぐ課題は `docs/order-common-backlog.md` に分けてある。着手の推奨順は A → D の伝達系 → C → E → F。

### 8.1 JAHIS 患者安全ガイドライン〈注射編〉との対応

ガイドラインは病棟の定時注射を 7 段階(患者状態の把握 → 指示・変更 → 指示受け → 監査 → 準備 → 実施 → 経過観察)に
分け、リスク事例とオーダシステム・看護支援システムの最低限の機能要件を示す。抗がん剤・麻薬・約束指示・インスリンの
スライディングスケール・自己注射は対象外(化学療法と §10 のインスリン指示はガイドラインの範囲より先にある)。

| 節 | 要件 | 現状 | 不足(→ 下の項目) |
|---|---|---|---|
| 7.1 薬歴 | 投与薬・期間・量が一見して分かる。内服も | 投薬歴タブ・注射カレンダー | — |
| 7.1 アレルギー | 有無と未確認かが分かる、内容、自院/他院の確認か、追加の通知 | 個別の確定状態、ヘッダの印、医薬品選択時の照合 | 患者単位の「聴取済・無し / 未聴取」が無い。追加時の再照合と通知が無い(→ A-7) |
| 7.1 検査結果 | 異常値の色分け、時系列、単位と基準値 | 検査結果タブ・マルチチャート | — |
| 7.1 身体情報 | 計算式の明示、体重あたりの用量 | BSA は DuBois、eGFR は日本腎臓学会式、CCr は Cockcroft-Gault(設計書にのみ記載) | 画面に式名が出ない(→ A-6)。mg/kg の併記が無い(→ A-5) |
| 7.1 事例 3 | 薬剤部のコメントが看護に伝わらない | 疑義照会(医師宛)、注射コメント(医師 → 薬剤部)、払出コメント(薬剤部 → 病棟。§5.3) | 注射箋・ラベルは払出の前に刷るので、払出コメントは紙には乗らない |
| 7.2 薬品検索 | 3 文字以上、選択時に効能・メッセージ、薬効別一覧 | 薬効分類での絞り込み、麻薬・毒薬・ハイリスク等の印 | 最低文字数が無い、薬効分類名が出ない、名称類似の注意が無い(→ A-4) |
| 7.2 入力チェック | RP 単位の重複、1 回量・1 日量、配合禁忌、手技と薬品 | 同一成分の重複(行・投与中のオーダー)、同じ注射の二重登録(§2.5)、用量規則(1 回量・1 日量・投与速度・濃度・体重・腎機能・年齢)、配合変化、投与経路 | 規則は施設が登録する |
| 7.2 単位の誤選択 | 単位の統一、換算の明示 | 力価 / 容量 / 製剤単位の切替、総投与量(mL) | 行ごとの換算後の量が常時出ない(→ A-4) |
| 7.3 指示受け | 看護師の指示受け(複数患者をまとめて)、新規・変更・中止の把握、変更で指示受けを戻す | 病棟の指示簿でまとめて受け、変更・中止で未受けに戻る(§7.2)。薬剤部へは変更連絡の通知(§7.1) | — |
| 7.3 連携監視 | 部門連携の遅延・障害の監視 | 薬剤部・看護も同じ DB。外部は日レセと院内エージェント | 範囲外に近い。エージェントの疎通の表示程度 |
| 7.4 実施 | 3 点チェック、中止・変更された指示での実施の防止、医薬品バーコード | 3 点認証(§6.5)、注射バーコード実施(§6.6)。中止は弾き、変更前のラベルは版で止める | 準備者の記録が無い(実施の確認者は §6.7)。GS1 の照合が無い(→ D-3) |
| 7.5 経過観察 | 異常値のアラート、医師への通知 | 早期警告スコア、パニック値、検査結果フォロー | 注射固有の実施後観察は無いが優先度は低い |
| 8.1 障害 | 機能の精査・検証(厚労省事務連絡「計画に従ったオーダーが発行されない」) | 展開(`injectionDates`)・継続(`injectionExtensionDates`)・枠の割り当て・一括更新は Vitest で固定 | 新規登録と継続の Bundle のテストが無い(→ F-1) |
| 8.2 マスタ | コードの使い回しの禁止、連携コメントの文字数 | 医薬品は国のコード | 施設独自マスタ(セット・データセット)のコード再利用、日レセ連携のコメント文字数は確認事項(→ F-2) |

### A. 安全性チェック

アレルギー照合・重複投与・規制区分(麻薬・毒薬・覚醒剤原料・向精神薬・生物由来製品・造影剤・ハイリスク薬)の印は
2026-09-11、相互作用・用量規則(1 回量・1 日量・体重・腎機能・年齢)・病名禁忌は 2026-10-03 に、処方と共通の器
(`fhir/medicationSafetyHelpers.ts`、`docs/drug-check-master-design.md`、`docs/advisory-design.md`)で対応済み。
残りはいずれも薬剤チェックマスタの拡張で同じ器に乗せる。

1. ~~**配合変化と経路の適否**~~: 実装済み(2026-12-26。`docs/drug-check-master-design.md` §2.4・§2.5)。
2. ~~**投与速度・濃度の上限**~~: 実装済み(2026-12-26。`docs/drug-check-master-design.md` §2.3)。
3. ~~**RP 単位の同日重複と二重登録の防止**~~: 実装済み(2026-12-26。§2.5)。
4. **医薬品検索と選択の工夫**: 薬効分類の絞り込みが無いときは 3 文字未満で検索しない。選択した行に薬効分類名
   (降圧剤・昇圧剤・筋弛緩剤など)を出す。薬剤付加情報に「名称類似の注意(サクシン / サクシゾン)」の自由記述を持ち、
   選択時に印と文を出す。力価・容量で入れた行には製剤数を、製剤数で入れた行には mg を常時併記する。
5. **体重あたり用量の補助**: 直近の体重(`vitalHelpers.ts`)を参照して mg/kg を併記する(小児・ヘパリン等)。
6. **計算式の明示**: 体表面積・eGFR・CCr の値の横に式名(DuBois / 日本腎臓学会式 / Cockcroft-Gault)を HelpTip で出す。
7. **アレルギーの聴取状態と追加の通知**: 患者単位の「聴取済・アレルギー無し / 未聴取」を持ち、未聴取なら
   注射・処方のフォームに info を出す。アレルギーを追加・変更したとき、有効な注射・処方を再照合して当たれば依頼医に
   Task 通知(食事の `meal-allergy-check` と同じ形)。

### B. 指示受けと変更の伝達

指示受け(§7.2)・薬剤部への変更連絡(§7.1)・ラベルの版照合(§5.4、§6.5)は 2026-12-26 に対応済み。

### C. 入力の効率化

- **注射セット(約束注射)**: 他部門にあるセット/テンプレート機構が注射には無い。RP 単位の
  定型(「生食 100mL + ○○」)を院内マスタに持ち、フォームから呼び出す。個人セットも同じ器で。
- **「◯回で終了」の回数指定**(いまは期間指定のみ)。`injectionDates` に停止条件を足せば済む。
- ~~**既存の束ねへの日数追加(延長)**~~: 実装済み(2026-10-03)。注射カレンダーの行の「継続」(§9.3)。
- **フォーム内から過去の注射を選んで DO**(いまはカードのケバブからのみ)。
- **主薬 / 溶解液・希釈液の区別**(JAHIS の混注区分に相当)。総投与量・ラベル・混注指示の
  読みやすさのため。

### D. 部門・病棟側の運用

1. ~~**払出コメント(薬剤部 → 病棟)**~~: 実装済み(2026-12-26。§5.3)。
2. ~~**ダブルチェックの記録**~~: 実装済み(2026-12-26。§6.7)。
3. **払出時の GS1 医薬品バーコード照合**: 払出登録で製品の GS1 コードを読み、オーダーの薬剤(YJ/HOT)と突き合わせる。
   ロット番号(`docs/lot-number-design.md`)の読み取りと同じ器。
- ~~**看護ワークシートへの注射予定の表示**~~: 実装済み(`NursingWorksheetPage`。`features/nursing.md`)。
- **払出結果(MedicationDispense)の表示・訂正・削除**(いまは登録のみ。取消は進捗を戻すだけで
  MedicationDispense は残る)。
- ~~**実施記録 1 件だけの取消・訂正**~~: 実装済み(2026-12-26。§6.4)。
- **実施記録の詳細モーダルへの表示**(いまはカードのみ。詳細は SR + MR + Task しか引いていない)。
- ~~**持続点滴の速度変更・中断/再開の記録**~~: 実装済み(2026-12-26。§6.8)。体重あたりの量(γ)の計算は無い。
- ~~**注射箋の一括発行**~~: 実装済み(2026-12-26。§5.4)。
- ~~**注射ラベルの薬剤欄からあふれる RP**~~: 実装済み(2026-12-26)。続きのラベルに分ける(§5.4)。

### E. 表示・後片付け

- **連日オーダーを束ね単位で 1 枚のカードにまとめる表示**(いまは日ごとにカード。14 日展開で 14 枚)。
  日ごとに進捗・払出・実施が違うので、本体は開始日に置き、2 日目以降にはその日の状態だけを出す
  1 行の参照カードを残す形が現実的。登録日時は `authoredOn` にあるので「オーダーした日に本体を置く」案も選べる。
- ~~**経過表(フローシート)への注射欄**~~: 実装済み(2026-09-03)。薬剤の組(RP)ごとの行に
  予定・実施を並べ、一覧から実施入力も開ける(`docs/flowsheet-design.md` §4)。
- ~~**オーダーを削除しても進捗の Task が残る**~~: 対応済み(2026-10-15)。全種別の削除で Task と払出記録を
  一緒に消し、実施記録のあるオーダーは削除を止める(`docs/order-common-backlog.md` §5)。

### F. 品質・運用

1. **展開ロジックのユニットテスト**: `injectionDates` / `injectionExtensionDates` / `buildInjectionSeriesUpdateBundle` と枠の割り当て(§6.2)は
   `fhir/injection*.test.ts` にある。不具合がそのまま「計画と違う日にオーダーが立つ・立たない」になる
   (ガイドライン 8.1 が引く厚労省事務連絡の事象)ので、新規登録と継続の Bundle にも足す。
2. **マスタと連携の確認事項**: 施設独自マスタ(オーダーセット・データセット)のコードを削除後に再利用しない
   (論理削除)。日レセ連携に送るコメントの文字数上限と切り捨ての有無を `docs/features/admin-integration.md` 側に明記する。

## 9. 注射カレンダー(カルテ左ペイン「注射カレンダー」タブ)

1 施行日 1 オーダーのため、連日の注射はカルテのタイムラインで日ごとのカードに散らばる。
「いつ、どの薬を投与する予定か / 変更・中止されたか / 実施されたか」を日付順に追い、そこから
指示を出し入れする画面として、「RP × 日付」の表をタブに置く(`KarteInjectionTab`、
組み立ては `fhir/injectionCalendarHelpers.ts`)。

### 9.1 表

- 期間は 2 週間(既定は今日の 6 日前から)。週送り。開始日は `view` パラメータに残す。
- 取得は経過表の注射欄と同じ `usePatientInjectionOrders`(SR + `_revinclude` で MR・Task・
  Procedure・MedicationAdministration)。2 週間ぶんは 1 ページに収まらないことがあるので
  `searchAllPages` で辿る。
- 行キーは経過表と同じ「薬剤の組・用法種別・経路」(`injectionRowKeyOf`)。量・時刻の変更では
  行は分かれず、薬剤の組が変わると分かれる。別の束ねで出した同じ内容も同じ行に並ぶ。
- 同じ束ね(`requisition`)を持つ行は上下に並べ、後から現れた行を字下げする。
  「月〜金の連日点滴を水曜から変更」が、上の行(月火)と字下げした下の行(水〜金)として読める。
- マス(その日のその RP)には、予定の開始時刻ごとに施用 1 回の記号を並べる(1 日 2 回なら 2 行)。
  記号は ○依頼 ◎受付 ◇払出 ▶投与中 ●実施 △途中中止 ×実施せず ―中止(`INJECTION_SLOT_SYMBOLS`)で、
  経過表の注射欄(予定=空丸、実施=塗り丸)と揃える。表の上に凡例を出す。
  - 実施記録は、記録の持つ RP と予定の時刻の回へ当てる(§6.2)。記録の無い回はオーダーの進捗(Task)。
    「一部実施」は ● と ○ が混ざることで読める。
  - 実施した回は予定の時刻ではなく実施の開始時刻を出す(予定の時刻は title)。予定外の
    実施記録は後ろに足し、時刻の直後に「+」を付ける。
  - 終了時刻は title とモーダルに回す(並べると列が広がり 2 週間が収まらない)。
  - 「量」: 完了した実施で、実施量が指示量と違う・施用しなかった薬剤がある・追加した薬剤がある
  - 「変」: 同じ束ねの前の日(読んだ期間の中)と、薬剤・量・用法・時刻・用法コメントのどれかが違う

### 9.2 マスの操作

- 注射のマス → モーダル(`InjectionDayModal`)。表を見たまま開いて閉じる用途なので右ペインには
  出さない。予定と実施を薬剤 × 施用回の表で並べ、「変」の日は前の日からの
  差分を出す。実施・中止・削除はカードのケバブと同じモーダル(`InjectionPerformModal` /
  `InjectionCancelModal` / `InjectionDeleteModal`)を、重ねずに入れ替えて出し、閉じたら戻る。
  「変更」「複写」は入力が長いので右ペインの編集・登録を開く。
  化学療法の日オーダーは実施・実施記録だけ(変更・中止はレジメン側)。
- 空きのマス → 選択(Shift で同じ行の範囲)。ツールバーの「複写」は選んだ範囲より前で最も近い
  その行の注射を DO 元に、「新規」は空のフォームで、選んだ期間を初期値に注射登録を開く。
  どちらも新しい束ねになる。

### 9.3 継続(束ねの延長)

行のメニューの「継続」(`InjectionContinueModal`)。行の中で最後の日のオーダーから後続日を読み、
束ねの最終日を決めてから、その翌日〜終了日を束ねのパターンで間引いて足す
(`injectionExtensionDates`。N 日ごとは束ねの開始日を起点に数える)。足す日の内容は最終日と
同じで、`requisition`・開始日・パターンをそのまま使う(`buildInjectionSeriesExtendBundle`)。
「連日 N日目」は開始日との差なので続番になる。上限は新規と同じ 14 件・90 日。

- 登録日時(`authoredOn`)は継続した時刻(継続は新しい指示)。依頼元はヘッダで選択中のもの。
- 束ねの終了日(`injection-series-schedule` の `boundsPeriod.end`)は足した日にだけ新しい値を入れ、
  既存の日は書き換えない(終了日は表示にも展開にも使っていない)。
- 足す日に同じ注射が既にあれば、登録の前に確認を求める(§2.5)。

### 9.4 行の中止

行のメニューの「中止」は、表示中で今日以降の、中止も実施もしていない最初の日を起点に
`InjectionCancelModal` を開く(「この日のみ / この日以降すべて」はモーダルで選ぶ)。

## 10. インスリン指示(単位指定・血糖スケール・食事量スケール)

施設の電子カルテ機能一覧(インスリン指示・血糖測定指示・インスリン実施入力・血糖管理経過表)のうち、
単位指定・血糖スケール・食事量スケール・フリースケール・単位指定+スケールと、施設のスケールセット(マスタ)を
注射オーダーに載せ、血糖インスリン指示患者一覧を作った。低血糖時指示・血糖管理経過表は未実装。

### 10.1 インスリンの判定と単位

- 薬効分類(`yakko_code`)が 2492(すい臓ホルモン剤)で、投与量換算マスタに `from_unit = 単位` の行がある薬剤
  (`isInsulinMedicine`、`fhir/insulinScaleHelpers.ts`)。2492 にはグルカゴン(mg)も入るので換算行と併せて見る。
- 選んだ時点で `medicine.unit_name` を「単位」にする。`doseQuantity` は `{unit: "単位", system: UCUM, code: "[iU]"}`。
  払出数量は既存の `toPackQuantity` で包装単位(キット・筒)に直る。総投与量(mL)には数えない。
- 用法種別の既定は単位の行ならワンショット(`injectionUsageTypeOf`)、経路が未選択なら皮下。

### 10.2 スケールの持ち方

薬剤行の `dosageInstruction[0]` にローカル拡張 `http://fhir-client.local/StructureDefinition/insulin-scale`(複合):

| 子拡張 | 型 | 内容 |
| --- | --- | --- |
| `kind` | Coding(`.../CodeSystem/insulin-scale-kind`) | `glucose`(血糖 mg/dL) / `meal`(主食の摂取量 %) / `free`(フリースケール) |
| `set` | Coding(`.../CodeSystem/insulin-scale-set`) | 写した元のスケールセット(code = マスタの id、display = 名称)。写した後に行を直したら付けない |
| `row`(繰り返し) | 複合 | `low` / `high`(decimal、両端を含む整数。片側省略可)・`condition`(string、フリースケールの条件)・`dose`(Quantity 単位)・`note`(string) |

- **単位指定+スケール**: `doseQuantity` に基本量、施行量 = 基本量 + 当たった行の単位。
- **スケールのみ**: `doseQuantity` を出さず `doseRange`(施行しうる最小〜最大)。dose[x] は choice なので両方は持てない。
  単一の量を前提にした読み手(払出数量・カード)が量を見失わないため。払出は最大量で数える。
- `dosageInstruction.text` に要約(「基本 2単位 + 血糖スケール 〜150: 0単位 / …」)を足す。
- 幅は重なり・抜けを登録前に弾く(`validateInsulinScale`)。フリースケールは条件と単位が必須で、行は入力した順に持つ。

### 10.3 実施入力

- 施用時刻の前後から直近の記録を初期値にする(`latestScaleMeasurement`、`fhir/injectionPerformHelpers.ts`):
  血糖は前 2 時間〜後 30 分の MEDIS 31000303 / LOINC 41653-7、食事量は前 3 時間〜後 1 時間の主食(MEDIS 31003419)。
  読み出しは `useInsulinScaleInputs`(`api/queries/injection.ts`)。
- 案内量を実施量の初期値にし、手で違う量にしたら変更理由を必須にする。
- `MedicationAdministration.supportingInformation` に使った測定値の Observation、`note` に変更理由
  (記録の無い食事量を手で入れたときは「主食 N%」も)。0 単位と判断した施用も量 0 で残す。
- その場で入れた血糖値は看護観察と同じ形の `Observation`(`buildGlucoseObservation`、category `order-type|nursing`)。
  有効な血糖測定の看護指示があれば `basedOn` に付ける。
- 注射カレンダーの「量」の印はスケールの行には付けない(施用ごとに量が変わるのが指示どおり)。
- フリースケールは測定値を読まず、当てはまる行を選んでもらう(施行量 = 基本量 + その行の単位)。選んだ行は
  `MedicationAdministration.note` に「スケール: <条件>」で残す。

### 10.4 血糖測定と経過表

- 看護指示で「血糖値」(MEDIS 31000303)を出せば、指示簿・実施入力・経過表は既存の看護観察の仕組みに乗る。
  `NURSING_LOINC_MAP` で LOINC 41653-7 を併記し、経過表の既定行「血糖」に合流させる(検体検査の血糖とは別の行)。
  しきい値は施設設定のバイタルの異常値(既定 70 以下 L / 300 以上 H)。
- 経過表の「インスリン」節は、量が UCUM の `[iU]` で記録された `MedicationAdministration`(インスリンの実施入力だけが書く。
  輸血製剤の「2単位」はコードを持たない)を薬剤ごとの行にして枠に単位を並べる
  (`fhir/flowsheetInsulinHelpers.ts`)。

### 10.5 スケールセット(マスタ)

- `master_insulin_scale_sets`(`name` / `kind` / `rows` jsonb / `display_order`)。`/master/insulin_scale_sets`、
  画面はマスタメンテ > 医薬品 > スケールセット(`pages/InsulinScaleSetPage.tsx`)。入力欄はオーダーと同じ
  `InsulinScaleEditor`、検証も同じ `validateInsulinScale`(backend は形だけを見る)。
- オーダーではスケールの「セット」で選ぶと種別と行が写り(`insulinScaleFromSet`)、拡張の `set` に元を残す。
  マスタを後で直してもオーダーの行は変わらない(写した時点の内容で指示したことになる)。

### 10.6 血糖インスリン指示患者一覧

- `pages/InsulinWorklistPage.tsx`、行の組み立ては `fhir/insulinWorklistHelpers.ts`(`buildInsulinWorklist`)。
- 読み出しは 2 本で、どちらも病棟を上流の `ward`(order-ward)で絞る。
  - 注射: `useWardInjectionOrders`(注射日 = 実施日、`_include=ServiceRequest:subject`、薬剤・進捗・実施記録を
    `_revinclude` で揃える)。インスリンかどうかは薬剤の明細(量が `[iU]`、またはスケールの拡張)で画面側が選ぶ。
  - 血糖測定: `useNursingWorklist(date, ward, "<MEDIS 観察>|31000303")`(看護指示の一覧に code の絞り込みを足した)。
    実施は `useNursingPerformsOn`。
- 1 行 = 1 つの予定の時刻。注射は開始時刻ごと(時刻の無い注射は 1 行)で、その時刻に枠のある RP だけを
  出し、枠が埋まれば実施済にする(§6.2。実施せずは数えない)。血糖測定は指示簿と同じ `matchPerformsToSchedule`。
  インスリンの実施入力で血糖値を入れると、看護指示に紐付くので血糖測定の行も実施済になる。
- 勤務帯は施設設定に持たず三交代で固定(日勤 8:30〜16:29 / 準夜 16:30〜0:29 / 深夜 0:30〜8:29)。時刻の無い行は
  どの勤務帯にも出す。依頼科・勤務帯・区分・状態は 1 病棟 1 日の中での見方なので画面側で絞る。
- 一覧印刷は作っていない。

