import { describe, expect, it } from "vitest";
import type { AdverseEventRecord } from "./adverseEventHelpers";
import { buildRegimenDecisionTask } from "./regimenDecisionHelpers";
import { compareRegimenListRows, matchesRegimenListFilter, regimenListRow } from "./regimenListHelpers";
import type { RegimenApplication, RegimenDayOrder } from "./regimenOrderHelpers";

const TODAY = "2026-12-31";

const app = (patch: Partial<RegimenApplication> = {}) =>
  ({
    id: "a1",
    name: "mFOLFOX6",
    startDate: "2026-12-10",
    cycleDays: 14,
    treatmentDays: 3,
    plannedCycles: 4,
    status: "active",
    ...patch,
  }) as RegimenApplication;

function order(
  cycle: number,
  date: string,
  status: RegimenDayOrder["status"] = "completed",
  patch: Partial<RegimenDayOrder> = {},
): RegimenDayOrder {
  return {
    kind: "injection",
    status,
    date,
    medicationRequests: [],
    ref: { regimenSrId: "a1", cycle, day: 1, reduction: "", withheld: [] },
    serviceRequest: {
      resourceType: "ServiceRequest",
      id: `sr-${cycle}`,
      status: "active",
      intent: "order",
      subject: {},
      occurrenceDateTime: date,
    },
    ...patch,
  } as unknown as RegimenDayOrder;
}

const event = (grade: number, resolved = "") =>
  ({ id: `e${grade}`, term: "好中球数減少", grade, resolved, onset: "2026-12-20" }) as AdverseEventRecord;

const issues = (orders: RegimenDayOrder[], patch: Partial<RegimenApplication> = {}) =>
  regimenListRow(app(patch), orders, [], TODAY).issues;

describe("次クールの登録と完了", () => {
  it("次クールの予定日が 7 日後までで未登録なら出す", () => {
    expect(issues([order(1, "2026-12-24")])).toEqual(["next-cycle"]);
    expect(issues([order(1, "2026-12-25")])).toEqual([]);
    expect(issues([order(1, "2026-12-10")])).toEqual(["next-cycle"]);
  });

  it("日オーダーの無い適用は第 1 クールが未登録", () => {
    const row = regimenListRow(app(), [], [], TODAY);
    expect(row.issues).toEqual(["next-cycle"]);
    expect(row.nextCycle).toEqual({ cycle: 1, startDate: "2026-12-10" });
  });

  it("予定クールまで登録し、最後のクールの期間を終えたら完了待ち", () => {
    expect(issues([order(4, "2026-12-17")])).toEqual(["finished"]);
    expect(issues([order(4, "2026-12-18")])).toEqual([]);
    expect(regimenListRow(app(), [order(4, "2026-12-17")], [], TODAY).nextCycle).toBeNull();
  });

  it("1 クールの日数を持たない適用は、先の投与が残っていれば出さない", () => {
    expect(issues([order(1, "2027-01-05", "requested")], { cycleDays: 0 })).toEqual([]);
    expect(issues([order(1, "2026-12-28")], { cycleDays: 0 })).toEqual(["next-cycle"]);
  });
});

describe("投与日", () => {
  it("今日の投与が実施可になっていなければ出す。明日の投与では出さない", () => {
    expect(issues([order(2, TODAY, "requested")])).toEqual(["decision"]);
    expect(issues([order(2, "2027-01-01", "requested")])).toEqual([]);
    expect(issues([order(2, TODAY, "completed")])).toEqual([]);
  });

  it("実施可にした後で日付が動いたら要再確認として出す", () => {
    const today = order(2, TODAY, "requested");
    const actor = { practitionerId: "d1", display: "医師" };
    const decide = (sr: fhir4.ServiceRequest) => buildRegimenDecisionTask(sr, undefined, actor, { comment: "", checks: [] });
    expect(issues([{ ...today, decision: decide(today.serviceRequest) }])).toEqual([]);
    const moved = decide({ ...today.serviceRequest, occurrenceDateTime: "2026-12-30" });
    expect(issues([{ ...today, decision: moved }])).toEqual(["decision"]);
  });

  it("過ぎた投与日に実施・中止の記録が無ければ未実施。内服は処方箋の発行で見る", () => {
    const row = regimenListRow(app(), [order(1, "2026-12-25", "accepted")], [], TODAY);
    expect(row.issues).toEqual(["unperformed"]);
    expect(row.unperformedDates).toEqual(["2026-12-25"]);
    expect(issues([order(1, "2026-12-25", "cancelled")])).toEqual([]);
    expect(issues([order(1, "2026-12-25", "accepted", { kind: "prescription" })])).toEqual([]);
    expect(issues([order(1, "2026-12-25", "requested", { kind: "prescription" })])).toEqual(["unperformed"]);
  });

  it("次の投与日と今日の位置", () => {
    const orders = [order(1, "2026-12-21"), order(2, "2027-01-04", "requested")];
    const row = regimenListRow(app(), orders, [], TODAY);
    expect(row.nextDose).toMatchObject({ date: "2027-01-04", label: "C2 Day1" });
    expect(row.position).toBe("C1 休薬期間");
    expect(regimenListRow(app(), [order(1, "2027-01-04", "requested")], [], TODAY).position).toBe("開始前");
    expect(regimenListRow(app(), [order(1, "2026-12-30")], [], TODAY).position).toBe("C1 Day2");
  });
});

describe("休止・有害事象・並び", () => {
  it("休止中は休止だけを出す", () => {
    expect(issues([order(1, "2026-12-10", "requested")], { status: "on-hold" })).toEqual(["held"]);
  });

  it("有害事象は継続中だけを Grade の高い順に出す", () => {
    const row = regimenListRow(app(), [order(1, "2026-12-25")], [event(1), event(3), event(4, "2026-12-30")], TODAY);
    expect(row.adverseEvents.map((r) => r.grade)).toEqual([3, 1]);
    expect(matchesRegimenListFilter(row, "severe")).toBe(true);
    expect(matchesRegimenListFilter(row, "next-cycle")).toBe(false);
  });

  it("今日の投与の未確認、ほかの手を打つもの、残りの順。中は次の投与日の早い順", () => {
    const row = (id: string, orders: RegimenDayOrder[], patch: Partial<RegimenApplication> = {}) =>
      regimenListRow(app({ id, ...patch }), orders, [], TODAY);
    const rows = [
      row("held", [order(1, "2026-12-10")], { status: "on-hold" }),
      row("later", [order(2, "2027-01-08", "requested")]),
      row("soon", [order(2, "2027-01-04", "requested")]),
      row("overdue", [order(1, "2026-12-10")]),
      row("today", [order(2, TODAY, "requested")]),
    ];
    expect(rows.sort(compareRegimenListRows).map((r) => r.application.id)).toEqual([
      "today",
      "overdue",
      "held",
      "soon",
      "later",
    ]);
  });
});
