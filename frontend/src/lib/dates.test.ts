import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, parseDateText, recordDateTimeOn, toDateInput } from "./dates";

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

describe("parseDateText", () => {
  it("西暦・和暦の日付を読む", () => {
    expect(parseDateText("2026-10-01")).toBe("2026-10-01");
    expect(parseDateText("2026/10/1")).toBe("2026-10-01");
    expect(parseDateText("2026年10月1日(木)")).toBe("2026-10-01");
    expect(parseDateText("令和8年10月1日")).toBe("2026-10-01");
    expect(parseDateText("令和元年５月１日")).toBe("2019-05-01");
    expect(parseDateText("昭和64年1月7日")).toBe("1989-01-07");
    expect(parseDateText("2026-10-01T00:30:00+09:00")).toBe("2026-10-01");
  });

  it("年月日のそろわない値と実在しない日付は空にする", () => {
    for (const text of ["", "2026-10", "令和8年10月", "2026-02-30", "10月1日", "2026-10-011", "未定"]) {
      expect(parseDateText(text)).toBe("");
    }
  });
});
