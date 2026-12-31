import { addDays, diffDays } from "../lib/dates";
import type { AdverseEventRecord } from "./adverseEventHelpers";
import {
  cycleStartDates,
  discontinuationReasonLabel,
  parseRegimenApplication,
  REGIMEN_DISCONTINUATION_REASON_OPTIONS,
  type RegimenApplication,
  type RegimenDayOrder,
} from "./regimenOrderHelpers";
import { rxPrescriptionIssueOf, type RxTaskStatus } from "./rxTaskHelpers";

// 化学療法レジメンの集計(化学療法一覧の「集計」タブ)。開始日が期間に入る適用を、レジメン・中止理由・有害事象ごとに
// 数える。React に依存しない。設計は docs/chemo-regimen-design.md §8.38。

/** 投与したクール 1 つ。 */
export interface RegimenStatCycle {
  cycle: number;
  start: string;
  reduced: boolean;
  /** 前のクールの Day 1 + 1 クールの日数 からのずれ(日)。前のクールを投与していなければ null。 */
  delay: number | null;
}

/** 適用 1 件。 */
export interface RegimenStatCase {
  application: RegimenApplication;
  patientId: string;
  cycles: RegimenStatCycle[];
  adverseEvents: AdverseEventRecord[];
}

/** 投与したとみなす日オーダー。内服は実施の記録が無いので、処方箋を発行して投与日が来ていれば投与とみなす。 */
function isAdministered(order: RegimenDayOrder, today: string): boolean {
  if (order.status === "cancelled") return false;
  if (order.status === "completed") return true;
  return (
    order.kind === "prescription" &&
    order.date <= today &&
    rxPrescriptionIssueOf(order.status as RxTaskStatus) === "issued"
  );
}

function administeredCycles(orders: RegimenDayOrder[], cycleDays: number, today: string): RegimenStatCycle[] {
  const given = orders.filter((order) => isAdministered(order, today));
  const starts = cycleStartDates(given);
  return [...starts]
    .sort(([a], [b]) => a - b)
    .map(([cycle, start]) => {
      const before = starts.get(cycle - 1);
      return {
        cycle,
        start,
        reduced: given.some((order) => order.ref.cycle === cycle && order.ref.reduction !== ""),
        delay: before && cycleDays > 0 ? diffDays(addDays(before, cycleDays), start) : null,
      };
    });
}

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const item of items) {
    const list = result.get(keyOf(item));
    if (list) list.push(item);
    else result.set(keyOf(item), [item]);
  }
  return result;
}

export function regimenStatCases(
  headers: fhir4.ServiceRequest[],
  orders: RegimenDayOrder[],
  adverseEvents: AdverseEventRecord[],
  today: string,
): RegimenStatCase[] {
  const ordersById = groupBy(orders, (order) => order.ref.regimenSrId);
  const eventsById = groupBy(adverseEvents, (record) => record.treatmentSrId);
  return headers.flatMap((header) => {
    const application = parseRegimenApplication(header);
    if (!application) return [];
    return [
      {
        application,
        patientId: header.subject.reference?.split("/").pop() ?? "",
        cycles: administeredCycles(ordersById.get(application.id) ?? [], application.cycleDays, today),
        adverseEvents: eventsById.get(application.id) ?? [],
      },
    ];
  });
}

export interface RegimenStatSummary {
  total: number;
  /** 適用中(休止を含む)。 */
  active: number;
  completed: number;
  revoked: number;
  /** 投与したクールと、そのうち減量したクール。 */
  cycles: number;
  reducedCycles: number;
  /** 完了・中止した適用の、投与したクール数の平均。 */
  averageCycles: number | null;
  /** 予定の間隔からのずれの平均(日)と、比べられたクールの数。 */
  delay: number | null;
  delayCycles: number;
  /** Grade 3 以上の有害事象があった適用。 */
  severe: number;
}

function average(values: number[]): number | null {
  return values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

export function isSevereCase(item: RegimenStatCase): boolean {
  return item.adverseEvents.some((record) => record.grade >= 3);
}

export function regimenStatSummary(cases: RegimenStatCase[]): RegimenStatSummary {
  const count = (status: RegimenApplication["status"]) => cases.filter((c) => c.application.status === status).length;
  const cycles = cases.flatMap((c) => c.cycles);
  const delays = cycles.flatMap((c) => c.delay ?? []);
  const completed = count("completed");
  const revoked = count("revoked");
  return {
    total: cases.length,
    active: count("active") + count("on-hold"),
    completed,
    revoked,
    cycles: cycles.length,
    reducedCycles: cycles.filter((c) => c.reduced).length,
    averageCycles: average(
      cases
        .filter((c) => c.application.status === "completed" || c.application.status === "revoked")
        .map((c) => c.cycles.length),
    ),
    delay: average(delays),
    delayCycles: delays.length,
    severe: cases.filter(isSevereCase).length,
  };
}

export interface RegimenStatRow extends RegimenStatSummary {
  code: string;
  name: string;
  cases: RegimenStatCase[];
}

/** レジメンごと(件数の多い順)。名前は、いちばん新しい適用のものを出す。 */
export function regimenStatRows(cases: RegimenStatCase[]): RegimenStatRow[] {
  return [...groupBy(cases, (c) => c.application.code)]
    .map(([code, own]) => ({
      ...regimenStatSummary(own),
      code,
      name: own.reduce((a, b) => (b.application.startDate > a.application.startDate ? b : a)).application.name,
      cases: own,
    }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "ja"));
}

export interface RegimenReasonRow {
  key: string;
  label: string;
  cases: RegimenStatCase[];
}

/** 中止理由ごと。理由の区分の順に、中止のあったものだけ。 */
export function regimenReasonRows(cases: RegimenStatCase[]): RegimenReasonRow[] {
  const byReason = groupBy(
    cases.filter((c) => c.application.status === "revoked"),
    (c) => c.application.discontinuation?.reason ?? "",
  );
  const order = REGIMEN_DISCONTINUATION_REASON_OPTIONS.map((o) => o.code as string);
  const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  return [...byReason]
    .map(([key, own]) => ({ key, label: key ? discontinuationReasonLabel(key) : "記録なし", cases: own }))
    .sort((a, b) => rank(a.key) - rank(b.key));
}

export interface RegimenAdverseRow {
  term: string;
  cases: RegimenStatCase[];
  /** 適用ごとの最も重い Grade(1〜5)で分けた件数。 */
  byGrade: number[];
  severe: RegimenStatCase[];
}

/** 有害事象の用語ごと。1 つの適用に同じ用語が何度あっても、最も重い Grade で 1 件と数える。 */
export function regimenAdverseRows(cases: RegimenStatCase[]): RegimenAdverseRow[] {
  const rows = new Map<string, RegimenAdverseRow>();
  for (const item of cases) {
    const worst = new Map<string, number>();
    for (const { term, grade } of item.adverseEvents) worst.set(term, Math.max(worst.get(term) ?? 0, grade));
    for (const [term, grade] of worst) {
      const row = rows.get(term) ?? { term, cases: [], byGrade: [0, 0, 0, 0, 0], severe: [] };
      row.cases.push(item);
      if (grade >= 1 && grade <= 5) row.byGrade[grade - 1] += 1;
      if (grade >= 3) row.severe.push(item);
      rows.set(term, row);
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.severe.length - a.severe.length || b.cases.length - a.cases.length || a.term.localeCompare(b.term, "ja"),
  );
}
