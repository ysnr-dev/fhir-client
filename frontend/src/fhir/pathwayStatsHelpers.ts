import { diffDays, localDay } from "../lib/dates";
import { encounterStayDays } from "./encounterHelpers";
import {
  PATHWAY_APPLY_ID_SYSTEM,
  PATHWAY_EXT,
  pathwayCodeOf,
} from "./pathwayApplyHelpers";
import { PATHWAY_APPLY_GOAL_ID_SYSTEM, pathwayCloseValuesOf } from "./pathwayCloseHelpers";
import { ACHIEVEMENT_SYSTEM, PATHWAY_OUTCOME_GOAL_ID_SYSTEM } from "./pathwayEvaluationHelpers";
import { eventDayStepLabel } from "./pathwayHelpers";
import {
  VARIANCE_CATEGORY_OPTIONS,
  varianceCategoryLabel,
  varianceReasonOfGoal,
  type PathwayVarianceReasonRef,
} from "./pathwayVarianceReasonHelpers";

// クリニカルパスのバリアンスの集計(パス一覧の「集計」タブ)。終了・中止した適用と、その適用のアウトカムの Goal から、
// パス・理由・アウトカム・病日ごとに数える。React に依存しない。設計は docs/clinical-pathway-design.md §7.21。

/** 達成か未達成を記録したアウトカム 1 件。未評価は集計に入れない。 */
export interface PathwayStatOutcome {
  /** 「病日 3 術後」の並べ替え用に分けた病日とステップ。識別子から読めなければ null。 */
  day: { elapsedDays: number; pathStep: number } | null;
  name: string;
  date: string;
  variance: boolean;
  reason: PathwayVarianceReasonRef | null;
}

/** 終了・中止した適用 1 件。 */
export interface PathwayStatCase {
  id: string;
  patientId: string;
  /** パスの軸のキー(パスコード。コードの無い適用は名前)。 */
  pathwayKey: string;
  pathwayName: string;
  start: string;
  end: string;
  stopped: boolean;
  stopReason: PathwayVarianceReasonRef | null;
  /** 中止理由の自由文。 */
  stopNote: string;
  /** 適用の開始日から終了日までの日数(両端を含む)。 */
  days: number | null;
  scheduledDays: number | null;
  /** 退院済みの入院の在院日数。 */
  stayDays: number | null;
  outcomes: PathwayStatOutcome[];
}

function identifierOf(resource: { identifier?: fhir4.Identifier[] }, system: string): string {
  return resource.identifier?.find((i) => i.system === system)?.value ?? "";
}

/** アウトカムの識別子「適用.病日[-ステップ].OAT ユニット」の病日。 */
function dayOfUnitId(unitId: string, applyId: string): PathwayStatOutcome["day"] {
  const match = /^(-?\d+)(?:-(\d+))?$/.exec(unitId.slice(applyId.length + 1).split(".")[0]);
  return match ? { elapsedDays: Number(match[1]), pathStep: Number(match[2] ?? 1) } : null;
}

/** 終了・中止した適用(木の根)と、その患者のパスの Goal を、適用ごとにまとめる。終了日の新しい順。 */
export function pathwayStatCases(
  applications: fhir4.CarePlan[],
  encounters: Map<string, fhir4.Encounter>,
  goals: fhir4.Goal[],
): PathwayStatCase[] {
  const applyGoals = new Map<string, fhir4.Goal>();
  const outcomeGoals = new Map<string, { unitId: string; goal: fhir4.Goal }[]>();
  for (const goal of goals) {
    const applyId = identifierOf(goal, PATHWAY_APPLY_GOAL_ID_SYSTEM);
    if (applyId) applyGoals.set(applyId, goal);
    const unitId = identifierOf(goal, PATHWAY_OUTCOME_GOAL_ID_SYSTEM);
    if (!unitId) continue;
    // 適用の識別子は「施設コード.適用 uuid」の 2 つぶん。
    const owner = unitId.split(".").slice(0, 2).join(".");
    outcomeGoals.set(owner, [...(outcomeGoals.get(owner) ?? []), { unitId, goal }]);
  }

  return applications
    .filter((application) => application.status === "completed" || application.status === "revoked")
    .map((application): PathwayStatCase => {
      const applyId = identifierOf(application, PATHWAY_APPLY_ID_SYSTEM);
      const close = pathwayCloseValuesOf(application, applyGoals.get(applyId));
      const start = localDay(application.period?.start);
      const end = localDay(application.period?.end);
      const encounter = encounters.get(application.encounter?.reference?.split("/").pop() ?? "");
      const code = pathwayCodeOf(application);
      const outcomes = (applyId ? (outcomeGoals.get(applyId) ?? []) : []).flatMap(
        ({ unitId, goal }): PathwayStatOutcome[] => {
          const achievement = goal.achievementStatus?.coding?.find((c) => c.system === ACHIEVEMENT_SYSTEM)?.code;
          if (achievement !== "1" && achievement !== "2") return [];
          return [
            {
              day: dayOfUnitId(unitId, applyId),
              name: goal.description?.text ?? "",
              date: goal.statusDate ?? "",
              variance: achievement === "2",
              reason: achievement === "2" ? varianceReasonOfGoal(goal) : null,
            },
          ];
        },
      );
      return {
        id: application.id ?? applyId,
        patientId: application.subject?.reference?.split("/").pop() ?? "",
        pathwayKey: code || (application.title ?? ""),
        pathwayName: application.title ?? code,
        start,
        end,
        stopped: close.closing === "2",
        stopReason: close.varianceReason,
        stopNote: close.reason,
        days: start && end ? diffDays(start, end) + 1 : null,
        scheduledDays:
          application.extension?.find((e) => e.url === PATHWAY_EXT.scheduledDays)?.valueInteger ?? null,
        stayDays: encounter?.period?.end ? (encounterStayDays(encounter, end) ?? null) : null,
        outcomes,
      };
    })
    .sort((a, b) => b.end.localeCompare(a.end) || a.pathwayName.localeCompare(b.pathwayName, "ja"));
}

