import { describe, expect, it } from "vitest";
import type { DrugDoseRule, DrugInteraction, RegimenDetail, RegimenDrug, RegimenStep } from "../api/masterClient";
import { advisoryOrderItemsOf } from "./advisoryRuleHelpers";
import { buildDrugCheckWarnings } from "./drugCheckHelpers";
import { buildMedicationWarnings, checkByGroups } from "./medicationSafetyHelpers";
import type { MedicationCheckRp } from "./prescriptionCheckHelpers";
import { regimenCheckRps, regimenDayGroups, regimenEndDate } from "./regimenDrugCheckHelpers";
import { planSteps, type DoseFactorMap, type RegimenStepPlan } from "./regimenOrderHelpers";

const BODY = { bsa: 1.64, weight: 60 };

/** 1 瓶 = 100 mg。力価で量を出すのに要る。 */
const FACTORS: DoseFactorMap = new Map(
  [1, 2, 3, 4].map((id) => [`62000000${id}`, new Map([["mg", 100]])]),
);

function drug(id: number, yj: string, value: number, unit: string, extra: Partial<RegimenDrug> = {}) {
  return {
    id,
    drug_role: "anticancer",
    medicine_code: `62000000${id}`,
    dose_basis: "fixed",
    dose_value: String(value),
    dose_unit: unit,
    dose_max: null,
    resolved_name: `薬剤${id}`,
    resolved_unit_name: "瓶",
    dosage_form: "4",
    yj_code: yj,
    yakka_code: yj,
    ...extra,
  } as RegimenDrug;
}

function step(days: number[], drugs: RegimenDrug[], extra: Partial<RegimenStep> = {}) {
  return { name: "", days, usage_type: "drip", infusion_minutes: null, dose_days: null, drugs, ...extra } as RegimenStep;
}

function plansOf(steps: RegimenStep[]): RegimenStepPlan[] {
  return planSteps({ steps } as RegimenDetail, BODY, FACTORS);
}

const OX = "4291410A2017";
const FU = "4223401A4037";
const CAPE = "4223005F1049";

const drip = step([1], [drug(1, OX, 100, "mg")], { infusion_minutes: 120 });
const oral = step([1], [drug(2, CAPE, 3000, "mg", { dosage_form: "1" })], { usage_type: "oral", dose_days: 14 });
const day8 = step([8], [drug(3, FU, 500, "mg")], { usage_type: "one-shot" });
const day15 = step([15], [drug(4, FU, 500, "mg")]);

describe("同じ日に入るステップの組", () => {
  it("投与日ごとに集め、内服は投与日数のあいだ続くものとして数える", () => {
    expect(regimenDayGroups(plansOf([drip, oral, day8, day15]))).toEqual([[0, 1], [1, 2], [3]]);
  });

  it("同じ組は 1 つにまとめる", () => {
    const weekly = [step([1, 8, 15], [drug(1, OX, 1, "mg")]), step([1, 8, 15], [drug(2, FU, 1, "mg")])];
    expect(regimenDayGroups(plansOf(weekly))).toEqual([[0, 1]]);
  });
});

describe("照合する期間の終わり", () => {
  it("最後のクールの最後の投与日。内服は飲み終わる日まで", () => {
    expect(regimenEndDate(plansOf([drip, day8]), "2026-12-01", 21, 1)).toBe("2026-12-08");
    expect(regimenEndDate(plansOf([drip, oral]), "2026-12-01", 21, 2)).toBe("2027-01-04");
    expect(regimenEndDate([], "", 21, 1)).toBe("");
  });
});

describe("薬剤チェックに渡す RP", () => {
  it("ステップごとに種別・場所・薬価基準コードを持つ", () => {
    const rps = regimenCheckRps(plansOf([drip, oral]), "outpatient", "external");
    expect(rps.map((rp) => [rp.label, rp.orderKind, rp.dispensing])).toEqual([
      ["ステップ 1", "injection", "internal"],
      ["ステップ 2", "prescription", "external"],
    ]);
    expect(rps[0].medicines[0].medicine).toMatchObject({ yj_code: OX, yakka_code: OX });
  });

  it("休薬の薬剤は薬を抜き、行の位置は動かさない", () => {
    const plans = plansOf([step([1], [drug(1, OX, 100, "mg"), drug(3, FU, 500, "mg")])]);
    plans[0].drugs[0].withheld = true;
    const rps = regimenCheckRps(plans, "outpatient", "");
    expect(rps[0].medicines.map((m) => m.medicine?.yj_code ?? null)).toEqual([null, FU]);
    expect(advisoryOrderItemsOf(rps).map((item) => item.code)).toEqual([FU]);
  });

  it("46 時間の持続点滴の 1 日量は 24 時間ぶん", () => {
    const [short, long] = regimenCheckRps(
      plansOf([
        step([1], [drug(1, FU, 4600, "mg")], { infusion_minutes: 120 }),
        step([1], [drug(2, FU, 4600, "mg")], { infusion_minutes: 46 * 60 }),
      ]),
      "outpatient",
      "",
    );
    expect(short.medicines[0].dose?.daily).toBe(4600);
    expect(long.medicines[0].dose?.daily).toBeCloseTo(2400);
  });
});

describe("レジメンの照合", () => {
  const nothingActive = { active: [], startDate: "2026-12-01", endDate: "2026-12-15" };
  const interaction = { id: 1, code_a: "4291410", name_a: "A", code_b: "4223", name_b: "B", severity: "caution", note: null };

  function interactions(rps: MedicationCheckRp[], groups: number[][]) {
    return checkByGroups(rps, groups, (group) =>
      buildDrugCheckWarnings({
        ...nothingActive,
        rps: group,
        interactions: [interaction as DrugInteraction],
        doseRules: [] as DrugDoseRule[],
        patient: { age: null, weight: null, egfr: null, ccr: null },
        conversions: undefined,
      }),
    ).map((rp) => rp.map((line) => line.map((w) => w.text)));
  }

  it("相互作用は同じ日に入る薬どうしだけで見て、相手のステップを名指しする", () => {
    const plans = plansOf([drip, oral, day15]);
    const found = interactions(regimenCheckRps(plans, "outpatient", "external"), regimenDayGroups(plans));
    expect(found[0][0]).toHaveLength(1);
    expect(found[0][0][0]).toContain("ステップ 2");
    expect(found[1][0]).toHaveLength(1);
    expect(found[2][0]).toEqual([]);
  });

  it("複数の日に重なる同じ警告は 1 つにまとめる", () => {
    const plans = plansOf([step([1, 8], [drug(1, OX, 1, "mg")]), step([1, 8], [drug(2, FU, 1, "mg")]), day8]);
    const groups = regimenDayGroups(plans);
    expect(groups).toHaveLength(2);
    const texts = interactions(regimenCheckRps(plans, "outpatient", ""), groups)[0][0];
    expect(new Set(texts).size).toBe(texts.length);
  });

  it("レジメンの中の同一成分は重複にしない", () => {
    const plans = plansOf([step([1], [drug(1, FU, 600, "mg")]), step([1], [drug(2, FU, 3600, "mg")])]);
    const rps = regimenCheckRps(plans, "outpatient", "");
    const base = { ...nothingActive, rps, allergies: [] };
    expect(buildMedicationWarnings({ ...base, ignoreWithin: true }).flat(2)).toEqual([]);
    expect(buildMedicationWarnings(base).flat(2).map((w) => w.text)).toEqual([
      "同一成分が ステップ 2 にもあります",
      "同一成分が ステップ 1 にもあります",
    ]);
  });
});
