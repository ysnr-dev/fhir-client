# リファクタリング計画（FHIR サーバーへの寄せ・コメント整理）

fhir-client の非効率なコードを洗い出し、リファクタリングの要否と手順をまとめた記録。
観点は 2 つ。

1. クライアントが手元でしている絞り込み・並べ替え・結合のうち、FHIR サーバーに任せた方がよいもの
2. コメントに残った修正経緯と、過剰な説明

- 調査日: 2026-09-15（第 1 回）、2026-09-27（第 2 回）、2026-10-04（第 3 回）、2026-10-20（第 4 回）、2026-10-24（第 5 回）、2026-11-01（第 6 回）、2026-11-08（第 7 回）、2026-11-24（第 8 回）、2026-11-28（第 9 回）、2026-12-19（第 10 回。下の節）
- 調査範囲: `frontend/src`、`backend/app`、上流 fhir-server の
  `app/lib/fhir/search_definitions/*.rb` と `app/lib/fhir/search_references.rb`
- 行番号は調査時点のもの。着手時は関数名で探し直すこと。

## 第 10 回（2026-12-19）

第 9 回以降の約 85k 行(152 コミット。医事会計送信・歯式・植込み機器の台帳・安全性情報報告・薬剤群マスタほか)を含めて
全体を洗い、第 9 回の「次の候補 1」(放射線のオーダーフォーム)を同日実施した。差し引き約 1,350 行減。
FHIR の組み立て関数(`fhir/radOrderHelpers.ts` の組み立て・読み戻し)は触っていない。上流 fhir-server は
スキャンだけ(当たりは FHIRPath の `fn_*` を `send` で呼ぶ誤検出のみ)で触っていない。

### 正しさ

なし。ただし次の 2 件を見つけた(未修正。直すかはユーザーの判断):

- **保存済みの単独オーダーを編集で開くと、至急区分が「通常」で出る。** `parse*OrderForm` は至急区分をフォームの値
  (`values.priority`)にだけ戻し、明細の `priority` は "routine" のまま。単独枠の至急区分の欄は明細の値を出すので、
  至急で登録した CT などが「通常」に見え、そこを変えても更新には効かない(更新はヘッダの `values.priority` を書く)。
  予約必須の項目では「予約」の操作まで出る。放射線・生理検査・内視鏡で同じ(フォームが共通なので 1 か所で直せる)。
- **生理検査・内視鏡のオーダーフォームは、止める警告・確認を要する警告で登録を止めない。** 警告のセッションは作るが
  `blocked` / `pending` を見ていない(施設の規則や重大度の上書きで「確認」にしても、表示と台帳だけ)。放射線は止める。
  今回は `ExamOrderFormConfig.confirmsAdvisories`(生理検査・内視鏡 false、放射線 true)で今の動きを保った。
  同じ形は食事・医学管理・放射線治療・自己血採血のフォームにもある(仕様か漏れかの判断が要る)。
- 第 9 回の `noValidate` の違い、第 8 回の生理検査のロット番号、第 7 回の `Ssmix2::MessagesController#purge` は未修正のまま。

### 上流に寄せた

なし。

### コメント整理

スキャンの当たり(「修正した本人」「不具合で取り出した植込み機器」「要確認」= 投与量換算の導出根拠ほか)は
業務の意味で使う語だったので、書き換えは無し。上流の英語の `no longer` も現状の説明だった。

### 未使用の削除

- backend: `Master::MedicineAttribute.adopted_on?`(採用中の判定は `medicines_controller` の SQL と
  `MedicineSubstitution` がそれぞれ持ち、どこからも呼ばれていなかった)。
- frontend: `useUpsertImplantProducts`(製品台帳の一括登録は `implant.ts` / `surgery.ts` の hook がクライアントを直接呼ぶ)。

### 機械的な重複統合

**放射線のオーダーフォームを `ExamOrderForm` に乗せた(`RadOrderForm.tsx` 1,640 行 → 113 行、正規化後の差 430 行)**

- `ExamOrderForm` を明細・マスタ項目・項目コードで引いた結果・実施入力の値の型で generic にし、部門の違いを
  `ExamOrderFormConfig` に足した: 日時の欄の呼び名(`actNoun`: 実施／撮影)、空のフォームと分割
  (`emptyForm` / `splitValues`)、明細に写す部門の値(`lineFields`)、GP の種別と部位(`entryTypeName` / `siteLabel`)、
  実施入力の要約、部門の警告(`useAdvisories`)、警告で止めるか(`confirmsAdvisories`)、GP の印(`GroupFlags`)。
- 放射線のファイルは設定と、部門の警告の hook(造影・MRI・重複撮影・妊娠)、読影・造影同意書の `RadGroupFlags` だけ。
  `RadOrderForm` の名前と props は変えていないので `RadOrderPanels.tsx` と `orderSetRegistry.tsx` は無変更。
- 生理検査・内視鏡の設定の共通部分(検査種別を写す・警告は足さない)は `components/examTypeOrderFormConfig.ts` に。
- `examOrderHelpers.ts` の `topLevelItems` / `membersOf` / `orderEntries` / `ExamOrderEntry` は型だけ generic にした(出力は同じ)。
- 検証(画面): カルテ右ペインの放射線で、未選択の登録(「撮影項目を 1 つ以上選択してください。」)、伝票からの選択とセットの
  展開(構成項目に「左側 手部」)、CT・MRI の伝票、造影 CT の「造影同意書取得済」、造影剤注意・造影剤アレルギー・
  同じ部位の撮影・MRI 条件付き・感染症の警告の並び、至急で「当日撮影」、登録で警告の確認モーダル → 理由を選んで登録 →
  上流の ServiceRequest(ヘッダ 2・セット親 1・明細 3)に JJ1017-32/16m/16s・部位と左右・造影同意書の拡張・至急区分、
  編集で読影・同意書のチェックが読み戻ること、「撮影項目検索」の該当なし。生理検査・内視鏡は文言(検査項目／オーダー項目・
  実施日・実施時刻)と表示が前と同じこと。コンソールのエラー無し。検証のオーダーは削除済み。
- 検証(全体): `tsc -b`・lint(エラー 0、警告 214 件。着手前の 216 件から `RadOrderForm` の写しのぶん 2 件減)・
  import 循環 0・`dead-exports.cjs` の参照ゼロは `demo-seed` の `preflight` だけ・backend rspec
  (`spec/models` と `medicine_attributes_spec`)175 件通過。

### 次の候補(今回やらない)

1. **処置のオーダーフォームを `ExamOrderForm` に乗せる**(`TreatmentOrderForm.tsx` 998 行、`ExamOrderForm` との重複 496 行)。
   検査種別・依頼病名・検査目的・至急区分を持たないので、設定で欄を出し分ける形になる。第 6 回の候補 2(処置のパネル)と一緒に。
2. **`radOrderHelpers.ts` と `examOrderHelpers.ts` の写し**(重複 290 行。`splitRadOrderValues` など GP・分割は同じ)。
   FHIR の組み立てに触れるので、第 8 回と同じく前後の JSON の突き合わせで進める。
3. **ワークリスト 12 画面の共通部品**(第 7 回の候補 3 のまま)。
4. **JANIS コード表の取込 3 本**(第 7 回の候補 4 のまま)。
5. `masterClient` の `if (!res.ok) throw await buildError(res);`。
6. `dead-exports.cjs` の「export だけ不要」約 1,550 件。
7. backend の `set_search_columns`。

### 残すと判断したもの

- `extract/*ExtractPanel` の期間・診療科の欄(新しく足した予防接種の抽出も同じ形)。第 7 回の判断のまま。
- 届出・症例登録の一覧(`NcdRegistrationPage` / `CancerRegistryPage` / `SafetyReportPage` / `InfectiousDiseaseReportPage`、
  47〜50 行)と `AdvisoryRulePage` / `PopulateVariablePage`(64 行)。表の列と行の操作が画面ごとに違う。
- 第 9 回の「残すと判断したもの」は変わらず(`App.css` の色の直書き 142 行、種別ごとの分岐、`oralExamHelpers.ts` の PUT ほか)。

## 第 9 回（2026-11-28）

第 8 回以降の約 4k 行(31 コミット。代行入力・標準テンプレートの取込・放射線検査の線量管理／読影待ちほか)を含めて
全体を洗い、第 8 回の「次の候補 1」のうち生理検査・内視鏡のオーダーフォームを同日実施した。差し引き約 1,640 行減。
FHIR の組み立て関数(`fhir/*OrderHelpers.ts`)は触っていない。backend と上流 fhir-server も触っていない。

### 正しさ

- **直した(見た目だけ)**: 内視鏡のオーダーフォームは、セットの内容としての入力(`onOpenTemplate` を渡さないとき)でも
  検査目的・特別指示の右に空の操作列(`rad-gp__template-actions`、幅 116px)を出していた。共通の `TemplateTextField`
  (放射線・生理検査と同じ)に替えたので、セット登録画面で入力欄が生理検査と同じ幅になる。患者に出すオーダーの画面は同じ。
- 見つけたが直していない(直すかはユーザーの判断):
  - **積んだフォームの一括 submit(`hideSubmit`)で、ブラウザの入力検証を外すかがフォームによって違う。**
    後から足した種別(内視鏡・看護指示・食事・手術ほか 15 本)は `noValidate={hideSubmit}` を持ち、最初の種別
    (処方・注射・検体検査・放射線・生理検査・処置・病名)は持たない。実施日の `max` を超える日付などで、前者は
    フォームの検証だけ、後者はブラウザの吹き出しで止まる。今回は `ExamOrderFormConfig.skipsNativeValidationWhenStacked`
    (生理検査 false・内視鏡 true)で今の動きを保った。揃えるならこの設定を消して `noValidate={hideSubmit}` にする。
  - 第 8 回の「生理検査の実施入力にロット番号の欄が無い」、第 7 回の `Ssmix2::MessagesController#purge` は未修正のまま。

第 8 回に「食い違い」として挙げた依頼病名の `<label>` の入れ子は、字下げが違うだけで DOM は同じだった。

### 上流に寄せた

なし。

### コメント整理

スキャンの当たりは前回と同じく業務の意味で使う語だったので、書き換えは無し。

### 未使用の削除

- フォームの共通化で参照が無くなった別名 10 件: `physioExamTypeName` / `endoscopyExamTypeName`、
  `physioPerformSummary` / `endoscopyPerformSummary`、型の `PhysioOrderPriority` / `PhysioOrderSplit` /
  `PhysioPerformFormValues` と内視鏡の同じ 3 つ。
- backend・上流は 0 件(`dead-ruby-methods.py`)。

### 機械的な重複統合

**生理検査・内視鏡のオーダーフォーム(`components/*OrderForm.tsx`、各約 1,640 行、正規化後の差 112 行)**

- 入力欄を `components/ExamOrderForm.tsx` に寄せ、部門のファイルは設定(`ExamOrderFormConfig`: 警告の文脈・項目の呼び名
  「検査項目」／「オーダー項目」・マスタの hook・実施入力のモーダル・上の `skipsNativeValidationWhenStacked`)を渡すだけ
  (約 30 行)。`PhysioOrderForm` / `EndoscopyOrderForm` の名前と props は変えていないので、`*OrderPanels.tsx` と
  `orderSetRegistry.tsx` は無変更。`ExamPerformInputModal` と同じ形。
- フォーム内にあった `TemplateTextField` の写しは消し、共通の `components/TemplateTextField.tsx` を使う。
- 型は `Exam*`(`examOrderHelpers` / `examResultHelpers`)と `ExamItem` を直接使う。
- 検証(画面): カルテ右ペインの生理検査で、未選択の登録(「検査項目を 1 つ以上選択してください。」)、伝票からの選択と
  セットの展開、項目検索(「該当する検査項目がありません」)、即実施の未入力の検証と実施入力モーダル、登録 →
  カードの表示と上流の ServiceRequest 4 件(ヘッダ・セット親・構成 2 件)→ 編集で読み戻し(検証のオーダーは削除済み)。
  内視鏡は伝票の選択・予約必須項目の表示・「オーダー項目」の文言。セット登録画面で両部門のフォーム。コンソールのエラー無し。
- 検証(全体): `tsc -b`・lint(エラー 0、警告 195 件。写しが減ったぶん着手前の 197 件から 2 件減)・import 循環 0・
  `dead-exports.cjs` の参照ゼロは `demo-seed` の `preflight` だけ。backend は触っていないので rspec は回していない。

### 次の候補(今回やらない)

1. **放射線のオーダーフォームを `ExamOrderForm` に乗せる**(`RadOrderForm.tsx` 1,640 行。67 行・65 行・56 行の塊が 3 部門同一)。
   JJ1017・部位・左右・重複撮影の警告・同意書を持つので設定だけでは畳めない。先に `OrderFrame` / `FrameDateTime` /
   `GroupEditor` の枠を部品に切り出す形になる。処置(`TreatmentOrderForm.tsx` 1,230 行)はその次。
2. **処置のオーダー登録・編集パネルと初期値 hook**(第 6 回の候補 2。機能の判断待ち)。
3. **ワークリスト 12 画面の共通部品**(第 7 回の候補 3 のまま)。
4. **JANIS コード表の取込 3 本**(第 7 回の候補 4 のまま)。
5. `masterClient` の `if (!res.ok) throw await buildError(res);`。
6. `dead-exports.cjs` の「export だけ不要」約 1,450 件。
7. backend の `set_search_columns`。

### 残すと判断したもの

- 手術・病理のオーダーフォームにある `TemplateTextField` の写し。ラベルを包まず `aria-label` で名前を付け、行数と
  placeholder も違う(fieldset 直下に置くための別の作り)。共通版に寄せると props が増えるだけ。
- `LabOrderItemSearchModal` と `LabOrderItemPage` の検索フォーム 54 行。モーダルは選ぶだけ、画面は編集への入口で、後ろが違う。
- 第 8 回の「残すと判断したもの」は変わらず(`App.css` の色の直書き 144 行、種別ごとの分岐、`oralExamHelpers.ts` の PUT ほか)。

## 第 8 回（2026-11-24）

第 7 回以降の約 45k 行(81 コミット。透析・外注検査・約束処方・医療関連感染サーベイランス・紹介台帳・成分マスタ・
テンプレートの下書きほか)を含めて全体を洗い、第 5〜7 回で見送ってきた「次の候補 1」(生理・内視鏡・処置の FHIR に
触れる層)のうち、実施記録・実施入力・オーダーの組み立てを同日実施した。差し引き約 2,460 行減。FHIR に書く
リソースは変えていない(下の突き合わせ)。backend と上流 fhir-server は触っていない。

### 正しさ

なし。ただし次の 2 件を見つけた(未修正。直すかはユーザーの判断):

- **生理検査の実施入力だけロット番号の欄が無い。** 内視鏡・処置は薬剤付加情報でロット管理の薬にロットの列を出して
  `medication-lot-number` を書くが、生理検査は出さず書かない(`recordsLotNumber: false` で今の動きを保った)。
  超音波造影剤などで要るなら `physioResultHelpers.ts` と `PhysioPerformModal.tsx` の設定を true にするだけで揃う
  (FHIR 出力が変わるので機能変更)。
- **生理検査と内視鏡のオーダーフォームの食い違い**(`compare-departments.py` の差 112 行のうちコードの差)。
  内視鏡だけ `<form noValidate={hideSubmit}>`、依頼病名の欄の `<label>` の入れ子、テンプレートのボタンを包む
  `*-gp__template-actions` を `onOpenTemplate` が無いときも出すか、が違う。片方に入れた修正がもう片方に
  入っていない形に見える。フォームを寄せるときはどちらが正かを先に決める。

### 上流に寄せた

なし。

### コメント整理

スキャンの当たり(「以前はどう書いてあったか」「修正した本人」「要確認」= 投与量換算の導出根拠、「中止した処方」など)は
前回と同じく業務の意味で使う語だったので、書き換えは無し。共通化で部門ごとのファイルに残したコメントは、
その部門に固有の理由(投与経路の選び方、器材マスタを挟まない理由、JED 用語の入れ方)だけにした。

