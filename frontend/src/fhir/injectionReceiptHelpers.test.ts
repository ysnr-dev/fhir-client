import { describe, expect, it } from "vitest";
import {
  injectionReceiptEntry,
  injectionReceiptPendingCounts,
  injectionReceiptRows,
  injectionReceiptState,
} from "./injectionReceiptHelpers";
import { buildInjectionTaskUpdate } from "./injectionTaskHelpers";
import { injectionValues, medicine, rpValues, savedInjection } from "./injectionTestSupport";

const NURSE = { practitionerId: "n1", display: "看護 花子" };
const saved = savedInjection(
  injectionValues("2026-12-26", [rpValues([medicine("A", "生食", "袋")], ["08:00"])], "2026-12-28"),
);
const orders = saved.map(({ order }) => order);
const medicationRequests = saved.flatMap(({ mrs }) => mrs);
const accept = (order: fhir4.ServiceRequest, existing?: fhir4.Task) =>
  ({ ...injectionReceiptEntry(order, existing, NURSE).resource, id: `r-${order.id}` }) as fhir4.Task;
const next = (order: fhir4.ServiceRequest, change: Partial<fhir4.ServiceRequest> = {}): fhir4.ServiceRequest => ({
  ...order,
  ...change,
  meta: { versionId: "4" },
});

describe("注射の指示受け", () => {
  const [order] = orders;

  it("オーダーの版が進むと未受けに戻り、受け直すと済みになる", () => {
    expect(injectionReceiptState(order, undefined, undefined)).toBe("pending");
    const receipt = accept(order);
    expect(injectionReceiptState(order, receipt, undefined)).toBe("accepted");
    expect(injectionReceiptState(next(order), receipt, undefined)).toBe("changed");
    const again = injectionReceiptEntry(next(order), receipt, NURSE);
    expect(again.request).toEqual({ method: "PUT", url: `Task/${receipt.id}` });
    expect(injectionReceiptState(next(order), again.resource as fhir4.Task, undefined)).toBe("accepted");
  });

  it("中止は、受けた後のものだけ受け直す", () => {
    const revoked = next(order, { status: "revoked" });
    expect(injectionReceiptState(revoked, undefined, undefined)).toBeNull();
    expect(injectionReceiptState(revoked, accept(order), undefined)).toBe("cancelled");
  });

  it("実施済の注射は受けなくてよい", () => {
    const done = { ...buildInjectionTaskUpdate(undefined, order, "completed"), id: "t" };
    expect(injectionReceiptState(order, undefined, done)).toBeNull();
  });

  it("連日の同じ内容は 1 行にまとめ、変わった日だけ分ける", () => {
    const [row, ...rest] = injectionReceiptRows({ orders, medicationRequests, tasks: [] });
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ state: "pending", days: "12/26〜12/28(3日分)" });
    expect(row.orders).toHaveLength(3);

    const rows = injectionReceiptRows({
      orders: [orders[0], next(orders[1]), orders[2]],
      medicationRequests,
      tasks: orders.map((o) => accept(o)),
    });
    expect(rows.map((r) => [r.state, r.days, r.ownerName])).toEqual([
      ["accepted", "12/26〜12/28(2日分)", "看護 花子"],
      ["changed", "12/27", ""],
    ]);
    expect([...injectionReceiptPendingCounts(rows)]).toEqual([["p1", 1]]);
  });
});
