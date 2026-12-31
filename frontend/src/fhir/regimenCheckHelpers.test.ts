import { describe, expect, it } from "vitest";
import type { RegimenLabCriterion } from "../api/masterClient";
import { labResultOutcome } from "./infectionHelpers";
import { RESULT_ITEM_SYSTEM } from "./labResultHelpers";
import {
  checkLabCriteria,
  criterionRangeLabel,
  derivedKeyOf,
  regimenLabAdvisory,
  summarizeLabChecks,
  type DerivedValues,
} from "./regimenCheckHelpers";

const JLAC11 = "http://fhir-client.local/CodeSystem/jlac11";
const NO_RENAL: DerivedValues = { ccr: null, egfr: null, date: "", unavailable: "クレアチニンの結果がありません" };
const DAY = "2026-12-20";

function criterion(values: Partial<RegimenLabCriterion>): RegimenLabCriterion {
  return {
    id: 1,
    display_order: 1,
    category: "blood",
    result_item_code: null,
    analyte_code: null,
    item_name: "",
    unit: null,
    lower_limit: null,
    upper_limit: null,
    expected_result: null,
    valid_days: null,
    note: null,
    ...values,
  };
}

/** 検査結果。値は [数値, 単位] か文字列(コード型の表示名)。 */
function result(
  item: { code?: string; jlac11?: string; name: string },
  value: [number, string] | string,
  at = `${DAY}T10:00:00+09:00`,
): fhir4.Observation {
  return {
    resourceType: "Observation",
    status: "final",
    code: {
      coding: [
        ...(item.code ? [{ system: RESULT_ITEM_SYSTEM, code: item.code, display: item.name }] : []),
        ...(item.jlac11 ? [{ system: JLAC11, code: item.jlac11 }] : []),
      ],
      text: item.name,
    },
    effectiveDateTime: at,
    ...(typeof value === "string"
      ? { valueCodeableConcept: { coding: [{ display: value }] } }
      : { valueQuantity: { value: value[0], unit: value[1] } }),
  };
}

const WBC = { code: "160008010-01", jlac11: "B100200000000000A", name: "白血球数" };
const NEUT = { code: "160191510-01", name: "好中球" };
const BAND = { code: "160008210-01", name: "桿状核好中球" };
const SEG = { code: "X-1", name: "分葉核好中球" };
const ANC = criterion({ item_name: "好中球数", unit: "/μL", lower_limit: "1500" });

const check = (c: RegimenLabCriterion, observations: fhir4.Observation[], derived = NO_RENAL) =>
  checkLabCriteria([c], observations, derived, DAY)[0];

describe("好中球数", () => {
  it("名称で見分け、分画の項目とは取り違えない", () => {
    expect(["好中球数", "好中球絶対数", "ANC", "ＡＮＣ(好中球)"].map(derivedKeyOf)).toEqual(["anc", "anc", "anc", "anc"]);
    expect(["桿状核好中球数", "好中球", "BALANCE", "白血球数"].map(derivedKeyOf)).toEqual([null, null, null, null]);
  });

  it("白血球数と好中球の割合から計算し、桿状核球は足さない", () => {
    const found = check(ANC, [result(WBC, [2.5, "X10*3/μL"]), result(NEUT, [58, "%"]), result(BAND, [5, "%"])]);
    expect(found).toMatchObject({ value: "1450", unit: "/μL", date: DAY, derived: true, status: "out" });
    expect(found.note).toBe("白血球数 2.5 X10*3/μL × 好中球 58%");
  });

  it("好中球が無ければ分葉核球と桿状核球を足す。桿状核球だけでは計算しない", () => {
    const wbc = result(WBC, [2.5, "X10*3/μL"]);
    expect(check(ANC, [wbc, result(SEG, [58, "%"]), result(BAND, [5, "%"])])).toMatchObject({ value: "1575", status: "ok" });
    expect(check(ANC, [wbc, result(BAND, [5, "%"])])).toMatchObject({ value: "", status: "unknown" });
  });

  it("別の採血の分画とは組み合わせず、組になる古い採血で計算する", () => {
    const old = "2026-12-10T10:00:00+09:00";
    const newer = result(WBC, [6, "X10*3/μL"]);
    expect(check(ANC, [newer, result(NEUT, [50, "%"], old)]).note).toBe("同じ採血の好中球の分画がありません");
    expect(check(ANC, [newer, result(WBC, [4, "X10*3/μL"], old), result(NEUT, [50, "%"], old)])).toMatchObject({
      value: "2000",
      date: "2026-12-10",
      stale: true,
    });
  });

  it("好中球数そのものの結果を優先し、計算値の方が新しければ計算値を使う", () => {
    const coded = { ...ANC, result_item_code: "ANC-1" };
    const direct = (at?: string) => result({ code: "ANC-1", name: "好中球数" }, [1800, "/μL"], at);
    const pair = [result(WBC, [2.5, "X10*3/μL"]), result(NEUT, [58, "%"])];
    expect(check(coded, [direct(), ...pair])).toMatchObject({ value: "1800", derived: false });
    expect(check(coded, [direct("2026-12-01T10:00:00+09:00"), ...pair])).toMatchObject({ value: "1450", derived: true });
    expect(check(coded, [direct()])).toMatchObject({ value: "1800", derived: false });
  });

  it("基準の単位に直し、白血球数の単位が無ければ計算しない", () => {
    const thousand = { ...ANC, unit: "X10*3/μL", lower_limit: "1.5" };
    expect(check(thousand, [result(WBC, [4, "X10*3/μL"]), result(NEUT, [50, "%"])])).toMatchObject({ value: "2", status: "ok" });
    expect(check(ANC, [result(WBC, [4, ""]), result(NEUT, [50, "%"])])).toMatchObject({ value: "", status: "unknown" });
  });
});