### 未使用の削除

- 参照ゼロの export 3 件: 透析の `isUpcomingDialysisAppointment` と `dialysisShiftStart`、紹介台帳の `isReferralServiceRequest`。
- backend・上流は 0 件(`dead-ruby-methods.py`)。

### 機械的な重複統合

**生理検査・内視鏡・処置の実施記録(`fhir/*ResultHelpers.ts`、各約 525 行、正規化後の差 29〜38 行)**

- ハブの Procedure・2 件目以降の手技・薬剤の MedicationAdministration・Task の完了・即実施・取消の DELETE・
  表示用の読み解きは 3 部門で同じで、違いはオーダー種別・`*-procedure-code`・`*-material-quantity` の URL、
  投与経路の選択肢、ロット番号を書くかだけ。`fhir/examResultHelpers.ts` の `createExamResultHelpers(config)` に寄せ、
  部門のファイルは投与経路の選択肢と設定を持って同じ名前で export し直すだけ(約 75 行)。`examTaskHelpers.ts` の
  `createExamTaskHelpers` と同じ形。入力値・表示の型は `Exam*` を正とし、部門の型は別名。
- 放射線(`radResultHelpers.ts`)は被曝線量と器材マスタを持つので乗せていない。

**生理検査・内視鏡のオーダー(`fhir/*OrderHelpers.ts`、各約 850 行、正規化後の差はコメントの 41 行だけ)**

- `fhir/examOrderHelpers.ts` に寄せた。部門の定数に依らないもの(型・GP・分割・DO・削除・要約・時刻)は
  モジュールの関数、オーダー種別と 6 つの URL に依るもの(明細とヘッダの組み立て・読み戻し・新規／更新の Bundle)は
  `createExamOrderHelpers(config)`。URL は部門のファイルに文字列のまま書いてある(`grep` で引けるように。
  部門名から組み立てない)。
- 処置(`treatmentOrderHelpers.ts`)は検査種別・依頼病名・検査目的・至急区分を持たないので乗せていない。

**実施入力モーダル(`components/*PerformModal.tsx`、各約 570 行、正規化後の差 19〜46 行)**

- 入力欄を `components/ExamPerformInputModal.tsx` に寄せ、部門のファイルは設定(見出しの文言・データセットの hook・
  投与経路・ロットの欄を出すか・診療行為検索の最初の章)と、一覧の「実施」の包みだけ(約 60 行)。
  `PhysioPerformInputModal` などの名前と props は変えていないので、オーダーフォーム側は無変更。

- 検証(FHIR 出力): 一時のスクリプトを `vite build`(`ssr`)で束ねて Node で実行し、UUID と時刻を固定した入力で
  変更前後の出力を突き合わせた。実施記録は 3 部門 × (実施登録・Task の有無・ロットの有無・即実施・取消・読み解き・
  他部門の Procedure の混入)で 22 万字、オーダーは 2 部門 × 5 通りのフォーム(セット・単独・日付未定・予約・
  テンプレート 3 態)で新規・分割・予約つき・読み戻し・更新・中止中の更新・削除・DO の 55 万字が**完全一致**。
- 検証(画面): 内視鏡一覧の実施入力(データセットの初期行、ロット管理の薬を足すとロットの列が出る)、生理検査一覧で
  実施登録 → Procedure と MedicationAdministration を上流で確認 → 取消で 0 件・受付済に戻る、処置一覧で
  「処置内容」の見出しと診療行為検索が J から開くこと、カルテの内視鏡オーダー画面とカードの表示。コンソールのエラー無し。
- 検証(全体): `tsc -b`・lint(エラー 0、警告 197 件で着手前と同数)・import 循環 0・`dead-exports.cjs` の参照ゼロは
  `demo-seed` の `preflight` だけ。backend は触っていないので rspec は回していない。

### 次の候補(今回やらない)

1. **生理検査・内視鏡のオーダーフォーム**(`PhysioOrderForm.tsx` / `EndoscopyOrderForm.tsx`、各約 1,640 行、差 112 行)。
   上の「正しさ」の食い違いをどちらに揃えるか決めてから。放射線(差 950 行前後が同形)と処置(520 行)は
   その次。あわせて `hooks/use*OrderInitialValues.ts` と `*OrderPanels.tsx`。
2. **処置のオーダー登録・編集パネルと初期値 hook**(第 6 回の候補 2。機能の判断待ち)。
3. **ワークリスト 12 画面の共通部品**(第 7 回の候補 3 のまま)。
4. **JANIS コード表の取込 3 本**(第 7 回の候補 4 のまま)。
5. `masterClient` の `if (!res.ok) throw await buildError(res);`。
6. `dead-exports.cjs` の「export だけ不要」約 1,430 件。
7. backend の `set_search_columns`。
8. `Integrations::Ssmix2::MessagesController#purge` の日付の覚え方(第 7 回の「正しさ」。未修正のまま)。

### 残すと判断したもの

- `BloodPurifierPage` / `RadMaterialPage`(重複ブロックは 51 行 + 35 行だが、正規化後の差は 365 行で別物)。
- `KarteTimeline.tsx` と `RxOrderViewModal.tsx` の RP の表示 62 行。カードは行ごとの操作を持ち、モーダルは読むだけ。
- `src/fhir` の import 循環 3 件(`adverseEventHelpers` ↔ `extractRecordQuery` 経由、`dicomImport` ↔ `dicomdir`)。
  検証コマンドの対象(`api/queries` ほか)の外で、今回の変更とは無関係。
- 第 7 回の「残すと判断したもの」は変わらず(`App.css` の色の直書き、種別ごとの分岐、`oralExamHelpers.ts` の PUT ほか)。

## 第 7 回（2026-11-08）

第 6 回以降の約 51k 行(117 コミット。SS-MIX2 出力・留置物管理・麻酔科術前診察・細菌検査ラベル・頻用病名・
ラベル／処方箋の病棟一括発行・業務フロー図ほか)を含めて全体を洗い、backend に集まっていた写し(帳票レンダラ・
持ち主つき定義のモデル・official/local マスタのコントローラ・管理カテゴリの CRUD)を同日実施した。
差し引き約 350 行減。FHIR に書くリソースと `/master` `/admin` の JSON は変えていない。

### 正しさ

なし。ただし次の 1 件を見つけた(未修正。直すかはユーザーの判断):

- `Integrations::Ssmix2::MessagesController#purge` の「1 日 1 回だけ古い行を消す」が、コントローラのインスタンス変数
  `@purged_today` で日付を覚えている。コントローラは要求ごとに作られるので毎回 nil になり、エージェントのポーリング
  ごとに `purge_written!` / `purge_processed!` が走る(結果は正しいが、1 日 1 回にはなっていない)。あわせて
  `Date.current`(UTC)を使っている(`FacilityClock.today` の約束からも外れる)。直すなら日付の覚え場所を
  `Ssmix2::PollState` などの行に移す。

### 上流に寄せた

なし。上流 fhir-server は触っていない(未使用メソッド・経緯コメントとも 0 件)。

### コメント整理

スキャンの当たり(「以前はどう書いてあったか」「修正した本人」「要確認」= `needs_review`、「中止した処方」など)は
第 6 回と同じく業務の意味で使う語だったので、書き換えは無し。

### 未使用の削除

- frontend の参照ゼロの export 5 件: 自己血の `collectionAppointmentId`(採血記録の拡張は書くだけで読む側が無い)と
  `cancelCollectionPlanEntries`(オーダーの中止・削除は `transfusion.ts` が予定を別に扱う)、留置物の刺入部観察の
  型 `SiteFindingGrade` / `SiteFixation` / `SitePatency`(選択肢は `SiteFindingItem.options` の文字列)。
- backend・上流は 0 件(`dead-ruby-methods.py`)。

### 機械的な重複統合

**帳票レンダラの `layout_item_ids`(同じ 15 行が 6 か所)**

- `Reports::ReportText.layout_item_ids(layout_path)` は既にあり 9 本のレンダラが使っていたのに、検体・細菌・病理ラベルと
  処方箋の 4 本が private の写しを持っていた。写しを消して `ReportText` を呼ぶ。`ThinreportsRenderer` は DB に保存した
  レイアウト(`@layout.tlf` の文字列)を読むので、文字列版 `layout_item_ids_in(tlf)` を足して `layout_item_ids(path)` は
  その薄い包みにした(「トップレベルのみ、list 非対応」「3 つ目の戻り値は ID を持つ全アイテム」の説明はここに移した)。

**細菌・病理の検体ラベルレンダラ(96〜101 行、正規化後の差 29 行)**

- 容器 1 つ = 1 ページの流し込み・患者欄・容器番号・バーコード・至急の表示は同じで、違いは検体の表示(`specimen_label`)と
  日付の表示(`date_label`)だけ。`Reports::ContainerLabelRenderer` を基底にし、部門のクラスはその 2 つ(細菌は時刻付きの
  `date_time` も)を持つだけ(20〜25 行)。検体検査のラベル(`LabLabelRenderer`)はラベルがハッシュで複数オーダーをまたぎ、
  採取管マスタも引くので乗せていない。
- 検証: `rails runner` で同じ Label(至急あり／なし × 2 枚)を前後のコードで PDF にし、`pdf-reader` で取り出した各ページの
  文字列が完全一致。rspec はレンダラをモックしているので、この比較が実質の確認。

**持ち主つき定義のモデル(5 本 + 2 本)**

- `roots_for` / `owner_must_match_scope` / `assign_code` / `definition_with_defaults` / `definition_shape` / `scope :ordered` が
  チャート定義・分析ダッシュボード・診療ダッシュボード・データ抽出の条件・頻用病名(11-07 に 5 本目が増えた)に同じ形で
  あった。`app/models/concerns/scoped_owner.rb`(`roots_for`・`owner_must_match_scope`・`ordered`)と、それを含む
  `scoped_definition.rb`(`assign_code`・`definition_with_defaults`・`JsonShape` の `definition_shape`)に寄せた。
  チームを持たないモデル(診療ダッシュボード・頻用病名)の `roots_for` は `SCOPES` に `team` が無ければチームの条件を
  足さない(前と同じ SQL)。データ抽出の条件はタブごとの形、頻用病名は病名と修飾語の形で `definition_shape` を
  上書きしたまま。`before_validation` / `validates` / `validate` の行は検証の順(エラーの並び)を保つためモデルに残した
  (第 6 回の `ValidityPeriod` と同じ判断)。
- オーダーセットと患者フォルダ(definition を持たない)は `ScopedOwner` だけを含む。`roots_for(team_ids:)` を受けるように
  なるが呼び元は渡していない。
- コントローラ側: `ScopedDefinitions` と `OrderSetsController` に同じ `forced_owner_id` / `authorize_practitioner_scope!` /
  `render_forbidden` があったので `Master::PractitionerScopeGuard` に。患者フォルダの `forced_owner_id` は認証の種別
  (`:session` 以外はパラメータを通す)が違うので乗せていない。
- 検証: `spec/models` と `/master` の該当 8 本の request spec 248 件通過。開発環境で `/master/favorite_conditions` …
  `/master/patient_folders`・`team_id` 付きの `/master/clinical_dashboards` が 200 で件数が前と同じ。

**頻用の印だけ編集できる official/local マスタ(第 6 回の「3 本まとめて別テーマ」)**

- 細菌の菌・抗菌薬、病理臓器のコントローラにあった同じ `update`(official は `frequent` だけ更新)と `destroy`(official は
  断る)を `Master::FrequentOfficialRecords` に。断る文言の「配布ファイル由来」「規約付録由来」は `official_source_label` で
  渡し、前と同じ文字列を返す。`OfficialLocalRecords` の後に include して差し替える形。

**管理のカテゴリ CRUD(ファイル・テンプレート、74 行 × 2 でモデル名以外同一)**

- `Admin::CategoryRecords`(ログイン認証への切り替え・一覧・登録・更新・削除・`summary`)に寄せ、コントローラは
  `category_class` を返すだけ。削除しても上流の分類が残る説明はコントローラのコメントに残した。

- 検証(全体): backend rspec 2407 件通過(着手前と同数。第 5・6 回に落ちていた `intake/staff_spec` は直っていた)、
  `tsc -b`・lint(エラー 0。警告は 202 件で着手前と同数。第 6 回の 34 件から増えたのは 11 月の依存更新で
  React Compiler 系の規則が増えたため)・import 循環 0・`dead-exports.cjs` の参照ゼロは `demo-seed` の `preflight` だけ。
  開発環境で `/master` `/admin` の該当エンドポイントの一覧が 200。

### 次の候補(今回やらない)

1. **生理・内視鏡・処置(・放射線)の FHIR に触れる層**(第 5・6 回の候補 1)。オーダーフォーム(生理・内視鏡で正規化後の差
   112 行、実施欄・テンプレート欄の 111 行と 65 行の塊は 3 部門同一)、実施入力モーダル(81 行・64 行の塊が 3 部門同一)、
   `*OrderHelpers.ts`(37 行・35 行の塊が 3 部門同一)。round-trip で前後の JSON を突き合わせながら進める。
2. **処置のオーダー登録・編集パネルと初期値 hook**(第 6 回の候補 2。機能の判断待ち)。
3. **ワークリスト 12 画面の共通部品**(第 2 回の候補 3)。リハビリと栄養指導は 1,000 行で差 235 行だが、差が 60 か所に
   散っていて設定方式では畳めない。11-08 の「終了・中止・退院で予約が残る」修正が 2 本に別々に入ったのは、
   `api/queries` 側(`rehab.ts` / `nutritionGuidance.ts`、差 318 行)の重複なので、寄せるならそちらから。
4. **JANIS コード表の取込 3 本**(`MicroOrganismImporter` / `MicroSusceptibilityMethodImporter` / `MicroSpecimenTypeImporter`)。
   `Result` / `call` / `header_columns` / `build_rows` の骨格が同じ(15 + 10 + 9 + 8 行の塊)。見出し語・列の対応・
   系統の引き継ぎを設定で渡す基底クラスにできるが、設定の方が本体より長くなりそうなので見送った。
5. `masterClient` の `if (!res.ok) throw await buildError(res);`(約 330 か所)。
6. `dead-exports.cjs` の「export だけ不要」約 1,340 件(第 4 回から据え置き)。
7. backend の `set_search_columns`(第 6 回の候補 6)。

### 残すと判断したもの

- 細菌・病理のラベル台帳(`MicroLabelReport` / `PathoLabelReport`、差 190 行)。Specimen の台帳同期(`existing.each` …
  `retire_entry`、約 30 行)は同じだが、容器の組み方(細菌は検体の容器 + ボトル、病理は検体 × 容器数)が違う。
- 注射と輸血の照合ステップ(`InjectionVerifyStep` / `TransfusionVerifyStep`、差 66 行)。RP とバッグ・確認者の有無で
  表の行が違い、名前だけの違いではない。
- `NewPatientFields` / `PatientForm` の 61 行(住所・連絡先の欄)、`RoomForm` / `WardForm` の 39 行、
  `extract/*ExtractPanel` の期間・診療科の 45 行。業務は同じでも親フォームの状態の持ち方が違い、部品に切ると
  props の受け渡しが元より長くなる。
- `ExamItemPage` / `TreatmentItemPage` / `RadItemPage` の 44〜48 行(第 5 回の判断のまま。処置は検査種別を持たない)。
- `oralExamHelpers.ts` の PUT に `fullUrl` が無い点(第 5 回の判断のまま)、`extractQueryModel.ts` の `toISOString().slice(0, 10)`
  (`Date.UTC` の算術)、`ranAt: new Date().toISOString()`(第 6 回の判断のまま)。
