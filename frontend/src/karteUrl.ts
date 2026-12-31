import { isKarteNoteType, type KarteCardFilter, type KarteItemKind } from "./fhir/karteTimeline";
import { ORDER_KINDS } from "./fhir/orderKinds";

// カルテ画面の URL パラメータ。
//
// 「どのタブで何を開いているか」を URL に載せることで、
//  - 個別の記録をリンクで共有・ブックマークできる
//  - ブラウザの戻るが画面内の操作に効く(戻るでカルテ画面ごと抜けない)
//  - リロードしても開いていたものが復元される
//
// 入力途中のフォーム(各タブの登録・編集、右ペイン)は載せない。URL を復元しても
// 入力内容までは戻らず、「空のフォームだけが開く」中途半端な状態になるため。

/** 左ペインのタブ。分割モードでは下ペインのタブを指す。 */
export const KARTE_TAB_PARAM = "tab";
/** 選択中のタブで開いているもの。病名・アレルギー・検査結果の ID。 */
export const KARTE_VIEW_PARAM = "view";
/** タイムラインのカードから開く詳細モーダルの対象("<種別>:<id>")。 */
export const KARTE_DETAIL_PARAM = "detail";
/**
 * 「関連する記録のみ表示」で絞り込んでいるプロブレム(Condition)の id。
 * 無ければ通常のタイムライン表示。プロブレムを選ぶだけの強調表示(減光)は
 * 一時的な状態なので載せない。
 */
export const KARTE_PROBLEM_PARAM = "problem";
/**
 * タイムラインを情報の種別で絞り込むときの対象。
 * 「<種別>」、テンプレートを 1 つに絞るときは「qr:<テンプレートの url>」。
 */
export const KARTE_CARD_PARAM = "card";
/**
 * 開いた直後に右ペインで始める登録("discharge-summary:<入院の Encounter id>")。
 * admission-plan は施設設定の入院診療計画書のテンプレートで、その入院の回答を書き始める。
 * 通知や入院患者一覧・提出ファイルの一覧のリンクから登録を始めるための一回限りの引数で、KartePage が
 * 読んだら URL から消す(フォームを URL に載せない方針と両立させるため)。
 */
export const KARTE_OPEN_PARAM = "open";
/**
 * 開いた直後にタイムラインで飛ぶ日(YYYY-MM-DD)。カルテの外から
 * その日を開くための一回限りの引数で、KartePage が読んだら URL から消す。
 */
export const KARTE_DAY_PARAM = "day";

/**
 * 一覧から「カルテのこのフォームを開く」ために渡す一回限りの引数。読んだら URL から消す
 * (フォームそのものは URL に載せない)。
 */
export type KarteOpenTarget =
  | { kind: "discharge-summary"; encounterId: string }
  | { kind: "dpc-form1"; encounterId: string }
  | { kind: "dpc-coding"; encounterId: string }
  | { kind: "radiotherapy-review"; srId: string }
  | { kind: "nursing-summary"; compositionId: string }
  | { kind: "nursing-summary-create"; encounterId: string }
  | { kind: "admission-plan"; encounterId: string }
  // チーム依頼の登録を、宛先のチームを選択済みで開く(スクリーニング一覧・褥瘡管理から)。
  | { kind: "team-request"; teamId: string }
  // テンプレート回答の登録を、テンプレートを選択済みで開く(褥瘡管理の DESIGN-R 評価から)。
  | { kind: "questionnaire"; url: string }
  // 病名を対象プロブレムに、テンプレートを選択済みでテンプレート登録を開く(院内がん登録・感染症の発生届の一覧から)。
  | { kind: "condition-template"; conditionId: string; url: string }
  // 手術の実施記録(ハブ Procedure)を partOf に、テンプレートを選択済みでテンプレート登録を開く(NCD 症例登録の一覧から)。
  | { kind: "procedure-template"; procedureId: string; url: string }
  // 有害事象の記録(Observation)を partOf に、テンプレートを選択済みでテンプレート登録を開く(安全性情報報告の一覧から)。
  | { kind: "observation-template"; observationId: string; url: string }
  // 薬剤アレルギー(AllergyIntolerance)を回答の対象(拡張)に、テンプレートを選択済みでテンプレート登録を開く(安全性情報報告の一覧から)。
  | { kind: "allergy-template"; allergyId: string; url: string }
  // 接種記録(Immunization)を回答の対象(拡張)に、テンプレートを選択済みでテンプレート登録を開く(予防接種のカードの予診票から)。
  | { kind: "immunization-template"; immunizationId: string; url: string }
  // オーダーを basedOn に、テンプレートを選択済みでテンプレート登録を開く(麻酔科術前診察の一覧・手術一覧から)。
  | { kind: "order-template"; orderId: string; url: string }
  // 入院に紐付けて、テンプレートを選択済みでテンプレート登録を開く(入退院文書のテンプレートで書く文書から)。
  | { kind: "encounter-template"; encounterId: string; url: string }
  // 書いたテンプレートの回答を開く(入退院文書から。入院に結び付いた回答はカルテの時系列に出ないため)。
  | { kind: "questionnaire-response"; responseId: string }
  // 様式文書の下書きを文書作成で開き直す(未完了記録一覧から)。
  | { kind: "document-draft"; responseId: string }
  // 文書作成を、文書テンプレートを選択済みで開く(文書作成の督促から)。
  | { kind: "document-template"; templateCode: string }
  // Web 問診の回答の取込(患者帯のピクトグラムから)。
  | { kind: "intake"; responseId: number };

