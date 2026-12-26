import { describe, expect, it } from "vitest";
import {
  buildInjectionBundle,
  buildInjectionSeriesUpdateBundle,
  injectionDates,
  injectionDayOf,
  injectionExtensionDates,
  NO_INJECTION_DATE_MESSAGE,
  parseInjectionForm,
} from "./injectionHelpers";
import { injectionValues, medicine, NO_REQUESTER, rpValues, savedInjection } from "./injectionTestSupport";

describe("injectionDates", () => {
  const dates = (schedule: Parameters<typeof injectionDates>[0]["schedule"]) =>
    injectionDates({ startDate: "2026-12-28", endDate: "2027-01-03", schedule });

  it("毎日・N 日ごと・曜日指定を期間の中の日に展開する", () => {
    expect(dates({ kind: "daily" })).toHaveLength(7);
    expect(dates({ kind: "interval", intervalDays: 3 })).toEqual(["2026-12-28", "2026-12-31", "2027-01-03"]);
    expect(dates({ kind: "weekly", days: ["wed", "sat"] })).toEqual(["2026-12-30", "2027-01-02"]);
  });
});

describe("期間に該当する曜日が無いとき", () => {
  // 2026-12-28 は月曜。
  const values = {
    ...injectionValues("2026-12-28", [rpValues([medicine("1", "セファゾリン", "瓶")], ["10:00"])], "2026-12-30"),
    schedule: { kind: "weekly" as const, days: ["fri"] },
  };

  it("開始日に 1 件立てず、登録も作らない", () => {
    expect(injectionDates(values)).toEqual([]);
    expect(() => buildInjectionBundle(values, "p1", NO_REQUESTER)).toThrow(NO_INJECTION_DATE_MESSAGE);
  });
});

describe("injectionExtensionDates", () => {
  const start = "2026-12-21";

  it("最終日の翌日から終了日までを足す", () => {
    expect(injectionExtensionDates({ start, schedule: { kind: "daily" } }, "2026-12-23", "2026-12-25")).toEqual([
      "2026-12-24",
      "2026-12-25",
    ]);
    expect(injectionExtensionDates({ start, schedule: { kind: "daily" } }, "2026-12-23", "2026-12-23")).toEqual([]);
  });

  it("N 日ごとの間隔は、束ねの開始日から数える", () => {
    const schedule = { kind: "interval", intervalDays: 3 } as const;
    expect(injectionExtensionDates({ start, schedule }, "2026-12-25", "2026-12-31")).toEqual([
      "2026-12-27",
      "2026-12-30",
    ]);
  });
});

describe("「この日以降すべて」の更新", () => {
  const days = savedInjection(
    injectionValues("2026-12-21", [rpValues([medicine("1", "セファゾリン", "瓶")], ["10:00"])], "2026-12-23"),
  );
  const values = parseInjectionForm(days[0].order, days[0].mrs);
  const targets = days.map(({ order, mrs }) => ({ serviceRequest: order, medicationRequests: mrs }));

  it("どの日のヘッダにも、読んだ時点の版を付ける", () => {
    const entries = buildInjectionSeriesUpdateBundle(values, "p1", targets, NO_REQUESTER).entry ?? [];
    const headers = entries.filter((entry) => entry.request?.url.startsWith("ServiceRequest/"));
    expect(headers.map((entry) => [entry.request?.method, entry.request?.ifMatch])).toEqual(
      days.map(() => ["PUT", 'W/"3"']),
    );
  });

  it("注射日と、中止した日の中止を保つ", () => {
    const revoked = { ...targets[2].serviceRequest, status: "revoked" as const };
    const entries =
      buildInjectionSeriesUpdateBundle(
        values,
        "p1",
        [targets[0], targets[1], { ...targets[2], serviceRequest: revoked }],
        NO_REQUESTER,
      ).entry ?? [];
    const headers = entries
      .map((entry) => entry.resource)
      .filter((r): r is fhir4.ServiceRequest => r?.resourceType === "ServiceRequest");
    expect(headers.map((sr) => [injectionDayOf(sr), sr.status])).toEqual([
      ["2026-12-21", "active"],
      ["2026-12-22", "active"],
      ["2026-12-23", "revoked"],
    ]);
  });
});
