import { describe, expect, it } from "vitest";
import { buildInjectionCalendar } from "./injectionCalendarHelpers";
import { buildInjectionRows } from "./flowsheetInjectionHelpers";
import { buildWaterBalance, EMPTY_WATER_BALANCE } from "./flowsheetWaterBalanceHelpers";
import {
  infusedMilliliters,
  infusionEventsOf,
  infusionFinishAt,
  infusionProblem,
  infusionSteps,
  spreadInfusion,
  withInfusionEvents,
  type InfusionEvent,
  type InfusionEventKind,
} from "./injectionInfusionHelpers";
import {
  buildInfusionEventsBundle,
  buildInjectionPerformBundle,
  buildInjectionPerformCorrectionBundle,
  emptyInjectionPerformForm,
  hasInfusionCourse,
  infusionLabels,
  infusionRpOf,
  injectionPerformFormOf,
  injectionPerformsByOrderId,
  type InjectionPerformFormValues,
} from "./injectionPerformHelpers";
import { allSlotsFilled, assignInjectionSlots, isSlotFilled } from "./injectionSlotHelpers";
import { injectionValues, medicine, rpValues, savedInjection } from "./injectionTestSupport";
import { injectionWorksheetItems } from "./nursingWorksheetHelpers";

const DAY = "2026-12-21";
const at = (time: string) => `${DAY}T${time}`;

const event = (time: string, kind: InfusionEventKind, rate: number | null = null): InfusionEvent => ({
  at: at(time),
  kind,
  rate,
  note: "",
  performerId: "nurse",
  performerName: "看護 花子",
});

/** RP1・RP2 は点滴(10 時)、RP3 はワンショット(10 時)。 */
const drip = (code: string, name: string, dose: string, rate: string) => ({
  ...rpValues([medicine(code, name, "mL")], ["10:00"]),
  usageType: "drip" as const,
  routeCode: "IV",
  rate,
  medicines: [{ medicine: medicine(code, name, "mL"), dose, comment: "" }],
});
const { order, mrs } = savedInjection(
  injectionValues(DAY, [
    drip("1", "ノルアドレナリン希釈液", "50", "3"),
    drip("2", "維持液", "500", "60"),
    rpValues([medicine("3", "セファゾリン", "瓶")], ["10:00"]),
  ]),
)[0];

/** Bundle の POST・PUT を当てた後のデータ。 */
function apply(data: ReturnType<typeof emptyData>, bundle: fhir4.Bundle) {
  const next = { ...data, procedures: [...data.procedures], administrations: [...data.administrations] };
  const ids = new Map<string, string>();
  for (const [index, entry] of (bundle.entry ?? []).entries()) {
    const resource = entry.resource as fhir4.FhirResource;
    if (resource.resourceType !== "Procedure" && resource.resourceType !== "MedicationAdministration") {
      if (resource.resourceType === "Task") next.tasks = [resource];
      continue;
    }
    const id = resource.id ?? `${next.procedures.length}-${index}`;
    if (entry.fullUrl) ids.set(entry.fullUrl, `${resource.resourceType}/${id}`);
    const list = (resource.resourceType === "Procedure" ? next.procedures : next.administrations) as fhir4.FhirResource[];
    const saved = JSON.parse(JSON.stringify({ ...resource, id }), (_key, value) => ids.get(value) ?? value);
    const position = list.findIndex((r) => r.id === id);
    if (position >= 0) list[position] = saved;
    else list.push(saved);
  }
  return next;
}

const emptyData = () => ({
  orders: [order],
  medicationRequests: mrs,
  tasks: [] as fhir4.Task[],
  procedures: [] as fhir4.Procedure[],
  administrations: [] as fhir4.MedicationAdministration[],
});
type Data = ReturnType<typeof emptyData>;
const performsOf = (data: Data) =>
  injectionPerformsByOrderId(data.procedures, data.administrations).get(order.id ?? "") ?? [];

const performOfRp = (data: Data, rpNumber: number) =>
  performsOf(data).find((perform) => perform.slots?.some((slot) => slot.rpNumber === rpNumber))!;

const open = (over: Partial<InjectionPerformFormValues>): InjectionPerformFormValues => ({
  ...emptyInjectionPerformForm(order, mrs, [], { startedAt: at("10:00") }),
  performerId: "nurse",
  performerName: "看護 花子",
  ...over,
});

