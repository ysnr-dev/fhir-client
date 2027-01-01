import type { KarteScopeFilter } from "./fhir/karteTimeline";

// カルテ画面の左ペインの表示モードと、各スプリッタ位置の保存。
// tabs: カルテと他タブを 1 つの領域で切り替える(既定)
// split: 上にカルテ、下にそれ以外のタブを同時に表示する
export type KarteLeftPaneMode = "tabs" | "split";

// プロブレムを選んだときのタイムラインの見せ方。
// dim: 関連しない情報を減光する(既定)
// filter: 関連する情報だけを表示する(プロブレムごとの経過を縦に読む)
export type KarteProblemMode = "dim" | "filter";

// カルテ左端のペインに何を出すか。
// days: 診療日のツリー(既定) / categories: 情報の種別で絞り込む一覧
export type KarteSidePaneMode = "days" | "categories";

// ファイルタブの一覧の見せ方。
// list: 表(既定。診療日・カテゴリ・種類まで並べて読む)
// thumbnail: サムネイル(画像を目で探す)
export type KarteFileViewMode = "list" | "thumbnail";

const MODE_STORAGE_KEY = "fhir-client.karte.leftPaneMode";
const TOP_RATIO_STORAGE_KEY = "fhir-client.karte.leftPaneTopRatio";
const LEFT_WIDTH_RATIO_STORAGE_KEY = "fhir-client.karte.leftPaneWidthRatio";
const DAY_LIST_STORAGE_KEY = "fhir-client.karte.dayListVisible";
const PROBLEM_LIST_STORAGE_KEY = "fhir-client.karte.problemListVisible";
const RESOLVED_PROBLEMS_STORAGE_KEY = "fhir-client.karte.resolvedProblemsVisible";
const PROBLEM_MODE_STORAGE_KEY = "fhir-client.karte.problemMode";
const SIDE_PANE_MODE_STORAGE_KEY = "fhir-client.karte.sidePaneMode";
const CARDS_EXPANDED_STORAGE_KEY = "fhir-client.karte.cardsExpanded";
const SCOPE_FILTER_STORAGE_KEY = "fhir-client.karte.scopeFilter";
const CATEGORY_SECTIONS_CLOSED_STORAGE_KEY = "fhir-client.karte.categorySectionsClosed";
const CLINICAL_DASHBOARD_STORAGE_KEY = "fhir-client.karte.clinicalDashboardId";
const TODAY_PANE_STORAGE_KEY = "fhir-client.karte.todayPaneVisible";
const TODAY_RATIO_STORAGE_KEY = "fhir-client.karte.todayPaneRatio";
const FILE_VIEW_MODE_STORAGE_KEY = "fhir-client.karte.fileViewMode";
const LAB_TIMELINE_SPLIT_STORAGE_KEY = "fhir-client.karte.labTimelineSplit";
const LAB_TIMELINE_TOP_RATIO_STORAGE_KEY = "fhir-client.karte.labTimelineTopRatio";
const LAB_TIMELINE_CHART_STORAGE_KEY = "fhir-client.karte.labTimelineChart";

// 上下どちらのペインも潰れないように、上ペインが占める比率を制限する。
const MIN_TOP_RATIO = 0.2;
const MAX_TOP_RATIO = 0.85;
export const DEFAULT_TOP_RATIO = 0.6;

// 左右も同様に制限する。既定は右ペイン 44%。
const MIN_LEFT_WIDTH_RATIO = 0.3;
const MAX_LEFT_WIDTH_RATIO = 0.75;
export const DEFAULT_LEFT_WIDTH_RATIO = 0.56;

// 左ペインを縦に割ったときに、手前(既存のカルテ・他タブ)側が占める比率。
// 本日のカルテは 1 日分しか出さないので、既定では手前を広めに取る。
const MIN_TODAY_MAIN_RATIO = 0.3;
const MAX_TODAY_MAIN_RATIO = 0.85;
export const DEFAULT_TODAY_MAIN_RATIO = 0.62;

export function clampTopRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_TOP_RATIO;
  return Math.min(MAX_TOP_RATIO, Math.max(MIN_TOP_RATIO, ratio));
}

export function clampLeftWidthRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_LEFT_WIDTH_RATIO;
  return Math.min(MAX_LEFT_WIDTH_RATIO, Math.max(MIN_LEFT_WIDTH_RATIO, ratio));
}

export function clampTodayMainRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_TODAY_MAIN_RATIO;
  return Math.min(MAX_TODAY_MAIN_RATIO, Math.max(MIN_TODAY_MAIN_RATIO, ratio));
}

// 上下分割はカルテの別タブ(サブモニター)とメインタブで別々に覚える。片方で分割しても
// もう片方の組み方は変わらない。
function modeStorageKey(detached: boolean): string {
  return detached ? `${MODE_STORAGE_KEY}.pane` : MODE_STORAGE_KEY;
}

function topRatioStorageKey(detached: boolean): string {
  return detached ? `${TOP_RATIO_STORAGE_KEY}.pane` : TOP_RATIO_STORAGE_KEY;
}

