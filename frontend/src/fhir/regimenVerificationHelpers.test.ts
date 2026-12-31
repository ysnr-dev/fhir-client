import { describe, expect, it } from "vitest";
import type { RegimenDetail, RegimenDrug, RegimenStep } from "../api/masterClient";
import type { AdverseEventRecord } from "./adverseEventHelpers";
import {
  buildRegimenApplicationBundle,
  planSteps,
  previousCycleOf,
  regimenOrderOf,
  withDoseAmount,
  withDoseRatio,
  withWithheld,
  type DoseFactorMap,
  type RegimenApplyValues,
  type RegimenDayOrder,
  type RegimenStepPlan,
} from "./regimenOrderHelpers";
import { adverseEventsForVerification, intervalFromPrevious, verificationDoses } from "./regimenVerificationHelpers";

function drug(id: number, code: string, basis: RegimenDrug["dose_basis"], value: number, role = "anticancer", max?: number) {
  return {
    id,
    step_id: 0,
    drug_role: role,
    medicine_code: code,
    dose_basis: basis,
    dose_value: String(value),
    dose_unit: "mg",
    dose_max: max === undefined ? null : String(max),
    resolved_name: `薬剤${id}`,
    resolved_unit_name: "瓶",
    dosage_form: "4",
    yj_code: `${code.slice(-7)}A1020`,
  } as RegimenDrug;
}

function step(id: number, days: number[], drugs: RegimenDrug[]) {
  return { id, name: `ステップ${id}`, days, usage_type: "drip", infusion_minutes: null, drugs } as unknown as RegimenStep;
}

const OX = "620000001";
const VCR = "620000002";
const DEX = "620000003";
/** Day 1・8 に抗がん剤、Day 2 は制吐剤だけ。 */
const REGIMEN = {
  regimen_code: "TEST",
  name: "試験",
  treatment_days: 8,
  rest_days: 13,
  steps: [
    step(1, [1, 8], [drug(1, OX, "bsa", 100)]),
    step(2, [1], [drug(2, VCR, "bsa", 1.4, "anticancer", 2)]),
    step(3, [2], [drug(3, DEX, "fixed", 8, "antiemetic")]),
  ],
} as unknown as RegimenDetail;
const FACTORS: DoseFactorMap = new Map([OX, VCR, DEX].map((code) => [code, new Map([["mg", 10]])]));
const plain = planSteps(REGIMEN, { bsa: 1.66, weight: 60 }, FACTORS);

function ordersOf(cycle: number, startDate: string, steps: RegimenStepPlan[] = plain): RegimenDayOrder[] {
  const values: RegimenApplyValues = {
    startDate,
    firstCycle: cycle,
    cycleCount: "1",
    plannedCycles: "",
    setting: "outpatient",
    injectionCategory: "",
    prescriptionCategory: "",
    problem: null,
    height: "165",
    weight: "60",
    gfr: "",
    gfrSource: "egfr",
    comment: "",
    reductionReason: "",
    withheldReason: "",
    carryOver: false,
    steps,
  };
  const requester = {} as Parameters<typeof buildRegimenApplicationBundle>[3];
  const entries = buildRegimenApplicationBundle(values, REGIMEN, "p1", requester).entry ?? [];
  const requests = entries.filter(
    (e) => e.resource?.resourceType === "ServiceRequest" && regimenOrderOf(e.resource as fhir4.ServiceRequest),
  );
  return requests.map((e, index) => {
    const serviceRequest = { ...(e.resource as fhir4.ServiceRequest), id: `c${cycle}-${index}` };
    return {
      kind: "injection",
      serviceRequest,
      medicationRequests: entries.flatMap((m) =>
        m.resource?.resourceType === "MedicationRequest" &&
        (m.resource as fhir4.MedicationRequest).basedOn?.some((b) => b.reference === e.fullUrl)
          ? [m.resource as fhir4.MedicationRequest]
          : [],
      ),
      ref: regimenOrderOf(serviceRequest)!,
      date: serviceRequest.occurrenceDateTime!.slice(0, 10),
      status: "completed",
    };
  });
}

const dosesOf = (order: RegimenDayOrder, earlier: RegimenDayOrder[] = [], factors = FACTORS) =>
  verificationDoses(order, REGIMEN, previousCycleOf(earlier, order.ref.cycle), null, factors);