/** 点滴 2 本を投与中にした直後。 */
function running(): Data {
  const values = open({ outcome: "in-progress" });
  const drips = {
    ...values,
    slots: { ...values.slots, 3: "none" as const },
    medicines: values.medicines.map((m) => (m.rpNumber === 3 ? { ...m, skipped: true } : m)),
  };
  return apply(emptyData(), buildInjectionPerformBundle(drips, order, mrs, undefined, []));
}

describe("経過の計算", () => {
  const infusion = {
    startedAt: at("10:00"),
    endedAt: "",
    startRate: 3,
    events: [event("11:00", "rate", 5), event("12:00", "pause"), event("12:30", "resume", 4)],
  };

  it("速度と時間から量を出し、中断のあいだは数えない", () => {
    expect(infusedMilliliters(infusionSteps(infusion, at("13:30")))).toBe(3 + 5 + 4);
    expect(infusedMilliliters(infusionSteps({ ...infusion, startRate: null }, at("13:30")))).toBeNull();
  });

  it("残りをいまの速度で割って終了予定を出す", () => {
    const steps = infusionSteps(infusion, at("13:30"));
    expect(infusionFinishAt(steps, 20, at("13:30"))).toBe(at("15:30"));
    expect(infusionFinishAt(steps, 12, at("13:30"))).toBe("");
    expect(infusionFinishAt(infusionSteps({ ...infusion, events: [event("11:00", "pause")] }, at("12:00")), 20, at("12:00"))).toBe("");
  });

  it("1 時間ごとの枠に分け、量を渡せば比で配る", () => {
    const steps = infusionSteps({ startedAt: at("10:30"), endedAt: at("12:00"), startRate: 10, events: [] }, "");
    expect(spreadInfusion(steps)).toEqual([
      { at: at("10:30"), ml: 5 },
      { at: at("11:00"), ml: 10 },
    ]);
    expect(spreadInfusion(steps, 30).map((c) => c.ml)).toEqual([10, 20]);
  });

  it("並びの合わない経過は理由を返す", () => {
    const problem = (events: InfusionEvent[], endedAt = "") =>
      infusionProblem({ startedAt: at("10:00"), endedAt, events });
    expect(problem(infusion.events)).toBeNull();
    expect(problem([event("09:00", "rate", 5)])).toContain("より前");
    expect(problem([event("10:00", "rate", 5)])).toContain("同じ時刻");
    expect(problem([event("11:00", "rate", 5), event("11:00", "pause")])).toContain("重なって");
    expect(problem([event("11:00", "resume", 5)])).toContain("中断がありません");
    expect(problem([event("11:00", "pause"), event("11:30", "rate", 5)])).toContain("中断のあいだ");
    expect(problem([event("11:00", "rate", 5)], at("11:00"))).toContain("より後");
  });

  it("ハブの拡張に書いて読み戻す", () => {
    const hub = { resourceType: "Procedure", status: "in-progress", subject: {}, extension: [{ url: "x" }] } as fhir4.Procedure;
    const saved = withInfusionEvents(hub, [infusion.events[1], infusion.events[0]]);
    expect(infusionEventsOf(saved)).toEqual([infusion.events[0], infusion.events[1]]);
    expect(withInfusionEvents(saved, []).extension).toEqual([{ url: "x" }]);
  });
});

