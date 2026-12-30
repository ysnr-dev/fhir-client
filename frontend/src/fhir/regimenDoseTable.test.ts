import { describe, expect, it } from "vitest";
import type { RegimenDetail, RegimenDoseTable, RegimenDrug, RegimenStep } from "../api/masterClient";
import { parsePrescriptionForm, buildPrescriptionUpdateBundle, type PrescriptionFormValues } from "./prescriptionHelpers";
import {
  addDoseLevel,
  addDoseRow,
  dailyTimesOf,
  doseTableFromDraft,
  doseTableLines,
  draftFromDoseTable,
  emptyDoseTableDraft,
  singleDoseAt,
} from "./regimenDoseTable";
import { regimenCheckRps } from "./regimenDrugCheckHelpers";
import {
  administeredSteps,
  buildRegimenApplicationBundle,
  doseLevelOptions,
  hasReducedDose,
  planSteps,
  preserveRegimenStamp,
  previousCycleOf,
  ratioOf,
  regimenDoseAdvisories,
  regimenDoseOf,
  regimenOrderOf,
  replanSteps,
  validateRegimenApply,
  withDoseAmount,
  withDoseLevel,
  withWithheld,
  type DoseFactorMap,
  type RegimenApplyValues,
  type RegimenDayOrder,
  type RegimenStepPlan,
} from "./regimenOrderHelpers";

type Cells = [number | null, number][];
const table = (levels: Record<string, Cells>): RegimenDoseTable => ({
  levels: Object.entries(levels).map(([name, cells]) => ({
    name,
    rows: cells.map(([under, dose]) => ({ under, dose })),
  })),
});

/** カペシタビン C 法(添付文書の 1 回量)。減量段階は標準と体表面積の区切りが違う。 */
const CAPE_TABLE = table({
  標準: [[1.36, 1200], [1.66, 1500], [1.96, 1800], [null, 2100]],
  減量段階1: [[1.41, 900], [1.81, 1200], [null, 1500]],
  減量段階2: [[1.51, 600], [2.11, 900], [null, 1200]],
});
/** S-1 を 20 mg と 25 mg のカプセルで組む(1 回 40 / 50 / 60 mg)。標準がいちばん小さい区分には減量段階が無い。 */
const S1_20 = table({ 標準: [[1.25, 40], [1.5, 0], [null, 60]], 減量段階1: [[1.25, 0], [1.5, 40], [null, 0]] });
const S1_25 = table({ 標準: [[1.25, 0], [1.5, 50], [null, 0]], 減量段階1: [[1.25, 0], [1.5, 0], [null, 50]] });

const TWICE = "1012040400000000";

function drug(id: number, code: string, yj: string, doseTable: RegimenDoseTable): RegimenDrug {
  return {
    id,
    drug_role: "anticancer",
    medicine_code: code,
    dose_basis: "table",
    dose_value: null,
    dose_unit: "mg",
    dose_max: null,
    dose_table: doseTable,
    resolved_name: `薬剤${id}`,
    resolved_unit_name: "錠",
    dosage_form: "1",
    yj_code: yj,
    yakka_code: yj,
  } as RegimenDrug;
}

function regimenOf(drugs: RegimenDrug[], usageCode = TWICE): RegimenDetail {
  const step = {
    id: 1,
    name: "内服",
    days: [1],
    usage_type: "oral",
    usage_code: usageCode,
    usage: { usage_code: usageCode, usage_name: "１日２回朝夕食後　服用", basic_usage_category_code: "1", basic_usage_category: "内服" },
    dose_days: 14,
    drugs,
  } as unknown as RegimenStep;
  return { regimen_code: "T", name: "試験", treatment_days: 14, rest_days: 7, steps: [step] } as unknown as RegimenDetail;
}

const CAPE = regimenOf([drug(1, "620000001", "4223005F1049", CAPE_TABLE)]);
const S1 = regimenOf([drug(1, "620000020", "4229101F1026", S1_20), drug(2, "620000025", "4229101F2022", S1_25)]);
const FACTORS: DoseFactorMap = new Map([
  ["620000001", new Map([["mg", 300]])],
  ["620000020", new Map([["mg", 20]])],
  ["620000025", new Map([["mg", 25]])],
]);
const at = (bsa: number | null) => ({ bsa, weight: 60 });
const amounts = (steps: RegimenStepPlan[]) => steps[0].drugs.map((d) => d.amount);
const states = (steps: RegimenStepPlan[]) => steps[0].drugs.map((d) => [d.amount, d.level, ratioOf(d)]);
const level = (steps: RegimenStepPlan[], name: string, bsa: number) => [withDoseLevel(steps[0], 0, name, at(bsa), FACTORS)];

