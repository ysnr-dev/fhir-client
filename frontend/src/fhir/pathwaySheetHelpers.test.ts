import { describe, expect, it } from "vitest";
import { buildLabTaskUpdate } from "./labTaskHelpers";
import { LAB_ORDER_TYPE } from "./labOrderHelpers";
import { ORDER_TYPE_SYSTEM } from "./orderHeader";
import { orderProgressByOrderId } from "./orderProgressHelpers";
import { pathwayTaskUndoneOn } from "./pathwaySheetHelpers";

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