export function formatKarteOpen(target: KarteOpenTarget): string {
  const id =
    target.kind === "radiotherapy-review"
      ? target.srId
      : target.kind === "nursing-summary"
        ? target.compositionId
        : target.kind === "team-request"
          ? target.teamId
          : target.kind === "document-template"
            ? target.templateCode
          : target.kind === "questionnaire"
            ? target.url
            : target.kind === "condition-template"
              ? `${target.conditionId}@${target.url}`
            : target.kind === "procedure-template"
              ? `${target.procedureId}@${target.url}`
            : target.kind === "observation-template"
              ? `${target.observationId}@${target.url}`
            : target.kind === "allergy-template"
              ? `${target.allergyId}@${target.url}`
            : target.kind === "immunization-template"
              ? `${target.immunizationId}@${target.url}`
            : target.kind === "order-template"
              ? `${target.orderId}@${target.url}`
            : target.kind === "encounter-template"
              ? `${target.encounterId}@${target.url}`
            : target.kind === "intake" || target.kind === "questionnaire-response" || target.kind === "document-draft"
              ? String(target.responseId)
              : target.encounterId;
  return `${target.kind}:${id}`;
}

export function parseKarteOpen(value: string | null): KarteOpenTarget | null {
  if (!value) return null;
  const separator = value.indexOf(":");
  if (separator < 0) return null;
  const kind = value.slice(0, separator);
  const id = value.slice(separator + 1);
  if (!id) return null;
  if (
    kind === "discharge-summary" ||
    kind === "dpc-form1" ||
    kind === "dpc-coding" ||
    kind === "nursing-summary-create" ||
    kind === "admission-plan"
  ) {
    return { kind, encounterId: id };
  }
  if (kind === "radiotherapy-review") return { kind, srId: id };
  if (kind === "nursing-summary") return { kind, compositionId: id };
  if (kind === "team-request") return { kind, teamId: id };
  if (kind === "document-template") return { kind, templateCode: id };
  if (kind === "questionnaire") return { kind, url: id };
  if (kind === "questionnaire-response" || kind === "document-draft") return { kind, responseId: id };
  if (
    kind === "condition-template" ||
    kind === "procedure-template" ||
    kind === "observation-template" ||
    kind === "allergy-template" ||
    kind === "immunization-template" ||
    kind === "order-template" ||
    kind === "encounter-template"
  ) {
    // リソースの id に「@」は入らないので、最初の 1 つで切る(url 側はコロンを含む)。
    const at = id.indexOf("@");
    if (at <= 0 || at === id.length - 1) return null;
    const url = id.slice(at + 1);
    if (kind === "condition-template") return { kind, conditionId: id.slice(0, at), url };
    if (kind === "procedure-template") return { kind, procedureId: id.slice(0, at), url };
    if (kind === "observation-template") return { kind, observationId: id.slice(0, at), url };
    if (kind === "allergy-template") return { kind, allergyId: id.slice(0, at), url };
    if (kind === "immunization-template") return { kind, immunizationId: id.slice(0, at), url };
    if (kind === "order-template") return { kind, orderId: id.slice(0, at), url };
    return { kind, encounterId: id.slice(0, at), url };
  }
  if (kind === "intake" && /^\d+$/.test(id)) return { kind, responseId: Number(id) };
  return null;
}

/** 接種記録の予診票を開くカルテの URL。無ければ書き始め、記入中は続きを、記入済みは詳細を開く。 */
export function immunizationScreeningKarteHref(
  patientId: string,
  immunizationId: string,
  response: fhir4.QuestionnaireResponse | undefined,
  templateUrl: string,
): string {
  const params = new URLSearchParams();
  if (response?.id && response.status !== "in-progress") {
    params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind: "qr", id: response.id }));
  } else if (response?.id) {
    params.set(KARTE_OPEN_PARAM, formatKarteOpen({ kind: "questionnaire-response", responseId: response.id }));
  } else {
    params.set(KARTE_OPEN_PARAM, formatKarteOpen({ kind: "immunization-template", immunizationId, url: templateUrl }));
  }
  return `/patients/${patientId}/karte?${params.toString()}`;
}