describe("用量表の読み取り", () => {
  it("区切りの値はその上の区分に入る", () => {
    const at = (bsa: number) => singleDoseAt(CAPE_TABLE, "標準", bsa);
    expect([1.35, 1.36, 1.65, 1.66, 1.95, 1.96].map(at)).toEqual([1200, 1500, 1500, 1800, 1800, 2100]);
    expect(singleDoseAt(CAPE_TABLE, "減量段階1", 1.38)).toBe(900);
  });

  it("体表面積で分けない段階は、体表面積が無くても出る", () => {
    expect(singleDoseAt(table({ 標準: [[null, 160]] }), "標準", null)).toBe(160);
    expect(singleDoseAt(CAPE_TABLE, "標準", null)).toBeNull();
    expect(singleDoseAt(CAPE_TABLE, "無い段階", 1.5)).toBeNull();
  });

  it("頓用と回数の決まらない用法は 1 日の回数を出さない", () => {
    expect([TWICE, "1013044400000000", "1050000000000000", "101Z000000000000", null].map(dailyTimesOf)).toEqual([
      2,
      3,
      null,
      null,
      null,
    ]);
  });

  it("段階ごとに 1 行の文にする", () => {
    expect(doseTableLines(CAPE_TABLE, "mg")[1]).toBe(
      "減量段階1: 1.41 m² 未満 900 mg、1.41〜1.81 m² 1200 mg、1.81 m² 以上 1500 mg",
    );
  });
});

describe("用量表の編集", () => {
  it("保存済みの表は往復で変わらない", () => {
    expect(doseTableFromDraft(draftFromDoseTable(CAPE_TABLE))).toEqual(CAPE_TABLE);
  });

  it("区分を足すと前の区分に上限が要る。減量段階は区分だけを写す", () => {
    const [standard] = emptyDoseTableDraft();
    const rows = addDoseRow({ ...standard, rows: [{ ...standard.rows[0], under: "1.5", dose: "40" }] });
    const next = addDoseLevel([rows]);
    expect(doseTableFromDraft(next)).toEqual(
      { levels: [
        { name: "標準", rows: [{ under: 1.5, dose: 40 }, { under: null, dose: null }] },
        { name: "減量段階1", rows: [{ under: 1.5, dose: null }, { under: null, dose: null }] },
      ] },
    );
    expect(addDoseLevel([next[0], { ...next[1], name: "減量段階2" }]).at(-1)?.name).toBe("減量段階3");
  });
});

describe("投与量", () => {
  const plan = planSteps(CAPE, at(1.56), FACTORS);

  it("1 回量に用法の回数を掛けた 1 日量を出す", () => {
    expect(states(plan)).toEqual([["3000", "標準", 100]]);
  });

  it("段階を選ぶと率が付き、体格を変えても段階が残る", () => {
    const reduced = level(plan, "減量段階1", 1.56);
    expect(states(reduced)).toEqual([["2400", "減量段階1", 80]]);
    expect(hasReducedDose({ steps: reduced })).toBe(true);
    expect(states(replanSteps(reduced, at(1.38), FACTORS))).toEqual([["1800", "減量段階1", 60]]);
  });

  it("直接直すと段階から外れ、体格を変えても動かない", () => {
    const manual = [withDoseAmount(plan[0], 0, "2100")];
    expect(states(manual)).toEqual([["2100", "", 70]]);
    expect(states(replanSteps(manual, at(2), FACTORS))).toEqual([["2100", "", 70]]);
    expect(states(level(manual, "標準", 1.56))).toEqual([["3000", "標準", 100]]);
  });

  it("体表面積や回数が分からなければ量を出さず、体表面積が入れば出す", () => {
    const blank = planSteps(CAPE, at(null), FACTORS);
    expect([blank[0].drugs[0].amount, blank[0].drugs[0].manualReason]).toEqual(["", "体表面積が出せません"]);
    expect(amounts(replanSteps(blank, at(1.56), FACTORS))).toEqual(["3000"]);
    const asNeeded = planSteps(regimenOf(CAPE.steps[0].drugs, "1050000000000000"), at(1.56), FACTORS);
    expect(asNeeded[0].drugs[0].manualReason).toMatch("回数");
  });

  it("標準量を大きく超える量を警告する", () => {
    const warn = (amount: string) => regimenDoseAdvisories([withDoseAmount(plan[0], 0, amount)], at(1.56), FACTORS);
    expect(warn("3000")).toEqual([]);
    expect(warn("30000").map((a) => a.message)).toEqual(["薬剤1 の投与量 30000 mg が標準量 3000 mg の 1000% です"]);
  });
});

