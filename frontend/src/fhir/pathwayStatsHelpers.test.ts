import { describe, expect, it } from "vitest";
import { PATHWAY_APPLY_ID_SYSTEM, PATHWAY_EXT, pathwayInstantiatesUri } from "./pathwayApplyHelpers";
import { buildPathwayCloseBundle, emptyPathwayCloseValues } from "./pathwayCloseHelpers";
import { ACHIEVEMENT_SYSTEM, PATHWAY_OUTCOME_GOAL_ID_SYSTEM } from "./pathwayEvaluationHelpers";
import {
  mainReasonOf,
  pathwayDayRows,
  pathwayOutcomeRows,
  pathwayRateLabel,
  pathwayReasonRows,
  pathwayStatCases,
  pathwayStatRows,
  pathwayStatSummary,
  pathwayVarianceItems,
} from "./pathwayStatsHelpers";
import { withGoalVarianceReason, type PathwayVarianceReasonRef } from "./pathwayVarianceReasonHelpers";

const complication = { code: "complication", name: "合併症・症状の悪化", category: "patient" };
const holiday = { code: "holiday", name: "休日・祝日の影響", category: "system" };

function application(id: string, code: string, start: string, scheduled: number, encounterId?: string): fhir4.CarePlan {
  return {
    resourceType: "CarePlan",
    id,
    status: "active",
    intent: "plan",
    title: `パス ${code}`,
    identifier: [{ system: PATHWAY_APPLY_ID_SYSTEM, value: `1234567.${id}` }],
    subject: { reference: `Patient/pt-${id}` },
    period: { start },
    instantiatesUri: [pathwayInstantiatesUri(code)],
    extension: [{ url: PATHWAY_EXT.scheduledDays, valueInteger: scheduled }],
    ...(encounterId ? { encounter: { reference: `Encounter/${encounterId}` } } : {}),
  };
}

/** 終了・中止の画面と同じ組み立てで閉じる。 */
function closed(apply: fhir4.CarePlan, endDate: string, stop?: PathwayVarianceReasonRef | null) {
  const bundle = buildPathwayCloseBundle(
    { patientId: "p", apply, applyId: `1234567.${apply.id}`, goal: undefined },
    { ...emptyPathwayCloseValues(), endDate, ...(stop !== undefined ? { closing: "2", varianceReason: stop, reason: "自由文" } : {}) },
  );
  return {
    plan: bundle.entry?.[0].resource as fhir4.CarePlan,
    goal: bundle.entry?.[1].resource as fhir4.Goal,
  };
}

function outcome(
  applyId: string,
  day: string,
  name: string,
  achievement: string,
  reason: PathwayVarianceReasonRef | null = null,
  statusDate = "2026-10-01",
): fhir4.Goal {
  return withGoalVarianceReason(
    {
      resourceType: "Goal",
      lifecycleStatus: "completed",
      subject: { reference: "Patient/p" },
      identifier: [{ system: PATHWAY_OUTCOME_GOAL_ID_SYSTEM, value: `1234567.${applyId}.${day}.u-${name}` }],
      achievementStatus: { coding: [{ system: ACHIEVEMENT_SYSTEM, code: achievement }] },
      description: { text: name },
      statusDate,
    },
    reason,
  );
}

const a = closed(application("a", "001", "2026-10-01", 5, "e1"), "2026-10-07");
const b = closed(application("b", "001", "2026-10-10", 5), "2026-10-14");
const c = closed(application("c", "002", "2026-10-20", 7), "2026-10-21", holiday);
const encounters = new Map<string, fhir4.Encounter>([
  [
    "e1",
    {
      resourceType: "Encounter",
      id: "e1",
      status: "finished",
      class: {},
      period: { start: "2026-10-01T10:00:00+09:00", end: "2026-10-08T10:00:00+09:00" },
    },
  ],
]);
const goals = [
  a.goal,
  b.goal,
  c.goal,
  outcome("a", "1", "疼痛", "1"),
  outcome("a", "2", "疼痛", "2", complication),
  outcome("a", "2-2", "発熱", "2", null),
  outcome("a", "3", "疼痛", "3"),
  outcome("b", "-1", "疼痛", "1"),
  outcome("b", "2", "疼痛", "1"),
  // 名称の変わった同じコードの理由。
  outcome("c", "1", "発熱", "2", { ...complication, name: "合併症" }, "2026-10-20"),
  // 集計の対象でない適用の評価。
  outcome("z", "1", "疼痛", "2", complication),
];
const cases = pathwayStatCases(
  [a.plan, b.plan, c.plan, application("d", "001", "2026-10-30", 5)],
  encounters,
  goals,
);

describe("pathwayStatCases", () => {
  it("終了・中止した適用だけを終了日の新しい順にし、評価を識別子で結ぶ", () => {
    expect(cases.map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(cases.map((x) => x.outcomes.length)).toEqual([1, 2, 3]);
    expect(cases[0]).toMatchObject({ stopped: true, stopReason: holiday, stopNote: "自由文", days: 2 });
    expect(cases[2]).toMatchObject({ stopped: false, days: 7, scheduledDays: 5, stayDays: 8 });
  });
});

describe("pathwayStatSummary", () => {
  it("未評価を分母に入れず、平均日数から中止を除く", () => {
    expect(pathwayStatSummary(cases)).toMatchObject({
      total: 3,
      stopped: 1,
      withVariance: 2,
      evaluated: 6,
      variance: 3,
      reasoned: 3,
      days: 6,
      daysDiff: 1,
      stayDays: 8,
      stayCases: 1,
    });
  });

  it("終了が無ければ平均は出さない", () => {
    expect(pathwayStatRows(cases).map((r) => [r.key, r.total, r.days])).toEqual([
      ["001", 2, 6],
      ["002", 1, null],
    ]);
  });
});

describe("pathwayReasonRows", () => {
  it("分類の小計の下に理由を並べ、未達成と中止を分けて数える", () => {
    const rows = pathwayReasonRows(pathwayVarianceItems(cases));
    expect(rows.map((r) => [r.label, r.category, r.outcomes.length, r.stops.length])).toEqual([
      ["患者", true, 2, 0],
      ["合併症", false, 2, 0],
      ["医療者", true, 0, 0],
      ["病院システム", true, 0, 1],
      ["休日・祝日の影響", false, 0, 1],
      ["社会", true, 0, 0],
      ["理由の選択なし", true, 1, 0],
    ]);
  });
});

describe("アウトカムごと・病日ごと", () => {
  it("アウトカムはパスごとに分け、未達成のあったものだけを出す", () => {
    const rows = pathwayOutcomeRows(cases);
    expect(rows.map((r) => [r.pathwayName, r.label, r.items.length, r.evaluated, mainReasonOf(r.items)])).toEqual([
      ["パス 001", "発熱", 1, 1, ""],
      ["パス 002", "発熱", 1, 1, "合併症 1"],
      ["パス 001", "疼痛", 1, 4, "合併症・症状の悪化 1"],
    ]);
  });

  it("病日は入院前日から順に並べ、ステップを分ける", () => {
    const rows = pathwayDayRows(cases.filter((x) => x.pathwayKey === "001"));
    expect(rows.map((r) => [r.evaluated, r.items.length])).toEqual([
      [1, 0],
      [1, 0],
      [2, 1],
      [1, 1],
    ]);
    expect(rows[3].label).toContain("ステップ2");
  });
});

describe("pathwayRateLabel", () => {
  it("分母が 0 なら空", () => {
    expect(pathwayRateLabel(1, 3)).toBe("33.3%");
    expect(pathwayRateLabel(0, 0)).toBe("");
  });
});
