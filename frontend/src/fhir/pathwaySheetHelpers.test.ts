import { describe, expect, it } from "vitest";
import { buildLabTaskUpdate } from "./labTaskHelpers";
import { LAB_ORDER_TYPE } from "./labOrderHelpers";
import { ORDER_TYPE_SYSTEM } from "./orderHeader";
import { orderProgressByOrderId } from "./orderProgressHelpers";
import { pathwayTaskUndoneOn, progressUntil, sheetProgress, type PathwaySheet } from "./pathwaySheetHelpers";

const DAY = "2026-12-28";

const order = (id: string, status: fhir4.ServiceRequest["status"] = "active"): fhir4.ServiceRequest => ({
  resourceType: "ServiceRequest",
  id,
  status,
  intent: "order",
  subject: { reference: "Patient/p1" },
  category: [{ coding: [{ system: ORDER_TYPE_SYSTEM, code: LAB_ORDER_TYPE.code }] }],
});

function undone(orders: fhir4.ServiceRequest[], tasks: fhir4.Task[] = [], done = false): boolean {
  const byId = new Map(orders.map((o) => [o.id as string, o]));
  return pathwayTaskUndoneOn({ orderIds: [...byId.keys()], done }, DAY, byId, new Map(), orderProgressByOrderId(orders, tasks));
}

describe("pathwayTaskUndoneOn", () => {
  it("実施していないオーダーと、オーダーを持たないタスクは数える", () => {
    expect(undone([order("a")])).toBe(true);
    expect(undone([])).toBe(true);
    expect(undone([], [], true)).toBe(false);
  });

  it("中止したオーダーは、ヘッダの取り下げでも進捗の Task の中止でも数えない", () => {
    expect(undone([order("a", "revoked")])).toBe(false);
    expect(undone([order("a", "entered-in-error")])).toBe(false);
    const active = order("a");
    expect(undone([active], [{ ...buildLabTaskUpdate(undefined, active, "cancelled"), id: "t1" }])).toBe(false);
  });

  it("中止していないオーダーが残っていれば数える", () => {
    expect(undone([order("a", "revoked"), order("b")])).toBe(true);
  });
});

describe("sheetProgress", () => {
  const days = ["2026-12-26", "2026-12-27", DAY, "2026-12-29"].map((date, i) => ({ eventId: `e${i}`, date }));
  const cells = (cell: object) => new Map(days.map((day) => [day.eventId, cell]));
  const sheet = {
    days,
    rows: [
      { key: "u", kind: "unit", cells: cells({ achievement: "" }) },
      { key: "t", kind: "task", cells: cells({ orderIds: [], done: false }) },
    ],
  } as unknown as PathwaySheet;
  const countsOf = (periodEnd: string) => {
    const { pending, undone } = sheetProgress(sheet, progressUntil({ periodEnd }, DAY), undefined, new Map(), undefined).counts;
    return [pending, undone];
  };

  it("進行中のパスは今日までを数える", () => {
    expect(countsOf("")).toEqual([3, 3]);
  });

  it("終わったパスは終了日までを数え、先の終了日でも今日は超えない", () => {
    expect(countsOf("2026-12-27")).toEqual([2, 2]);
    expect(countsOf("2026-12-29")).toEqual([3, 3]);
  });
});