/** 割合(%、小数 1 桁)。分母が 0 なら空。 */
export function pathwayRateLabel(numerator: number, denominator: number): string {
  return denominator > 0 ? `${Math.round((numerator / denominator) * 1000) / 10}%` : "";
}

function average(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length > 0 ? known.reduce((sum, v) => sum + v, 0) / known.length : null;
}

/** パスごと(と全体)の数。平均日数は、途中でやめた中止を除いた終了だけで出す。 */
export interface PathwayStatSummary {
  key: string;
  label: string;
  total: number;
  stopped: number;
  /** 未達成が 1 件以上あるか、中止した適用。 */
  withVariance: number;
  evaluated: number;
  variance: number;
  /** 理由を選んだ未達成と中止。 */
  reasoned: number;
  days: number | null;
  daysDiff: number | null;
  stayDays: number | null;
  /** 在院日数の平均に入れた適用の数。 */
  stayCases: number;
}

export function pathwayStatSummary(cases: PathwayStatCase[], key = "", label = ""): PathwayStatSummary {
  const outcomes = cases.flatMap((c) => c.outcomes);
  const variances = outcomes.filter((o) => o.variance);
  const stopped = cases.filter((c) => c.stopped);
  const finished = cases.filter((c) => !c.stopped);
  return {
    key,
    label,
    total: cases.length,
    stopped: stopped.length,
    withVariance: cases.filter((c) => c.stopped || c.outcomes.some((o) => o.variance)).length,
    evaluated: outcomes.length,
    variance: variances.length,
    reasoned: variances.filter((o) => o.reason).length + stopped.filter((c) => c.stopReason).length,
    days: average(finished.map((c) => c.days)),
    daysDiff: average(
      finished.map((c) => (c.days !== null && c.scheduledDays !== null ? c.days - c.scheduledDays : null)),
    ),
    stayDays: average(finished.map((c) => c.stayDays)),
    stayCases: finished.filter((c) => c.stayDays !== null).length,
  };
}

/** パスごとの行。適用の多い順。名前は最後に終わった適用のものを出す。 */
export function pathwayStatRows(cases: PathwayStatCase[]): PathwayStatSummary[] {
  const groups = new Map<string, PathwayStatCase[]>();
  for (const c of cases) groups.set(c.pathwayKey, [...(groups.get(c.pathwayKey) ?? []), c]);
  return [...groups]
    .map(([key, group]) => pathwayStatSummary(group, key, group[0].pathwayName))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, "ja"));
}

/** 内訳のモーダルに並べる 1 件。未達成のアウトカムか、中止した適用。 */
export interface PathwayVarianceItem {
  key: string;
  case: PathwayStatCase;
  /** 未達成のアウトカム。中止なら null。 */
  outcome: PathwayStatOutcome | null;
  reason: PathwayVarianceReasonRef | null;
}

/** 未達成のアウトカムと中止を 1 件ずつに開く。 */
export function pathwayVarianceItems(cases: PathwayStatCase[]): PathwayVarianceItem[] {
  return cases.flatMap((c) => [
    ...(c.stopped ? [{ key: `${c.id}.stop`, case: c, outcome: null, reason: c.stopReason }] : []),
    ...c.outcomes
      .map((outcome, index) => ({ key: `${c.id}.${index}`, case: c, outcome, reason: outcome.reason }))
      .filter((item) => item.outcome.variance),
  ]);
}

export interface PathwayReasonRow {
  key: string;
  label: string;
  /** 分類の小計の行。false は理由の行。 */
  category: boolean;
  outcomes: PathwayVarianceItem[];
  stops: PathwayVarianceItem[];
}

function reasonRow(key: string, label: string, category: boolean, items: PathwayVarianceItem[]): PathwayReasonRow {
  return {
    key,
    label,
    category,
    outcomes: items.filter((i) => i.outcome),
    stops: items.filter((i) => !i.outcome),
  };
}

