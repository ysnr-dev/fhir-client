import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, recordDateTimeOn, toDateInput } from "./dates";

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

describe("recordDateTimeOn", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("過ぎた日はその日の今の時刻、今日と先の日は今にする", () => {
    vi.useFakeTimers({ now: new Date("2026-12-28T08:15:30+09:00") });
    expect(recordDateTimeOn("2026-11-07")).toBe("2026-11-07T08:15:00+09:00");
    expect(recordDateTimeOn("2026-12-28")).toBe("2026-12-28T08:15:30+09:00");
    expect(recordDateTimeOn("2026-12-30")).toBe("2026-12-28T08:15:30+09:00");
  });
});