- `App.css` の色の直書き 144 行(第 6 回の 129 行から 15 行増。増えた分は留置物・麻酔科術前診察の画面)。第 3 回の判断のまま。
- `KarteTimeline.tsx`(43)・`PathwayOrderModal.tsx`(10)・`RegimenPanels.tsx`(7)の種別ごとの分岐。
- `import_result_json`(シート名も返す 3 本)。`Importable` の既定を `respond_to?` で広げると暗黙になるので、そのまま。

## 第 6 回（2026-11-01）

第 5 回以降の約 71k 行(101 コミット。処方のチェック・化学療法の帳票と暦・栄養管理／褥瘡対策計画書・待合表示板・
3 点認証・指導管理料・祝日マスタほか)を含めて全体を洗い、第 5 回の「次の候補 2」(生理・内視鏡の masterClient /
masterQueries)と、FHIR の出力に触れない残りの「名前だけ違うファイル」を同日実施した。差し引き約 1,950 行減。
FHIR に書くリソースと `/master` に送る JSON(URL のパラメータの並びも)は変えていない。

### 正しさ

なし。見つけた不具合も無い(backend rspec の `spec/requests/intake/staff_spec.rb:48` が 1 件落ちるのは第 5 回と同じで、
変更前のツリーでも落ちる)。

### 上流に寄せた

なし。上流 fhir-server は触っていない(未使用メソッド・経緯コメントとも 0 件)。

### コメント整理

スキャンの当たりはすべて業務の意味で使う語(版履歴の「以前はどう書いてあったか」、「修正した本人」、投与量換算の
導出根拠「要確認」= `needs_review` フラグの説明)だったので、書き換えは無し。

### 未使用の削除

- frontend の参照ゼロの export 11 件: 第 5 回で別名として残した `physioTaskActions` / `PhysioTaskAction` /
  `PhysioExamTypeNames`(内視鏡も同じ 3 つ)、`CancerRegistryCandidates` / `CancerRegistryResponses`、
  `INFECTIOUS_POPULATE_VARIABLES`、`surgeryPeriodLabel`、`injectionRpBarcode`(RP バーコードは backend
  `Reports::InjectionMeta.rp_barcode` だけが組み、frontend は読むだけ。`docs/injection-order-design.md` の記述も直した)。
- factory 化で呼び元が無くなった部門名の別名 27 件(`searchPhysioExamTypes` … `endoscopyItemLayoutClient`、
  `PhysioItemSearchResult` などの型 10 件、`PhysioItemFilters` / `PhysioWorklistResult` ほか)。
  残したのは呼び元のある `PhysioItem` / `EndoscopyItem` / `*ExamType` / `*ExamTypePayload` / `searchEndoscopyItems`(demo-seed)。
- backend は 0 件。`dead-ruby-methods.py` が挙げた `WaitingBoard::Snapshot#board_call?` は endless def
  (`def called_by_exam_start? = … && board_call?`)の右辺から呼ばれていた誤検出で、スクリプトを直した(右辺の呼び出しを数える)。
- 置き場所のずれ: 全マスタ共通の取込 API `importMaster` が `masterClient/endoscopy.ts` にあったのを `core.ts` へ。

### 機械的な重複統合

**オーダー登録・編集パネル(生理・内視鏡・放射線、203 行 × 3、正規化後の差 2〜12 行=コメントだけ)**

- `components/ExamOrderPanels.tsx` の `createExamOrderPanels(config)` に寄せ、部門のファイルは FHIR の組み立て関数
  (`build*OrderBundle` / `build*OrderUpdateBundle` / `build*OrderWithPerformBundle` / `buildDo*OrderForm` / `empty*OrderForm`)・
  初期値の hook・更新 mutation・フォーム部品・一覧のクエリキーを渡すだけ(各 28 行)。export 名は変えていないので
  `KarteRightPane` の対応表はそのまま。処置は編集で予約を新しく作らず回答 id も持たないので乗せていない。
- オーダー初期値の hook(`use{Physio,Endoscopy,Rad}OrderInitialValues`、45 行 × 3、差 0〜4 行)も
  `hooks/useExamOrderInitialValues.ts` の `makeExamOrderInitialValuesHook` に。別患者のときの文言(「生理検査」など)は設定。
- 検証: 開発環境でテスト太郎に生理検査(心電図)を登録 → 病棟・依頼科の拡張と依頼医が付くこと、編集で項目を足して
  更新 → ヘッダが版 2・明細 2 件になること、削除(`deletePhysioOrderRequest`)で消えること。内視鏡の登録フォームと
  放射線の DO(10-31 の胸部 X 線を複写、入院の初期値)を表示で確認。

**生理・内視鏡の masterClient / masterQueries(第 5 回の候補 2。差 40 / 7 行)**

- `api/masterClient/examMaster.ts` の `examMasterClient<T, P>(dept)`(検査種別・項目・セット構成・データセット・伝票の
  API を部門名から組む)と、`api/masterQueries/examMaster.ts` の `examMasterHooks(dept, client)`。検査種別の型は部門から
  渡す(内視鏡だけ `jed_exam_category`)。URL のパラメータは固定の並び(`name, exam_type_code, active, page, per` など)で
  組み、空・false・0 は送らない(前と同じ)。
- 部門のファイルは `physioMasterClient` と hook の別名(`usePhysioItemSearch = hooks.useItemSearch`)を並べるだけ。
  import 元 20 ファイルは触っていない。
- 検証: 生理検査の検査種別(名称+有効のみで検索 → `?name=…&active=true&page=1&per=20`、編集モーダルの保存 → PATCH と一覧の
  読み直し)、内視鏡の検査種別(JED 区分の列と欄、保存)、生理検査の項目マスタ(一覧・選択肢・データセット・詳細
  `physio_items/57` とセット構成 3 件)、内視鏡オーダー画面の項目選択で `endoscopy_items?item_code=…&per=200` と
  `endoscopy_set_items?set_item_code=…&per=500` が前と同じ形で出ること。

**生理・内視鏡の `api/queries`(219 行 × 2、差は整形とコメントだけ)**

- `api/queries/examOrder.ts` の `createExamOrderQueries(config)`。部門一覧の検索(`category=…|physio&occurrence=…&based-on:missing=true`
  + `_include` / `_revinclude`)、進捗の更新(実施済から戻すときの実施記録の削除と所見レポートの guard)、実施登録、
  オーダー更新(予約の付け替え)、削除をまとめた。クエリキー(`physio-order` / `physio-worklist` …)は部門名から組む。
- 検証: 生理検査一覧(08-24)と内視鏡一覧(08-24)の検索 URL が前と同じこと、生理検査の「受付」→ 受付済、ケバブの
  「取消」→ 依頼済に戻ること(Task が v1 accepted → v2 requested)。内視鏡のケバブに取消・中止が出ること。

**backend の concern 2 本**

- `Master::ValidityPeriod` に `valid_period_is_ordered` の本体を移した(18 モデルで同じ 5 行)。`validate` の行は各モデルに
  残し、検証の登録順(エラー配列の順)を変えていない。開始日の呼び名が違う `RadMaterial`(採用開始日)と
  `DatasetModel`(運用開始日)は `valid_period_start_label` を上書き。`DatasetModel` は `include Master::ValidityPeriod` を
  `included do` の外に出した(中で include すると祖先の並びで上書きが効かず、rspec 4 件で見つかった)。
- `Master::OfficialSource`(`OFFICIAL` / `LOCAL` / `SOURCES`・`source` の検証・`official` / `local` スコープ・`official?`)を
  細菌 4 本・病理臓器・JJ1017 部品コードの 6 モデルに。定数は `Master::MicroOrganism::OFFICIAL` のまま引ける。
- 検証: backend rspec 2218 件中 2217 通過(上記の 1 件は前からの失敗)。

- 検証(全体): `tsc -b`・lint(エラー 0、警告 34 件は着手前と同数)・import 循環 0・`dead-exports.cjs` の参照ゼロは
  `demo-seed` の `preflight` だけ(第 4 回から据え置き)。

### 次の候補(今回やらない)

1. **生理・内視鏡・処置の FHIR に触れる層**(第 5 回の候補 1)。差分を読むと名前だけではない:
   `*ResultHelpers.ts`(524 行、差 29〜47 行)は内視鏡・処置がロット番号(`withLotNumber` / `lotNumberLabel`)を持ち
   生理検査が持たない点と、投与経路の選択肢(生理は吸入・動注、内視鏡・処置は外用・直腸内)が違う。
   `createExamResultHelpers({ dept, routeOptions, lotNumber })` の形にできるが、FHIR の出力(MedicationAdministration の
   拡張)に触れるので、3 部門 × (実施・即実施) の round-trip で前後の JSON を突き合わせてから。
   `*OrderHelpers.ts`(857 行、差 41 行)、実施入力モーダル(587 行、差 46〜57 行)、オーダーフォーム(1,529 行、差 112 行)も同様。
2. **処置のオーダー登録・編集パネルと初期値 hook**(今回の `ExamOrderPanels` に乗せていない)。編集で予約を新しく作る
   流れと回答 id を処置にも持たせるかは機能の判断なので、持たせるなら乗せる。
3. **ワークリスト 12 画面の共通部品**(第 2 回の候補 3)。リハビリと栄養指導は 474 行が同じ(正規化後の差 233 行)。
4. `masterClient` の `if (!res.ok) throw await buildError(res);`(326 か所。今回の factory で 28 か所減)。
   `examMaster.ts` の `getJson` / `postJson` / `deleteOne` を `core.ts` に上げれば個別のマスタも同じ形にできる。
5. `dead-exports.cjs` の「export だけ不要」約 1,200 件(第 4 回から据え置き)。
6. backend の `set_search_columns`(`name` / `short_name` / `name_kana` の 3 列を正規化する同じ 5 行が検査種別 2 本・
   検体検査項目ほかにある)。列の組み合わせがモデルごとに少しずつ違うので、まとめるなら列名を渡す形。

### 残すと判断したもの

- `ranAt: new Date().toISOString()`(ダッシュボード・データ抽出)。日時の文字列をそのまま `dateTimeLabel` で表示するだけで、
  先頭 10 文字を日付に使っていない(スキャンの誤検出)。
- `App.css` の色の直書き 129 行(第 5 回の 144 行から増えていない)。第 3 回の判断のまま。
- `KarteTimeline.tsx`(33)・`PathwayOrderModal.tsx`(10)・`RegimenPanels.tsx`(7)の種別ごとの分岐。カード本体は分けてあり、
  残りは種別固有の操作とパス・レジメンの展開先の振り分け。
- 細菌 2 本(抗菌薬・菌)と病理臓器のコントローラの同じ 15 行(official の行は `frequent` だけ更新できる)。
  `Master::OfficialLocalRecords` に乗せられるが、既に concern があってその例外として書かれている箇所なので、
  乗せるときは 3 本まとめて別テーマにする。
- `clinical_dashboard.rb` と `dashboard.rb` の `roots_for` ほか 16 行。診療ダッシュボードはチームを持たない違いがあり、
  2 本だけなので concern にしない。

## 第 5 回（2026-10-24）

第 4 回以降の約 11k 行(33 コミット。様式テンプレート・診療ダッシュボード・パス／レジメンの目次と承認取消ほか)を
含めて全体を洗い、第 4 回の「次の候補 1」(生理・内視鏡の名前だけ違うファイル)のうち FHIR の出力に触れない層を
同日実施した。差し引き約 2,400 行減。FHIR に書くリソースと `/master` に送る JSON は変えていない。

### 正しさ

なし。見つけた不具合も無い(backend rspec の `spec/requests/intake/staff_spec.rb:48` が 1 件落ちるが、
変更前のツリーでも同じく落ちる。Web 問診のリンク発行し直しで前のリンクが失効しない。今回は触っていない)。

### 上流に寄せた

なし。上流 fhir-server は触っていない。

### コメント整理

スキャンの当たりはすべて業務の意味で使う語(「以前はどう書いてあったか」を辿る版履歴、「修正した本人」、
「予定していたが止めた」など)だったので、書き換えは無し。共通化で消えた部門ごとの比較コメント
(「生理検査の PhysioItem と同型」「放射線の RadItem との違いは」)は、共通化先の 1 か所に残した。

### 未使用の削除

- backend `Integrations::Orca::Text.widen`(第 4 回で唯一の呼び元 `whole_name` を消した残り)。モジュールごと削除。
- frontend の参照ゼロの export は `demo-seed/index.ts` の `preflight` だけ(第 4 回と同じく `scripts/demo-seed.ts` から使うので残す)。

### 機械的な重複統合

**生理検査・内視鏡の項目検索モーダルと選択肢(正規化後の差 0 行)**

- `components/ExamItemSearchModal.tsx` に寄せ、部門のモーダルは見出しと hook を渡すだけ(呼び出し側は変えていない)。
- `physioItemOptions.tsx` / `endoscopyItemOptions.tsx` → `examItemOptions.tsx`(`KIND_LABELS` と `renderExamTypeOptions`)。
- 両部門で同一だったオーダー項目の型 7 本(`PhysioItem` / `PhysioItemDetail` / `PhysioItemPayload` / `PhysioSetItem` …)を
  `api/masterClient/examItem.ts` の `ExamItem*` に移し、部門名の型は別名として残した(import 元 129 ファイルを触らないため)。
  検索条件 `PhysioItemFilters` / `EndoscopyItemFilters` も `api/masterQueries/examItem.ts` の `ExamItemFilters` の別名。
  検査種別の型は内視鏡だけ JED 区分を持つので部門ごとのまま。

**進捗 Task のヘルパー(生理・内視鏡・処置、正規化後の差 0 行)**

- 状態(4 値)・選択肢・遷移表(`taskActions`)が 3 部門で同じだったので `fhir/examTaskHelpers.ts` に 1 つにし、
  部門ごとのファイルは `Task.code` を渡して helper を作るだけ(`createExamTaskHelpers(PHYSIO_TASK_CODE)`)。
  `createTaskHelpers` に渡す設定は前と同じなので、組み立てる Task は変わらない。部門名の export はすべて残した。

**ワークリスト(生理・内視鏡、差 6 行=文言 3 か所)**

- `pages/ExamWorklistPage.tsx` と `ExamWorklistConfig`(部門名・列の見出し・hook・オーダーの読み方・実施入力モーダル)。
  一覧の 1 行の型 `PhysioWorklistRow` / `EndoscopyWorklistRow` は `api/queries/worklist.ts` の `ExamWorklistRow` の別名にした。
  GP の見出しは `orderEntries` + `entryLabel` を部門側で `{ key, label }` に畳んで渡す(DOM は同じ)。

**項目マスタ画面(差 16 行=コメントと選択肢の文言 1 つ)**

- `pages/ExamItemPage.tsx` と `ExamItemPageConfig`(部門名・「単独(1オーダー1検査項目)」の呼び名・hook・データセットの hook・検索モーダル)。

**検査種別画面(差 53 行=内視鏡だけ JED 区分の列と欄)**

- `pages/ExamTypePage.tsx` と `ExamTypePageConfig`。JED 区分は `jedCategoryOptions` を渡した部門だけ列・欄・payload に出る
  (生理検査の PATCH に `jed_exam_category` が混ざらないことを保存で確認)。

**backend のモデルとコントローラ**

- 生理・内視鏡・処置のオーダー項目モデル(本体同一)→ `concerns/master/order_item_model.rb`。セット構成のモデルは
  名前の規約で引く(`PhysioItem` → `PhysioSetItem`)。
- 同 3 部門のデータセット明細モデル(テーブル名だけ違う)→ `concerns/master/dataset_detail_model.rb`(`with_names` は `table_name` で組む)。
- 生理・内視鏡の項目コントローラ(差はコメント 1 行)→ `concerns/master/exam_item_actions.rb`(`ItemLayoutActions` などと同じ形)。
  処置の項目コントローラは検索と検査種別の扱いが違うので残した。

**目次(テンプレート編集・記入フォーム)**

