import { describe, expect, it } from "vitest";
import { injectionChangeNoticeEntries, injectionChangeNoticeRowOf } from "./injectionChangeNoticeHelpers";
import { buildInjectionSeriesDeleteBundle, buildInjectionUpdateBundle } from "./injectionHelpers";
import { injectionValues, medicine, NO_REQUESTER, rpValues, savedInjection } from "./injectionTestSupport";
import { buildInjectionTaskUpdate, type InjectionTaskStatus } from "./injectionTaskHelpers";
import { rxOrderCancelEntries } from "./rxTaskHelpers";

const TEAM = { reference: "CareTeam/ph", display: "薬剤部" };
const DAY = "2026-12-26";
const values = (dose: string, startDate = DAY) => {
  const rp = rpValues([medicine("A", "セファゾリン", "瓶")], ["08:00"]);
  return injectionValues(startDate, [{ ...rp, medicines: [{ ...rp.medicines[0], dose }] }]);
};
const [{ order, mrs }] = savedInjection(values("1"));
const progress = (status: InjectionTaskStatus): fhir4.Task => ({
  ...buildInjectionTaskUpdate(undefined, order, status),
  id: "progress",
});
const bundleOf = (entry: fhir4.BundleEntry[]): fhir4.Bundle => ({ resourceType: "Bundle", type: "transaction", entry });
const edit = (dose: string, startDate = DAY) =>
  buildInjectionUpdateBundle(values(dose, startDate), "p1", order, mrs.map((mr) => mr.id ?? ""), NO_REQUESTER);
const cancel = bundleOf(rxOrderCancelEntries(order, mrs, true));

const notices = (bundle: fhir4.Bundle, tasks: fhir4.Task[], team: fhir4.Reference | undefined = TEAM) =>
  injectionChangeNoticeEntries(bundle, { orders: [order], medicationRequests: mrs, tasks }, team, undefined);
const rowOf = (entry: fhir4.BundleEntry) => injectionChangeNoticeRowOf(entry.resource as fhir4.Task, undefined);

describe("薬剤部への注射の変更連絡", () => {
  it("受け付ける前と施用した後は連絡しない", () => {
    expect(notices(cancel, [])).toEqual([]);
    for (const status of ["requested", "completed", "cancelled"] as const) {
      expect(notices(cancel, [progress(status)])).toEqual([]);
    }
  });

  it("受付済の変更は、変わったところを知らせる", () => {
    const [entry] = notices(edit("2"), [progress("accepted")]);
    expect(entry.resource).toMatchObject({ status: "requested", priority: "routine", owner: TEAM });
    expect(rowOf(entry)).toMatchObject({
      orderId: order.id,
      reason: "受付済の変更",
      content: "量: セファゾリン 1瓶 → 2瓶",
      day: DAY,
    });
    expect(rowOf(notices(edit("1", "2026-12-28"), [progress("accepted")])[0]).content).toBe(
      "注射日: 2026-12-26 → 2026-12-28",
    );
  });

  it("払出済の中止・削除は、返す薬を知らせる", () => {
    const [cancelled] = notices(cancel, [progress("in-progress")]);
    expect((cancelled.resource as fhir4.Task).priority).toBe("urgent");
    expect(rowOf(cancelled)).toMatchObject({ reason: "払出済の中止", content: "セファゾリン 1瓶" });
    const [deleted] = notices(buildInjectionSeriesDeleteBundle([order.id ?? ""]), [progress("in-progress")]);
    expect((deleted.resource as fhir4.Task).focus?.reference).toBe("Patient/p1");
    expect(rowOf(deleted)).toMatchObject({ orderId: "", reason: "払出済の削除", content: "セファゾリン 1瓶" });
  });

  it("未対応の連絡は出し直して 1 件に保ち、前の変更も残す", () => {
    const open = { ...(notices(edit("2"), [progress("accepted")])[0].resource as fhir4.Task), id: "n1" };
    const [again] = notices(edit("3"), [progress("accepted"), open]);
    expect(again.request).toEqual({ method: "PUT", url: "Task/n1" });
    expect(rowOf(again).content).toBe("量: セファゾリン 1瓶 → 2瓶、量: セファゾリン 1瓶 → 3瓶");
  });

  it("中止取消では、見られていない中止の連絡を取り下げる", () => {
    const open = { ...(notices(cancel, [progress("accepted")])[0].resource as fhir4.Task), id: "n1" };
    const revoked: fhir4.ServiceRequest = { ...order, status: "revoked" };
    const restore = bundleOf(rxOrderCancelEntries(revoked, [], false));
    const entries = injectionChangeNoticeEntries(
      restore,
      { orders: [revoked], medicationRequests: mrs, tasks: [progress("cancelled"), open] },
      TEAM,
      undefined,
    );
    expect(entries.map((entry) => (entry.resource as fhir4.Task).status)).toEqual(["cancelled"]);
  });

  it("薬剤部のチームが無ければ作らない", () => {
    expect(injectionChangeNoticeEntries(cancel, { orders: [order], medicationRequests: mrs, tasks: [progress("accepted")] }, undefined, undefined)).toEqual([]);
  });
});
