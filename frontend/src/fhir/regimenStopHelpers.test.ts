import { describe, expect, it } from "vitest";
import type { RegimenDayOrder } from "./regimenOrderHelpers";
import { planRegimenOrderStops, selectedRegimenStops } from "./regimenStopHelpers";

const TODAY = "2026-12-29";

function order(
  id: string,
  kind: RegimenDayOrder["kind"],
  date: string,
  status: RegimenDayOrder["status"] = "requested",
): RegimenDayOrder {
  return {
    kind,
    date,
    status,
    serviceRequest: { resourceType: "ServiceRequest", id, status: "active", intent: "order", subject: {} },
    medicationRequests: [],
    ref: { cycle: 1, day: 1 } as RegimenDayOrder["ref"],
  };
}

const rows = (orders: RegimenDayOrder[]) =>
  planRegimenOrderStops(orders, TODAY).map((s) => [s.order.serviceRequest.id, s.checked, s.blocked, s.progressLabel]);

describe("planRegimenOrderStops", () => {
  it("今日より後は止める側、当日までの未実施の注射は選ばせる", () => {
    expect(
      rows([
        order("future", "injection", "2027-01-05"),
        order("past", "injection", "2026-12-20", "in-progress"),
        order("today", "injection", TODAY, "accepted"),
      ]),
    ).toEqual([
      ["past", false, false, "払出済"],
      ["today", false, false, "受付済"],
      ["future", true, false, "依頼済"],
    ]);
  });

  it("実施済・中止と、今日より前に始まった内服は出さない", () => {
    expect(
      rows([
        order("done", "injection", "2026-12-20", "completed"),
        order("off", "injection", "2027-01-05", "cancelled"),
        order("rx", "prescription", "2026-12-20", "in-progress"),
        order("rx-new", "prescription", "2026-12-28"),
      ]),
    ).toEqual([]);
  });

  it("調剤済・照会中の内服はここからは止められない", () => {
    expect(
      rows([
        order("a", "prescription", "2027-01-05", "in-progress"),
        order("b", "prescription", "2027-01-06", "on-hold"),
        order("c", "prescription", "2027-01-07", "accepted"),
      ]),
    ).toEqual([
      ["a", false, true, "調剤済"],
      ["b", false, true, "照会中"],
      ["c", true, false, "受付済"],
    ]);
  });
});

describe("selectedRegimenStops", () => {
  it("触ったチェックを優先し、止められないものは選べない", () => {
    const stops = planRegimenOrderStops(
      [
        order("today", "injection", TODAY),
        order("future", "injection", "2027-01-05"),
        order("dispensed", "prescription", "2027-01-05", "in-progress"),
      ],
      TODAY,
    );
    const ids = (checks: Map<string, boolean>) => selectedRegimenStops(stops, checks).map((o) => o.serviceRequest.id);
    expect(ids(new Map())).toEqual(["future"]);
    expect(ids(new Map([["today", true], ["future", false], ["dispensed", true]]))).toEqual(["today"]);
  });
});
