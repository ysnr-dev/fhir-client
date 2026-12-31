import { addDays } from "../lib/dates";
import { sortAdverseEventsForReview, type AdverseEventRecord } from "./adverseEventHelpers";
import { regimenDecisionOf } from "./regimenDecisionHelpers";
import {
  cycleDayLabel,
  cyclePositionOf,
  cycleStartDates,
  nextCycleOf,
  type RegimenApplication,
  type RegimenDayOrder,
} from "./regimenOrderHelpers";
import { rxPrescriptionIssueOf, type RxTaskStatus } from "./rxTaskHelpers";

// 化学療法一覧(適用中のレジメンを 1 件 1 行で見る画面)の行。React に依存しない。
// 設計は docs/chemo-regimen-design.md §8.38。

/** 次クールの Day 1 が何日後までに迫ったら「次クール未登録」とするか。 */
export const NEXT_CYCLE_LEAD_DAYS = 7;

/**
 * 手を打つ必要のある状態。
 * decision = 今日の投与の可否が未確認(要再確認を含む)。unperformed = 過ぎた投与日に実施・中止の記録が無い。
 * next-cycle = 次クールの予定日が近いか過ぎたのに登録が無い。finished = 予定クールをすべて終えたのに適用中。
 * held = 休止中。
 */
export type RegimenListIssue = "decision" | "unperformed" | "next-cycle" | "finished" | "held";

export const REGIMEN_LIST_ISSUE_LABELS: Record<RegimenListIssue, string> = {
  decision: "可否未確認",
  unperformed: "未実施",
  "next-cycle": "次クール未登録",
  finished: "完了待ち",
  held: "休止中",
};

export type RegimenListFilter = RegimenListIssue | "severe";

export interface RegimenListRow {
  application: RegimenApplication;
  /** 今日がクールのどこか(「C3 Day5」「C3 休薬期間」「開始前」)。登録済みのクールの外なら空。 */
  position: string;
  /** 登録済みの最後のクール。無ければ 0。 */
  registeredCycles: number;
  /** 今日以降の最初の投与日(中止・実施済みを除く)。order は投与可否の印に使う、最も確認の要るオーダー。 */
  nextDose: { date: string; label: string; order: RegimenDayOrder } | null;
  /** 次に登録するクール。予定クール数まで登録済みなら null。 */
  nextCycle: { cycle: number; startDate: string } | null;
  /** 実施・中止の記録が無い、過ぎた投与日。 */
  unperformedDates: string[];
  /** 継続中の有害事象(Grade の高い順)。 */
  adverseEvents: AdverseEventRecord[];
  issues: RegimenListIssue[];
}

/** 過ぎた投与日に残っているか。内服は実施の記録が無いので、処方箋を発行していなければ残っているとみなす。 */
function isLeftBehind(order: RegimenDayOrder, today: string): boolean {
  if (order.date >= today || order.status === "completed" || order.status === "cancelled") return false;
  return order.kind === "injection" || rxPrescriptionIssueOf(order.status as RxTaskStatus) !== "issued";
}

function nextDoseOf(orders: RegimenDayOrder[], today: string): RegimenListRow["nextDose"] {
  const upcoming = orders.filter((o) => o.date >= today && o.status !== "completed" && o.status !== "cancelled");
  if (upcoming.length === 0) return null;
  const date = upcoming.reduce((min, o) => (o.date < min ? o.date : min), upcoming[0].date);
  const ofDay = upcoming.filter((o) => o.date === date);
  const state = (o: RegimenDayOrder) => regimenDecisionOf(o.decision, o.serviceRequest).state;
  const order =
    ofDay.find((o) => state(o) === "stale") ?? ofDay.find((o) => state(o) === "pending") ?? ofDay[0];
  return { date, label: cycleDayLabel(order.ref), order };
}

function positionLabel(application: RegimenApplication, orders: RegimenDayOrder[], today: string): string {
  const starts = cycleStartDates(orders);
  if (starts.size > 0 && [...starts.values()].every((start) => start > today)) return "開始前";
  const position = cyclePositionOf(today, starts, application.cycleDays, application.treatmentDays);
  if (!position) return "";
  return position.rest ? `C${position.cycle} 休薬期間` : cycleDayLabel(position);
}

export function regimenListRow(
  application: RegimenApplication,
  orders: RegimenDayOrder[],
  adverseEvents: AdverseEventRecord[],
  today: string,
): RegimenListRow {
  const next = nextCycleOf(application, orders);
  const reachedPlanned = application.plannedCycles !== null && next.cycle > application.plannedCycles;
  const nextDose = nextDoseOf(orders, today);
  const unperformedDates = [...new Set(orders.filter((o) => isLeftBehind(o, today)).map((o) => o.date))].sort();

  const issues: RegimenListIssue[] = [];
  if (application.status === "on-hold") {
    issues.push("held");
  } else {
    if (
      nextDose?.date === today &&
      regimenDecisionOf(nextDose.order.decision, nextDose.order.serviceRequest).state !== "go"
    ) {
      issues.push("decision");
    }
    if (unperformedDates.length > 0) issues.push("unperformed");
    // 次クールの Day 1 = 最後のクールの終わりの翌日。1 クールの日数を持たない適用は、先の投与が無いことで見る。
    if (reachedPlanned) {
      if (!nextDose && next.startDate <= today) issues.push("finished");
    } else if (application.cycleDays > 0 || orders.length === 0) {
      if (next.startDate <= addDays(today, NEXT_CYCLE_LEAD_DAYS)) issues.push("next-cycle");
    } else if (!nextDose) {
      issues.push("next-cycle");
    }
  }

  return {
    application,
    position: positionLabel(application, orders, today),
    registeredCycles: orders.reduce((max, o) => Math.max(max, o.ref.cycle), 0),
    nextDose,
    nextCycle: reachedPlanned ? null : next,
    unperformedDates,
    adverseEvents: sortAdverseEventsForReview(adverseEvents.filter((r) => !r.resolved)),
    issues,
  };
}

/** 継続中の有害事象に Grade 3 以上があるか。 */
export function hasSevereAdverseEvent(row: Pick<RegimenListRow, "adverseEvents">): boolean {
  return row.adverseEvents.some((r) => r.grade >= 3);
}

export function matchesRegimenListFilter(row: RegimenListRow, filter: RegimenListFilter): boolean {
  return filter === "severe" ? hasSevereAdverseEvent(row) : row.issues.includes(filter);
}

/** 今日の投与の可否が未確認のもの、ほかの手を打つもの、残りの順。その中は次の投与日(無ければ次クールの予定日)の早い順。 */
export function compareRegimenListRows(a: RegimenListRow, b: RegimenListRow): number {
  const rank = (row: RegimenListRow) =>
    row.issues.includes("decision") ? 0 : row.issues.some((issue) => issue !== "held") ? 1 : 2;
  const date = (row: RegimenListRow) => row.nextDose?.date ?? row.nextCycle?.startDate ?? "9999-12-31";
  return (
    rank(a) - rank(b) ||
    date(a).localeCompare(date(b)) ||
    a.application.name.localeCompare(b.application.name, "ja")
  );
}
