import type { PathwayDetail } from "../api/masterClient";
import { addDays } from "../lib/dates";
import { nextPhasesOf, type PathwayApplicationRecord, type PathwayNextPhases } from "./pathwayApplyHelpers";
import { pathwayLastDate } from "./pathwayCloseHelpers";
import { buildEvaluationState } from "./pathwayEvaluationHelpers";
import { buildPathwaySheet, progressUntil, sheetProgress, todayEventOf } from "./pathwaySheetHelpers";

// パス一覧(病棟の進行中のパスを 1 件 1 行で見る画面)の行。React に依存しない。
// 設計は docs/clinical-pathway-design.md §7.19。

/** 適用 1 件の木のうち、一覧に要る病日・アウトカム・評価。 */
export interface PathwayListTree {
  application: PathwayApplicationRecord;
  carePlans: fhir4.CarePlan[];
  goals: Map<string, fhir4.Goal>;
}

/**
 * 手を打つ必要のある状態。
 * next-phase = いまのフェーズが明日までに終わる(または終わった)が、次のフェーズを適用していない。
 * overdue = 最終病日を過ぎ、次のフェーズも無いのに進行中。discharged = 退院したのに進行中。
 */
export type PathwayListState = "next-phase" | "overdue" | "discharged" | "";

export const PATHWAY_LIST_STATE_LABELS: Record<Exclude<PathwayListState, "">, string> = {
  "next-phase": "次のフェーズ待ち",
  overdue: "最終病日超過",
  discharged: "退院済み",
};

export interface PathwayListRow {
  application: PathwayApplicationRecord;
  /** 今日の病日(「病日 3 術後1日目」)。最初の病日より前は「開始前」、病日の無い日は空。 */
  dayLabel: string;
  /** 今日の病日のフェーズ。病日の無い日は最後に適用したフェーズ。 */
  phaseName: string;
  /** 適用済みの最後の病日。 */
  lastDate: string;
  /** 今日までの未評価と、未達成の件数(パスタブの件数と同じ数え方)。 */
  pending: number;
  variance: number;
  state: PathwayListState;
  /** 次のフェーズの候補。定義を読めていなければ null。 */
  next: PathwayNextPhases | null;
}

export type PathwayListFilter = "next-phase" | "overdue" | "pending" | "variance";

export function pathwayListRow(
  tree: PathwayListTree,
  pathway: PathwayDetail | undefined,
  discharged: boolean,
  today: string,
): PathwayListRow {
  const { application } = tree;
  const sheet = buildPathwaySheet(application, buildEvaluationState([], tree.goals, tree.carePlans));
  const { counts } = sheetProgress(sheet, progressUntil(application, today), undefined, new Map(), undefined);
  const event = todayEventOf(application.events, today);
  const firstDate = application.events[0]?.date ?? "";
  const lastDate = pathwayLastDate(application);
  const next = pathway ? nextPhasesOf(application, pathway) : null;
  // 「パスを終了」だけの分岐は、続きが無いのと同じに扱う。
  const hasNextPhase = Boolean(next?.candidates.some((branch) => branch.to_phase_key));

  let state: PathwayListState = "";
  if (discharged) state = "discharged";
  else if (hasNextPhase && lastDate && lastDate <= addDays(today, 1)) state = "next-phase";
  else if (lastDate && lastDate < today) state = "overdue";

  return {
    application,
    dayLabel: event ? `病日 ${event.elapsedDays} ${event.title}`.trim() : firstDate > today ? "開始前" : "",
    phaseName: (event ?? application.events.at(-1))?.phaseName ?? "",
    lastDate,
    pending: counts.pending,
    variance: counts.variance,
    state,
    next,
  };
}

/** 絞り込みに合うか。「最終病日超過」には、退院したのに進行中のパスも入れる(どちらも終わらせる対象)。 */
export function matchesPathwayListFilter(row: PathwayListRow, filter: PathwayListFilter): boolean {
  if (filter === "next-phase") return row.state === "next-phase";
  if (filter === "overdue") return row.state === "overdue" || row.state === "discharged";
  return row[filter] > 0;
}