export function readLeftPaneMode(detached = false): KarteLeftPaneMode {
  try {
    return localStorage.getItem(modeStorageKey(detached)) === "split" ? "split" : "tabs";
  } catch {
    // プライベートブラウズ等で localStorage が使えない場合は既定のモードにする。
    return "tabs";
  }
}

export function storeLeftPaneMode(mode: KarteLeftPaneMode, detached = false) {
  try {
    localStorage.setItem(modeStorageKey(detached), mode);
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

export function readTopRatio(detached = false): number {
  try {
    const value = localStorage.getItem(topRatioStorageKey(detached));
    return value ? clampTopRatio(Number(value)) : DEFAULT_TOP_RATIO;
  } catch {
    return DEFAULT_TOP_RATIO;
  }
}

export function storeTopRatio(ratio: number, detached = false) {
  try {
    localStorage.setItem(topRatioStorageKey(detached), String(clampTopRatio(ratio)));
  } catch {
    // 保存できなくてもその場の表示は変える。
  }
}

export function readLeftWidthRatio(): number {
  try {
    const value = localStorage.getItem(LEFT_WIDTH_RATIO_STORAGE_KEY);
    return value ? clampLeftWidthRatio(Number(value)) : DEFAULT_LEFT_WIDTH_RATIO;
  } catch {
    return DEFAULT_LEFT_WIDTH_RATIO;
  }
}

export function storeLeftWidthRatio(ratio: number) {
  try {
    localStorage.setItem(LEFT_WIDTH_RATIO_STORAGE_KEY, String(clampLeftWidthRatio(ratio)));
  } catch {
    // 保存できなくてもその場の表示は変える。
  }
}

// カルテタブの診療日パネルの表示・非表示。既定は表示。
export function readDayListVisible(): boolean {
  try {
    return localStorage.getItem(DAY_LIST_STORAGE_KEY) !== "hidden";
  } catch {
    return true;
  }
}

export function storeDayListVisible(visible: boolean) {
  try {
    localStorage.setItem(DAY_LIST_STORAGE_KEY, visible ? "visible" : "hidden");
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

// カルテタブのプロブレムリストの表示・非表示。既定は表示。
export function readProblemListVisible(): boolean {
  try {
    return localStorage.getItem(PROBLEM_LIST_STORAGE_KEY) !== "hidden";
  } catch {
    return true;
  }
}

export function storeProblemListVisible(visible: boolean) {
  try {
    localStorage.setItem(PROBLEM_LIST_STORAGE_KEY, visible ? "visible" : "hidden");
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

// プロブレムリスト内の解決済み(継続以外)のプロブレムの表示・非表示。
// 帯の幅を継続中のプロブレムに使いたいので、既定は非表示。
export function readResolvedProblemsVisible(): boolean {
  try {
    return localStorage.getItem(RESOLVED_PROBLEMS_STORAGE_KEY) === "visible";
  } catch {
    return false;
  }
}

export function storeResolvedProblemsVisible(visible: boolean) {
  try {
    localStorage.setItem(RESOLVED_PROBLEMS_STORAGE_KEY, visible ? "visible" : "hidden");
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

// プロブレムを選んだときの見せ方。既定は減光。
export function readProblemMode(): KarteProblemMode {
  try {
    return localStorage.getItem(PROBLEM_MODE_STORAGE_KEY) === "filter" ? "filter" : "dim";
  } catch {
    return "dim";
  }
}

export function storeProblemMode(mode: KarteProblemMode) {
  try {
    localStorage.setItem(PROBLEM_MODE_STORAGE_KEY, mode);
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

// 左端のペインの中身。既定は診療日。
export function readSidePaneMode(): KarteSidePaneMode {
  try {
    return localStorage.getItem(SIDE_PANE_MODE_STORAGE_KEY) === "categories"
      ? "categories"
      : "days";
  } catch {
    return "days";
  }
}

export function storeSidePaneMode(mode: KarteSidePaneMode) {
  try {
    localStorage.setItem(SIDE_PANE_MODE_STORAGE_KEY, mode);
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

// タイムラインの診療科・記録者での絞り込み(左端のペインのケバブ)。既定はすべて。
export function readScopeFilter(): KarteScopeFilter {
  try {
    const value = localStorage.getItem(SCOPE_FILTER_STORAGE_KEY);
    return value === "department" || value === "self" ? value : "all";
  } catch {
    return "all";
  }
}

export function storeScopeFilter(scope: KarteScopeFilter) {
  try {
    localStorage.setItem(SCOPE_FILTER_STORAGE_KEY, scope);
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

// タイムラインの長いカードを折りたたまずに出すか(左端のペインのケバブ)。既定は折りたたむ。
export function readCardsExpanded(): boolean {
  try {
    return localStorage.getItem(CARDS_EXPANDED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function storeCardsExpanded(expanded: boolean) {
  try {
    localStorage.setItem(CARDS_EXPANDED_STORAGE_KEY, expanded ? "1" : "0");
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

// 左ペインの種別の区分(記録・検査など)のうち畳んでいるもの。既定はすべて開く。
export function readClosedCategorySections(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CATEGORY_SECTIONS_CLOSED_STORAGE_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

export function storeClosedCategorySections(keys: string[]) {
  try {
    localStorage.setItem(CATEGORY_SECTIONS_CLOSED_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

// 左ペインの縦分割(本日のカルテ)の表示・非表示。既定は非表示。
export function readTodayPaneVisible(): boolean {
  try {
    return localStorage.getItem(TODAY_PANE_STORAGE_KEY) === "visible";
  } catch {
    return false;
  }
}

export function storeTodayPaneVisible(visible: boolean) {
  try {
    localStorage.setItem(TODAY_PANE_STORAGE_KEY, visible ? "visible" : "hidden");
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

export function readTodayMainRatio(): number {
  try {
    const value = localStorage.getItem(TODAY_RATIO_STORAGE_KEY);
    return value ? clampTodayMainRatio(Number(value)) : DEFAULT_TODAY_MAIN_RATIO;
  } catch {
    return DEFAULT_TODAY_MAIN_RATIO;
  }
}

export function storeTodayMainRatio(ratio: number) {
  try {
    localStorage.setItem(TODAY_RATIO_STORAGE_KEY, String(clampTodayMainRatio(ratio)));
  } catch {
    // 保存できなくてもその場の表示は変える。
  }
}

// ファイルタブの一覧の見せ方。既定は表。
export function readFileViewMode(): KarteFileViewMode {
  try {
    return localStorage.getItem(FILE_VIEW_MODE_STORAGE_KEY) === "thumbnail" ? "thumbnail" : "list";
  } catch {
    return "list";
  }
}

export function storeFileViewMode(mode: KarteFileViewMode) {
  try {
    localStorage.setItem(FILE_VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

// 検体検査時系列を上下に分割する(上に表、下にチェックした項目のグラフ)かどうかと、上側の比率。
export function readLabTimelineSplit(): boolean {
  try {
    return localStorage.getItem(LAB_TIMELINE_SPLIT_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function storeLabTimelineSplit(split: boolean) {
  try {
    localStorage.setItem(LAB_TIMELINE_SPLIT_STORAGE_KEY, split ? "1" : "0");
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

export function readLabTimelineTopRatio(): number {
  try {
    const value = localStorage.getItem(LAB_TIMELINE_TOP_RATIO_STORAGE_KEY);
    return value ? clampTopRatio(Number(value)) : DEFAULT_TOP_RATIO;
  } catch {
    return DEFAULT_TOP_RATIO;
  }
}

export function storeLabTimelineTopRatio(ratio: number) {
  try {
    localStorage.setItem(LAB_TIMELINE_TOP_RATIO_STORAGE_KEY, String(clampTopRatio(ratio)));
  } catch {
    // 保存できなくてもその場の表示は変える。
  }
}

// 検体検査時系列のグラフの1グラフあたりの高さの倍率。標準(1)を真ん中に置く。
export const LAB_TIMELINE_HEIGHT_SCALES = [0.5, 0.75, 1, 1.5, 2] as const;
const DEFAULT_LAB_TIMELINE_HEIGHT_STEP = 2;

// 検体検査時系列のグラフの見え方。overlay: 1 つのグラフに重ねる / values: 点の上に数値を出す /
// heightStep: LAB_TIMELINE_HEIGHT_SCALES の添字。
export interface LabTimelineChartView {
  overlay: boolean;
  values: boolean;
  heightStep: number;
}

export function clampLabTimelineHeightStep(step: number): number {
  if (!Number.isInteger(step)) return DEFAULT_LAB_TIMELINE_HEIGHT_STEP;
  return Math.min(LAB_TIMELINE_HEIGHT_SCALES.length - 1, Math.max(0, step));
}

export function readLabTimelineChartView(): LabTimelineChartView {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LAB_TIMELINE_CHART_STORAGE_KEY) ?? "{}");
    const view = (parsed ?? {}) as Partial<Record<keyof LabTimelineChartView, unknown>>;
    return {
      overlay: view.overlay === true,
      values: view.values === true,
      heightStep: clampLabTimelineHeightStep(Number(view.heightStep)),
    };
  } catch {
    return { overlay: false, values: false, heightStep: DEFAULT_LAB_TIMELINE_HEIGHT_STEP };
  }
}

export function storeLabTimelineChartView(view: LabTimelineChartView) {
  try {
    localStorage.setItem(LAB_TIMELINE_CHART_STORAGE_KEY, JSON.stringify(view));
  } catch {
    // 保存できなくてもその場の表示は切り替える。
  }
}

/** 診療ダッシュボードのタブで前回選んでいたダッシュボードの id(URL に無いときの初期選択)。 */
export function readClinicalDashboardId(): number | null {
  try {
    const value = Number(localStorage.getItem(CLINICAL_DASHBOARD_STORAGE_KEY));
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function storeClinicalDashboardId(id: number | null) {
  try {
    if (id) localStorage.setItem(CLINICAL_DASHBOARD_STORAGE_KEY, String(id));
    else localStorage.removeItem(CLINICAL_DASHBOARD_STORAGE_KEY);
  } catch {
    // 保存できなくても動作には影響しない。
  }
}