describe("規格の組み合わせ", () => {
  const plan = planSteps(S1, at(1.6), FACTORS);

  it("使わない規格は 0 で、段階は一緒に動き、率は合計で出る", () => {
    expect(states(plan)).toEqual([["120", "標準", 100], ["0", "標準", 100]]);
    const reduced = level(plan, "減量段階1", 1.6);
    expect(states(reduced)).toEqual([["0", "減量段階1", 83], ["100", "減量段階1", 83]]);
    expect(administeredSteps(reduced)[0].drugs.map((d) => d.drug.id)).toEqual([2]);
    expect(regimenCheckRps(reduced, "outpatient", "")[0].medicines.map((m) => m.medicine?.medicine_code)).toEqual([
      undefined,
      "620000025",
    ]);
  });

  it("量の無い段階は選べず、体格の変更でそうなったら登録を止める", () => {
    const options = (bsa: number) => doseLevelOptions(plan[0], plan[0].drugs[0], at(bsa)).map((o) => o.available);
    expect([options(1.6), options(1.2)]).toEqual([[true, true], [true, false]]);
    const small = replanSteps(level(plan, "減量段階1", 1.6), at(1.2), FACTORS);
    expect(amounts(small)).toEqual(["", ""]);
    expect(validateRegimenApply(valuesOf(small), S1)).toMatch("投与量を入力");
  });

  it("規格を手で組み替えても、合計が同じなら減量にも超過にもならない", () => {
    const swapped = withDoseAmount(withDoseAmount(plan[0], 0, "20"), 1, "100");
    expect(states([swapped])).toEqual([["20", "", 100], ["100", "", 100]]);
    expect(regimenDoseAdvisories([swapped], at(1.6), FACTORS)).toEqual([]);
  });

  it("休薬は組で動く", () => {
    expect(withWithheld(plan[0], 1, true).drugs.map((d) => d.withheld)).toEqual([true, true]);
  });
});

const REQUESTER = {} as Parameters<typeof buildRegimenApplicationBundle>[3];

function valuesOf(steps: RegimenStepPlan[]): RegimenApplyValues {
  return {
    startDate: "2026-12-01",
    firstCycle: 1,
    cycleCount: "1",
    plannedCycles: "",
    setting: "outpatient",
    injectionCategory: "",
    prescriptionCategory: "external",
    problem: null,
    height: "165",
    weight: "55",
    gfr: "",
    gfrSource: "egfr",
    comment: "",
    reductionReason: "",
    withheldReason: "",
    carryOver: false,
    steps,
  };
}

function appliedOrder(steps: RegimenStepPlan[], regimen: RegimenDetail): RegimenDayOrder {
  const entries = buildRegimenApplicationBundle(valuesOf(steps), regimen, "p1", REQUESTER).entry ?? [];
  return dayOrderOf(entries.map((e) => e.resource!));
}

function dayOrderOf(resources: fhir4.Resource[]): RegimenDayOrder {
  const header = resources.find((r) => r.resourceType === "ServiceRequest" && regimenOrderOf(r as fhir4.ServiceRequest)) as fhir4.ServiceRequest;
  const serviceRequest = { ...header, id: "sr1" };
  return {
    kind: "prescription",
    serviceRequest,
    medicationRequests: resources
      .filter((r): r is fhir4.MedicationRequest => r.resourceType === "MedicationRequest")
      .map((mr, i) => ({ ...mr, id: mr.id ?? `mr${i + 1}` })),
    ref: regimenOrderOf(serviceRequest)!,
    date: "2026-12-01",
    status: "requested",
  };
}

/** 処方の編集フォームで直して保存した日オーダー。 */
function edited(order: RegimenDayOrder, change: (values: PrescriptionFormValues) => PrescriptionFormValues) {
  const values = change(parsePrescriptionForm(order.serviceRequest, order.medicationRequests));
  const ids = order.medicationRequests.map((mr) => mr.id!);
  const bundle = buildPrescriptionUpdateBundle(values, "p1", order.serviceRequest, ids, REQUESTER);
  const entries = preserveRegimenStamp(bundle.entry ?? [], order.serviceRequest, order.medicationRequests);
  return dayOrderOf(entries.flatMap((e) => (e.resource ? [e.resource] : [])));
}

const withDose = (dose: string) => (values: PrescriptionFormValues) => ({
  ...values,
  rps: values.rps.map((rp) => ({ ...rp, medicines: rp.medicines.map((m) => ({ ...m, dose })) })),
});

