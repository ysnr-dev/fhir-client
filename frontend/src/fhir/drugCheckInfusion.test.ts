import { describe, expect, it } from "vitest";
import type { DrugDoseRule, Medicine } from "../api/masterClient";
import type { MedicineDoseConversionMap } from "./doseConversionHelpers";
import { buildDrugCheckWarnings, type InfusionContext } from "./drugCheckHelpers";

const drug = (code: string, yj: string, unit: string) =>
  ({ medicine_code: code, name: code, unit_name: unit, yj_code: yj, dosage_form: "4" }) as Medicine;
const kcl = drug("KCL", "3319402A1020", "管");
const fluid = drug("SOL", "3311401A9110", "袋");
const powder = drug("POW", "6132400A1020", "瓶");

const conversions = {
  packUnits: new Map([
    ["KCL", "管"],
    ["SOL", "袋"],
    ["POW", "瓶"],
  ]),
  factors: new Map([
    ["KCL", new Map([["mL", 20], ["mEq", 20]])],
    ["SOL", new Map([["mL", 480]])],
  ]),
} as unknown as MedicineDoseConversionMap;

const rule = (patch: Partial<DrugDoseRule>) =>
  ({
    id: 1, code: "3319402", name: "塩化カリウム", dosage_form: "4", age_from: null, age_to: null, renal_index: null,
    renal_below: null, max_single_dose: null, max_daily_dose: null, dose_unit: "mEq", per_kg: false,
    max_cumulative_dose: null, cumulative_per_bsa: false, max_rate: null, max_concentration: null,
    concentration_per: null, max_days: null, severity: "contraindicated", message: null, ...patch,
  }) as DrugDoseRule;

const drip = (patch: Partial<InfusionContext> = {}): InfusionContext => ({
  oneShot: false, routeCode: "IV", rate: null, hours: null, ...patch,
});

function check(
  lines: [Medicine, number][],
  infusion: InfusionContext | undefined,
  patch: Partial<DrugDoseRule>,
  weight: number | null = null,
) {
  const warnings = buildDrugCheckWarnings({
    rps: [
      {
        medicines: lines.map(([medicine, single]) => ({
          medicine,
          dose: { single, daily: single, unit: medicine.unit_name ?? "" },
        })),
        infusion,
      },
    ],
    active: [],
    interactions: [],
    doseRules: [rule(patch)],
    patient: { age: null, egfr: null, ccr: null, weight: weight ? { value: weight, date: "2026-12-01" } : null },
    conversions,
  });
  return warnings[0][0].map((w) => [w.high, w.text]);
}

describe("投与速度の上限", () => {
  const limit = { max_rate: "20" };

  it("投与速度と液量から 1 時間量を出し、上限ちょうどは通す", () => {
    // KCl 40mEq を 520mL に入れる。
    const lines: [Medicine, number][] = [[kcl, 2], [fluid, 1]];
    expect(check(lines, drip({ rate: 520 }), limit)).toEqual([[true, "上限超過: 投与速度 40mEq/h > 20mEq/h"]]);
    expect(check(lines, drip({ rate: 260 }), limit)).toEqual([]);
    expect(check(lines, drip({ hours: 1, rate: 520 }), limit)[0][0]).toBe(true);
  });

  it("同じ RP の同じ薬を足し合わせる", () => {
    expect(check([[kcl, 1], [kcl, 1], [fluid, 1]], drip({ hours: 1 }), limit)).toEqual([
      [true, "上限超過: 投与速度 40mEq/h（2 剤の合計） > 20mEq/h"],
    ]);
  });

  it("体重あたりの上限は体重を掛け、体重が無ければ確認できないと出す", () => {
    const perKg = { max_rate: "0.5", per_kg: true };
    expect(check([[kcl, 2], [fluid, 1]], drip({ hours: 1 }), perKg, 50)).toEqual([
      [true, "上限超過: 投与速度 40mEq/h > 25mEq/h"],
    ]);
    expect(check([[kcl, 2]], drip({ hours: 1 }), perKg)).toEqual([
      [false, "体重が無いため、投与速度の上限 0.5mEq/kg/h を確認できません"],
    ]);
  });

  it("投与速度が無い点滴は確認できないと出し、ワンショットは要る時間で見る", () => {
    expect(check([[kcl, 1]], drip(), limit)).toEqual([
      [false, "投与速度が無いため、投与速度の上限 20mEq/h を確認できません"],
    ]);
    const oneShot = drip({ oneShot: true });
    expect(check([[kcl, 1]], oneShot, limit)).toEqual([
      [true, "上限超過: ワンショット 20mEq は 60 分以上かけて投与（上限 20mEq/h）"],
    ]);
    expect(check([[kcl, 0.1]], oneShot, limit)).toEqual([[false, "2mEq は 6 分以上かけて投与（上限 20mEq/h）"]]);
  });

  it("静脈内でない注射と、用法の分からない画面では出さない", () => {
    expect(check([[kcl, 1]], drip({ routeCode: "SC", oneShot: true }), limit)).toEqual([]);
    expect(check([[kcl, 1]], undefined, limit)).toEqual([]);
  });
});

describe("濃度の上限", () => {
  const limit = { max_concentration: "40", concentration_per: "L" as const };

  it("RP の液量で割って比べる", () => {
    expect(check([[kcl, 2], [fluid, 1]], drip({ rate: 100 }), limit)).toEqual([
      [true, "上限超過: 濃度 76.92mEq/L > 40mEq/L"],
    ]);
    expect(check([[kcl, 1], [fluid, 1]], drip({ rate: 100 }), limit)).toEqual([]);
  });

  it("換算できない薬は確認できないと出す", () => {
    expect(check([[powder, 1]], drip({ rate: 100 }), { ...limit, code: "6132400" })).toEqual([
      [false, "瓶 を mEq に換算できず、濃度の上限 40mEq/L を確認できません"],
    ]);
  });
});

describe("規則の剤形", () => {
  it("剤形区分を持たない行(保存済みのオーダー)はコードから補う", () => {
    const saved = { ...kcl, dosage_form: null };
    const oneShot = drip({ oneShot: true });
    expect(check([[saved, 1]], oneShot, { max_rate: "20" })).toHaveLength(1);
    expect(check([[saved, 1]], oneShot, { max_rate: "20", dosage_form: "1" })).toEqual([]);
  });
});
