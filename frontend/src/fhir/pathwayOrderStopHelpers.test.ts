import { describe, expect, it } from "vitest";
import type { PathwayApplicationRecord } from "./pathwayApplyHelpers";
import { INJECTION_ORDER_TYPE } from "./injectionHelpers";
import { LAB_ORDER_TYPE } from "./labOrderHelpers";
import { MEAL_ORDER_END_EXT_URL, MEAL_ORDER_TYPE, mealOrderEnd } from "./mealOrderHelpers";
import { NURSING_ORDER_END_EXT_URL, NURSING_ORDER_TYPE, nursingOrderEnd } from "./nursingOrderHelpers";
import { ORDER_TYPE_SYSTEM } from "./orderHeader";
import { orderProgressByOrderId } from "./orderProgressHelpers";
import {
  pathwayContinuationEntries,
  pathwayOrderCancelEntries,
  pathwayStopsAtDischarge,
  planPathwayContinuations,
  planPathwayOrderStops,
} from "./pathwayOrderStopHelpers";
import { PRESCRIPTION_CATEGORY_SYSTEM, PRESCRIPTION_ORDER_TYPE } from "./prescriptionHelpers";
import { buildInjectionTaskUpdate } from "./injectionTaskHelpers";
import { buildLabTaskUpdate } from "./labTaskHelpers";

type OrderType = { code: string; display?: string };

function order(id: string, type: OrderType, start: string, extra: Partial<fhir4.ServiceRequest> = {}): fhir4.ServiceRequest {
  return {
    resourceType: "ServiceRequest",
    id,
    status: "active",
    intent: "order",
    subject: { reference: "Patient/p1" },
    category: [{ coding: [{ system: ORDER_TYPE_SYSTEM, code: type.code }] }, ...(extra.category ?? [])],
    ...(start ? { occurrenceDateTime: start } : {}),
    ...(extra.extension ? { extension: extra.extension } : {}),
  };
}

const mealAt = (day: string, hour: string) => `${day}T${hour}:00:00+09:00`;

function source(orders: fhir4.ServiceRequest[], tasks: fhir4.Task[] = [], categoryLv1 = "TP") {
  const application = {
    id: "a1",
    encounterId: "",
    status: "active",
    events: orders.map((o, i) => ({
      id: `e${i}`,
      elapsedDays: i + 1,
      pathStep: 1,
      date: (o.occurrenceDateTime ?? "2026-12-30").slice(0, 10),
      units: [{ id: `u${i}`, assessments: [{ tasks: [{ name: `タスク ${o.id}`, categoryLv1, orderIds: [o.id] }] }] }],
    })),
  } as unknown as PathwayApplicationRecord;
  return {
    application,
    orders: new Map(orders.map((o) => [o.id as string, o])),
    orderProgress: orderProgressByOrderId(orders, tasks),
    tasks,
  };
}

const rows = (stops: ReturnType<typeof planPathwayOrderStops>) =>
  stops.map((s) => [s.order.id, s.action, s.checked] as const);

describe("planPathwayOrderStops", () => {
  it("終了日より後と日付未定は初めから止め、当日の未実施は選んでもらう", () => {
    const orders = [
      order("today", LAB_ORDER_TYPE, "2026-12-28"),
      order("later", LAB_ORDER_TYPE, "2026-12-29"),
      order("undated", LAB_ORDER_TYPE, ""),
    ];
    expect(rows(planPathwayOrderStops(source(orders), "2026-12-28", { discharged: false }))).toEqual([
      ["today", "cancel", false],
      ["later", "cancel", true],
      ["undated", "cancel", true],
    ]);
  });

  it("実施済・中止のオーダーは出さない", () => {
    const orders = [order("done", LAB_ORDER_TYPE, "2026-12-29"), order("live", LAB_ORDER_TYPE, "2026-12-29")];
    const tasks = [{ ...buildLabTaskUpdate(undefined, orders[0], "completed"), id: "t1" }];
    expect(rows(planPathwayOrderStops(source(orders, tasks), "2026-12-28", { discharged: false }))).toEqual([
      ["live", "cancel", true],
    ]);
  });

  it("続いている看護指示は終了にし、退院した患者だけ初めから止める", () => {
    const orders = [order("n1", NURSING_ORDER_TYPE, "2026-12-27"), order("n2", NURSING_ORDER_TYPE, "2026-12-30")];
    expect(rows(planPathwayOrderStops(source(orders), "2026-12-28", { discharged: false }))).toEqual([
      ["n1", "end", false],
      ["n2", "cancel", true],
    ]);
    expect(rows(planPathwayOrderStops(source(orders), "2026-12-28", { discharged: true }))[0]).toEqual(["n1", "end", true]);
  });

  it("退院処方は先の日付でも初めからは止めない", () => {
    const orders = ["regular", "discharge"].map((code) =>
      order(code, PRESCRIPTION_ORDER_TYPE, "2026-12-29", {
        category: [{ coding: [{ system: PRESCRIPTION_CATEGORY_SYSTEM, code }] }],
      }),
    );
    expect(rows(planPathwayOrderStops(source(orders), "2026-12-28", { discharged: false }))).toEqual([
      ["regular", "cancel", true],
      ["discharge", "cancel", false],
    ]);
  });

  it("出ている食事は出さず、先の食事だけを止める", () => {
    const orders = [
      order("m1", MEAL_ORDER_TYPE, mealAt("2026-12-28", "08")),
      order("m2", MEAL_ORDER_TYPE, mealAt("2026-12-30", "08")),
    ];
    expect(rows(planPathwayOrderStops(source(orders), "2026-12-28", { discharged: false }))).toEqual([["m2", "cancel", true]]);
  });

  it("退院では、退院の画面が止める種別を重ねて出さない", () => {
    const orders = [
      order("i", INJECTION_ORDER_TYPE, "2026-12-29"),
      order("n", NURSING_ORDER_TYPE, "2026-12-29"),
      order("l", LAB_ORDER_TYPE, "2026-12-29"),
    ];
    expect(pathwayStopsAtDischarge(source(orders), "2026-12-28").map((s) => s.order.id)).toEqual(["l"]);
  });
});