/**
 * 手術オーダーの術前診察を開くカルテの URL。無ければ書き始め、記入中は続きを、確定済みは詳細を開く。
 */
export function anesthesiaPreopKarteHref(
  order: fhir4.ServiceRequest,
  response: fhir4.QuestionnaireResponse | undefined,
  templateUrl: string,
): string {
  const params = new URLSearchParams();
  if (response?.id && (response.status === "completed" || response.status === "amended")) {
    params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind: "qr", id: response.id }));
  } else if (response?.id) {
    params.set(KARTE_OPEN_PARAM, formatKarteOpen({ kind: "questionnaire-response", responseId: response.id }));
  } else {
    params.set(KARTE_OPEN_PARAM, formatKarteOpen({ kind: "order-template", orderId: order.id ?? "", url: templateUrl }));
  }
  const patientId = order.subject?.reference?.split("/").pop() ?? "";
  return `/patients/${patientId}/karte?${params.toString()}`;
}

export const KARTE_TABS = [
  { key: "karte", label: "カルテ" },
  { key: "condition", label: "病名" },
  // 患者の属性と「現在の状態」を区画(基本・保険・身体・感染症・注意)ごとに読むタブ(時系列ではない)。
  { key: "profile", label: "プロファイル" },
  { key: "allergy", label: "アレルギー" },
  // 治療をまたいだ有害事象(CTCAE Grade)。既定は継続中だけ。
  { key: "adverse-event", label: "有害事象" },
  // 入院時の持参薬。登録・鑑別・継続/中止の判断をタブの中で行う(docs/brought-medication-design.md)。
  { key: "brought-medication", label: "持参薬" },
  // 留置物(ライン・ドレーン・カテーテル)。挿入から抜去までを読み、刺入部観察と抜去を書く。
  { key: "line-drain", label: "留置物" },
  // 植込み機器(製品・ロット・シリアル・MRI 対応)。取り出しをタブの中で書き、登録・編集は右ペイン。
  { key: "implant", label: "植込み機器" },
  // 予防接種歴と接種スケジュール。登録・編集は右ペイン。
  { key: "immunization", label: "予防接種歴" },
  // 施設の規則から出した定期検査・検診の期限。
  { key: "health-maintenance", label: "定期検査" },
  // 口腔診査情報(JDAOES の口腔状態スナップショット)。診査ごとに残し、最新を歯式図で読む。
  { key: "oral-exam", label: "口腔診査情報" },
  // 入院・外来・救急の受診の履歴。行からタイムラインのその日へ飛ぶ。
  { key: "encounter-history", label: "受診歴" },
  // 紹介・逆紹介の履歴。
  { key: "referral", label: "紹介" },
  // マトリックスビュー。記録とオーダーを「種別 × 診療日」の表で見渡し、セルからカードを読み、セルを起点に登録する。
  { key: "matrix", label: "マトリックスビュー" },
  // 投薬歴。処方・注射・持参薬を「薬剤 × 日付」の表にして、いつ何をどれだけ使っていたかを読む。
  { key: "medication-history", label: "投薬歴" },
  // 注射カレンダー。連日の注射は日ごとのカードに散らばるので、「RP × 日付」の表で
  // 予定・進捗・実施を並べ、表から継続・変更・中止・実施まで行う。
  { key: "injection", label: "注射カレンダー" },
  // 化学療法。レジメンの投与スケジュールは日付の器(暦)で見る(食事と同じ考え方)。
  { key: "chemo", label: "化学療法" },
  // 治療効果。がんの治療の効き目を、評価のたびの病変の径と判定(CR・PR・SD・PD)で読む(docs/tumor-response-design.md)。
  { key: "tumor-response", label: "治療効果" },
  // クリニカルパス。適用したパスを病日 × OAT ユニットのシートで見る(紙のパスシートの形)。
  { key: "pathway", label: "クリニカルパス" },
  // 食事は「開始したら次の指示まで続く」ので、カードを日付順に読むだけでは
  // その日に何を食べているかが分かりにくい。暦の形で見るタブを別に持つ。
  { key: "meal", label: "食事" },
  // チャート。検査値・バイタル・テンプレートの数値の推移に、手術・入退院・化学療法などの
  // 実施歴を重ねて読む。項目の組み合わせは名前を付けて保存する(chart_definitions)。
  { key: "chart", label: "マルチチャート" },
  // 診療ダッシュボード(docs/clinical-dashboard-design.md)。左ペインのタブをカードとして並べて 1 画面で読む。
  // view は選択中のダッシュボードの id。
  { key: "clinical-dashboard", label: "診療ダッシュボード" },
  // 経過表(POMR のフローシート)。上下分割で「上にカルテ、下に経過表」と並べて
  // 読めるよう、カルテ以外のタブとして持つ。
  { key: "flowsheet", label: "経過表" },
  { key: "lab", label: "検体検査" },
  // 検体検査の時系列表示。上下分割で「上にカルテ、下に時系列」と並べて読めるよう、
  // 検体検査タブの中ではなく独立したタブとして持つ。
  { key: "lab-timeline", label: "検体検査時系列" },
  { key: "micro", label: "細菌検査" },
  { key: "patho", label: "病理検査" },
  // 読影・所見レポート。オーダーから書くのでタブは読むための場所(病理と同じ日付ペインの形)。
  { key: "rad-report", label: "放射線検査" },
  // 被曝線量の履歴。線量を記録する検査(CT・血管撮影・透視・核医学)の実施と期間の合計を読む。
  { key: "rad-dose", label: "被曝線量" },
  { key: "physio-report", label: "生理検査" },
  { key: "endoscopy-report", label: "内視鏡" },
  // 看護プロファイル。入院ごとに区画(テンプレート)の最新の回答を読む(時系列のカードにしない)。
  { key: "nursing-profile", label: "看護プロファイル" },
  // 看護指示(指示簿)。「今なにが有効か」を区分ごとに見る情報なので、時系列の
  // カードにはせずタブでのみ見る。
  { key: "nursing", label: "指示簿" },
  // 看護計画。看護問題ごとの目標・OP/TP/EP・評価を優先度順に読む(時系列のカードにしない)。
  { key: "nursing-care-plan", label: "看護計画" },
  // 予約はカルテのカードにしない(タイムラインには出ない)ので、タブでのみ見る。
  { key: "appointment", label: "予約" },
  // 取り込んだファイル(紹介状・同意書・持参の検査結果など)。診療の経過そのもの
  // ではなく「患者に付いている書類の束」なので、タイムラインには出さずタブで見る。
  { key: "file", label: "ファイル" },
  // 期間を指定してカルテ 2 号用紙を印刷する。印刷用のページは別タブ(pages/KartePrintPage)。
  { key: "karte-print", label: "カルテ印刷" },
  // 取り込んだ DICOM(他院の CD など)。スタディ → シリーズ → 画像の階層を持ち、専用の
  // ビューアで開くので、ファイルとは別のタブにする。
  { key: "imaging", label: "DICOMビューア" },
  // SMART on FHIR アプリ(docs/smart-app-launch-design.md)。開いている患者・利用者の文脈を渡して
  // 外部アプリを起動し、枠内に出す。view は選択中のアプリ(smart_apps の id)。
  { key: "smart-apps", label: "SMARTアプリ" },
] as const;

