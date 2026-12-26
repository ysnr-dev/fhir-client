import { describe, expect, it } from "vitest";
import { medicine } from "./injectionTestSupport";
import { emptyMedicineLine, emptyRp, type PrescriptionFormValues } from "./prescriptionHelpers";
import { isChangedDispenseLine } from "./rxDispenseHelpers";

const line = (code: string, dose: string) => ({ ...emptyMedicineLine, medicine: medicine(code, code, "錠"), dose });

function values(lines: ReturnType<typeof line>[], doseDays = "7"): PrescriptionFormValues {
  return {
    setting: "outpatient",
    category: "internal",
    startDate: "2026-12-26",
    comment: "",
    problem: null,
    doseBasis: "daily",
    rps: [{ ...emptyRp, doseDays, medicines: lines }],
  };
}

describe("調剤で処方から変えた行", () => {
  const ordered = values([line("A", "3"), line("B", "1")]);

  it("処方どおりの行は変更と数えない", () => {
    expect(isChangedDispenseLine(ordered, ordered, 0, 0)).toBe(false);
    expect(isChangedDispenseLine(values([line("A", "3.0"), line("B", "1")]), ordered, 0, 0)).toBe(false);
  });

  it("銘柄・用量を変えた行だけを拾う", () => {
    const changed = values([line("C", "3"), line("B", "1")]);
    expect([0, 1].map((i) => isChangedDispenseLine(changed, ordered, 0, i))).toEqual([true, false]);
    expect(isChangedDispenseLine(values([line("A", "3"), line("B", "2")]), ordered, 0, 1)).toBe(true);
  });

  it("日数を変えると RP の全部の行を拾う", () => {
    const changed = values([line("A", "3"), line("B", "1")], "14");
    expect([0, 1].map((i) => isChangedDispenseLine(changed, ordered, 0, i))).toEqual([true, true]);
  });

  it("換算できずに空で始まった用量を入れただけの行は拾わない", () => {
    expect(isChangedDispenseLine(values([line("A", "3")]), values([line("A", "")]), 0, 0)).toBe(false);
  });
});