- `QuestionnaireEditorToc` が自前で持っていた追従処理(約 50 行)を捨て、パス・レジメンと同じ `EditorToc` に区画と項目のツリーを
  渡す形にした。`QuestionnaireResponseToc` は `EditorToc` の項目ツリー(`EditorTocEntries`)を使い、`ResponseTocEntry` は
  `EditorTocEntry` に統一。id の並びにする `flattenAnchorIds` は `hooks/useTocTracking.ts` へ。

- 検証: `tsc -b`・lint(エラー 0、警告 33 件。着手前は 34)・import 循環 0・backend rspec 2128 件中 2127 通過(上記の 1 件は前からの失敗)。
  開発環境の画面で、生理検査一覧(08-24)と内視鏡一覧(08-24。実施入力モーダル・ケバブの取消／中止・所見編集ボタン)、
  内視鏡の項目マスタの一覧と編集モーダル、生理検査のセット項目の編集モーダル(セット構成 2 件・項目検索モーダル)、
  生理検査・内視鏡の検査種別(JED 区分の列・欄の有無と、保存で送る JSON が前と同じこと)、パス編集とテンプレート編集の目次
  (押して移動・現在位置の強調)を確認。

### 次の候補(今回やらない)

1. **生理・内視鏡・処置の FHIR に触れる層**。実施入力モーダル(正規化後の差 19〜57 行、各 587 行)、`*OrderHelpers.ts`(41 行、857 行)、
   `*ResultHelpers.ts`(29〜38 行、529 行)、オーダーフォーム(生理と内視鏡で 112 行、1,529 行)。round-trip で前後の JSON を
   突き合わせながら進める。
2. **生理・内視鏡の `masterClient` / `masterQueries`**(型を寄せたあとも関数は部門ごと。正規化後の差は 40 行 / 7 行)。
   第 4 回の `itemLayoutClient` / `itemLayoutHooks` と同じ factory にできる。
3. **ワークリスト 12 画面の共通部品**(第 2 回の候補 3)。リハビリと栄養指導は 512 行が同じ(差 233 行)。
4. `masterClient` の `if (!res.ok) throw await buildError(res);`(318 か所)。
5. backend の official/local 区分を持つマスタ 5 本(細菌 4 本・病理臓器)の同じ定型 14 行。concern にできるが小さい。
6. `dead-exports.cjs` の「export だけ不要」1,115 件(第 4 回から据え置き)。

### 残すと判断したもの

- `extractQueryModel.ts` の `date.toISOString().slice(0, 10)`。`Date.UTC` で組んだ日付の算術なので JST 9 時前の問題は起きない(スキャンの誤検出)。
- `oralExamHelpers.ts` の PUT エントリに `fullUrl` が無い点。既存の Observation を更新する PUT で、来歴は `url` の id で付く。
- `KarteTimeline.tsx` の種別ごとの分岐(33 か所)。カード本体は第 3 回で種別ごとのファイルに分けてあり、残りは種別固有のバッジと操作。
- `App.css` の色の直書き 144 行。第 4 回以降に増えたものは無く、危険色・警告色は第 3 回で変数化済み。
- 処置の項目マスタ画面・ワークリスト・項目コントローラ。検査種別を持たないので、生理・内視鏡の共通化には乗せない。

## 第 4 回（2026-10-20）

第 3 回以降の約 118k 行(160 コミット)を対象に候補を洗い、マスタ画面の部門ごとの写しを中心に同日実施した。
差し引き約 5,100 行減。FHIR に書くリソースと `/master` に送る JSON は変えていない。

### 正しさ

なし(見つけた不具合も無い)。

### 上流に寄せた

なし。上流 fhir-server は触っていない。

### コメント整理(4 件)

「今まで通りに」「以前の形」「照会の仕組みを入れる前に」「従来どおり」を現状の説明に書き換えた
(`advisoryHelpers.ts`・`oralExamHelpers.ts`・`RxInquiryHistory.tsx`・`notifications.rake`)。スキャンのほかの当たりは
業務の意味で使う語(「これまでの実施記録」「修正した本人」など)だった。

### 未使用の削除

- frontend の参照ゼロの export 12 件(`worstSeverity`・`isEwsAlertTask`・`isPlanDerivedOrder`・`traineeLevelLabel` ほか)と
  型 `NursingObservationResult`。
- backend の参照ゼロのメソッド 12 件(データセット明細 4 モデルの `referenced_record`、`MedicalMaterial` / `MedicalProcedure` の
  `abolished?`、`SurgeryCategory#path_name`、ORCA の `whole_name` ほか)。データセット明細の `REFERENCES` は
  `DETAIL_TYPES` の元として残し、「名称解決で使う」という説明を直した。

### 機械的な重複統合

**オーダーレイアウト(検体検査・放射線・生理・内視鏡・処置の 5 部門)**

- クライアント 5 × 8 関数と型 5 × 5 本 → `api/masterClient/itemLayout.ts` の `itemLayoutClient(codeKey, layoutsPath, cellsPath)`。
  項目コードの列名(検体検査は `order_item_code`、ほかは `item_code`)は `codeKey` で受け、セルの payload は `code` で
  渡すとクライアントが列名に直して送る。
- hook 5 × 4 本 → `api/masterQueries/itemLayout.ts` の `itemLayoutHooks(name, client)`(`radItemLayoutHooks.useLayout()` の形)。
  キャッシュのキーは前と同じ。`medicine.ts` に置かれていた `LAB_LAYOUTS_KEY` は不要になった。
- 画面 5 本(各 498 行、差は文言 4〜10 行)→ `pages/ItemLayoutPage.tsx` と、設定(題・hook・候補の引き方・検索モーダル・
  文言)を渡すだけの部門のページ。
- 検証: 5 画面の表示、放射線と検体検査でマスへの配置・表示名の保存・削除(POST の JSON が `item_code` /
  `order_item_code` で前と同じ)、内視鏡・生理・処置のマス編集欄と項目選択モーダル、カルテのオーダーフォーム
  5 部門の伝票タブ。

**実施入力データセット(放射線・生理・内視鏡・処置の 4 部門)**

- クライアント 4 × 9 関数と型 4 × 6 本 → `api/masterClient/performDataset.ts` の `performDatasetClient<D>(datasetsPath, detailsPath)`。
  放射線だけ明細が算定用コード(`receipt_material_code`)を持つので `RadDatasetDetail` として拡張し、ほかは
  `PerformDatasetDetail` を直接使う。
- hook 4 × 6 本 → `api/masterQueries/performDataset.ts` の `performDatasetHooks({ name, client, itemsKey, searchItemsByCodes })`。
  実施入力モーダルの `useLinesForItems` と項目マスタの `useOptions` もここから。キャッシュのキーは前と同じ。
- 画面 4 本(差 10〜45 行)→ `pages/PerformDatasetPage.tsx`。部門の違いは設定(薬剤の呼び名と造影剤区分の絞り込み、
  器材の検索モーダル、手技料の初期区分、器材の算定コード併記、経路の選択肢、紐付け先の呼び名)。
- 検証: 4 画面の一覧と編集モーダル(見出し・プレースホルダ・経路の選択肢が前と同じ)、放射線の器材の算定コード併記、
  明細の追加・数量変更・外す(JSON が前と同じ)、造影剤の検索モーダルが造影剤区分で開くこと、処置の手技料が J 区分で
  開くこと、放射線ワークリストの実施入力に CT のデータセット明細が初期表示されること(検証のために受付し、取消で戻した)、
  4 部門の項目マスタのデータセット選択肢。

- 検証(全体): `tsc -b`・lint(エラー 0、警告 29 件は着手前と同数)・import 循環 0・backend rspec 2084 件通過。

### 次の候補(今回やらない)

1. **生理・内視鏡の残りの名前だけ違うファイル**。正規化後の差は、ワークリスト 6 行(683 行)、項目マスタ画面 16 行(836 行)、
   検査種別画面 73 行(311 行)、実施入力モーダル 46 行(処置とは 19 行)、`*OrderHelpers.ts` 41 行。画面はレイアウト・
   データセットと同じ設定方式で寄せられる見込み。ただし `*OrderHelpers.ts` と実施入力モーダルは FHIR の出力に触れるので、
   round-trip で前後の JSON を突き合わせながら進める。
2. **生理・内視鏡・処置のオーダーフォーム**(1,129〜1,530 行、生理と内視鏡は正規化後 112 行差)。第 2 回の候補 1 の残り。
   放射線(JJ1017・線量)は別のまま。
3. **ワークリスト 12 画面の共通部品**(第 2 回の候補 3)。
4. `masterClient` の `if (!res.ok) throw await buildError(res);`(第 2 回の候補 4 の後半)。今回の factory 2 本で
   約 70 か所減ったが、残りは個別のマスタ。
5. `dead-exports.cjs` の「export だけ不要」546 件は手を付けていない(多くは部門ごとの型と定数で、外しても読みやすさは変わらない)。

### 残すと判断したもの

- `DatasetPickList` の `DatasetDetailLike`(構造で受ける型)。`PerformDatasetDetail` に揃えられるが、実施入力側の型を
  触ることになるので次の候補 1 と一緒に見る。
- `demo-seed/index.ts` の `preflight`(`dead-exports` に出るが `scripts/demo-seed.ts` から使う)。

## 第 3 回（2026-10-04）

第 2 回以降の約 22k 行(注射カレンダー・カルテ内リンク・自科／個人の絞り込みほか)を中心に、全体を再点検して
同日に実施した。上流が対応していない検索パラメータを送って黙殺されている箇所は 0 件(全リソース型で照合)。

### 正しさ

| # | 箇所 | 問題 | 対応 |
|---|---|---|---|
| S1 | バイタル・テンプレート回答・DPC 様式1・確定署名・検査結果の発行日時 | `toISOString()`(UTC)で書き、カルテなどが文字列の先頭 10 文字を診療日にしていた。JST 0〜9 時の記録が前日に並ぶ | 書き込みは `toFhirDateTime` / `nowFhirDateTime`(オフセット付き)。読む側は `lib/dates` の `localDay` / `epochOf`、表示は `dateTimeLabel` がオフセット付きの値を端末時刻に直す(既存の UTC データも正しく読める) |
| S2 | 予約(`slotEntry`) | Slot を busy にする PUT に `ifMatch` が無く、同じ空き枠を 2 人が同時に取ると両方成功した | busy にするときは読んだ版を `ifMatch` で添える。412 は「先に更新されています」と出し、枠を読み直す |
| S3 | 食事オーダーの再開・連動作成 | POST に `fullUrl` が無く、代行入力で来歴(Provenance)が付かなかった | `fullUrl` を付ける |
| S4 | 黙って切れる上限 | マルチチャート(古い順 2,000 件で新しい側が落ちる)、担当医セレクト(100 人)、退院時に止めるリハビリ・栄養指導(20 件)と看護指示(200 件)、看護の実施記録(200 件。パス取消の実施有無判定に使う)、リハビリ・栄養指導の当日実施と予約(施設全体で 200 件)、重複投与チェック(100 件、並び無し)、カルテの先読み(100 件) | `searchAllPages`。チャートは新しい順に読んで古い側を落とす |
| S5 | backend `FhirStore.search` | `_include` の行も limit に数え、添えられた Task などを切り捨てていた(医事送信) | 一致した行だけを数える |
| S6 | 手入力の感染症 | `category=exam` がテンプレート抽出の Observation にも一致し、件数を食っていた | 手入力分だけが持つ種類コードの system でも絞る |
| S7 | `searchAllPages` | 同じ型を `_revinclude:iterate` で添えると一致として数えてしまう | `search.mode` が include の行を除く |

### 上流に寄せた

- カルテの「自科」を上流の `department` 検索に(`server-improvement-backlog.md` の 2026-10-04 節)。診療日ペインも
  自科の記録がある日だけになり、疎な絞り込みで番兵が読み込みを繰り返すことも無くなった。

### コメント整理(約 40 件)

分割前の `queries.ts` を指す参照 9 件、事実でなくなった「上流は〜できない」(requisition・token の `:not`・category の
先頭だけ索引・同名の `_revinclude:iterate`)7 件、存在しない名前(`LabLabelNumber`・`karteFrom`・
`QuestionnaireResponseCreatePage`・`BASIC_USAGE_CATEGORY_AS_NEEDED`)、注射カレンダーの「右ペイン」(実体はモーダル)、
写し間違い(内服の hook に注射カレンダーの説明)、置き場所のずれ 3 件(KartePage の初期スクロール・細菌検査の結果表示・
処置のカード本体)、「〜にした」「〜していた頃」などの経緯表現。

### 機械的な重複統合

- `TrashIcon` 31 か所 → `components/icons/TrashIcon.tsx`。
- `WEEKDAY_LABELS` 10 か所・`weekdayOf`・日付だけの判定 → `lib/dates`(`isDateOnly` / `localDay` / `epochOf` も)。
  `flowsheetEventHelpers` の `epochOf` / `localDateOf`、`vitalHelpers` の `toDateTimeLocal` は削除。
- 注射・内服の「オーダー + 薬剤・進捗・実施記録」の検索 3 本 → `fetchOrdersWithPerforms`。
- 診療科の型の直書き 6 か所 → `DepartmentRef`。
- 参照ゼロの export 28 件(部門ごとの `is*Task` の別名 14 件ほか)と、使われていない CSS 約 80 行を削除。
- 検証: 上流 rspec 2142 件・backend rspec 1822 件・`tsc -b`・lint(エラー 0)・import 循環 0。開発環境の画面で
  自科の絞り込み、JST 朝のバイタル登録、注射カレンダー・経過表・マルチチャートを確認。

### 次の候補(今回やらない)

1. (同日実施 → 下の「追加で実施」)部門ごとの helper のコピーの集約。
2. (同日実施 → 下の「追加で実施」)オーダー共通の処理を `fhir/orderHeader.ts` へ。
3. (同日実施 → 下の「追加で実施」)`api/` の `resourcesOfType` の再実装。
4. (同日実施 → 下の「追加で実施」)transaction の PUT の楽観ロック。
5. (同日実施 → 下の「追加で実施」)backend の「今日」。
6. (同日実施 → 下の「追加で実施」)文になっているボタン名・フォーム内の説明文と、直書きの警告・危険色。
7. (同日実施 → 下の「追加で実施」)`api/` 外からの FHIR 呼び出しと、`KarteTimeline.tsx` のカード本体の分割。
8. (同日実施 → 下の「追加で実施」)医療従事者の所属(PractitionerRole)の版のロック。
9. (同日実施 → 下の「追加で実施」)`api/` の外に残る Bundle からの取り出し。

### 追加で実施(次の候補 1〜9)

**transaction の PUT の楽観ロック**

- `postBundle` が、PUT エントリのリソースが持つ版(`meta.versionId`)を `ifMatch` に添える(`fhir/shared.ts` の
  `withVersionLock`)。検索・read で得たリソースを書き換えて送る更新(Task 進捗・受付・入退院・転棟・枠の状態・
  持参薬・通知など約 60 か所)は、呼び出し側を変えずにロックが効く。
- フォームの値から組み直す更新は版を持たないので、オーダーの更新用ビルダー 17 本が元のヘッダの版を添える
  (`withVersionLock(bundle, original)`)。検査結果・細菌・病理・所見レポートの更新は画面が読んだ報告書の版を添える。
- 版違いは 412(`conflict`)。「ほかの操作で先に更新されています」と出し、`main.tsx` の `MutationCache` が手元の
  データを古い扱いにして表示中の一覧(`search`)だけ読み直す。編集フォームの元になる詳細は、その場では読み直さない
  (読み直すと、入力中の内容が新しい版への上書きとして通ってしまう)。フォームを開き直すと読み直される。