export type KarteTabKey = (typeof KARTE_TABS)[number]["key"];

/**
 * タブ行で 1 つのドロップダウンにまとめるタブ。タブ自体は独立のまま
 * (URL の tab= もタブごと)で、タブ行の見た目だけを階層化する。
 * 並ぶ位置は配下の先頭のタブの位置で、メニューの順もこの keys の順。
 */
export const KARTE_TAB_GROUPS: ReadonlyArray<{ label: string; keys: readonly KarteTabKey[] }> = [
  {
    label: "患者情報",
    keys: [
      "profile",
      "allergy",
      "adverse-event",
      "brought-medication",
      "line-drain",
      "implant",
      "immunization",
      "health-maintenance",
      "oral-exam",
      "encounter-history",
      "referral",
    ],
  },
  {
    label: "診療情報",
    keys: ["matrix", "medication-history", "injection", "chemo", "tumor-response", "pathway", "meal", "chart", "clinical-dashboard"],
  },
  {
    label: "検査結果",
    keys: ["lab", "lab-timeline", "micro", "patho", "rad-report", "rad-dose", "physio-report", "endoscopy-report"],
  },
  { label: "看護", keys: ["nursing-profile", "nursing", "nursing-care-plan"] },
  { label: "その他", keys: ["karte-print", "imaging", "smart-apps"] },
];

/** そのタブを畳んでいるグループ。畳んでいなければ undefined。 */
export function findKarteTabGroup(key: string) {
  return KARTE_TAB_GROUPS.find((group) => (group.keys as readonly string[]).includes(key));
}