describe("オーダーと次クール", () => {
  const reduced = level(planSteps(CAPE, at(1.56), FACTORS), "減量段階1", 1.56);
  const next = (order: RegimenDayOrder, regimen: RegimenDetail, bsa: number) =>
    planSteps(regimen, at(bsa), FACTORS, previousCycleOf([order], 2));

  it("段階を記録し、コメントに段階と率を添える", () => {
    const order = appliedOrder(reduced, CAPE);
    expect(regimenDoseOf(order.medicationRequests[0])).toMatchObject({ amount: 2400, ratio: 80, level: "減量段階1", packs: 8 });
    expect(order.medicationRequests[0].note?.[0].text).toBe("≒ 8 錠（減量段階1 80%）");
    expect(order.ref.reduction).not.toBe("");
  });

  it("次クールは量も段階も同じで始まり、出し直すと同じ段階をいまの体格で引く", () => {
    const carried = next(appliedOrder(reduced, CAPE), CAPE, 1.38);
    expect(states(carried)).toEqual([["2400", "減量段階1", 80]]);
    expect(states(replanSteps(carried, at(1.35), FACTORS))).toEqual([["2400", "減量段階1", 80]]);
    expect(states(replanSteps(carried, at(1.38), FACTORS, { release: true }))).toEqual([["1800", "減量段階1", 60]]);
  });

  it("処方の編集で減らした量は手入力として引き継ぎ、出し直しても標準量に戻さない", () => {
    const order = edited(appliedOrder(reduced, CAPE), withDose("1800"));
    expect(regimenDoseOf(order.medicationRequests[0])).toMatchObject({ amount: 1800, ratio: 60, level: "" });
    expect(order.medicationRequests[0].note?.[0].text).toBe("≒ 6 錠（60%）");
    const carried = next(order, CAPE, 1.56);
    expect(states(carried)).toEqual([["1800", "", 60]]);
    expect(states(replanSteps(carried, at(1.56), FACTORS, { release: true }))).toEqual([["1800", "", 60]]);
  });

  it("量を変えない編集では段階が残る", () => {
    const order = edited(appliedOrder(reduced, CAPE), (values) => values);
    expect(regimenDoseOf(order.medicationRequests[0])?.level).toBe("減量段階1");
  });

  it("使わない規格はオーダーにも休薬の記録にもならず、次クールで標準量に戻らない", () => {
    const s1 = level(planSteps(S1, at(1.6), FACTORS), "減量段階1", 1.6);
    const order = appliedOrder(s1, S1);
    expect(order.medicationRequests.map((mr) => regimenDoseOf(mr)?.drugId)).toEqual([2]);
    expect(order.ref.withheld).toEqual([]);
    const carried = next(order, S1, 1.6);
    expect(states(carried)).toEqual([["0", "減量段階1", 83], ["100", "減量段階1", 83]]);
    expect(states(replanSteps(carried, at(1.4), FACTORS, { release: true }))).toEqual([
      ["80", "減量段階1", 80],
      ["0", "減量段階1", 80],
    ]);
  });

  it("休薬した組は両方の規格が休薬で始まり、戻すと休薬前の量になる", () => {
    const s1 = level(planSteps(S1, at(1.6), FACTORS), "減量段階1", 1.6);
    const both = regimenOf([...S1.steps[0].drugs, drug(3, "620000001", "4223005F1049", CAPE_TABLE)]);
    const steps = planSteps(both, at(1.6), FACTORS);
    const withheld = [withWithheld({ ...steps[0], drugs: [...s1[0].drugs, steps[0].drugs[2]] }, 0, true)];
    const order = appliedOrder(withheld, both);
    expect(order.ref.withheld.map((d) => [d.drugId, d.level])).toEqual([[2, "減量段階1"]]);
    const carried = next(order, both, 1.6);
    expect(carried[0].drugs.map((d) => [d.amount, d.withheld])).toEqual([["0", true], ["100", true], ["3000", false]]);
    expect(administeredSteps([withWithheld(carried[0], 0, false)])[0].drugs.map((d) => d.drug.id)).toEqual([2, 3]);
  });

  it("編集で別の規格に替えた量は、その規格の行に入る", () => {
    const order = edited(appliedOrder(planSteps(S1, at(1.6), FACTORS), S1), (values) => ({
      ...values,
      rps: values.rps.map((rp) => ({
        ...rp,
        medicines: rp.medicines.map((m) => ({
          ...m,
          medicine: { ...m.medicine!, medicine_code: "620000025", yj_code: "4229101F2022" },
          dose: "100",
        })),
      })),
    }));
    expect(states(next(order, S1, 1.6))).toEqual([["0", "", 83], ["100", "", 83]]);
  });
});