- 同じリソースを 1 つの Bundle で 2 回書くときは最初の 1 回にだけ添える。
- 「一覧は ETag を持たない」という前提のコメント 7 か所を直した。
- 編集フォームは、開いた時点の版に固定する(`hooks/useEditSnapshot.ts`)。クエリは窓に戻ったときやほかの書き込みの後に
  読み直されて版が進むので、固定しないと入力中の内容がその間の変更を見ないまま通ってしまう。transaction で書く
  初期値の hook 18 本と食事・看護指示・所見レポート、単体 PUT で書く編集画面 17 か所(患者・診療記録・テンプレート回答・
  病名・アレルギー・注意・ファイル・退院時サマリー・DPC 様式1 と、マスタ系の編集ページ 9 つ)に入れた。
  キャッシュが古いときは読み直しが終わるまでフォームを開かない(古い内容を初期値にしない)。

**backend の「今日」**

- `FacilityClock.today`(日本時間)を足し、`Date.current` を使っていた 30 か所を置き換えた。マスタの有効期間は
  `Master::ValidityPeriod`(`active_on`)に 1 本化し、モデル 10 本の同じスコープと、コントローラ 9 本の直書きを置き換えた。
- spec も `FacilityClock.today` に(UTC と日本時間で日付が違う時間帯に、掲示板の spec 4 件が落ちる状態だった)。
  境界の spec を追加(backend rspec 1824 件通過)。

**部門ごとの helper のコピーの集約(候補 1)**

本体が同一の定義 約 75 個を 1 つずつにした(差し引き約 400 行減)。

- `fhir/shared.ts`: `referenceIdOfType`(型付きの参照 id、11 か所)、`conceptLabel`(8)、`quantityLabel`(5)、
  `materialLabel`(5。数量の拡張 URL は部門ごとなので引数で渡す)、`performedLabel`(4)、`loincOf`(4)と `LOINC_SYSTEM`(15)、
  `CodeOption`(3)。`displayOfOption`(2)と `optionDisplay`(2)は `displayOf` に統一(code が空なら空文字を返すよう広げた)。
- `lib/dates`: `shortDate`(5)。`lib/arrays`: `replaceAt`(5)・`moveItem`(2)。`lib/form`: `newDraftKey`・`numOrNull`・
  `textOrNull`・`inputText`(パスとレジメンの編集で各 2)。
- `questionnaireResponseHelpers`: `templateResponseIdOf` / `templateBindingOf`(放射線・生理・内視鏡の 3)。
  `labOrderHelpers` の `containedSpecimenOf`(3)、`radiotherapyOrderHelpers` の `doseQuantity` / `DOSE_UNIT`(3)、
  `appointmentHelpers` の `bookingLabel`(4)。
- 部品: `components/RemoveRowButton.tsx`(6)、`components/icons/NoteIcon.tsx`(2)。
- `performedLabel` は `lib/dates` の `dateTimeLabel` を使う。時刻を持たない実施日は日付だけになる(以前は 09:00 が付いた)。
- 残した差のあるもの: `medicineLabel`(経路の表示が部門ごと)、`examReportHelpers` の `responseIdOf`、
  `surgeryResultHelpers` の `optionDisplay`、`WardMapPage` の `shortDate`。

**オーダー共通の処理を `fhir/orderHeader.ts` へ(候補 2)**

- `prescriptionHelpers.ts` から、種別(`ORDER_TYPE_SYSTEM`)・依頼科(`departmentExtension` / `departmentOf` / `DepartmentRef`)・
  病棟(`wardExtension` / `wardOf`)・依頼元(`OrderAttribution` / `withOrderWard` / `applyOrderContext` / `orderContextSummary`)を移した。
  診療記録・テンプレート回答・バイタルも記録した科を同じ拡張で持つので、処方の下に置く理由が無くなっていた。
- `prescriptionRequester` は全オーダーで使うので `orderRequester` に改名した。import 元 129 ファイルを書き換え、再 export は残していない。

**`api/` の `resourcesOfType` の再実装(候補 3)**

- Bundle から 1 つの型を取り出す書き方 70 か所のうち 59 か所を `resourcesOfType` に置き換えた(`bundle` が undefined でも
  受けるようにした)。型を見ずに `Boolean(r)` で拾っていた 21 か所はどれも `_include` を使わない検索だったので、
  結果は変わらない。`populate.ts` の同じ中身の `resourcesOf` も削除。
- 残した 9 か所は、複数の型が混ざった結果をそのあと型ごとに振り分けるもの(`encounter.ts` / `pathway.ts` /
  `outpatient.ts` / `nursing.ts` / `broughtMedication.ts`)と、`_include` の行を除く `anesthesia.ts`。

**医療従事者の所属の版のロック(候補 8)**

- `buildPractitionerSaveBundle` が、更新する PractitionerRole に画面が読んだ時点の版を添える。編集ページは
  `usePractitionerRolesForEdit` で所属ロールも開いた時点の版に固定する。

**警告・危険色をテーマ変数へ(候補 6 の色)**

- `App.css` に直書きしていた危険色(`#c62828` / `#e0687a` / `#dc2626` / `#c53030`)と警告色(`#e07000` / `#b8860b` / `#e0a100`)
  55 か所を `var(--danger)` / `var(--warning)` に。薄い地色・枠(rgba の直書き 8 か所)は
  `color-mix(in srgb, var(--danger) 10%, transparent)` の形にした。ダークモードでも同じ規則で色が切り替わる。
- 定義されていない変数を引いていた `var(--color-danger, #c62828)` 4 か所と、不要な代替値を持つ
  `var(--danger, #c0392b)` など 26 か所も `var(--danger)` / `var(--warning)` に揃えた。
- 残した直書きは意図した配色: チャートの系列色、バイタルの系列色、暦の日曜の色、予約枠の空き・仮押さえ、
  ABO 血液型のチップ、病棟マップの什器、DICOM ビューア、ペン色・文字色の見本。

**`api/` の外に残る Bundle からの取り出し(候補 9)**

- `resourcesOfType` の本体を `fhir/shared.ts` に移した(`api/queries/core.ts` からも同じ名前で出す)。部品・ページ・hook の
  23 か所と、`fhir/` の `serviceRequestsOf` / `provenancesOf` の中身を置き換えた。型を見ずに拾っていた 10 か所の検索は
  どれも `_include` を使わないので結果は変わらない。
- 残りは `karteTimeline.ts`(複数の型が混ざった結果を振り分ける)と `resultReviewHelpers.ts`(Bundle ではなく entry の配列)。

**`api/` 外からの FHIR 呼び出し(候補 7)**

- `useAntimicrobialSuggestions` の検索 → `api/queries/prescription.ts` の `fetchRecentMedicationRequests`。
- 持参薬一覧の入院の読み直し → `fetchEncounter`。所見レポートの画像の読み込み → `fetchBinaryImageCached`
  (`useBinaryImage` と同じキャッシュ)。
- `fhir/questionnaireTransfer.ts` は画像の読み方を引数で受け取る形にし、`api` への依存を外した。
- `api/fhirClient` を `api/` の外から import しているのは、エラーの型(`FhirError`)だけになった。

**`KarteTimeline.tsx` のカード本体の分割(候補 7)**

- オーダー種別ごとのカード本体と実施情報の欄 16 個を `components/karteCardBodies/` に 1 種別 1 ファイルで移した
  (2,898 行 → 1,598 行)。中身は変えていない。カード本体から `KarteTimeline.tsx` 側の関数への参照は無かった。
- 輸血の実施情報の説明が注射の欄の上に置かれていたので、輸血のファイルへ移した。

**ボタン名とフォーム内の説明文(候補 6)**

- 「〜を追加」「〜を登録」などは「を」を落として名詞にした(「薬剤追加」「日程確定」「実施登録」)。prop で渡す名前
  (`submitLabel` / `saveLabel` / `addLabel`)と、ボタンの見た目のリンク(「パス追加」「マップ編集」)も同じ。
- 文になっていた名前は単語にした(「下書きを集め直す」→「再収集」、「進行中に戻す」→「終了取消」、
  「この内容にする」→「適用」、「完了にする」→「完了」、「取り消す」→「取消」など)。
- 残したもの: 動詞 1 語(「選び直す」「外す」「閉じる」)、戻るボタン、「名前を付けて保存」「重なりを承知で登録」、
  モーダルの題・ツールチップ・aria-label(名前ではなく説明なので文のまま)。
- フォーム・モーダル内の説明文を 24 か所削除した(OAuth クライアント・テンプレート編集・医療従事者・診療科・
  医療機関・病室・枠の一括生成・予約枠の選択・アレルゲン検索・カテゴリ管理・帳票の ID 一覧・レジメン・接続設定・
  細菌検査の採取部位)。レジメンの「予定クール数まで登録済み」は、押せないボタンのツールチップに移した。
  結果を伝える警告(取消・削除で何が起きるか)と、マスタ画面の冒頭の説明は残した。
- readme・設計書・コメント・画面内のメッセージに引用していたボタン名も新しい名前に揃えた。

**上限で切れた読み込み**

- 続きの有無は応答の `link[next]` で判定する(`hasNextPage`)。`searchAllPages` と手書きのページング
  (部門一覧・外来・入院中・入院予定)が、「最後のページが埋まっていたか」での推測をやめた。ちょうど
  上限の件数のときに「一部のみ」と出ることが無くなり、`searchAllPages` は余計な 1 ページを読まない。
- 欠けた結果を使えない読み込みは `complete: true` で `SearchLimitError` を投げる(再試行しない)。対象は
  退院時に止めるリハビリ・栄養指導・看護指示、看護の実施記録(パス取消・指示削除の判定)、放射線治療の
  照射記録(回数と累積線量)、担当医の選択肢、麻酔チャートの打点。退院モーダルは、止める指示を
  読み切るまで「退院」を押せない(読み込み中・エラーのまま退院させると指示が有効なまま残る)。
- 並べて見せる読み込みは `truncated` を画面まで運び、`TruncatedNotice` で知らせる。チャート(検査値・
  イベント・薬剤)、経過表(バイタル・注射・内服)、注射カレンダー、検査結果の日付ペイン(検体・細菌・
  病理・所見レポート)と時系列、放射線治療カレンダー、カルテの日付未定と今日より後の予定。リハビリ・
  栄養指導の一覧は、当日の実施と予約が切れたときも既存の「一部のみ」に出す。
- 重複投与チェックの処方は新しい順に読み、切れるときは古い側を落とす。

**カルテの「個人」を上流の検索に**

- 診療記録は `author`、オーダーは `requester`(どちらも上流に既にある)、テンプレート回答は上流に足した
  `author-name`(`server-improvement-backlog.md` の 2026-10-04 節)で絞る。記録者を持たないバイタルは
  検索しない。自科と合わせて `KarteScope` にまとめ、4 本の無限クエリ・先読み・診療日の索引に渡す。
  疎な絞り込みでも番兵が読み込みを繰り返さず、診療日ペインには自分の記録がある日だけが並ぶ。
- 「まだ確定していないので取得を始めない」を表す `undefined` が、hook の引数の既定値(`= null`)で
  「絞り込みなし」に化けていた(プロブレムを URL で指定して開くと、絞り込み前の全件を 1 回読んでいた)。
  既定値を外した。
- 本日のカルテのペインにも個人が効くようになった(自科と同じ)。パス評価は全件読んでいるので手元のまま
  (C-19)。

**`api` 層から部品への依存(第 2 回の候補 2)**

- 通知の hook(`useNotifications` / `useNotificationCounts` / `useCompleteNotifications`)が
  `components/notifications/notificationRegistry` を import していた。種別コード・行の組み立て・対応済みに
  する entry を引数で受け取る形にし、対応表を渡す薄い hook を `components/notifications/notificationQueries.ts`
  に置いた。対応表の `actionEntries` は `api/notificationActions` を使うので、提案にあった「`fhir/` へ移す」は
  できない(`fhir/` は `api/` に依存しない)。`api/` から `components/` への import は 0 件。

**救急患者一覧の上限**

- 滞在中・来院日の 2 本の検索が 1 ページ 500 件で、続きを確かめていなかった。`searchAllPages`(2 ページ)に
  寄せ、切れたら一覧に「一部のみ」を出す。

**チャート定義の検証を宣言方式に(第 2 回の候補 6)**

- 施設設定の検証エンジン(`FacilitySettings::Schema`)を共用の `JsonShape`(`backend/app/models/json_shape.rb`)に移し、
  必須(`required`)・並びの件数(`min` / `max`)・重複(`unique`)・連想配列の並び・構造で書けない決まり(`check`)と、
  葉(`:boolean` / `:string` / `:text` / `:any` / `const` / 整数の上限 / 文字列だけを通す `pattern`)を足した。
- `chart_definition.rb` の手書きの検証を、形を宣言した表(`DEFINITION_SHAPE`)に置き換えた(330 行 → 178 行)。
  エラー文言は位置の書き方が揃う(「items[1] の key は必須です」→「items[1].key は必須です」)。開発 DB の定義 18 件は
  すべて有効のまま。backend rspec 1828 件通過(`JsonShape` の spec を 4 件追加)。

**オーダー種別の対応表(第 2 回の候補 5)**

- 部門オーダー 14 種別(検体検査〜他科依頼)の並列の分岐を、対応表に置き換えた。どれも `Record<OrderKind, …>` なので、
  種別を足して対応表に足し忘れると型エラーになる。
  - `fhir/orderKinds.ts`: 種別の一覧・名称・ヘッダからの判定・プロブレムの読み出し。カルテの種別名、`orderKindOf`、
    `itemProblem`、URL の種別(`karteUrl.ts`)、種別フィルタの並びがここから回る。
  - `components/orderKindRegistry.tsx`: カードの見出し・メタ行・進捗表示・DO の可否・本文と、種別ごとの削除。
  - `KarteCardModals.tsx` の `ORDER_DETAILS` / `ORDER_JSONS`: 内容表示と FHIR JSON。
  - `KarteRightPane.tsx` の `ORDER_PANES`: 登録・編集フォームと見出し。状態の型も `${OrderKind}-create` /
    `${OrderKind}-edit` にまとめ、`KartePage.tsx` の編集・DO は 1 行ずつになった。
- 処方と注射は対応表に入れていない(どの種別にも当たらないヘッダが処方、という判定の順序があり、レジメンの印など
  カードの組み立ても別)。種別固有の機能(検査結果のバッジ・麻酔チャート・輸血の実施入力など)は分岐のまま残した。
- 種別フィルタの URL(`?card=`)に他科依頼が抜けていて、リンクで開くと絞り込みが外れていたのも直った。
- 検証: テスト太郎のカルテ全 65 日・153 枚(リハビリ以外の全種別)を変更前後で突き合わせ、カードの文字・進捗表示 81 個・
  DO ボタン 106 個が一致。内容表示 13 種別、DO(放射線検査・他科依頼)、編集(検体検査)、FHIR JSON を画面で確認。

## 第 2 回（2026-09-27）

第 1 回以降に約 80k 行が加わった（医事会計連携・放射線治療・マルチチャート・持参薬・検査結果取込・
DICOM・施設設定の jsonb 化ほか）。その新規コードを中心に再調査し、同日に実施した。

### 結論

- 中心は新規コードにあった**黙って取りこぼす**正しさの問題と、上流が対応済みなのに手元で絞っている箇所。
- 上流に足したのは `Encounter.appointment` の 1 件。ほかの提案は `server-improvement-backlog.md` の C-10〜C-16。
- 構造は「機械的な重複統合」まで。生理・内視鏡・処置の全層統一（約 8,000 行 × 3、97% 同一）は設計が
  要るので今回はやらず、下の「次の候補」に残した。

### 実施結果

**正しさ**