/** カルテ印刷の別タブ(pages/KartePrintPage)。期間・区画・履歴の有無を URL で渡す。 */
export const KARTE_PRINT_PATH = "/karte-print";

/** カルテ印刷で束ねる区画。紙面にはこの順で並ぶ。 */
export const KARTE_PRINT_SECTIONS = [
  { key: "cover", label: "表紙" },
  { key: "conditions", label: "病名" },
  { key: "summaries", label: "退院時サマリー" },
  { key: "progress", label: "経過記録" },
  { key: "nursingOrders", label: "指示簿" },
  { key: "nursing", label: "看護" },
  { key: "flowsheet", label: "経過表" },
  { key: "labs", label: "検歴" },
  { key: "reports", label: "レポート" },
] as const;

export type KartePrintSection = (typeof KARTE_PRINT_SECTIONS)[number]["key"];

export const ALL_KARTE_PRINT_SECTIONS: KartePrintSection[] = KARTE_PRINT_SECTIONS.map((section) => section.key);

/** Web 問診の患者画面。末尾にリンクのトークンが付く(/q/<token>)。 */
export const INTAKE_PATH = "/q/";

/** 待合表示板(ロビーのモニター)。末尾にリンクのトークンが付く(/board/<token>)。 */
export const BOARD_PATH = "/board/";

export function kartePrintUrl(
  patientId: string,
  { from, to, history, sections }: { from: string; to: string; history: boolean; sections: KartePrintSection[] },
): string {
  const params = new URLSearchParams({ from, to });
  params.set("sections", sections.join(","));
  if (history) params.set("history", "1");
  return `${KARTE_PRINT_PATH}/${patientId}?${params.toString()}`;
}

/** URL の sections を定義の順にそろえる。無いときはすべての区画。 */
export function parseKartePrintSections(value: string | null): KartePrintSection[] {
  if (value === null) return ALL_KARTE_PRINT_SECTIONS;
  const keys = new Set(value.split(","));
  return ALL_KARTE_PRINT_SECTIONS.filter((key) => keys.has(key));
}

/** 上下分割モードで下ペインに出せるタブ(カルテは常に上ペインなので除く)。 */
export type KarteOtherTabKey = Exclude<KarteTabKey, "karte">;

export const KARTE_OTHER_TABS = KARTE_TABS.filter((tab) => tab.key !== "karte") as ReadonlyArray<{
  key: KarteOtherTabKey;
  label: string;
}>;

export function parseKarteTab(value: string | null): KarteTabKey {
  return KARTE_TABS.some((tab) => tab.key === value) ? (value as KarteTabKey) : "karte";
}

/**
 * 詳細モーダルの対象種別。カードの種別に加えて、検体検査・細菌検査のカードから
 * 開く「検査結果表示」(DiagnosticReport)を持つ。検査結果はカルテのカードには
 * ならないが、モーダルの対象としては独立した種別が要る。
 */
// バイタル・パス評価・有害事象はカードに中身が全部出るので詳細モーダルを持たない。
export type KarteDetailKind =
  | Exclude<
      KarteItemKind,
      "vital" | "pathway-evaluation" | "adverse-event" | "tumor-response" | "line-drain" | "implant" | "immunization"
    >
  | "lab-result"
  | "micro-result"
  | "patho-result"
  | "rad-result"
  | "physio-result"
  | "endoscopy-result";

export interface KarteDetailTarget {
  kind: KarteDetailKind;
  id: string;
}

export const DETAIL_KINDS: KarteDetailKind[] = [
  "note",
  "prescription",
  "injection",
  ...ORDER_KINDS,
  "lab-result",
  "micro-result",
  "patho-result",
  "rad-result",
  "physio-result",
  "endoscopy-result",
  "qr",
];

export function formatKarteDetail(target: KarteDetailTarget): string {
  return `${target.kind}:${target.id}`;
}

// ---- 経過表の表示状態 ----
//
// 経過表は「どの週を見ているか」が読む位置そのものなので、他タブの view(開いている
// もの の id)と同じ枠に載せる。リロードで今日に戻らず、特定の週をリンクで共有できる。
// 形は「基準日[~日数][/見ている日][!]」。日数は既定(1 週間)なら省き、末尾の「!」は全画面。
// 入力途中の状態ではないので載せてよい。**基準日と日数を残す**のは、24 時間表示から
// 戻ったときに元の期間へ帰るため(見ていた日で期間を作り直すとずれる)。
// 区切りに「+」を使わないのは、クエリ文字列の「+」が空白に解釈されるため。

