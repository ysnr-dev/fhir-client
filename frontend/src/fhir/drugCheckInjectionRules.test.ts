import { describe, expect, it } from "vitest";
import type { DrugIncompatibility, DrugRouteRule, Medicine } from "../api/masterClient";
import { buildDrugCheckWarnings, type RouteContext } from "./drugCheckHelpers";

const drug = (name: string, yj: string) =>
  ({ medicine_code: name, name, unit_name: "管", yj_code: yj, dosage_form: "4" }) as Medicine;
const phenytoin = drug("フェニトイン", "1132400A1034");
const glucose = drug("ブドウ糖", "3231401A1012");
const saline = drug("生理食塩液", "3311401A9110");

const pair = (patch: Partial<DrugIncompatibility> = {}): DrugIncompatibility => ({
  id: 1, code_a: "1132400", name_a: "フェニトイン", code_b: "3231", name_b: "糖類剤", severity: "contraindicated",
  note: "結晶が析出", ...patch,
});
const routeRule = (patch: Partial<DrugRouteRule> = {}): DrugRouteRule => ({
  id: 1, code: "1132400", name: "フェニトイン", routes: ["IM"], severity: "contraindicated", note: null, ...patch,
});

function check(
  rps: { medicines: Medicine[]; route?: RouteContext }[],
  rules: { incompatibilities?: DrugIncompatibility[]; routeRules?: DrugRouteRule[] },
) {
  return buildDrugCheckWarnings({
    rps: rps.map((rp) => ({ medicines: rp.medicines.map((medicine) => ({ medicine })), route: rp.route })),
    active: [],
    interactions: [],
    doseRules: [],
    patient: { age: null, egfr: null, ccr: null, weight: null },
    conversions: undefined,
    ...rules,
  }).map((rp) => rp.map((line) => line.map((w) => [w.kind, w.high, w.text])));
}

describe("配合変化", () => {
  it("同じ RP に入れた組み合わせだけ、両方の行に出す", () => {
    const rules = { incompatibilities: [pair()] };
    expect(check([{ medicines: [phenytoin, glucose, saline] }], rules)).toEqual([
      [
        [["compatibility", true, "配合不可: ブドウ糖（同じ RP）"]],
        [["compatibility", true, "配合不可: フェニトイン（同じ RP）"]],
        [],
      ],
    ]);
    expect(check([{ medicines: [phenytoin] }, { medicines: [glucose] }], rules)).toEqual([[[]], [[]]]);
  });

  it("配合注意は表示だけにする", () => {
    expect(
      check([{ medicines: [glucose, phenytoin] }], { incompatibilities: [pair({ severity: "caution" })] })[0][0],
    ).toEqual([["compatibility", false, "配合注意: フェニトイン（同じ RP）"]]);
  });
});

describe("投与経路", () => {
  const line = (route: RouteContext | undefined, ...routeRules: DrugRouteRule[]) =>
    check([{ medicines: [phenytoin], route }], { routeRules })[0][0];

  it("規則の経路に当たったときだけ出し、経路が決まる前は出さない", () => {
    expect(line({ routeCode: "IM", oneShot: true }, routeRule())).toEqual([
      ["route", true, "投与不可の経路: 筋肉内"],
    ]);
    expect(line({ routeCode: "IV", oneShot: true }, routeRule())).toEqual([]);
    expect(line({ routeCode: "", oneShot: true }, routeRule())).toEqual([]);
    expect(line(undefined, routeRule())).toEqual([]);
  });

  it("静脈内のワンショットだけの規則は点滴に当てず、静脈内の規則は両方に当てる", () => {
    const push = routeRule({ routes: ["IV:one-shot"] });
    expect(line({ routeCode: "IV", oneShot: true }, push)).toEqual([
      ["route", true, "投与不可の経路: 静脈内（ワンショット）"],
    ]);
    expect(line({ routeCode: "IV", oneShot: false }, push)).toEqual([]);
    expect(line({ routeCode: "IV", oneShot: false }, routeRule({ routes: ["IV"] }))).toHaveLength(1);
  });

  it("複数の規則が当たったら重い方の区分で 1 行にする", () => {
    expect(
      line(
        { routeCode: "IM", oneShot: true },
        routeRule({ code: "1132", severity: "caution" }),
        routeRule({ id: 2 }),
      ),
    ).toEqual([["route", true, "投与不可の経路: 筋肉内"]]);
  });
});
