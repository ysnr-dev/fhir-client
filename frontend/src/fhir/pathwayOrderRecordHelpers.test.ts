import { describe, expect, it } from "vitest";
import { MEAL_ORDER_TYPE } from "./mealOrderHelpers";
import { SLOT_EXTENSION_URL } from "./oralPerformHelpers";
import { ORDER_TYPE_SYSTEM } from "./orderHeader";
import { orderHasPerformed, orderProgressByOrderId } from "./orderProgressHelpers";
import type { PathwayApplicationRecord } from "./pathwayApplyHelpers";
import { withPathwayOrderRecords, type PathwayOrderRecords } from "./pathwayOrderRecordHelpers";
import { planPathwayShift } from "./pathwayScheduleHelpers";
import { isOrderDrivenTask, pathwayTaskPerformedOn, pathwayTaskUndoneOn } from "./pathwaySheetHelpers";
import { PRESCRIPTION_CATEGORY_SYSTEM, PRESCRIPTION_ORDER_TYPE, USAGE_CODE_SYSTEM } from "./prescriptionHelpers";
import { RX_TASK_CODE } from "./rxTaskHelpers";
import { careSettingCategory, type CareSetting } from "./shared";
import { TASK_CODE_SYSTEM } from "./taskHelpers";

const DAY = "2026-12-28";
const NEXT = "2026-12-29";
/** 毎食後・疼痛時(頓用)・外用。 */
const THREE_MEALS = "1013044400000000";
const AS_NEEDED = "1050110000000000";
const EXTERNAL = "2B71000000000000";

function order(type: { code: string }, setting: CareSetting = "inpatient", category = "regular"): fhir4.ServiceRequest {
  return {
    resourceType: "ServiceRequest",
    id: "sr1",
    status: "active",
    intent: "order",
    subject: { reference: "Patient/p1" },
    category: [
      { coding: [{ system: ORDER_TYPE_SYSTEM, code: type.code }] },
      { coding: [{ system: PRESCRIPTION_CATEGORY_SYSTEM, code: category }] },
      ...careSettingCategory(setting),
    ],
    occurrenceDateTime: `${DAY}T08:00:00+09:00`,
  };
}

const line = (usageCode: string): fhir4.MedicationRequest => ({
  resourceType: "MedicationRequest",
  status: "active",
  intent: "order",
  subject: { reference: "Patient/p1" },
  basedOn: [{ reference: "ServiceRequest/sr1" }],
  dosageInstruction: [{ timing: { code: { coding: [{ system: USAGE_CODE_SYSTEM, code: usageCode }, { code: "1" }] } } }],
});

const given = (day: string, status: fhir4.Procedure["status"] = "completed"): fhir4.Procedure => ({
  resourceType: "Procedure",
  id: `p-${day}`,
  status,
  subject: { reference: "Patient/p1" },
  category: { coding: [{ system: ORDER_TYPE_SYSTEM, code: PRESCRIPTION_ORDER_TYPE.code }] },
  basedOn: [{ reference: "ServiceRequest/sr1" }],
  performedDateTime: `${day}T08:40:00+09:00`,
  extension: [{ url: SLOT_EXTENSION_URL, valueDateTime: `${day}T08:30:00+09:00` }],
});

const dispensed: fhir4.Task = {
  resourceType: "Task",
  id: "t1",
  status: "in-progress",
  intent: "order",
  code: { coding: [{ system: TASK_CODE_SYSTEM, code: RX_TASK_CODE.code }] },
  focus: { reference: "ServiceRequest/sr1" },
};

const intake = (day: string): fhir4.Observation => ({
  resourceType: "Observation",
  status: "final",
  code: {},
  basedOn: [{ reference: "ServiceRequest/sr1" }],
  effectiveDateTime: `${day}T08:00:00+09:00`,
});

const task = { orderIds: ["sr1"], done: false };

function states(sr: fhir4.ServiceRequest, records: Partial<PathwayOrderRecords>, date = DAY) {
  const all = { tasks: [], performs: [], medicationRequests: [], mealIntakes: [], ...records };
  const orders = new Map([["sr1", sr]]);
  const progress = withPathwayOrderRecords(orderProgressByOrderId([sr], all.tasks, all.performs), [sr], all);
  return {
    orders,
    progress,
    performed: pathwayTaskPerformedOn(task, date, orders, new Map(), progress),
    undone: pathwayTaskUndoneOn(task, date, orders, new Map(), progress),
    locked: isOrderDrivenTask(task, date, orders, progress),
  };
}