export interface FlowsheetView {
  /** 期間表示の基準日(表の右端)。24 時間表示のときも、戻る先として保つ。 */
  baseDate: string;
  /** 表示する日数(既定は 1 週間)。 */
  days?: number;
  /** 24 時間表示している日。無ければ期間表示。 */
  day?: string;
  fullscreen?: boolean;
}

export function parseFlowsheetView(value: string | undefined): Partial<FlowsheetView> {
  const match = /^(\d{4}-\d{2}-\d{2})(?:~(\d+))?(?:\/(\d{4}-\d{2}-\d{2}))?(!)?$/.exec(
    value ?? "",
  );
  if (!match) return {};
  return {
    baseDate: match[1],
    days: match[2] ? Number(match[2]) : undefined,
    day: match[3],
    fullscreen: Boolean(match[4]),
  };
}

/**
 * 既定の状態(今日・全画面でない)なら null を返して view を落とす
 * (URL に既定値を残さない。他タブの「何も開いていない = view 無し」と揃える)。
 */
export function formatFlowsheetView(view: FlowsheetView, today: string): string | null {
  if (view.baseDate === today && !view.days && !view.day && !view.fullscreen) return null;
  return [
    view.baseDate,
    view.days ? `~${view.days}` : "",
    view.day ? `/${view.day}` : "",
    view.fullscreen ? "!" : "",
  ].join("");
}

// ---- チャートの表示状態 ----
//
// 経過表と同じく「どこを見ているか」が読む位置そのものなので view に載せる。
// 形は「[基準日][@中心の日][~単位列数][/定義 id][o|s][n][!]」。例 "2026-09-23~m12/5on"。単位は d/m/y の 1 文字。
// 「@中心の日」はイベントを基準に前後を見ているときの、その日(各グラフに線を引き、ツールチップに日数を出す)。
// 「n」はグラフ上に数値を出している状態。
// グラフは o=まとめる / s=項目ごと で、**書いていなければ定義の設定に従う**
// (真偽値 1 文字だと「指定なし」と「まとめない」が区別できない)。
// 基準日が今日で、単位・列数が定義のままなら省く(既定値を URL に残さない)。
// 区切りに「+」を使わないのは、クエリ文字列の「+」が空白に解釈されるため。

/** チャートの横軸の単位。fhir/chartDefinitionHelpers.ts の ChartAxisUnit と対。 */
export type ChartViewUnit = "day" | "month" | "year";

const CHART_UNIT_LETTERS: Record<ChartViewUnit, string> = { day: "d", month: "m", year: "y" };
const CHART_UNIT_BY_LETTER: Record<string, ChartViewUnit> = { d: "day", m: "month", y: "year" };

export interface ChartView {
  /** 期間の右端。省略は今日。 */
  baseDate?: string;
  /** 前後を見る基準にしている日。 */
  anchor?: string;
  /** 定義の既定と違う単位を見ているときだけ入る。 */
  unit?: ChartViewUnit;
  columns?: number;
  /** 見ているチャート定義の id。 */
  chartId?: number;
  /** 全項目を 1 つのグラフに重ねて見ている。 */
  overlay?: boolean;
  /** グラフ上に数値を出している。 */
  values?: boolean;
  fullscreen?: boolean;
}

export function parseChartView(value: string | undefined): ChartView {
  const match =
    /^(\d{4}-\d{2}-\d{2})?(?:@(\d{4}-\d{2}-\d{2}))?(?:~([dmy])(\d+))?(?:\/(\d+))?([os])?(n)?(!)?$/.exec(
      value ?? "",
    );
  if (!match) return {};
  const unit = match[3] ? CHART_UNIT_BY_LETTER[match[3]] : undefined;
  return {
    baseDate: match[1],
    anchor: match[2],
    unit,
    columns: match[4] ? Number(match[4]) : undefined,
    chartId: match[5] ? Number(match[5]) : undefined,
    overlay: match[6] === "o" ? true : match[6] === "s" ? false : undefined,
    values: Boolean(match[7]),
    fullscreen: Boolean(match[8]),
  };
}

/** 何も指定が無ければ null を返して view を落とす(他タブの「何も開いていない」と揃える)。 */
export function formatChartView(view: ChartView, today: string): string | null {
  const baseDate = view.baseDate && view.baseDate !== today ? view.baseDate : "";
  const anchor = view.anchor ? `@${view.anchor}` : "";
  const axis = view.unit && view.columns ? `~${CHART_UNIT_LETTERS[view.unit]}${view.columns}` : "";
  const chart = view.chartId ? `/${view.chartId}` : "";
  const overlay = view.overlay === undefined ? "" : view.overlay ? "o" : "s";
  const values = view.values ? "n" : "";
  const full = view.fullscreen ? "!" : "";
  const formatted = `${baseDate}${anchor}${axis}${chart}${overlay}${values}${full}`;
  return formatted || null;
}

