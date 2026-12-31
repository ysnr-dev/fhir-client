import { describe, expect, it } from "vitest";
import type { AdverseEventRecord } from "./adverseEventHelpers";
import { ORDER_TYPE_SYSTEM } from "./orderHeader";
import { REGIMEN_CODE_SYSTEM, REGIMEN_EXT_URL, type RegimenDayOrder } from "./regimenOrderHelpers";
import {
  regimenAdverseRows,
  regimenReasonRows,
  regimenStatCases,
  regimenStatRows,
  regimenStatSummary,
} from "./regimenStatsHelpers";

const TODAY = "2026-12-31";

function header(id: string, code: string, status: fhir4.ServiceRequest["status"], reason = ""): fhir4.ServiceRequest {
  return {
    resourceType: "ServiceRequest",
    id,
    status,
    intent: "plan",
    category: [{ coding: [{ system: ORDER_TYPE_SYSTEM, code: "chemo-regimen" }] }],
    code: { coding: [{ system: REGIMEN_CODE_SYSTEM, code, display: `R${code}` }] },
    subject: { reference: `Patient/p-${id}` },
    occurrenceDateTime: "2026-10-01",
    extension: [
      {
        url: REGIMEN_EXT_URL,
        extension: [
          { url: "cycleDays", valueInteger: 14 },
          ...(reason ? [{ url: "discontinuationReason", valueCode: reason }] : []),
        ],
      },
    ],
  };
}

const order = (
  regimenSrId: string,
  cycle: number,
  day: number,
  date: string,
  patch: Partial<RegimenDayOrder> = {},
  reduction = "",
) =>
  ({
    kind: "injection",
    status: "completed",
    date,
    ref: { regimenSrId, cycle, day, reduction },
    ...patch,
  }) as unknown as RegimenDayOrder;

const event = (treatmentSrId: string, term: string, grade: number) =>
  ({ treatmentSrId, term, grade }) as AdverseEventRecord;

const cases = regimenStatCases(
  [header("a", "1", "completed"), header("b", "1", "revoked", "adverse-event"), header("c", "2", "active")],
  [
    order("a", 1, 1, "2026-10-01"),
    order("a", 1, 8, "2026-10-08"),
    // 3 日遅れて減量。
    order("a", 2, 1, "2026-10-18", {}, "好中球減少"),
    // 第 3 クールは中止、第 4 クールは前のクールが無いので間隔を比べない。
    order("a", 3, 1, "2026-11-01", { status: "cancelled" }),
    order("a", 4, 1, "2026-11-20"),
    // 予定日より 1 日早い。
    order("b", 1, 1, "2026-10-01"),
    order("b", 2, 1, "2026-10-14"),
    // 内服は処方箋を発行して投与日が来たものだけ数える。
    order("c", 1, 1, "2026-12-20", { kind: "prescription", status: "accepted" }),
    order("c", 2, 1, "2027-01-03", { kind: "prescription", status: "accepted" }),
    order("c", 3, 1, "2026-12-30", { status: "requested" }),
  ],
  [event("a", "悪心", 1), event("a", "悪心", 3), event("b", "悪心", 2), event("b", "下痢", 1), event("x", "悪心", 5)],
  TODAY,
);

describe("化学療法の集計", () => {
  it("投与したクールと、減量・間隔のずれ", () => {
    expect(cases.map((c) => c.cycles.map((x) => x.cycle))).toEqual([[1, 2, 4], [1, 2], [1]]);
    expect(cases[0].cycles.map((x) => [x.reduced, x.delay])).toEqual([
      [false, null],
      [true, 3],
      [false, null],
    ]);
    expect(cases[0].patientId).toBe("p-a");
  });

  it("要約。平均クール数は終わった適用だけ", () => {
    expect(regimenStatSummary(cases)).toEqual({
      total: 3,
      active: 1,
      completed: 1,
      revoked: 1,
      cycles: 6,
      reducedCycles: 1,
      averageCycles: 2.5,
      delay: 1,
      delayCycles: 2,
      severe: 1,
    });
    expect(regimenStatSummary([])).toMatchObject({ total: 0, averageCycles: null, delay: null });
  });

  it("レジメンごとは件数の多い順", () => {
    expect(regimenStatRows(cases).map((r) => [r.code, r.name, r.total])).toEqual([
      ["1", "R1", 2],
      ["2", "R2", 1],
    ]);
  });

  it("中止理由", () => {
    expect(regimenReasonRows(cases).map((r) => [r.label, r.cases.length])).toEqual([["有害事象", 1]]);
  });

  it("有害事象は 1 適用につき最も重い Grade で 1 件", () => {
    expect(regimenAdverseRows(cases).map((r) => [r.term, r.cases.length, r.byGrade, r.severe.length])).toEqual([
      ["悪心", 2, [0, 1, 1, 0, 0], 1],
      ["下痢", 1, [1, 0, 0, 0, 0], 0],
    ]);
  });
});