describe("定性", () => {
  const HBS = { code: "160046810", jlac11: "V201000000000000A", name: "HBs抗原定性" };
  const negative = criterion({
    item_name: "HBs抗原",
    result_item_code: "160046810",
    analyte_code: "V2010",
    expected_result: "negative",
    valid_days: 180,
  });

  it("陰性なら適合、陽性なら基準外", () => {
    expect(criterionRangeLabel(negative)).toBe("陰性");
    expect(["陰性", "(-)", "－", "non-reactive"].map((v) => check(negative, [result(HBS, v)]).status)).toEqual(
      Array(4).fill("ok"),
    );
    expect(["陽性", "弱陽性", "1+", "(2+)", "Reactive"].map((v) => check(negative, [result(HBS, v)]).status)).toEqual(
      Array(5).fill("out"),
    );
  });

  it("読み取れない値と数値の結果は判定せず、適合に数えない", () => {
    const checks = [result(HBS, "判定保留"), result(HBS, [0.01, "IU/mL"])].map((o) => check(negative, [o]));
    expect(checks.map((c) => c.status)).toEqual(["unknown", "unknown"]);
    const summary = summarizeLabChecks(checks);
    expect(summary).toEqual({ out: 0, missing: 0, unjudged: 2, stale: 0 });
    expect(regimenLabAdvisory(summary)?.message).toBe("適応基準: 判定できない項目 2 件");
  });

  it("項目コードの違う結果は同じ分析物でも拾わず、施設コードの無い結果は分析物で拾う", () => {
    const quantitative = result({ ...HBS, code: "160046910" }, "陽性");
    expect(check(negative, [quantitative]).note).toBe("未検");
    expect(check(negative, [result({ jlac11: HBS.jlac11, name: "HBs抗原" }, "陽性")]).status).toBe("out");
  });

  it("感染症の一覧も non-reactive を陰性と読む", () => {
    expect(labResultOutcome(result(HBS, "non-reactive"))).toBe("negative");
  });
});

describe("有効日数と既定の判定", () => {
  const platelets = { jlac11: "B100300000000000A", name: "血小板数" };
  const base = criterion({ item_name: "血小板数", analyte_code: "B1003", unit: "/μL", lower_limit: "100000" });

  it("空なら 7 日、決めていればその日数を過ぎた結果を古いとする", () => {
    const at = (day: string) => [result(platelets, [150, "X10*3/μL"], `${day}T10:00:00+09:00`)];
    expect(check(base, at("2026-12-13"))).toMatchObject({ value: "150000", status: "ok", stale: false });
    expect(check(base, at("2026-12-12")).stale).toBe(true);
    expect(check({ ...base, valid_days: 28 }, at("2026-11-22")).stale).toBe(false);
    expect(check({ ...base, valid_days: 3 }, at("2026-12-16")).stale).toBe(true);
  });

  it("CCr は体格から計算した値で判定し、出せなければ理由を出す", () => {
    const ccr = criterion({ item_name: "CCr", category: "renal", unit: "mL/min", lower_limit: "50" });
    const derived = { ccr: 48.2, egfr: 60, date: DAY, unavailable: "" };
    expect(check(ccr, [], derived)).toMatchObject({ value: "48.2", unit: "mL/min", derived: true, status: "out" });
    expect(check(ccr, [])).toMatchObject({ value: "", note: "クレアチニンの結果がありません" });
  });
});