// ---- 投薬歴の表示状態 ----
//
// 形は「[基準日][~単位列数][.入外][-隠す区分][!]」。例 "2026-09-01~m12.out-cj"。単位は d/m の 1 文字、
// 入外は in/out、隠す区分は区分ごとの 1 文字(MEDICATION_HISTORY_KIND_LETTERS)を並べる。
// 末尾の「!」は全画面(経過表と同じ)。
// 基準日が今日で、ほかが既定なら view を落とす。

export type MedicationHistoryKind = "oral" | "external" | "prn" | "injection" | "brought";
export type MedicationHistoryUnit = "day" | "month";
export type MedicationHistorySetting = "inpatient" | "outpatient";

const MEDICATION_HISTORY_KIND_LETTERS: Record<MedicationHistoryKind, string> = {
  oral: "n",
  external: "g",
  prn: "t",
  injection: "c",
  brought: "j",
};

export interface MedicationHistoryView {
  /** 期間の右端。省略は今日。 */
  baseDate?: string;
  unit?: MedicationHistoryUnit;
  columns?: number;
  setting?: MedicationHistorySetting;
  hidden?: MedicationHistoryKind[];
  fullscreen?: boolean;
}

export function parseMedicationHistoryView(value: string | undefined): MedicationHistoryView {
  const match = /^(\d{4}-\d{2}-\d{2})?(?:~([dm])(\d+))?(?:\.(in|out))?(?:-([a-z]+))?(!)?$/.exec(value ?? "");
  if (!match) return {};
  const letters = match[5] ?? "";
  const hidden = (Object.keys(MEDICATION_HISTORY_KIND_LETTERS) as MedicationHistoryKind[]).filter(
    (kind) => letters.includes(MEDICATION_HISTORY_KIND_LETTERS[kind]),
  );
  return {
    baseDate: match[1],
    unit: match[2] === "m" ? "month" : match[2] === "d" ? "day" : undefined,
    columns: match[3] ? Number(match[3]) : undefined,
    setting: match[4] === "in" ? "inpatient" : match[4] === "out" ? "outpatient" : undefined,
    hidden: hidden.length > 0 ? hidden : undefined,
    fullscreen: Boolean(match[6]),
  };
}

export function formatMedicationHistoryView(view: MedicationHistoryView, today: string): string | null {
  const baseDate = view.baseDate && view.baseDate !== today ? view.baseDate : "";
  const axis = view.unit && view.columns ? `~${view.unit === "month" ? "m" : "d"}${view.columns}` : "";
  const setting = view.setting ? `.${view.setting === "inpatient" ? "in" : "out"}` : "";
  const hidden = view.hidden?.length
    ? `-${view.hidden.map((kind) => MEDICATION_HISTORY_KIND_LETTERS[kind]).join("")}`
    : "";
  const full = view.fullscreen ? "!" : "";
  return `${baseDate}${axis}${setting}${hidden}${full}` || null;
}

// ---- マトリックスビューの表示状態 ----
//
// 形は「[開始日][~日数][!]」。開始日は表の左端で、省略は既定の期間(基準日の 3 週間前から 1 週間先まで)。
// 末尾の「!」は全画面(経過表と同じ)。既定ばかりなら view を落とす。

export interface MatrixView {
  /** 期間の左端。省略は既定の期間。 */
  startDate?: string;
  /** 表示する日数。 */
  days?: number;
  fullscreen?: boolean;
}

export function parseMatrixView(value: string | undefined): MatrixView {
  const match = /^(\d{4}-\d{2}-\d{2})?(?:~(\d+))?(!)?$/.exec(value ?? "");
  if (!match) return {};
  return {
    startDate: match[1],
    days: match[2] ? Number(match[2]) : undefined,
    fullscreen: Boolean(match[3]),
  };
}

export function formatMatrixView(view: MatrixView): string | null {
  const axis = view.days ? `~${view.days}` : "";
  return `${view.startDate ?? ""}${axis}${view.fullscreen ? "!" : ""}` || null;
}

// ---- パスシートの表示状態 ----
//
// 形は「適用の id[~表示][@病日][!]」。適用が複数ある入院でどれを見ているか、日めくり(day)か
// オーバービュー(sheet)か、日めくりで開いている病日(病日の CarePlan の id)、全画面かどうか(経過表と同じ
// 末尾の「!」)。表示を省くと進行中の適用は日めくり、終わった適用はオーバービューで開く。既定ばかりなら view を落とす。