/**
 * 理由ごとの行。分類の小計の下に、その分類の理由を多い順に並べ、理由を選んでいないものを最後に出す。
 * 分類は 0 件でも出す。分類と名称は記録に残したものを使い、同じコードの名称が違うときは新しい記録の名称にする。
 */
export function pathwayReasonRows(items: PathwayVarianceItem[]): PathwayReasonRow[] {
  const latestFirst = [...items].sort((a, b) =>
    (b.outcome?.date ?? b.case.end).localeCompare(a.outcome?.date ?? a.case.end),
  );
  const rowsOf = (category: string, label: string, list: PathwayVarianceItem[]) => {
    const byCode = new Map<string, PathwayVarianceItem[]>();
    for (const item of list) {
      const code = item.reason?.code ?? "";
      byCode.set(code, [...(byCode.get(code) ?? []), item]);
    }
    return [
      reasonRow(category, label, true, list),
      ...[...byCode]
        .sort(([, a], [, b]) => b.length - a.length)
        .map(([code, group]) => reasonRow(`${category}.${code}`, group[0].reason?.name ?? code, false, group)),
    ];
  };
  const reasoned = latestFirst.filter((i) => i.reason);
  const unknown = reasoned.filter((i) => !varianceCategoryLabel(i.reason?.category ?? ""));
  const none = latestFirst.filter((i) => !i.reason);
  return [
    ...VARIANCE_CATEGORY_OPTIONS.flatMap(({ code, display }) =>
      rowsOf(code, display, reasoned.filter((i) => i.reason?.category === code)),
    ),
    ...(unknown.length > 0 ? rowsOf("other", "その他", unknown) : []),
    ...(none.length > 0 ? [reasonRow("none", "理由の選択なし", true, none)] : []),
  ];
}

/** アウトカムごと・病日ごとの行。 */
export interface PathwayOutcomeRow {
  key: string;
  pathwayName: string;
  label: string;
  evaluated: number;
  items: PathwayVarianceItem[];
}

function outcomeRows(
  cases: PathwayStatCase[],
  axis: (c: PathwayStatCase, outcome: PathwayStatOutcome) => { key: string; label: string },
): PathwayOutcomeRow[] {
  const rows = new Map<string, PathwayOutcomeRow>();
  for (const c of cases) {
    c.outcomes.forEach((outcome, index) => {
      const { key, label } = axis(c, outcome);
      const row = rows.get(key) ?? { key, pathwayName: c.pathwayName, label, evaluated: 0, items: [] };
      row.evaluated += 1;
      if (outcome.variance) row.items.push({ key: `${c.id}.${index}`, case: c, outcome, reason: outcome.reason });
      rows.set(key, row);
    });
  }
  return [...rows.values()];
}

/** 未達成のあったアウトカムの行(パス × アウトカムの名前)。未達成の多い順、同じなら未達成率の高い順。 */
export function pathwayOutcomeRows(cases: PathwayStatCase[]): PathwayOutcomeRow[] {
  return outcomeRows(cases, (c, outcome) => ({ key: `${c.pathwayKey}\n${outcome.name}`, label: outcome.name }))
    .filter((row) => row.items.length > 0)
    .sort(
      (a, b) =>
        b.items.length - a.items.length ||
        a.evaluated - b.evaluated ||
        a.pathwayName.localeCompare(b.pathwayName, "ja") ||
        a.label.localeCompare(b.label, "ja"),
    );
}

export function pathwayStatDayLabel(day: PathwayStatOutcome["day"]): string {
  return day ? eventDayStepLabel(day.elapsedDays, "", day.pathStep, "") : "";
}

/** 病日ごとの行(病日の順)。病日の意味はパスごとに違うので、1 つのパスに絞ってから使う。 */
export function pathwayDayRows(cases: PathwayStatCase[]): PathwayOutcomeRow[] {
  const order = new Map<string, number>();
  const rows = outcomeRows(cases, (_, outcome) => {
    const label = pathwayStatDayLabel(outcome.day) || "病日なし";
    order.set(label, outcome.day ? outcome.day.elapsedDays * 1000 + outcome.day.pathStep : Number.MAX_SAFE_INTEGER);
    return { key: label, label };
  });
  return rows.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
}

/** 未達成の理由のうち最も多いもの(同数なら先に出たもの)。理由が無ければ空。 */
export function mainReasonOf(items: PathwayVarianceItem[]): string {
  const counts = new Map<string, { name: string; count: number }>();
  for (const { reason } of items) {
    if (!reason) continue;
    const entry = counts.get(reason.code) ?? { name: reason.name, count: 0 };
    entry.count += 1;
    counts.set(reason.code, entry);
  }
  const [top] = [...counts.values()].sort((a, b) => b.count - a.count);
  return top ? `${top.name} ${top.count}` : "";
}