describe("投与中の記録", () => {
  it("RP ごとに分けて登録し、終わるまで実施済にしない", () => {
    const data = running();
    expect(data.procedures.map((p) => [p.status, p.performedPeriod?.end])).toEqual([
      ["in-progress", undefined],
      ["in-progress", undefined],
    ]);
    expect(data.administrations.map((a) => [a.status, a.dosage?.rateQuantity?.value, a.dosage?.dose?.value])).toEqual([
      ["in-progress", 3, 50],
      ["in-progress", 60, 500],
    ]);
    expect(performsOf(data).map((p) => infusionRpOf(p, mrs))).toEqual([1, 2]);

    // RP3 も施用したので枠はすべて取られているが、投与中があるので実施済にはならない。
    const rest = open({ slots: { 1: "none", 2: "none", 3: "at:10:00" } });
    const medicines = rest.medicines.map((m) => ({ ...m, skipped: m.rpNumber !== 3 }));
    const all = apply(data, buildInjectionPerformBundle({ ...rest, medicines }, order, mrs, undefined, performsOf(data)));
    const assignment = assignInjectionSlots(mrs, performsOf(all));
    expect(assignment.slots.every(isSlotFilled)).toBe(true);
    expect(allSlotsFilled(assignment)).toBe(false);
    expect(all.tasks).toHaveLength(0);

    // 1 本ずつ終わらせ、最後の 1 本で実施済になる。経過は残る。
    let current = apply(all, buildInfusionEventsBundle(performOfRp(all, 1), [event("11:00", "rate", 5)]));
    for (const id of current.procedures.slice(0, 2).map((p) => p.id)) {
      const target = performsOf(current).find((p) => p.id === id)!;
      const form = { ...injectionPerformFormOf(target, mrs, performsOf(current)), outcome: "completed" as const, endedAt: at("12:00") };
      current = apply(current, buildInjectionPerformCorrectionBundle(form, order, mrs, current.tasks[0], performsOf(current), target));
    }
    expect(current.tasks[0]?.status).toBe("completed");
    expect(current.administrations.slice(0, 2).map((a) => a.status)).toEqual(["completed", "completed"]);
    expect(infusionLabels(performOfRp(current, 1))).toEqual(["10:00 開始 3mL/h", "11:00 速度変更 5mL/h", "積算 8mL"]);
  });

  it("ワンショットの記録には経過を持たせない", () => {
    const values = open({});
    const only3 = {
      ...values,
      slots: { 1: "none" as const, 2: "none" as const, 3: "at:10:00" as const },
      medicines: values.medicines.map((m) => ({ ...m, skipped: m.rpNumber !== 3 })),
    };
    const data = apply(emptyData(), buildInjectionPerformBundle(only3, order, mrs, undefined, []));
    expect(infusionRpOf(performsOf(data)[0], mrs)).toBeNull();
    expect(hasInfusionCourse(performsOf(data), mrs)).toBe(false);
  });
});

describe("表示と集計", () => {
  const started = running();
  const data = apply(
    started,
    buildInfusionEventsBundle(performsOf(started)[0], [event("11:00", "pause"), event("12:00", "resume", 5)]),
  );

  it("カレンダーとワークシートは投与中を出す", () => {
    const statuses = buildInjectionCalendar(data, [DAY]).map((row) => row.cells.get(DAY)?.[0].slots[0].status);
    expect(statuses.sort()).toEqual(["requested", "running", "running"]);
    // 投与中の RP1・RP2 と、同じ 10 時に残っている RP3 は別の行。
    expect(injectionWorksheetItems(data).map((i) => [i.title, i.running, i.done, i.status])).toEqual([
      ["ノルアドレナリン希釈液・維持液", true, false, "投与中"],
      ["セファゾリン", undefined, false, ""],
    ]);
    const cancelled = { ...data, orders: [{ ...order, status: "revoked" as const }] };
    expect(injectionWorksheetItems(cancelled).map((i) => [i.running, i.status])).toEqual([[true, "投与中(中止)"]]);
  });

  it("経過表の帯は中断で切り、いままで伸ばす", () => {
    const marks = buildInjectionRows(data, at("13:00"))[0].marks.filter((mark) => mark.kind !== "planned");
    expect(marks.map((mark) => [mark.event.name, mark.end?.slice(0, 16)])).toEqual([
      ["投与中", at("11:00")],
      ["中断", undefined],
      ["再開", at("13:00")],
    ]);
  });

  const balance = (source: Data, now: string) =>
    buildWaterBalance({
      settings: EMPTY_WATER_BALANCE,
      observations: [],
      administrations: source.administrations,
      procedures: source.procedures,
      now,
      conversions: undefined,
      slotKeyOf: (value) => value.slice(11, 13),
    });

  it("投与中はいままでに入った量を、つないだ量まで数える", () => {
    expect([...balance(data, at("13:00")).in]).toEqual([
      ["10", 63],
      ["12", 65],
      ["11", 60],
    ]);
    const total = [...balance(data, "2026-12-23T10:00").in.values()].reduce((sum, ml) => sum + ml, 0);
    expect(total).toBeCloseTo(550);
  });

  it("終わった点滴は、記録した量を入れていた時間に配る", () => {
    const target = performsOf(data)[0];
    const form = { ...injectionPerformFormOf(target, mrs, performsOf(data)), outcome: "completed" as const, endedAt: at("13:00") };
    const medicines = form.medicines.map((m) => ({ ...m, dose: "16" }));
    const finished = apply(data, buildInjectionPerformCorrectionBundle({ ...form, medicines }, order, mrs, undefined, performsOf(data), target));
    const own = { ...finished, administrations: finished.administrations.slice(0, 1), procedures: finished.procedures.slice(0, 1) };
    expect([...balance(own, at("20:00")).in]).toEqual([
      ["10", 6],
      ["12", 10],
    ]);
  });
});