export type PathwaySheetMode = "day" | "sheet";

export interface PathwaySheetView {
  applyId?: string;
  mode?: PathwaySheetMode;
  /** 日めくりで開いている病日(病日の CarePlan の id)。 */
  eventId?: string;
  fullscreen?: boolean;
}

export function parsePathwaySheetView(value: string | undefined): PathwaySheetView {
  const match = /^([^~@!]*)(?:~(day|sheet))?(?:@([^!]*))?(!)?$/.exec(value ?? "");
  if (!match) return {};
  return {
    applyId: match[1] || undefined,
    mode: (match[2] as PathwaySheetMode | undefined) || undefined,
    eventId: match[3] || undefined,
    fullscreen: Boolean(match[4]),
  };
}

/** 移動先の URL の引数でも、この適用の日めくりを開いたままか(病日・全画面だけの移動)。 */
export function staysOnPathwayDay(search: string, applyId: string): boolean {
  const params = new URLSearchParams(search);
  const view = parsePathwaySheetView(params.get(KARTE_VIEW_PARAM) ?? "");
  return params.get(KARTE_TAB_PARAM) === "pathway" && view.mode === "day" && view.applyId === applyId;
}

/** カルテのパスタブを、その適用で開くリンク(表示はパスタブの既定のオーバービュー)。 */
export function pathwayTabLink(patientId: string, applicationId: string): string {
  return `/patients/${patientId}/karte?${KARTE_TAB_PARAM}=pathway&${KARTE_VIEW_PARAM}=${encodeURIComponent(applicationId)}`;
}

/** 化学療法タブの表示。`detail@{適用の id}` は、その適用のレジメン詳細。 */
export function parseChemoView(view: string): { key: string; regimenSrId: string | null } {
  const [key, regimenSrId] = view.split("@");
  return { key, regimenSrId: regimenSrId || null };
}

/** カルテの化学療法タブを、その適用のレジメン詳細で開くリンク。 */
export function chemoTabLink(patientId: string, regimenSrId: string): string {
  return `/patients/${patientId}/karte?${KARTE_TAB_PARAM}=chemo&${KARTE_VIEW_PARAM}=${encodeURIComponent(`detail@${regimenSrId}`)}`;
}

export function formatPathwaySheetView(view: PathwaySheetView): string | null {
  if (!view.applyId && !view.mode && !view.eventId && !view.fullscreen) return null;
  return [
    view.applyId ?? "",
    view.mode ? `~${view.mode}` : "",
    view.eventId ? `@${view.eventId}` : "",
    view.fullscreen ? "!" : "",
  ].join("");
}

// ---- 種別での絞り込み ----

// タイムラインに出る種別(詳細モーダル専用の検査結果は含まない)。
const CARD_KINDS: KarteItemKind[] = [
  "note",
  "vital",
  "prescription",
  "injection",
  ...ORDER_KINDS,
  "qr",
  "pathway-evaluation",
  "adverse-event",
  "tumor-response",
  "line-drain",
  "implant",
  "immunization",
];

export function formatKarteCard(filter: KarteCardFilter): string {
  if (filter.kind === "qr" && filter.questionnaireUrl) return `qr:${filter.questionnaireUrl}`;
  if (filter.kind === "note" && filter.noteType) return `note:${filter.noteType}`;
  return filter.kind;
}

// 壊れた値(手打ちの URL や形の合わないリンク)は「絞り込みなし」として扱う。
export function parseKarteCard(value: string | null): KarteCardFilter | null {
  if (!value) return null;
  const separator = value.indexOf(":");
  if (separator < 0) {
    return CARD_KINDS.includes(value as KarteItemKind) ? { kind: value as KarteItemKind } : null;
  }
  // テンプレートの url は "http://..." のようにコロンを含むので、最初の 1 つで切る。
  const kind = value.slice(0, separator) as KarteItemKind;
  const rest = value.slice(separator + 1);
  if (!rest) return null;
  if (kind === "qr") return { kind, questionnaireUrl: rest };
  if (kind === "note" && isKarteNoteType(rest)) return { kind, noteType: rest };
  return null;
}

// 壊れた値(手打ちの URL や形の合わないリンク)は「開いていない」として扱う。
export function parseKarteDetail(value: string | null): KarteDetailTarget | null {
  if (!value) return null;
  const separator = value.indexOf(":");
  if (separator < 0) return null;
  const kind = value.slice(0, separator) as KarteDetailKind;
  const id = value.slice(separator + 1);
  if (!id || !DETAIL_KINDS.includes(kind)) return null;
  return { kind, id };
}