describe("監査の投与量", () => {
  it("その日の薬剤だけを、基準から計算し直した量と並べる", () => {
    const [day1, day2] = ordersOf(1, "2026-12-01");
    expect(dosesOf(day1).map((d) => [d.name, d.basis, d.expected, d.current, d.warn])).toEqual([
      ["薬剤1", "100 mg/m²", "166 mg", "166 mg", false],
      ["薬剤2", "1.4 mg/m²", "2 mg", "2 mg", false],
    ]);
    expect(dosesOf(day2).map((d) => d.name)).toEqual(["薬剤3"]);
  });

  it("減量は率を当てた量と比べ、前クールからの変化を出す", () => {
    const reduced = plain.map((s) => ({ ...s, drugs: s.drugs.map((d) => (d.drug.id === 1 ? withDoseRatio(d, "80") : d)) }));
    const [row] = dosesOf(ordersOf(2, "2026-12-22", reduced)[0], ordersOf(1, "2026-12-01"));
    expect(row).toMatchObject({ expected: "132.8 mg", current: "132.8 mg", ratio: 80, deviation: null, warn: false, previous: "166 mg" });
    expect(row.change).toBeCloseTo(-0.2);
  });

  it("標準量を大きく上回る量と、上限を超える量を挙げる", () => {
    const over = plain.map((s) => (s.step.id === 1 ? withDoseAmount(s, 0, "200") : s.step.id === 2 ? withDoseAmount(s, 0, "2.06") : s));
    expect(dosesOf(ordersOf(1, "2026-12-01", over)[0]).map((d) => [d.current, d.warn])).toEqual([
      ["200 mg", true],
      ["2.06 mg", true],
    ]);
  });

  it("オーダーの体格と量が合わなければ差を出す", () => {
    const [day1] = ordersOf(1, "2026-12-01", planSteps(REGIMEN, { bsa: 2, weight: 80 }, FACTORS));
    const [row] = dosesOf(day1);
    expect(row).toMatchObject({ expected: "166 mg", current: "200 mg", warn: true });
    expect(row.deviation).toBeCloseTo(0.2);
  });

  it("休薬した薬剤と、前クールで休薬した薬剤を示す", () => {
    const withheld = plain.map((s) => (s.step.id === 2 ? withWithheld(s, 0, true) : s));
    const first = ordersOf(1, "2026-12-01", withheld);
    expect(dosesOf(first[0])[1]).toMatchObject({ withheld: true, current: "", warn: false });
    expect(dosesOf(ordersOf(2, "2026-12-22")[0], first)[1]).toMatchObject({ current: "2 mg", previous: "休薬", change: null });
  });

  it("レジメンに無い薬剤も落とさない", () => {
    const [day1] = ordersOf(1, "2026-12-01");
    const added = { ...day1.medicationRequests[0], id: "x", extension: undefined, medicationCodeableConcept: { text: "追加薬" } };
    const rows = dosesOf({ ...day1, medicationRequests: [...day1.medicationRequests, added] });
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ name: "追加薬", basis: "", current: "166 mg", formula: "レジメンに無い薬剤" });
  });
});

describe("前回の投与からの間隔", () => {
  const first = ordersOf(1, "2026-12-01");
  const byDay = (orders: RegimenDayOrder[], day: number) => orders.find((o) => o.ref.day === day)!;
  const interval = (order: RegimenDayOrder, orders: RegimenDayOrder[]) => {
    const found = intervalFromPrevious(order, orders, REGIMEN, 21);
    return found && [found.previous.date, found.days, found.planned, found.done];
  };

  it("制吐剤だけの日ではなく、抗がん剤を投与した日から数える", () => {
    expect(interval(byDay(first, 1), first)).toBeNull();
    expect(interval(byDay(first, 8), first)).toEqual(["2026-12-01", 7, 7, true]);
  });

  it("次のクールは前クールの最後の投与から、レジメンどおりの日数と比べる", () => {
    const second = ordersOf(2, "2026-12-20");
    expect(interval(byDay(second, 1), [...first, ...second])).toEqual(["2026-12-08", 12, 14, true]);
  });

  it("中止した日は数えず、実施していない日は印を付ける", () => {
    const second = ordersOf(2, "2026-12-22");
    const skipped = first.map((o) => (o.ref.day === 8 ? { ...o, status: "cancelled" as const } : { ...o, status: "requested" as const }));
    expect(interval(byDay(second, 1), [...skipped, ...second])).toEqual(["2026-12-01", 21, 21, false]);
  });
});

it("有害事象は、前クール・このクール・継続中のものを投与日までの分だけ挙げる", () => {
  const order = ordersOf(3, "2027-01-12")[0];
  const srId = order.ref.regimenSrId;
  const record = (id: string, cycle: number, onset: string, resolved = "", treatmentSrId = srId) =>
    ({ id, cycle, onset, resolved, treatmentSrId, grade: 2, term: "悪心" }) as AdverseEventRecord;
  const records = [
    record("old", 1, "2026-12-02", "2026-12-05"),
    record("ongoing", 1, "2026-12-02"),
    record("previous", 2, "2026-12-23", "2026-12-25"),
    record("later", 3, "2027-01-13"),
    record("other", 2, "2026-12-23", "", "another"),
  ];
  expect(adverseEventsForVerification(records, order).map((r) => r.id)).toEqual(["ongoing", "previous"]);
});