describe("planPathwayContinuations", () => {
  const meal = (id: string, start: string, end?: string) =>
    order(id, MEAL_ORDER_TYPE, start, end ? { extension: [{ url: MEAL_ORDER_END_EXT_URL, valueDateTime: end }] } : {});
  const meals = [
    meal("m1", mealAt("2026-12-28", "08"), mealAt("2026-12-29", "18")),
    meal("m2", mealAt("2026-12-30", "08"), mealAt("2026-12-30", "18")),
    meal("m3", mealAt("2026-12-31", "08")),
  ];

  it("先の食事を全部止めると、今の食事を終わりなしで続ける", () => {
    const src = source(meals);
    const stops = planPathwayOrderStops(src, "2026-12-28", { discharged: false });
    const continuations = planPathwayContinuations(src, stops, "2026-12-28");
    expect(continuations.map((c) => [c.order.id, c.end])).toEqual([["m1", null]]);
    const [entry] = pathwayContinuationEntries(continuations);
    expect(mealOrderEnd(entry.resource as fhir4.ServiceRequest)).toBe("");
  });

  it("残す食事があれば、その直前まで続ける", () => {
    const src = source(meals);
    const stops = planPathwayOrderStops(src, "2026-12-28", { discharged: false }).filter((s) => s.order.id === "m2");
    expect(planPathwayContinuations(src, stops, "2026-12-28").map((c) => c.end)).toEqual([
      { date: "2026-12-30", timing: "dinner" },
    ]);
  });

  it("先の食事を止めなければ何もしない", () => {
    expect(planPathwayContinuations(source(meals), [], "2026-12-28")).toEqual([]);
  });

  it("安静度も、次を止めれば続ける", () => {
    const orders = [
      order("a1", NURSING_ORDER_TYPE, "2026-12-28", {
        extension: [{ url: NURSING_ORDER_END_EXT_URL, valueDate: "2026-12-29" }],
      }),
      order("a2", NURSING_ORDER_TYPE, "2026-12-30"),
    ];
    const src = source(orders, [], "AL");
    const stops = planPathwayOrderStops(src, "2026-12-28", { discharged: false }).filter((s) => s.checked);
    const [entry] = pathwayContinuationEntries(planPathwayContinuations(src, stops, "2026-12-28"));
    expect(nursingOrderEnd(entry.resource as fhir4.ServiceRequest)).toBe("");
  });

  it("後から始まった安静度に置き換わったものは続けない", () => {
    const activity = (id: string, start: string, end: string) =>
      order(id, NURSING_ORDER_TYPE, start, { extension: [{ url: NURSING_ORDER_END_EXT_URL, valueDate: end }] });
    const src = source(
      [
        activity("free", "2026-12-27", "2026-12-28"),
        activity("bed", "2026-12-28", "2026-12-29"),
        order("walk", NURSING_ORDER_TYPE, "2026-12-29"),
      ],
      [],
      "AL",
    );
    const stops = planPathwayOrderStops(src, "2026-12-28", { discharged: false }).filter((s) => s.checked);
    expect(planPathwayContinuations(src, stops, "2026-12-28").map((c) => c.order.id)).toEqual(["bed"]);
  });
});

describe("pathwayOrderCancelEntries", () => {
  it("注射は Task・ヘッダ・薬剤行を揃えて中止にする", () => {
    const injection = order("i", INJECTION_ORDER_TYPE, "2026-12-29");
    const task = { ...buildInjectionTaskUpdate(undefined, injection, "accepted"), id: "t1" };
    const stops = planPathwayOrderStops(source([injection], [task]), "2026-12-28", { discharged: false });
    const line = (id: string, sr: string): fhir4.MedicationRequest => ({
      resourceType: "MedicationRequest",
      id,
      status: "active",
      intent: "order",
      subject: { reference: "Patient/p1" },
      basedOn: [{ reference: `ServiceRequest/${sr}` }],
    });
    const entries = pathwayOrderCancelEntries(stops, [line("mr1", "i"), line("mr2", "other")]);
    expect(entries.map((e) => [e.request?.url, (e.resource as fhir4.Task).status])).toEqual([
      ["Task/t1", "cancelled"],
      ["ServiceRequest/i", "revoked"],
      ["MedicationRequest/mr1", "cancelled"],
    ]);
  });
});
