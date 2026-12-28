import { describe, expect, it } from "vitest";
import type { PathwayOatUnitRecord } from "./pathwayApplyHelpers";
import { buildPathwayCloseBundle, emptyPathwayCloseValues, lacksStopReason, pathwayCloseValuesOf } from "./pathwayCloseHelpers";
import {
  buildEvaluationState,
  buildPathwayEvaluationBundle,
  evaluationValuesOf,
  type PathwayEvaluationState,
  type PathwayEvaluationValues,
} from "./pathwayEvaluationHelpers";
import {
  varianceReasonGroups,
  varianceReasonOfGoal,
  varianceReasonOfObservation,
  withGoalVarianceReason,
} from "./pathwayVarianceReasonHelpers";

const complication = { code: "complication", name: "合併症・症状の悪化", category: "patient" };
const holiday = { code: "holiday", name: "休日・祝日の影響", category: "system" };

const unit = {
  id: "unit1",
  unitId: "1234567.a.1.u1",
  unitKey: "u1",
  name: "状態が安定している",
  critical: false,
  unplanned: false,
  assessments: [],
} as unknown as PathwayOatUnitRecord;

function record(patch: Partial<PathwayEvaluationValues>, existing: PathwayEvaluationState | null = null) {
  const bundle = buildPathwayEvaluationBundle(
    {
      patientId: "p1",
      unit,
      unitCarePlan: { resourceType: "CarePlan", id: "unit1" } as fhir4.CarePlan,
      specs: new Map(),
      procedures: new Map(),
      existing,
      performer: null,
    },
    { ...evaluationValuesOf(unit, existing, "2026-12-29T10:00:00+09:00"), ...patch },
  );
  const find = <T extends fhir4.Resource>(type: string) =>
    bundle.entry?.map((e) => e.resource as fhir4.Resource).find((r) => r?.resourceType === type) as T;
  return { observation: find<fhir4.Observation>("Observation"), goal: find<fhir4.Goal>("Goal") };
}

/** 記録したものを保存済みとして読み直した状態。 */
function stateOf({ observation, goal }: ReturnType<typeof record>): PathwayEvaluationState {
  const carePlan = {
    resourceType: "CarePlan",
    id: "unit1",
    category: [{ coding: [{ system: "http://fhir-client.local/CodeSystem/pathway-level", code: "oat-unit" }] }],
    goal: [{ reference: "Goal/g1" }],
  } as fhir4.CarePlan;
  return buildEvaluationState([{ ...observation, id: "o1" }], new Map([["g1", { ...goal, id: "g1" }]]), [carePlan]);
}

describe("評価の記録の理由", () => {
  it("未達成の理由を Observation と Goal に残し、読み直して次の記録に引き継ぐ", () => {
    const saved = record({ achievement: "2", varianceReason: complication });
    expect(varianceReasonOfObservation(saved.observation)).toEqual(complication);
    expect(varianceReasonOfGoal(saved.goal)).toEqual(complication);
    expect(saved.goal.statusReason).toBe(complication.name);

    const state = stateOf(saved);
    expect(state.units.get("unit1")?.varianceReason).toEqual(complication);
    expect(evaluationValuesOf(unit, state).varianceReason).toEqual(complication);
  });

  it("未達成でなくなったら理由を残さない", () => {
    const state = stateOf(record({ achievement: "2", varianceReason: complication }));
    const next = record({ achievement: "1" }, state);
    expect(varianceReasonOfObservation(next.observation)).toBeNull();
    expect(varianceReasonOfGoal(next.goal)).toBeNull();
    expect(next.goal.statusReason).toBeUndefined();
    expect(next.goal.extension).toBeUndefined();
  });

  it("理由を選ばなくても未達成を記録できる", () => {
    const saved = record({ achievement: "2" });
    expect(saved.observation.component).toBeUndefined();
    expect(saved.goal.achievementStatus?.coding?.[0].code).toBe("2");
  });
});

describe("パスの中止理由", () => {
  const apply = { resourceType: "CarePlan", id: "a1", status: "active", title: "検証" } as fhir4.CarePlan;
  const close = (patch: object, goal?: fhir4.Goal) =>
    buildPathwayCloseBundle(
      { patientId: "p1", apply, applyId: "1234567.a", goal },
      { ...emptyPathwayCloseValues(), ...patch },
    ).entry?.map((e) => e.resource) as [fhir4.CarePlan, fhir4.Goal];

  it("選んだ理由と自由文を読み戻す", () => {
    const [carePlan, goal] = close({ closing: "2", varianceReason: holiday, reason: "年末のため" });
    expect(pathwayCloseValuesOf(carePlan, goal)).toMatchObject({
      closing: "2",
      varianceReason: holiday,
      reason: "年末のため",
    });
    expect(goal.extension).toHaveLength(2);
  });

  it("終了に直すと理由を消し、終了区分は残す", () => {
    const [, stopped] = close({ closing: "2", varianceReason: holiday });
    const [, goal] = close({ closing: "1", varianceReason: holiday }, { ...stopped, id: "g1" });
    expect(varianceReasonOfGoal(goal)).toBeNull();
    expect(goal.statusReason).toBeUndefined();
    expect(goal.extension).toHaveLength(1);
  });

  it("中止は選んだ理由か自由文のどちらかが要る", () => {
    expect(lacksStopReason({ closing: "2", varianceReason: null, reason: " " })).toBe(true);
    expect(lacksStopReason({ closing: "2", varianceReason: holiday, reason: "" })).toBe(false);
    expect(lacksStopReason({ closing: "2", varianceReason: null, reason: "転科" })).toBe(false);
    expect(lacksStopReason({ closing: "1", varianceReason: null, reason: "" })).toBe(false);
  });
});

describe("選択欄の並び", () => {
  it("大分類ごとに並べ、空の大分類は出さない", () => {
    expect(varianceReasonGroups([holiday, complication], null)).toEqual([
      { label: "患者", reasons: [complication] },
      { label: "病院システム", reasons: [holiday] },
    ]);
  });

  it("無効になった理由も、記録済みなら選択肢に残す", () => {
    expect(varianceReasonGroups([complication], holiday).map((g) => g.label)).toEqual(["患者", "病院システム"]);
  });

  it("ほかの拡張は残して理由だけ差し替える", () => {
    const goal = { resourceType: "Goal", extension: [{ url: "x", valueString: "y" }] } as unknown as fhir4.Goal;
    const next = withGoalVarianceReason(withGoalVarianceReason(goal, complication), holiday);
    expect(next.extension).toHaveLength(2);
    expect(varianceReasonOfGoal(next)).toEqual(holiday);
  });
});