| # | 箇所 | 問題 | 対応 |
|---|---|---|---|
| S1 | `useKarteDayIndex` | Composition に `problem=` を送っていたが、上流は R4 標準の `entry` に置き換え済み（一覧は追随済み）。lenient で黙殺され、プロブレム絞り込み時に日付ペインが全日を出していた | `entry` に |
| S2 | `useBroughtMedWorklist` | `_count=1000`（上流は 500 で切る）を 20 入院ずつ直列に引いていた | Task 検索に `_include=Task:encounter` と `_revinclude:iterate=MedicationStatement:context` を付けて 1 往復 |
| S3 | マルチチャートの入院帯・処方 | `_count=20`・`_sort` 無し／200×4 ページ。打ち切り判定が entry 総数で、`_revinclude` 行を数えて余計に 1 ページ読んでいた（上流は include 行を `_count` に数えない） | `_count=500`、`_sort`、共通の `searchAllPages` で検索対象の型の件数だけを数える |
| S4 | `MicroOrderForm`・`PatientChartPanel` | `toISOString().slice(0,10)` で JST 9 時前に前日になる | `lib/dates` の `today()` |
| S5 | 輸血の `priorityDisplay` | asap/stat が「通常」になっていた | `shared.ts` の 1 本に統合 |
| S6 | 輸血の実施記録検索 | `_count` 無し | 共通の `performSearchParams` で 100 |
| S7 | デモ投入のバイタル | 束ねの identifier が無く、編集できるエントリにまとまらなかった | `buildVitalObservations` を使う |

**上流に寄せた（クライアントだけの変更）**

| # | 箇所 | 対応 |
|---|---|---|
| A1 | 検査結果取込のカードごとの文脈 | `fetchLabArrivalContext` に `_revinclude=DiagnosticReport:based-on` を足して既存レポートを同じ応答から取る。ラベル無しは `occurrence={採取日}` で候補を絞る。カードごとの候補 2×500 件の読みが消えた |
| A2 | チャートの Observation | `status:not=entered-in-error,cancelled` を上流へ |
| A3 | チャートの放射線治療帯 | `usePatientRadiotherapyChart`（治療処方に `_revinclude=Procedure:based-on`）の 1 往復に |
| A4 | 放射線治療カレンダー | `category:not=…\|course-summary` と `searchAllPages` |
| A5 | 医事送信の実施記録 | `_include=Procedure:based-on` と `_include:iterate=MedicationAdministration:request` で記録ごとの read を無くした |
| A6 | 医事送信の Task | `_revinclude=Task:focus` でヘッダごとの `Task?focus=` を無くした |
| A7 | 放射線治療の初回判定 | `category=…\|fraction&_count=1` の存在確認に |
| A8 | 保険の取込 | `identifier={system}\|` と `status:not` で引き、書き込みは transaction 1 回（N+1+M 往復 → 2） |
| A9 | 保険病名 | `category:not` と `verification-status:not=entered-in-error,refuted` を上流へ（誤登録・否定された病名を送らなくなった） |
| A10 | 受付取消の「診察開始済み」判定 | 上流の `Encounter.appointment` で 1 件の存在確認に（患者の Encounter 100 件を読まない） |
| A11 | 患者の照合 | 候補番号のカンマ OR 1 回 |
| A12 | レジメンの有害事象パネル | 上流の backfill migration `20260922000001` で全記録が `basedOn` を持つので、`useTreatmentAdverseEvents`（`based-on=`）に |
| A13 | 読影レポート有無 | `category`＋`_summary=count` |
| A14 | 生理・内視鏡・処置の削除 | `_revinclude=Appointment:based-on` で予約を同じ応答から取る |
| A15 | 通知一覧 | `_count` を 500 に。種別の絞り込みは種別ごとの件数を選択肢に出すため手元のまま |

**上流**: `Encounter.appointment`（reference、0..*、`_include` / `_revinclude` 対応）。上流の rspec 2131 件通過。
上流を先にデプロイする（旧版だと lenient で条件が黙殺され、受付取消が「診察開始済み」に倒れる）。

**コメント整理**: 約 45 件。有害事象の basedOn 移行の変更ログ、「処方は注射より前から存在する」8 件、
「古い記録」「導入前」の言い換え、「これまで／今までどおり」、「上流は対応済み」6 件、ずれた JSDoc 13 件、
事実でなくなったもの 5 件。新しく入った `［改訂］` は履歴の印なので消した。

**機械的な重複統合**

- `queries.ts`（13,537 → 約 13,000 行）: 実施記録の検索・取得（5 本 → `performSearchParams` / `performCancelEntries`）、
  Task 更新 hook（取消付き 6 本 → `makeUpdateTaskStatusHook` の `cancelPerform` オプション）、オーダー詳細 hook
  （12 本 → `makeOrderDetailHook`）、実施詳細 hook（6 本 → `makePerformDetailHook`）、削除（9 本 → `deleteOrderWithItems`）、
  ページ読みループ（7 本 → `searchAllPages`）。参照 0 の `useActiveRehabOrders` / `useRehabPerformDetail` /
  `useNutritionGuidancePerformDetail` を削除。
- `fhir/*Helpers.ts`: `transactionBundle` 12 本・`priorityDisplay` 7 本・`ABBREVIATION_SYSTEM` 6 か所・
  `MEDICAL_MATERIAL_SYSTEM` 5 か所を `shared.ts` に。`*OrderItemRequests` 4 本は `labOrderItemRequests` へ委譲。
  `scheduleHelpers` の `addDays` / `addMonths` は `lib/dates` に。
- backend: 帳票 4 種の共通 private メソッドを `Reports::UpstreamBundle` に（約 1,000 行減）。
  生理・内視鏡・処置・放射線（＋検体）の item_layout / cell / dataset / detail / set_item / exam_type の
  コントローラとモデルを `app/controllers/concerns/master/*` と `app/models/concerns/master/*` に。
  pathways / regimens の承認・版管理を `Master::VersionedMaster` に（646 → 437 行、427 → 251 行）。
  レジメン複製の 1 行ずつ `create!` を階層ごとの一括 INSERT に。`sanitize_like` を `Master::LikeEscaping` に。

### `queries.ts` / `masterClient.ts` / `masterQueries.ts` のドメイン分割（2026-09-27、同日実施）

- `api/queries.ts`（13,058 行）→ `api/queries/*.ts` 40 ファイル、`api/masterClient.ts`（6,978 行）→ 28 ファイル、
  `api/masterQueries.ts`（4,614 行）→ 28 ファイル。どれも `index.ts` が `export *` で束ねるので、
  import 元（300 / 159 / 144 ファイル）の `from "../api/queries"` はそのまま解決する。
- 分け方はセクション見出し（`// ---- X ----`）どおり。見出しの無い先頭部分は患者・医療機関・医療従事者、
  マスタは薬剤・JLAC・病名・J-FAGY・CTCAE・検体検査・放射線・医療材料に分けた。
- 共通のもの（`resourcesOfType` / `searchAllPages` / `fetchDistinctDates` / `saveWithImages` / `makeOrderDetailHook` /
  `setOrderPeriod` / ページ定数）は `core.ts`。承認・代行入力の `useWithOrderProvenance` 系は `authQueries` に依存するので
  `provenance.ts` に分け、`authQueries` は `queries/practitioner` を直接 import して循環を切った。
  部門ワークリストの骨格と Task 更新・削除のファクトリは `worklist.ts`。
- ファイル間の import は宣言側に `export` を付けて解決した。相対 import の循環は 0（`frontend/scripts/import-cycles.cjs` で確認）。
- 検証: `tsc -b` と oxlint 通過。マルチチャート・放射線ワークリスト・マスタ画面をブラウザで開き、コンソールエラー無し。

### 次の候補（今回やらない構造の課題）

1. **生理・内視鏡・処置の全層統一**。内視鏡は生理と 97% 同一（helpers / forms / pages / queries / masterClient /
   masterQueries）、処置は要フラグ、放射線は JJ1017 と線量で別。`ExamDeptConfig` と `createExamOrderHelpers(cfg)` 等の設定方式。
2. (第 3 回で実施)`api` 層が `components/notifications/notificationRegistry` に依存している点。
3. **ワークリスト 12 画面の共通部品**（`wardOptions`、`matchesFilters` の末尾、`FilterForm` の 4 select、患者セル）約 1,500 行。
4. **マスタ画面の factory 化**（`radiotherapyMasterClient()` / `radiotherapyMasterHooks()` が既にある形。
   `ItemLayoutPage` 5 本・`DatasetPage` 4 本）。`masterClient.ts` の `if (!res.ok) throw await buildError(res);` 312 回も同じ。
5. (第 3 回で実施)**オーダー種別の fan-out**（`karteTimeline.ts` / `KarteTimeline.tsx` / `KarteCardModals.tsx` / `KarteRightPane.tsx` の
   並列 switch）→ `notificationRegistry.tsx` と同じ `orderKindRegistry`。
6. (第 3 回で実施)**`chart_definition.rb` の手書き JSON 検証 250 行**を `FacilitySettings::Schema` と同じ宣言方式に。
7. `prescriptionHelpers.ts` に置かれたオーダー共通の `departmentOf` / `wardOf` / `prescriptionRequester`（57 ファイル参照）を `fhir/orderHeader.ts` へ。

### 残すと判断したもの

- 患者検索のかな変換（`patientNameSearchValue`）: 手元でカタカナに変換して `name=入力,カナ` のカンマ OR で送り、照合はサーバー。
- `usePatientBroughtMedications` の手元の並べ替え: 上流が `dateAsserted` を索引していない（C-14）。
- パス取消・ファイル取込・デモ投入の直列書き込み: レート制限と部分成功のため意図的。

---

## 第 1 回（2026-09-15）

## 結論

- **リファクタリングの価値はある。** 中心は「上流が既に対応している検索をクライアントが使っていない」箇所（第 1 段）。
  上流は `category` / `requisition` / `_include:iterate` / `PractitionerRole.role` / `Schedule.specialty` などに
  対応済みだが、クライアントには「上流に無い」と書いたまま全件を取って手元で絞る実装が残っている。
- 変更はどれも 1 箇所あたり数行。転送量が減るだけでなく、`_count` の上限で**黙って取りこぼす**
  正しさの問題（A2・A4・A5・A6・A7）も同時に直る。
- 上流側に新しい実装が要るのは **`Observation.based-on` の 1 件**だけ（第 2 段）。
- コメントの整理は約 90 件（第 3 段）。TODO/FIXME は 0 件で、長い説明ブロックの大半はドメイン上の理由なので残す。
  直す対象は「〜する前のデータ」「旧データ」「(2026-xx-xx に確認)」といった過去との比較と、孤立・重複したコメント。

## 実施順

| 段 | 内容 | リポジトリ | 依存 |
|---|---|---|---|
| 第 1 段 | 上流対応済みの検索への追随（A1〜A17） | fhir-client | なし（上流は対応済み） |
| 第 2 段 | `Observation.based-on` の追加とクライアント追随 | fhir-server → fhir-client | 上流を先にデプロイ |
| 第 3 段 | コメント整理 | fhir-client | 第 1 段で消えるコメントは第 1 段と一緒に直す |

第 1 段と第 3 段は独立しているので、並行して進めてよい。

## 第 1 段の実施結果（2026-09-15）

A14 を除いて実装済み。`tsc -b` 通過。計画から変えた点は次のとおり。

| # | 計画との違い |
|---|---|
| A1 | 病理レポートのオーダー候補も同じ関数を使っていたので、`category=…\|pathology` を渡すようにした |
| A3 | `usePatientTasks` を `useOrderTasks(orderIds)` に置き換えた。承認 Task は `basedOn` でオーダーを指すので、`focus=` と `based-on=` の 2 検索を並列に引いて重複を除く |
| A6・A7 | 処方はオーダー種別（order-type）を持たないので、処方区分の system だけを指定する `category={PRESCRIPTION_CATEGORY_SYSTEM}\|` で絞った（処方ワークリストと同じ書き方）。A7 は注射の `order-type\|injection` とのカンマ OR |
| A10 | サーバーで絞るのは診察予約以外の種別だけ。診察予約は種別を持たない枠表や旧コードも含む（`scheduleTypeOf`）ので、完全一致では取りこぼす |
| A11 | 施設の全ロールではなく、診療科の所属者に限って `organization` + `practitioner`（カンマ OR）+ `role=doctor,dentist` で 1 回で引く |
| A14 | **やらない**。日付だけの `occurrenceDateTime` は上流で 0 時として索引されるため、`_sort=occurrence` だと時刻未指定の行が末尾ではなく先頭に来る |
| 重複統合 | 予約の読み出しは `useOrderAppointment`、取消エントリは共用の `fetchOrderAppointmentCancelEntries` に一本化。実施取消の検索は `procedurePerformSearchParams` / `fetchProcedurePerformResources` に一本化（生理・内視鏡・処置） |

**検証**: 開発環境で、旧条件（全件を取って手元で絞る）と新条件（サーバーで絞る）の結果の id 集合を突き合わせた。
すべて一致した。

| 項目 | 突き合わせた件数 |
|---|---|
| A1 検体検査 / 細菌検査 / 病理 | 38 / 4 / 6 |
| A2 看護の Observation / Procedure（2026-08-29） | 5 / 1 |
| A3 focus で指す Task / basedOn で指す Task | 50 / 2 |
| A4 連日注射の後続日（並び順も一致） | 7 |
| A5 有効な予約 | 24 |
| A6 処方 / A7 処方＋注射 | 30 / 65 |
| A8 検査オーダー / A9 手術のハブ | 46 / 2 |
| A10 検査・リハ・栄養指導・化学療法の枠表 | 2 / 1 / 1 / 1 |
| A11 医師ロール（2 施設） | 5 / 1 |
| A12 ベッド → 病棟名 | 36 |
| A13 予約の Slot | 17 |
| A15 検査結果の通知 Task | 1 |
| A16 と同じ形の検索（化学療法の予約が無いのでリハビリ予約で確認） | 9 |

画面では、指示簿の「本日」列、リハビリ一覧の次回予約、カルテ見出しの病棟名、経過表の検査イベントが表示され、
コンソールエラーが無いことを確認した。検査結果の登録フォームとパスの取消パネルは画面操作では開いていない
（検索条件の突き合わせのみ）。開発データに除外対象（revoked の検査オーダー、partOf を持つ手術記録、
化学療法室の予約）が無いため、A8・A9・A16 は除外が効く場面そのものは画面で見ていない。

---

## 第 1 段: 上流対応済みなのにクライアントが使っていない箇所

特に断りの無いものは `frontend/src/api/queries.ts`。上流の対応は定義ファイルで確認済み。

### 効果の大きいもの

#### A1. 検査・細菌の結果登録のオーダー候補 — `fetchOrderCandidates`（:4139）

- **現状**: 患者の全オーダーヘッダを `_count=500` × 最大 2 ページ取り、明細（`_revinclude:iterate`）と
  DiagnosticReport（`_revinclude`）も付けたうえで、`isTargetHeader` で検体検査・細菌検査だけ残す。
  コメント（:4131-4134）は「上流の ServiceRequest には category 検索パラメータが無いため」と書いているが、古い。
- **対応**: `category={ORDER_TYPE_SYSTEM}|{lab or micro}` を検索に付ける。呼び出し側の
  `fetchLabOrderCandidates` / `fetchMicroOrderCandidates` から種別コードを渡す。`isTargetHeader` は念のため残してよい。
  コメントは削除する。
- **影響**: 結果登録フォームを開くたびに走る。オーダー歴の長い患者では、候補 50 件を出すために
  最大 1000 ヘッダ分の明細と検査結果を読んでいる。
- 既存バックログ `server-improvement-backlog.md` の F-2 と同じ件。

#### A2. 看護指示簿の「本日」列 — `useNursingPerformsOn`（:9485）

- **現状**: 日付で**全患者**の看護の Observation と Procedure を 200 件ずつ取る。引数の `patientIds` は
  queryKey に入れているだけで、検索には使っていない。
- **対応**: `patient=Patient/a,Patient/b,...` の comma-OR を付ける。同じ書き方は既に :5519 などにある。
  病棟の患者数が多いと URL が長くなるので、`fetchByPatientChunks` と同じくチャンクに分ける。
- **影響**: 施設全体の実施記録が 200 件を超える日は、黙って欠落する。転送量より正しさの問題として優先度が高い。

