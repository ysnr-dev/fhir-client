import { describe, expect, it } from "vitest";
import type { RegimenDetail, RegimenDrug, RegimenStep } from "../api/masterClient";
import { buildInjectionUpdateBundle, parseInjectionForm, type InjectionFormValues } from "./injectionHelpers";
import {
  buildRegimenApplicationBundle,
  buildRegimenMoveBundle,
  hasReducedDose,
  planPacks,
  planSteps,
  preserveRegimenStamp,
  previousCycleOf,
  ratioOf,
  regimenDoseAdvisories,
  regimenDoseOf,
  regimenOrderOf,
  replanSteps,
  withDoseRatio,
  type DoseFactorMap,
  type PreviousDose,
  type RegimenApplyValues,
  type RegimenDayOrder,
  type RegimenStepPlan,
} from "./regimenOrderHelpers";

function drug(id: number, code: string, basis: RegimenDrug["dose_basis"], value: number, unit: string, max?: number) {
  return {
    id,
    step_id: 0,
    drug_role: "anticancer",
    medicine_code: code,
    dose_basis: basis,
    dose_value: String(value),
    dose_unit: unit,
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

function regimenOf(steps: RegimenStep[]) {
  return { regimen_code: "TEST", name: "試験", treatment_days: 1, rest_days: 13, steps } as unknown as RegimenDetail;
}

const OX = "620000001";
const LV = "620000002";
const FU = "620000003";
const CBDCA = "620000004";
const SALINE = "620000005";

/** mFOLFOX6 と同じ形。5-FU が急速静注(3)と持続点滴(4)の 2 か所にある。 */
const FOLFOX = regimenOf([
  step(1, [1], [drug(1, OX, "bsa", 85, "mg")]),
  step(2, [1], [drug(2, LV, "bsa", 200, "mg")]),
  step(3, [1], [drug(3, FU, "bsa", 400, "mg")]),
  step(4, [1], [drug(4, FU, "bsa", 2400, "mg")]),
]);
const FACTORS: DoseFactorMap = new Map([
  [OX, new Map([["mg", 100]])],
  [LV, new Map([["mg", 100]])],
  [FU, new Map([["mg", 1000]])],
  [CBDCA, new Map([["mg", 450]])],
  [SALINE, new Map([["mL", 100]])],
]);
const BODY = { bsa: 1.68, weight: 60, gfr: 90 };
const SMALLER = { bsa: 1.55, weight: 55, gfr: 45 };

const amounts = (steps: RegimenStepPlan[]) => steps.flatMap((s) => s.drugs.map((d) => d.amount));
const ratios = (steps: RegimenStepPlan[]) => steps.flatMap((s) => s.drugs.map((d) => ratioOf(d)));

function change(steps: RegimenStepPlan[], id: number, patch: (d: RegimenStepPlan["drugs"][number]) => typeof d) {
  return steps.map((s) => ({ ...s, drugs: s.drugs.map((d) => (d.drug.id === id ? patch(d) : d)) }));
}

const plain = planSteps(FOLFOX, BODY, FACTORS);

describe("投与率と投与量", () => {
  it("体格から 100% の量を出す", () => {
    expect(amounts(plain)).toEqual(["142.8", "336", "672", "4032"]);
    expect(ratios(plain)).toEqual([100, 100, 100, 100]);
  });

  it("減量した後に体格を直しても率を保つ", () => {
    const reduced = change(plain, 1, (d) => withDoseRatio(d, "80"));
    expect(amounts(reduced)[0]).toBe("114.24");
    const next = replanSteps(reduced, SMALLER, FACTORS);
    expect(amounts(next)).toEqual(["105.4", "310", "620", "3720"]);
    expect(ratios(next)).toEqual([80, 100, 100, 100]);
  });

  it("量を直接減らすと率になり、体格を直しても残る", () => {
    const edited = change(plain, 1, (d) => ({ ...d, amount: "110" }));
    expect(ratios(edited)[0]).toBe(77);
    expect(hasReducedDose({ steps: edited })).toBe(true);
    expect(amounts(replanSteps(edited, SMALLER, FACTORS))[0]).toBe("101.45");
  });

  it("端数の調整は率を変えない", () => {
    const rounded = change(plain, 1, (d) => ({ ...d, amount: "140" }));
    expect(ratios(rounded)[0]).toBe(100);
    expect(hasReducedDose({ steps: rounded })).toBe(false);
  });

  it("入力の途中(空・0)では入力した率のまま", () => {
    for (const amount of ["", "0"]) expect(ratioOf({ ...plain[0].drugs[0], amount })).toBe(100);
  });

  it("上限は率を掛けた後に当てる", () => {
    const regimen = regimenOf([step(1, [1], [drug(1, OX, "bsa", 100, "mg", 150)])]);
    const [{ drugs }] = planSteps(regimen, BODY, FACTORS);
    expect([drugs[0].amount, drugs[0].capped, ratioOf(drugs[0])]).toEqual(["150", true, 100]);
    const reduced = withDoseRatio(drugs[0], "80");
    expect([reduced.amount, reduced.capped]).toEqual(["134.4", false]);
  });

  it("AUC と固定量も体格・GFR の変更で率を保つ", () => {
    const regimen = regimenOf([
      step(1, [1], [drug(1, CBDCA, "auc", 5, "mg"), drug(2, LV, "fixed", 100, "mg"), drug(3, SALINE, "unit", 1, "瓶")]),
    ]);
    const steps = change(
      change(planSteps(regimen, BODY, FACTORS), 1, (d) => ({ ...d, amount: "460" })),
      2,
      (d) => ({ ...d, amount: "50" }),
    );
    expect(amounts(steps)[0]).toBe("460");
    expect(ratios(steps)).toEqual([80, 50, 100]);
    const next = replanSteps(steps, SMALLER, FACTORS);
    expect(amounts(next).slice(0, 2)).toEqual(["280", "50"]);
    expect(ratios(next)).toEqual([80, 50, 100]);
  });

  it("体格が無くても換算のある薬剤は力価で入れる", () => {
    const [{ drugs }] = planSteps(FOLFOX, { bsa: null, weight: null, gfr: null }, FACTORS);
    expect([drugs[0].input, drugs[0].amount]).toEqual(["amount", ""]);
    expect(planPacks({ ...drugs[0], amount: "120" })).toBe("1.2");
  });
});

describe("標準量を超える投与量の警告", () => {
  const warn = (steps: RegimenStepPlan[], body = BODY) => regimenDoseAdvisories(steps, body, FACTORS);

  it("標準量と 10% 以内の増量では出ない", () => {
    expect(warn(plain)).toEqual([]);
    expect(warn(change(plain, 3, (d) => ({ ...d, amount: "735" })))).toEqual([]);
  });

  it("桁の打ち間違いを拾う", () => {
    const [advisory, ...rest] = warn(change(plain, 3, (d) => ({ ...d, amount: "6720" })));
    expect(rest).toEqual([]);
    expect(advisory).toMatchObject({ kind: "regimen-dose", severity: "warning", scope: { rp: 2, line: 0 } });
    expect(advisory.message).toContain("1000%");
  });

  it("上限値の超過と、製剤数で入れた補液も拾う", () => {
    const regimen = regimenOf([
      step(1, [1], [drug(1, OX, "bsa", 100, "mg", 150), drug(2, "620000009", "unit", 1, "瓶")]),
    ]);
    const steps = planSteps(regimen, BODY, FACTORS);
    expect(warn(steps)).toEqual([]);
    const over = change(
      change(steps, 1, (d) => ({ ...d, amount: "155" })),
      2,
      (d) => ({ ...d, packs: "10" }),
    );
    expect(warn(over).map((a) => a.message)).toEqual([
      "薬剤1 の投与量 155 mg が上限 150 mg を超えています",
      "薬剤2 の投与量 10 瓶 が標準量 1 瓶 の 1000% です",
    ]);
  });

  it("前クールの量を引き継いだまま腎機能が落ちたときに出る", () => {
    const regimen = regimenOf([step(1, [1], [drug(1, CBDCA, "auc", 5, "mg")])]);
    const doses = [dose(1, CBDCA, 575)];
    const carried = planSteps(regimen, SMALLER, FACTORS, { doses });
    expect(amounts(carried)).toEqual(["575"]);
    expect(warn(carried, SMALLER)).toHaveLength(1);
    expect(warn(carried, BODY)).toEqual([]);
  });
});

function dose(drugId: number, medicineCode: string, amount: number, extra: Partial<PreviousDose> = {}): PreviousDose {
  return { drugId, medicineCode, ratio: 100, amount, unit: "mg", packs: null, ordered: null, ...extra };
}

describe("前クールの引き継ぎ", () => {
  it("体格を変えても量を動かさず、1 剤の率を変えても他の薬は前クールのまま", () => {
    const doses = [dose(1, OX, 142.8), dose(2, LV, 336), dose(3, FU, 672), dose(4, FU, 4032)];
    const carried = planSteps(FOLFOX, SMALLER, FACTORS, { doses });
    expect(amounts(replanSteps(carried, SMALLER, FACTORS))).toEqual(["142.8", "336", "672", "4032"]);
    const reduced = change(carried, 1, (d) => withDoseRatio(d, "80"));
    expect(amounts(replanSteps(reduced, SMALLER, FACTORS))).toEqual(["114.24", "336", "672", "4032"]);
  });

  it("いまの体格で出し直しても減量の率は残る", () => {
    const doses = [dose(1, OX, 114.24, { ratio: 80 }), dose(2, LV, 336)];
    const carried = planSteps(FOLFOX, SMALLER, FACTORS, { doses });
    const released = replanSteps(carried, SMALLER, FACTORS, { release: true });
    expect(amounts(released)).toEqual(["105.4", "310", "620", "3720"]);
    expect(ratios(released)[0]).toBe(80);
  });

  it("オーダーに載っている量を採り、率も合わせる", () => {
    const doses = [
      dose(1, OX, 142.8, { ordered: { value: 110, unit: "mg" } }),
      // 製剤数に替えただけ(336 mg = 3.36 瓶)なら記録の力価のまま。
      dose(2, LV, 336, { ordered: { value: 3.36, unit: "瓶" } }),
      dose(3, FU, 672, { ordered: { value: 0.5, unit: "瓶" } }),
    ];
    const carried = planSteps(FOLFOX, BODY, FACTORS, { doses });
    expect(amounts(carried).slice(0, 3)).toEqual(["110", "336", "500"]);
    expect(ratios(carried).slice(0, 3)).toEqual([77, 100, 74]);
  });

  it("消した急速静注に持続点滴の量を入れない", () => {
    const carried = planSteps(FOLFOX, BODY, FACTORS, { doses: [dose(4, FU, 3000, { ratio: 74 })] });
    expect(amounts(carried).slice(2)).toEqual(["672", "3000"]);
  });

  it("薬剤 id が変わったマスタでは医薬品コードの並びで当て、件数が合わなければ当てない", () => {
    const both = [dose(103, FU, 600), dose(104, FU, 3600)];
    expect(amounts(planSteps(FOLFOX, BODY, FACTORS, { doses: both })).slice(2)).toEqual(["600", "3600"]);
    expect(amounts(planSteps(FOLFOX, BODY, FACTORS, { doses: [both[1]] })).slice(2)).toEqual(["672", "4032"]);
  });
});

const REQUESTER = {} as Parameters<typeof buildRegimenApplicationBundle>[3];

/** レジメンを適用した日オーダー(id を振ったもの)。 */
function appliedOrder(steps = plain, regimen = FOLFOX): RegimenDayOrder {
  const values: RegimenApplyValues = {
    startDate: "2026-12-01",
    firstCycle: 1,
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
    carryOver: false,
    steps,
  };
  const resources = (buildRegimenApplicationBundle(values, regimen, "p1", REQUESTER).entry ?? []).map((e) => e.resource!);
  const serviceRequest = {
    ...(resources.find((r) => r.resourceType === "ServiceRequest" && regimenOrderOf(r as fhir4.ServiceRequest)) as fhir4.ServiceRequest),
    id: "sr1",
  };
  const medicationRequests = resources
    .filter((r): r is fhir4.MedicationRequest => r.resourceType === "MedicationRequest")
    .map((mr, i) => ({ ...mr, id: `mr${i + 1}` }));
  return {
    kind: "injection",
    serviceRequest,
    medicationRequests,
    ref: regimenOrderOf(serviceRequest)!,
    date: "2026-12-01",
    status: "requested",
  };
}

/** 注射の編集フォームで直して保存した日オーダー。 */
function edited(order: RegimenDayOrder, change: (values: InjectionFormValues) => InjectionFormValues): RegimenDayOrder {
  const values = change(parseInjectionForm(order.serviceRequest, order.medicationRequests));
  const ids = order.medicationRequests.map((mr) => mr.id!);
  const bundle = buildInjectionUpdateBundle(values, "p1", order.serviceRequest, ids, REQUESTER);
  const entries = preserveRegimenStamp(bundle.entry ?? [], order.serviceRequest, order.medicationRequests);
  const resources = entries.flatMap((e) => (e.resource ? [e.resource] : []));
  const serviceRequest = resources.find((r) => r.resourceType === "ServiceRequest") as fhir4.ServiceRequest;
  return {
    ...order,
    serviceRequest,
    medicationRequests: resources.filter((r): r is fhir4.MedicationRequest => r.resourceType === "MedicationRequest"),
    ref: regimenOrderOf(serviceRequest)!,
  };
}

function withDose(rp: number, value: string) {
  return (values: InjectionFormValues): InjectionFormValues => ({
    ...values,
    rps: values.rps.map((r, i) => (i === rp ? { ...r, medicines: r.medicines.map((m) => ({ ...m, dose: value })) } : r)),
  });
}

const dosesOf = (order: RegimenDayOrder) =>
  order.medicationRequests.map((mr) => {
    const record = regimenDoseOf(mr);
    return record && [record.drugId, record.amount, record.ratio, record.packs];
  });

describe("日オーダーの編集", () => {
  it("減らした量が拡張・コメント・減量の印と、次クールの初期値に載る", () => {
    const order = edited(appliedOrder(), withDose(0, "110"));
    expect(dosesOf(order)[0]).toEqual([1, 110, 77, 1.1]);
    expect(order.medicationRequests[0].note?.[0].text).toBe("≒ 1.1 瓶（77%）");
    expect(order.ref.reduction).toBe("理由の記載なし");

    const previous = previousCycleOf([order], 2)!;
    expect(previous.reduction).toBe("");
    expect(amounts(planSteps(FOLFOX, BODY, FACTORS, previous))).toEqual(["110", "336", "672", "4032"]);
  });

  it("量を変えない編集では何も変わらない", () => {
    const order = appliedOrder();
    const next = edited(order, (values) => values);
    expect(dosesOf(next)).toEqual(dosesOf(order));
    expect(next.ref.reduction).toBe("");
  });

  it("RP を消しても、残った薬の記録は動かない", () => {
    const order = edited(appliedOrder(), (values) => ({ ...values, rps: values.rps.slice(1) }));
    expect(dosesOf(order).map((d) => d?.slice(0, 2))).toEqual([
      [2, 336],
      [3, 672],
      [4, 4032],
    ]);
    // 消した薬は、次クールでは標準量に戻る。
    expect(amounts(planSteps(FOLFOX, BODY, FACTORS, previousCycleOf([order], 2)))).toEqual(["142.8", "336", "672", "4032"]);
  });

  it("消して入れ直した同じ薬には写し、別の薬に選び直した行には写さない", () => {
    const order = edited(appliedOrder(), (values) => ({
      ...values,
      rps: values.rps.map((rp, i) => ({
        ...rp,
        medicines: rp.medicines.map((m) => {
          if (i === 0) return { ...m, id: undefined };
          if (i !== 1) return m;
          return { ...m, medicine: { ...m.medicine!, medicine_code: "629999999", yj_code: "9999999X9999" } };
        }),
      })),
    }));
    expect(dosesOf(order).map((d) => d?.[0] ?? null)).toEqual([1, null, 3, 4]);
  });

  it("移動では投与量の記録も減量の印もそのまま", () => {
    const order = appliedOrder(change(plain, 1, (d) => withDoseRatio(d, "80")));
    const entries = buildRegimenMoveBundle([order], 7, "p1").entry ?? [];
    const moved = entries.flatMap((e) =>
      e.resource?.resourceType === "MedicationRequest" ? [e.resource as fhir4.MedicationRequest] : [],
    );
    expect(moved.map((mr) => regimenDoseOf(mr)?.amount)).toEqual([114.24, 336, 672, 4032]);
    expect(moved[0].note).toEqual(order.medicationRequests[0].note);
  });
});

describe("前クールの量の選び方", () => {
  const day = (n: number, amount: string, status: RegimenDayOrder["status"] = "completed"): RegimenDayOrder => {
    const order = edited(appliedOrder(), withDose(0, amount));
    return { ...order, ref: { ...order.ref, day: n }, date: `2026-12-${String(n).padStart(2, "0")}`, status };
  };
  const first = (orders: RegimenDayOrder[]) =>
    amounts(planSteps(FOLFOX, BODY, FACTORS, previousCycleOf(orders, 2)))[0];

  it("同じ薬が複数の日にあれば、中止していない最後の日の量を採る", () => {
    expect(first([day(8, "110"), day(1, "142.8")])).toBe("110");
    expect(first([day(1, "142.8"), day(8, "110"), day(15, "90", "cancelled")])).toBe("110");
    expect(first([day(1, "120", "cancelled")])).toBe("120");
  });
});