describe("withPathwayOrderRecords: 処方", () => {
  const rx = order(PRESCRIPTION_ORDER_TYPE);
  const scheduled = [line(THREE_MEALS)];

  it("定時の内服は、その日の与薬の記録があれば実施", () => {
    expect(states(rx, { medicationRequests: scheduled })).toMatchObject({ performed: false, undone: true, locked: false });
    const records = { medicationRequests: scheduled, performs: [given(DAY)] };
    expect(states(rx, records)).toMatchObject({ performed: true, undone: false, locked: true });
    expect(states(rx, records, NEXT)).toMatchObject({ performed: false, undone: true, locked: false });
  });

  it("調剤済みだけでは、定時の内服は実施にならない", () => {
    const { progress, undone } = states(rx, { medicationRequests: scheduled, tasks: [dispensed] });
    expect(undone).toBe(true);
    expect(progress.get("sr1")?.label).toBe("調剤済");
  });

  it("与薬せずは、実施ではないが未実施にも数えず、取り消しは止める", () => {
    const { performed, undone, progress } = states(rx, { medicationRequests: scheduled, performs: [given(DAY, "not-done")] });
    expect([performed, undone]).toEqual([false, false]);
    expect(orderHasPerformed(progress.get("sr1")!)).toBe(true);
  });

  it("頓用だけの処方は、記録が無くても未実施に数えない", () => {
    expect(states(rx, { medicationRequests: [line(AS_NEEDED)] })).toMatchObject({ performed: false, undone: false });
    expect(states(rx, { medicationRequests: [line(AS_NEEDED), line(THREE_MEALS)] })).toMatchObject({ undone: true });
  });

  it("退院・外来・外用だけの処方は、調剤済みで実施", () => {
    const cases: [fhir4.ServiceRequest, string][] = [
      [order(PRESCRIPTION_ORDER_TYPE, "inpatient", "discharge"), THREE_MEALS],
      [order(PRESCRIPTION_ORDER_TYPE, "outpatient"), THREE_MEALS],
      [rx, EXTERNAL],
    ];
    for (const [sr, usage] of cases) {
      const medicationRequests = [line(usage)];
      expect(states(sr, { medicationRequests })).toMatchObject({ performed: false, undone: true });
      const done = states(sr, { medicationRequests, tasks: [dispensed] });
      expect(done).toMatchObject({ performed: true, undone: false, locked: true });
      // 調剤済みは日程の変更を止めない(日付を直すオーダーに挙げる)。
      expect(orderHasPerformed(done.progress.get("sr1")!)).toBe(false);
    }
  });
});

describe("withPathwayOrderRecords: 食事", () => {
  const meal = order(MEAL_ORDER_TYPE);

  it("摂取量の記録がある日だけ実施にし、無い日も未実施に数えない", () => {
    const records = { mealIntakes: [intake(DAY)] };
    expect(states(meal, records)).toMatchObject({ performed: true, undone: false, locked: true });
    expect(states(meal, records, NEXT)).toMatchObject({ performed: false, undone: false, locked: false });
  });

  it("日程の変更は、起点より前の摂取量では止めず、後ろの摂取量で止める", () => {
    const event = (id: string, elapsedDays: number, date: string, orderIds: string[]) => ({
      id,
      elapsedDays,
      pathStep: 1,
      pathStepName: "",
      date,
      units: [{ id: `u-${id}`, assessments: [{ tasks: [{ name: "常食", done: false, orderIds }] }] }],
    });
    const application = {
      status: "active",
      events: [event("e1", 1, DAY, ["sr1"]), event("e2", 2, NEXT, ["sr1"])],
    } as unknown as PathwayApplicationRecord;
    const blockersWith = (day: string) => {
      const { orders, progress } = states(meal, { mealIntakes: [intake(day)] });
      const empty = { carePlans: new Map(), procedures: new Map(), goals: new Map(), evaluation: null, performDates: new Map() };
      return planPathwayShift({ application, orders, orderProgress: progress, ...empty }, "e2", "2026-12-30").blockers;
    };
    expect(blockersWith(DAY)).toEqual([]);
    expect(blockersWith(NEXT)).toEqual(["起点より後ろに食事摂取量の記録があります(常食)"]);
  });
});