#### A3. クリニカルパスのオーダーの Task — `usePatientTasks`（:11413）

- **現状**: 患者の Task を条件なしで 500 件取る。使っているのは次の 2 画面で、どちらも手元で
  オーダー id と突き合わせている。
  - `PathwayCancelPanel.tsx:36`: `planPathwayCancel` で受付済みのオーダーを見分け、
    `deleteNursingOrderRequest`（:11428）で看護指示の Task を消す。
  - `PathwayOrderModal.tsx:438`: オーダー 1 件の受付 Task を探す。
- **対応**: どちらも対象のオーダー id が分かっている。取消はパスのオーダー id 一覧で
  `Task?focus=ServiceRequest/a,ServiceRequest/b,...` とし、多い場合はチャンクに分ける。
  モーダルは `focus=ServiceRequest/{id}` で引く。上流の `Task.focus` は列索引あり。
- **影響**: 500 件取って数件だけ使っている。Task が 500 件を超える患者では、受付済みの判定と Task の削除が漏れる。

#### A4. 連日注射の後続日 — `useInjectionSeriesLater`（:3127）

- **現状**: 患者 + 注射 + 注射日（`occurrence=gt`）で 100 件取り、`requisition` を手元で突き合わせ、
  `orderDay` で並べ替える（:3165）。コメント（:3121-3125）は「上流に requisition 検索が無い」と書いているが、
  2026-09-09 に対応済み。
- **対応**: `requisition={system}|{value}` を付け（同じファイルの :10781 と同じ形）、`_sort=occurrence` に任せる。
  コメントは実装に合わせて書き直す。
- **影響**: 100 件の上限で系列の途中が切れる可能性を解消する。

#### A5. 予約の status を手元で絞る — `isActiveAppointment` の 14 箇所

- **現状**: 予約を status 無しで取り、`isActiveAppointment`（`fhir/appointmentHelpers.ts:43`）で
  proposed / pending / booked / arrived / checked-in / waitlist だけ残す。
- **対応**: `status=proposed,pending,booked,arrived,checked-in,waitlist` を検索に付ける。上流の `Appointment.status` は列索引あり。
  値の一覧は `appointmentHelpers.ts` に定数として置き、判定関数と検索の両方から使う。
- **箇所**:
  - 全施設の日付範囲検索で `_count=200`（上限で有効な予約が押し出される）:
    `fetchRehabAppointmentsFrom`（:8396）、`fetchNutritionGuidanceAppointmentsFrom`（:8725）
  - オーダー 1 件の予約: `useRadOrderAppointment`（:2726）、`usePhysioOrderAppointment`（:7286）、
    `useEndoscopyOrderAppointment`（:7601）、`useTreatmentOrderAppointment`（:7918）、
    取消エントリ組み立て（:7056、:7372、:7687、:7996、:8423）
  - 複数オーダー: `fetchOrderAppointments`（:10705）、`useChemoRoomList`（:11006）

### 小さいが無料で直るもの

| # | 箇所 | 現状 | 対応 |
|---|---|---|---|
| A6 | `latestPrescriptionBundle`（:6208） | 注射と区別できないので 5 件取り、最新の処方だけ残す（:6263-6265 のコメント） | 処方区分の system で `category={PRESCRIPTION_CATEGORY_SYSTEM}\|` と `_count=1`。5 回続けて注射だった患者で外れる問題が直る |
| A7 | `hooks/useAntimicrobialSuggestions.ts:40-47` | category 無しで直近 N 件を取り、薬剤を持つものだけ残す | 処方区分の system と `order-type\|injection` のカンマ OR。検査・放射線のオーダーで N 件の窓が埋まる問題が直る |
| A8 | `usePatientExamOrders`（:2282、除外は :2311） | revoked / entered-in-error を手元で除外 | `status:not=revoked,entered-in-error`（:2860 と同じ書き方） |
| A9 | `usePatientSurgeryPerforms`（:1961、除外は :1976） | 親を持つもの・entered-in-error・not-done を手元で除外 | `part-of:missing=true` と `status:not=entered-in-error,not-done` |
| A10 | `useScheduleOptions`（:2591） | 有効な Schedule を全部取り、serviceType と specialty を手元で絞る | `service-type=` はサーバーへ。specialty は「未設定の枠表は全科共通」を残すため手元のまま（`specialty=X` と `specialty:missing=true` の OR は書けない）。:2588 のコメントはこの理由に書き直す |
| A11 | `fetchFacilityRoleCodes`（:1006） | 施設の PractitionerRole を 100 件ずつ**上限なし**のループで読み切り、医師かどうかを手元で判定 | 上流の `PractitionerRole.role`（列索引あり）で医師・歯科医師のコードに絞る |
| A12 | `fetchWardNameByBed`（:2329-2354） | `_include:iterate` に応えない上流向けに、病棟を 1 件ずつ直列で読み足すループ | 上流は `_include:iterate` 対応済み。ループを削除し、:2327 と :1863 のコメントも消す |
| A13 | `fetchAppointmentSlots`（:2740） | 予約の Slot を `Promise.all(ids.map(readResource))` で個別に読む。取消エントリを組む 5 箇所（:7060、:7376、:7691、:8000、:8427）では、それを予約ごとの for ループ内で直列に await | `Slot?_id=a,b,c` の 1 検索にし、複数予約の分をまとめてから 1 回で読む |
| A14 | 部門ワークリストの並べ替え（:3535 放射線、:7150 生理、:7465 内視鏡、:7782 処置） | occurrence の時刻順・未設定を末尾、を手書きのソートキーで実装 | **やらない**（上の「第 1 段の実施結果」を参照） |
| A15 | `fetchReportTask`（:4673）の呼び出し :4967-4968 | 検査結果 1 件に対し、code だけ違う Task 検索を 2 回 | `code=A,B` の 1 検索にし、手元で振り分ける |
| A16 | `useChemoRoomList`（:10988-11041） | Appointment を取ってから ServiceRequest を `_id` で再検索する直列 2 往復 | `_include=Appointment:based-on` と `_revinclude:iterate=Task:focus`、`_revinclude:iterate=MedicationRequest:based-on` で 1 往復 |
| A17 | `usePathwayWardTasks`（:11321、ループは :11343-11359） | 10 件ずつのチャンク検索を直列に await | `Promise.all` で並列にする（クライアントだけの変更） |

### 同じ関数の重複を 1 つにする

上の A5・A13 を直すと同じ修正を何度も入れることになるので、先に重複を統合する。

- **予約取消エントリ**: `fetchRadAppointmentCancelEntries`（:7049）、`fetchPhysioAppointmentCancelEntries`（:7365）、
  `fetchEndoscopyAppointmentCancelEntries`（:7680）、`fetchTreatmentAppointmentCancelEntries`（:7989）は、
  共用の `fetchOrderAppointmentCancelEntries`（:8416）と中身が同じ。共用版に寄せて 4 関数を削除する。
- **オーダーの予約の読み出し**: `useRadOrderAppointment` / `usePhysioOrderAppointment` /
  `useEndoscopyOrderAppointment` / `useTreatmentOrderAppointment` は queryKey の種別名だけが違う。
  種別名を引数にした 1 つの hook にする。
- **実施取消の検索条件**: `physioPerformSearchParams`（:7179）・`endoscopyPerformSearchParams`（:7494）・
  `treatmentPerformSearchParams`（:7811）は同じ内容。直前の 8 行の JSDoc も三重になっているので、1 つにまとめる。

### やらないこと（理由つき）

- **リハビリ・栄養指導ワークリストの実施記録と予約**（`fetchRehabWorklist` :8340、`fetchNutritionGuidanceWorklist` :8757）
  は別検索のままにする。オーダーは期間を持つ継続指示なので、`_revinclude=Procedure:based-on` にすると
  その日の実施だけでなく全期間の実施と過去の予約まで付いてきて、かえって件数が増える。
  コメントの「オーダーの検索から辿れないので別に引く」は「その日の分だけ取るため別に引く」に直す。予約側は A5 で status を付ける。
- **部門ワークリストの当日全件取得と手元のフィルタ**（`RadWorklistPage.tsx` ほか約 10 画面）は残す。
  フィルタの選択肢をその日のオーダーから作るので、サーバーで絞ると選択肢が痩せる（:3468-3474 のコメント）。
- **患者番号順の並べ替え**（`comparePatientNumber`）は残す。include した Patient の identifier で並べるので、`_sort` では表現できない。
- **手術ワークリストの並べ替え**（:9603、:9668）は残す。手術室名は拡張の中にあり、priority は辞書順と意味の順が一致しない。
- **通知ベルの 2 回の `_summary=count`**（`useNotificationCounts` :4856）は残す。全件数と至急件数の 2 つの値なので 1 回にできない。
- **`fetchAllDepartments` と `fetchAllByPartOf` の全ページ読み**は残す。前者は選択肢と一括登録の重複判定で全件が要る。
  後者は 1 ページ目の total から残りを並列に読んでおり、既に効率がよい。
- **検査結果の版履歴**（`useLabObservationHistories` :4649）は残す。`_history` はリソースごとにしか引けない。

---

## 第 2 段: 上流 fhir-server 側の実装

### 第 2 段の実施結果（2026-09-15）

実装済み。上流の rspec は全件通過（2119 件、0 failures）、クライアントは `tsc -b` 通過。

- **上流**: `search_definitions/observation.rb` と `search_references.rb` の Observation に `based-on` を追加した。
  参照は content の jsonb 包含で引くので、migration も再索引も要らない（既存データもそのまま引ける）。
  `spec/requests/observations_spec.rb` に 3 件追加した（依頼・計画・型省略・カンマ OR での検索、
  `_revinclude=Observation:based-on`、`_include=Observation:based-on` と `_include:iterate=CarePlan:part-of`）。
- **クライアント**:
  - `useKartePathwayEvaluations` を 1 往復にした。
  - 看護指示の詳細の実施履歴を、患者ぶん（最大 200 件）を引いて手元で絞る形から、
    新設の `useNursingPerformsOfOrder` で指示ごとに引く形に変えた。長い入院で 200 件を超えると履歴が欠ける問題も直る。
  - 看護の実施記録と設計書（`nursing-order-design.md`）の「based-on の検索パラメータが無い」を直した。
  - パスの画面（シート・評価・取消）は患者のすべての指示の実施を使うので、患者単位の取得のまま。
- **検証**: 開発環境で、旧条件と新条件の結果を突き合わせた。パス評価は患者 4 人ぶん（評価 6 件と CarePlan）、
  看護の実施記録は指示ごとに 9 件で一致した。画面では、カルテのパス評価カードが 1 リクエストで表示されること、
  指示簿の詳細の実施履歴が `based-on` の検索で出ることを確認した。
- **デプロイ**: 上流を先にデプロイする。上流が旧版だと、lenient 既定では `based-on` が無視され、
  パス評価カードの計画名が出ず、指示の詳細に患者のすべての実施が混ざる。

### C-9. `Observation.based-on` 検索と `_include` / `_revinclude`

- **現状**: 上流の Observation には `part-of` と `derived-from` はあるが、`based-on` が無い。
  Procedure には `based-on` があるので、非対称になっている。そのためクライアントは次の 2 箇所で回り道をしている。
  - `useKartePathwayEvaluations`（:6646、コメント :6641）: 判定の Observation を取ってから basedOn の CarePlan を
    `_id` で別に引く 2 往復。
  - `fetchNursingPerforms`（:9452、コメント :9435）: 看護の観察を指示から辿れないので、患者か日付で引いてから
    basedOn で指示に振り分ける。
- **上流の変更**: `search_definitions/observation.rb` と `search_references.rb` の Observation に
  `based-on`（multiple、jsonb_key `basedOn`、targets `ServiceRequest` / `CarePlan`）を追加する。
  既存行の索引を作り直す必要があるかは、`ServiceRequest.requisition` を足したときの migration
  `20260909000003` を見て判断する。rspec に `Observation?based-on=` と `_revinclude=Observation:based-on` を追加する。
- **クライアントの追随**:
  - `useKartePathwayEvaluations` は `_include=Observation:based-on` と `_include:iterate=CarePlan:part-of` で 1 往復にする。
  - `fetchNursingPerforms` は、患者単位の呼び出し（`useNursingPerformsOf`）なら今のままでよい。
    コメントの「based-on の検索パラメータが無いので」だけを直す。日単位は A2 の patient 絞り込みで足りる。
- **デプロイ順**: 上流を先にデプロイする。上流が旧版のままクライアントが新しいパラメータを使うと、
  lenient 既定では条件が無視されて全件が返る。

### 追記のみ: 検査結果コードの前方一致

`server-improvement-backlog.md` の「見送り」にある JLAC11 分析物コード 5 桁の前方一致は、引き続き見送る。
ただし、感染症パネル（`useLabInfectionResults` :5815、`useInfectionsForPatients` :5592）は患者 5 人ずつ
`_count=500` で Observation を取っており、病棟マップでいちばん重い検索になっている。優先度を見直すときの材料として記録する。

---

## 第 3 段: コメント整理

### 第 3 段の実施結果（2026-09-15）

実装済み。コード上の変更はコメントと字下げだけ（`git diff -w` でコメント以外の差分が無いことを確認）。
`tsc -b` 通過、変更した Ruby ファイルは `ruby -c` 通過。計画から変えた点は次のとおり。

- **レジメンの JSDoc**（「適用ヘッダを id で引く」）は孤立ではなく、説明の無い `useRegimenHeaders` のものだった。削除せず移した。
- **削除 hook から切り出した本体関数**は、計画の 2 件（栄養指導・他科依頼）だけでなく 13 件すべてが同じ形だった
  （hook の説明が本体の JSDoc の上に積み重なり、本体は 6 桁字下げのまま）。説明は本体の処理を書いているので、
  hook へ移すのではなく本体の 1 つの JSDoc にまとめ、字下げを直した。
- **backend で残したもの**: `fhir_gateway.rb`（Host ヘッダ指定と FlatParamsEncoder が今必要な理由）、
  `master/base_controller.rb`（`count(:all)` の理由）、`nursing_acts_controller.rb`・`jlac_items_controller.rb`
  （`reorder(nil)` の理由）、`wakeup_controller.rb`・`upstream_warmup.rb`（上流を起こす役をブラウザに渡す理由）。
  どれも現状の制約の説明で、過去の経緯ではなかった。
- **3-2 の言い換え**は計画の一覧に加え、`labTaskHelpers.ts`・`rxTaskHelpers.ts`（「一覧を作る前に登録された」）と
  `masterQueries.ts` の「旧行」（無効になった行）も直した。
- **残したもの**:
  - 「まだ読み込んでいない古いデータ」（`KarteProblemSummary.tsx`・`karteTimeline.ts`）はタイムラインの古い側の意味で、対象外。
  - 看護マスタ migration の「旧行（変更区分 7）」はマスタの用語。
  - `LeaveReturnModal.tsx` の画面文言「(時刻を付ける前の登録)」はコメントではなく利用者向けの文言なので触っていない。
  - `［決定］`・`［提案］`・`［事実］`・`［実装］` の印は約 50 か所で設計メモの書き方として使われている。
    日付の付いた 2 か所（`PatientHeader.tsx`・`locationHelpers.ts`）だけ直し、印そのものは残した。
- **任意の項目**（実施取消の JSDoc の三重複）は第 1 段で関数ごと 1 つにまとめたので解消済み。

方針はプロジェクトの規約どおり。「過去との比較は消し、現状の意図だけ残す」。
データの互換のために残している読み出しコードは、「〜する前のデータ」ではなく**データの形**で説明する。

### 3-1. 削除・移動・修正（確定）

**frontend/src/api/queries.ts**

