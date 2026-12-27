import { describe, expect, it } from "vitest";
import { addDays, toDateInput } from "./dates";

describe("toDateInput", () => {
  it("年月日を桁を揃えて並べる", () => {
    expect(toDateInput(new Date(2026, 7, 4))).toBe("2026-08-04");
  });
});

describe("addDays", () => {
  it("年の入力途中の値でも YYYY-MM-DD を保つ", () => {
    expect(addDays("0202-10-28", 1)).toBe("0202-10-29");
  });
});
