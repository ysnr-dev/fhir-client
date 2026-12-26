import { describe, expect, it } from "vitest";
import { dischargeInjectionLines, injectionsAfterDischarge, injectionStopEntries } from "./injectionDischargeHelpers";
import { injectionDayOf } from "./injectionHelpers";
import { buildInjectionPerformBundle, emptyInjectionPerformForm } from "./injectionPerformHelpers";
import { injectionValues, medicine, rpValues, savedInjection } from "./injectionTestSupport";
import { REGIMEN_ORDER_EXT_URL } from "./regimenOrderHelpers";

const cefazolin = medicine("1", "セファゾリン", "瓶");
const DAY = "2026-12-21";

/** 21〜23 日の 1 日 2 回(8 時・20 時)の注射。 */
function series(times = ["08:00", "20:00"]) {
  const days = savedInjection(injectionValues(DAY, [rpValues([cefazolin], times)], "2026-12-23"));
  return {
    orders: days.map(({ order }) => order),
    medicationRequests: days.flatMap(({ mrs }) => mrs),
    tasks: [] as fhir4.Task[],
    procedures: [] as fhir4.Procedure[],
    days,
  };
}

const daysAfter = (data: ReturnType<typeof series>, at: string) =>
  injectionsAfterDischarge(data, at).injections.map(({ serviceRequest }) => injectionDayOf(serviceRequest));

describe("退院で止める注射", () => {
  it("退院日より後の日を止め、退院日は残りの時刻だけの日を止める", () => {
    const data = series();
    expect(daysAfter(data, `${DAY}T10:00`)).toEqual(["2026-12-22", "2026-12-23"]);
    expect(daysAfter(data, `${DAY}T07:30`)).toEqual([DAY, "2026-12-22", "2026-12-23"]);
    expect(daysAfter(series([]), `${DAY}T07:30`)).toEqual(["2026-12-22", "2026-12-23"]);
  });

  it("外来・中止・実施済・実施記録のある日は止めない", () => {
    const data = series();
    const [, second, third] = data.days;
    const taskOf = (order: fhir4.ServiceRequest) =>
      injectionStopEntries([{ serviceRequest: order, medicationRequests: [] }])[0].resource as fhir4.Task;
    expect(daysAfter({ ...data, tasks: [{ ...taskOf(second.order), id: "t", status: "completed" }] }, `${DAY}T10:00`)).toEqual([
      "2026-12-23",
    ]);
    const revoked = data.orders.map((sr) => (sr === third.order ? { ...sr, status: "revoked" as const } : sr));
    expect(daysAfter({ ...data, orders: revoked }, `${DAY}T10:00`)).toEqual(["2026-12-22"]);

    const form = emptyInjectionPerformForm(second.order, second.mrs, [], { startedAt: "2026-12-22T08:00" });
    const hub = buildInjectionPerformBundle(form, second.order, second.mrs, undefined, []).entry?.[0]
      .resource as fhir4.Procedure;
    expect(daysAfter({ ...data, procedures: [hub] }, `${DAY}T10:00`)).toEqual(["2026-12-23"]);

    const outpatient = savedInjection({ ...injectionValues("2026-12-24", [rpValues([cefazolin], [])]), setting: "outpatient" });
    expect(daysAfter({ ...data, orders: outpatient.map(({ order }) => order) }, `${DAY}T10:00`)).toEqual([]);
  });

  it("化学療法の投与日は分ける", () => {
    const data = series();
    const regimen: fhir4.Extension = {
      url: REGIMEN_ORDER_EXT_URL,
      extension: [
        { url: "regimen", valueReference: { reference: "ServiceRequest/r" } },
        { url: "cycle", valueInteger: 1 },
        { url: "day", valueInteger: 8 },
        { url: "name", valueString: "mFOLFOX6" },
      ],
    };
    const orders = data.orders.map((sr) => ({ ...sr, extension: [...(sr.extension ?? []), regimen] }));
    const result = injectionsAfterDischarge({ ...data, orders }, `${DAY}T10:00`);
    expect([result.injections.length, result.regimenDays.length]).toEqual([0, 2]);
  });

  it("進捗・オーダー・薬剤をそろえて中止にし、同じ束ねの日を 1 行にまとめる", () => {
    const { injections } = injectionsAfterDischarge(series(), `${DAY}T10:00`);
    const statuses = injectionStopEntries(injections).map((entry) => {
      const resource = entry.resource as fhir4.Task | fhir4.ServiceRequest | fhir4.MedicationRequest;
      return `${entry.request?.method} ${resource.resourceType} ${resource.status}`;
    });
    expect(statuses.slice(0, 3)).toEqual([
      "POST Task cancelled",
      "PUT ServiceRequest revoked",
      "PUT MedicationRequest cancelled",
    ]);
    expect(statuses).toHaveLength(6);
    expect(dischargeInjectionLines(injections)).toEqual(["12/22〜12/23(2日分) セファゾリン"]);
  });

  it("薬剤の並びが日によって違っても、同じ内容なら 1 行にまとめる", () => {
    const saline = medicine("2", "生理食塩液", "袋");
    const targets = savedInjection(injectionValues(DAY, [rpValues([cefazolin, saline], [])], "2026-12-22")).map(
      ({ order, mrs }, i) => ({ serviceRequest: order, medicationRequests: i === 0 ? mrs : [...mrs].reverse() }),
    );
    expect(dischargeInjectionLines(targets)).toEqual(["12/21〜12/22(2日分) セファゾリン、生理食塩液"]);
  });
});