- :2629-2632 — 存在しない関数（月ぶんの空き枠）の JSDoc が `useFreeSlotCountsOfMonth` の JSDoc の直前に残っている。削除する。
- :10670-10674 — レジメン適用ヘッダを id で引く関数の JSDoc だけが `useBookChemoAppointment` の直前に残っている。削除する。
- :8610-8615 — `useDeleteNutritionGuidanceOrder`（:8635）の説明が、本体を切り出した `deleteNutritionGuidanceOrderRequest` の
  上に取り残されている。hook 側へ移し、:8618-8632 の余分な字下げも直す。
- :8964-8969 — 同じ形。`useDeleteConsultOrder`（:8982）へ移す。
- 第 1 段で事実でなくなるコメント: :1863、:2327、:2588、:3121-3125、:4131-4134、:6263-6264、:8340、:8757。
  **第 1 段と同時に直し済み（2026-09-15）**。

**frontend のその他**

| 箇所 | 内容 | 直し方 |
|---|---|---|
| `components/PatientHeader.tsx:57-59` | 「［決定］…(2026-09-08)」 | 決定ログの枠と日付を落とし、帯に出さない理由だけ残す |
| `fhir/locationHelpers.ts:22-27` | 「［提案］」「(2026-08-28 に確認)」 | マーカーと日付を落とす |
| `fhir/labOrderHelpers.ts:25` | 「(上流サーバーは 2026-08-09 に based-on 検索へ対応済み)」 | 括弧ごと削除 |
| `fhir/labOrderHelpers.ts:31-32` | 「明細を contained に入れていた頃・…持っていた頃のオーダーも読める」 | 削除（読み出し箇所のコメントで足りる） |
| `karteLayout.ts:31` | 「(スプリッタ導入前の固定値)」 | 括弧ごと削除 |
| `components/PhysioOrderForm.tsx:73-75` | 「生理検査と違い JJ1017 コードと…」（自分自身と比べている） | 「放射線と違い」に直す |
| `components/EndoscopyOrderForm.tsx:73-75` | 「内視鏡と違い…」（同上） | 「放射線と違い」に直す |
| `components/KarteCardModals.tsx:826, 838, 979` | :813 の説明の繰り返し | 削除 |
| `fhir/oralPerformHelpers.ts:287` | `id` に「ハブの Procedure id。」 | 削除 |

**backend**

| 箇所 | 内容 | 直し方 |
|---|---|---|
| `app/services/injection_report.rb:109` | 「based-on 検索は上流に無い」 | 誤り。付録 B-2 と合わせて直すまでの間も、この一文は消す |
| `app/services/prescription_report.rb:5` | 「明細(_revinclude)」 | 実装は `based-on` 検索。実装に合わせる |
| `db/migrate/20260831140000_create_master_meal_diets.rb:4-8` | 「当初は…1 テーブルに入れていたが…分けた」 | 別テーブルにする理由 1 行にする |
| `app/services/fhir_gateway.rb:4-21, 44-48` | 過去の不具合と回避の経緯 | 現状の制約（なぜこの設定か）だけ残す |
| `app/services/fhir_token_provider.rb:6-8` | 「preserving the previous pass-through behaviour」 | 同上 |
| `app/controllers/wakeup_controller.rb:24-34`、`app/services/upstream_warmup.rb:35-36` | 過去の調査の記録 | 同上 |
| `app/controllers/master/base_controller.rb:87-88` | `count(:all)` にした経緯 | 同上 |
| `app/controllers/master/nursing_acts_controller.rb:34-35`、`jlac_items_controller.rb:74-75` | ORDER BY を外す経緯 | 同上 |
| `app/models/master/surgery_category.rb:8-9` | 「データ移行などで壊れた行」 | 守っているデータの形で書く |

### 3-2. 「〜する前のデータ」「旧データ」の言い換え（約 74 件）

互換のための読み出しコードは残し、コメントだけを「データの形」の説明に置き換える。

| 今の言い回し | 置き換え | 主な箇所 |
|---|---|---|
| 結果項目マスタ導入前の保存済み結果 | 施設コードを持たない結果（JLAC11 のみ） | `fhir/labResultHelpers.ts`（8 件）、`LabResultDetailPanel.tsx`、`LabResultTimelinePanel.tsx`、`hooks/useLabResultInitialValues.ts`、`api/masterQueries.ts`、`backend/.../lab_result_items_controller.rb:13` |
| 時刻を付ける前に登録した | 時刻を持たない | `fhir/encounterHelpers.ts`（5 件）、`lib/dates.ts:36`、`OrderDetailRows.tsx:10` |
| id の無い旧データ | id を持たない外出泊 | `fhir/encounterHelpers.ts:687-725` |
| 外来オーダーと、焼き付ける前に出したオーダー | 病棟を持たないオーダー（外来など） | ワークリスト 11 画面（Lab / Rad / Rx / Patho / Transfusion / Physio / Treatment / Endoscopy / Rehab / NutritionGuidance / Surgery の各 `*WorklistPage.tsx`）に 1〜2 箇所ずつ |
| 検体・採取管を拡張で持っていた頃の明細 | 検体・採取管を拡張に持つ明細 | `fhir/labOrderHelpers.ts:50, 318, 325`、`backend/app/services/lab_label_report.rb:38` |
| 種別 / capacity を持たない頃のデータ | 種別 / capacity を持たない枠表 | `fhir/scheduleHelpers.ts:213, 421` |
| 古いデータ / 旧データ（occurrencePeriod） | occurrencePeriod を持つ申込 | `fhir/surgeryOrderHelpers.ts:918, 1072` |
| 〜を作る前 / この機能より前に登録された | 削除（直前の文で規則が書かれている） | `fhir/radTaskHelpers.ts:14`、`fhir/injectionTaskHelpers.ts:11-12` |
| その他の「旧データ」「(この拡張を入れる前のデータもこれ)」など | 括弧を落とすか、データの形で書く | `fhir/{shared,conditionHelpers,mealOrderHelpers,patientHelpers,karteTimeline,provenanceHelpers,mealEncounterSync,prescriptionHelpers,injectionHelpers,pathoOrderHelpers}.ts`、`components/{InpatientPlanTables,QuestionnaireResponseForm,MealOrderForm}.tsx`、`orderContext.ts:51` |

探索用のコマンド:

```sh
grep -rnE "(前に登録|前のデータ|導入前|頃の|頃に|旧データ|古いデータ|旧形式|旧行|付ける前|入れる前|作る前|分ける前|焼き付ける前|より前に登録)" frontend/src backend/app backend/db/migrate
```

**除外する語**（業務用語で、コードの過去を語っていないもの）:

- 廃止（マスタ項目の状態）
- 開腹移行、乳汁移行、移行先管理番号
- 修正報告、amended
- 「元の食事に戻す」「変更前 → 後」（画面の振る舞い）
- 旧姓
- 旧 Binary、旧バージョン（`_history` や vread の話）

### 3-3. 残すもの

次のコメントは読んだうえで残すと判断した。

- `fhir/*Helpers.ts` 冒頭の 20〜36 行の説明。FHIR リソースの組み立て、JJ1017・JLAC・JANIS のコード体系、上流の制約を書いていて、コードからは読み取れない。
- `queries.ts` の 6 行以上のブロックの大半。検索条件を選んだ理由と、上流の `_count` 上限との関係を説明している。
- `backend/db/seeds.rb` の長いブロック。CSV 列の約束事を書いている。

---

## 付録: backend Rails の非効率（今回の範囲外、記録のみ）

FHIR サーバーへの往復に関わるものを B、Rails 内で完結するものを R とする。

### B-1・B-2 の実施結果（2026-09-15）

実装済み。上流の変更は無し（`_include` / `_revinclude`・canonical の `_include`・batch の `ifNoneExist` は対応済みだった）。
backend の rspec は全件通過（1304 件、0 failures）。

| 帳票 | 上流との往復 |
|---|---|
| 検体ラベル | オーダー検索 1 回（患者を `_include`、明細・発行済み Specimen を `_revinclude`）＋ 未発行の管があるときだけ Specimen 作成の batch 1 回。再発行は 1 往復 |
| 処方箋・注射箋・注射ラベル | batch 1 回（オーダー検索 ＋ 自院 Organization） |
| 問診票など（QuestionnaireResponse） | QR 検索 1 回（患者と Questionnaire を `_include`）＋ シェーマ画像があるときだけ Binary の batch 1 回 |

- 患者は `_include` で届いた Patient のうち、オーダー（QR）の subject と id が一致するものだけを使う。
  届かなければ生成を中止する（取り違え防止の方針は従来どおり）。
- 検体ラベルの Specimen 作成は transaction ではなく batch。途中で失敗しても作成できた分は残り、
  再発行で発行済みとして引かれて足りない分だけが作られる。
- 版の無い canonical では `_include` が全版を返すので、url の一致する版の中から id 順の先頭を使う（B-3 の並びの論点はこれで解消）。
- **検証**: 開発環境で、旧実装と新実装がレンダラに渡す中身（オーダー・患者・自院・RP／ラベル・Questionnaire・画像）を
  突き合わせた。検体ラベルの再発行 2 件、処方 8 件、注射 8 件、QR 6 件ですべて一致。
  未発行のオーダー 2 件（検体コードありと検体未設定の 2 グループを含む）で、batch 1 回で番号が採番され、
  2 回目は検索 1 回だけで同じ番号が刷られることを確認した。
- 既存の spec の一部は `a_request(...) { }` のブロック形で、WebMock がブロックを無視するため URL の検証が効いていなかった。
  `.with { }` の形に直した。

### R-1〜R-4 の実施結果（2026-09-15）

実装済み。backend の rspec は全件通過（1306 件、0 failures）。開発 DB で、旧実装と新実装のレスポンス
（id と日時を除く）と SQL の発行回数を突き合わせた。39 件すべてレスポンスが一致した。

| # | 対応 | SQL の回数（開発 DB） |
|---|---|---|
| R-1 | パスの複製を、子テーブルを pathway_code で一括ロードし、階層ごとに `insert_all!` で入れる形にした。親の id の付け替えは親の中で一意なキー（病日＋パスステップ、病日 id＋unit_key、ユニット id＋assessment_key）で引き直す | 146〜348 回 → 19 回（サンプル 4 件） |
| R-2 | 保存後に病日・ユニット・観察項目・タスク（レジメンはステップ・薬剤）を 1 回読み、検証と応答の組み立てで共有した | 1〜2 回減るだけ |
| R-3 | `/facility_settings` の show で `FacilitySettings.current` を 1 回だけ読む。キャッシュは入れていない（管理画面の保存が他プロセスへすぐ反映されなくなるため） | 7 回 → 2 回 |
| R-4 | 看護行為の行為一覧の並べ替えとページングを SQL（`ORDER BY COALESCE(MIN(sort_key), 0), level3_code COLLATE "C"` と LIMIT/OFFSET）に移した。総数は GROUP BY の副問い合わせで数える | 2 回 → 3 回（読み込む行は全行為の約 550 件から 1 ページぶんに減る） |

- R-2 は見込み（中）ほど効かなかった。パス承認の保存は 124〜278 回の SQL を投げており、大半は `replace_children` が
  子を 1 行ずつ `create!` し、そのたびに一意性検証の SELECT を投げている分だった（下の R-5 で直した）。
- R-4 の並びは、ソートキーが無い行為を 0 として扱う点と、行為コードをバイト順で比べる点を Ruby の実装に合わせた。

### R-5. 子の置換（`replace_children`）の実施結果（2026-09-16）

実装済み。backend の rspec は全件通過（1306 件、0 failures）。開発 DB で、旧実装と新実装のレスポンスと SQL の
発行回数を突き合わせた。32 件（パス・レジメンの保存 18 件と、重なり・不正値を弾く 14 件）すべて、状態も
エラーの文言も一致した。

| 保存 | SQL の回数（開発 DB） |
|---|---|
| パス（サンプル 4 件の保存・承認） | 123〜278 回 → 16〜17 回 |
| レジメン（サンプル 9 件の保存） | 19〜35 回 → 16〜17 回 |

- 行ごとの検証は `model.new(...).valid?` で Ruby 側で済ませ、INSERT は階層ごとに 1 回（`insert_all!`）にした。
  親の id の付け替えは、親の中で一意な列（病日＋パスステップ、病日 id＋unit_key、ユニット id＋assessment_key、
  ステップの display_order）で引き直す。
- 識別子の重なりは、送られてきた配列の中だけを見ればよい（置換はそのパスの子を全部消して入れ直すため）。
  モデルの一意性検証は `on: :create`（1 行ずつ作る seed 用）に寄せ、置換では配列の中の重なりを見る。
  エラーの文言はモデルの宣言をそのまま使うので、1 行ずつ作るときと同じ。DB の一意インデックスが最後の砦。
- `insert_all` は列の揃った行を要るので、`model.new(...)` の `attributes` から全列ぶんの値を作る
  （パスステップのように既定値のある列も埋まる）。子テーブルに保存時のコールバックは無い。

| # | 箇所 | 現状 | 対応 | 効果 |
|---|---|---|---|---|
| B-1 | `app/services/lab_label_report.rb:137-179` | 管のグループごとに Specimen を 1 件ずつ直列に POST | 採番が要る分をまとめて 1 つの batch Bundle で登録（上流は entry ごとの `ifNoneExist` に対応） | 高 |
| B-2 | 帳票 4 種（`lab_label_report` / `prescription_report` / `injection_report` / `questionnaire_response_report`） | 患者参照を知るためだけに read し、続けて batch を投げる 2 往復 | `ServiceRequest?_id={id}&_include=ServiceRequest:subject&_revinclude=…` の 1 検索にまとめる | 高（PDF の待ち時間がほぼ半分） |
| B-3 | `app/services/questionnaire_response_report.rb:84-110` | `Questionnaire?url=` を件数指定なしで取り、先頭を選ぶ | `_count=1` を付ける（版指定が無いときの並びも明示する） | 低 |
| R-1 | `app/controllers/master/pathways_controller.rb:313-333` | パスの複製で、イベント → 単位 → 評価・タスクを入れ子のループで 1 件ずつ読んで create | 子テーブルを pathway_code で一括ロードし、階層ごとに `insert_all` | 中 |
| R-2 | `pathways_controller.rb`（承認検証と detail）、`regimens_controller.rb:287, 367` | 同じ子レコードを保存の検証と応答の組み立てで二度ロード | 1 回のロードを渡す | 中 |
| R-3 | `app/models/facility_settings.rb:132` と `app/controllers/facility_settings_controller.rb:11-19` | `current` がキャッシュなしの `first_or_create!` で、show の中で 6 回呼ばれる | show の中で 1 回にするか、`FhirConnectionSettings` と同じ短時間キャッシュ | 中（**2026-09-21 に解消**。施設設定を項目表 + `settings` jsonb にまとめた際、show は `current` 1 回で全項目を組み立てるようになった） |
| R-4 | `app/controllers/master/nursing_acts_controller.rb:36-68` | 全件ロードして Ruby でソートし、ページを切る | ORDER BY と LIMIT/OFFSET を SQL に移す | 低〜中 |

---

## 検証の手順（着手時）

- 型チェックは `frontend` で `tsc -b`。`--noEmit` は何も検査しないので使わない。
- 第 1 段の各項目は、開発環境で該当画面を開き、Network で往復数・件数と表示結果が変わらないことを確かめる。
  - A1: テスト太郎の検体検査・細菌検査の結果登録フォームで、候補が同じ並びで出る
  - A2: 東 3 階病棟の指示簿の「本日」列
  - A3: クリニカルパス（900002〜900004 は適用済み）の取消で、看護指示の Task が消える
  - A4: 連日注射の編集・削除で、後続日が同じに出る
  - A5・A13・重複統合: 放射線・生理・内視鏡・処置・リハビリの予約付きオーダーの取消で、枠が空きに戻る
  - A14: 各部門ワークリストの並び順が変わらない
- 第 2 段は fhir-server のコンテナ内で rspec を実行する。
- 第 3 段はコメントだけの変更なので、`tsc -b` が通ればよい。
