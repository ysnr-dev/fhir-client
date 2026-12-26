import { describe, expect, it } from "vitest";
import { injectionDayRps, injectionDuplicateAdvisories } from "./injectionDuplicateHelpers";
import { injectionValues, medicine, rpValues, savedInjection } from "./injectionTestSupport";

const saline = medicine("100", "生理食塩液", "袋");
const antibiotic = medicine("200", "セファゾリン", "瓶");
const saved = savedInjection(
  injectionValues("2026-12-27", [rpValues([saline, antibiotic], ["08:00", "20:00"])], "2026-12-29"),
);
const existing = injectionDayRps(
  saved.map((day) => day.order),
  saved.flatMap((day) => day.mrs),
);
const check = (codes: (string | null)[], times: string[], dates: string[], excludeOrderId?: string) =>
  injectionDuplicateAdvisories([{ codes, names: [], times }], dates, existing, excludeOrderId).map((a) => [a.severity, a.message]);

describe("同じ注射の二重登録", () => {
  it("同じ日・同じ薬剤の組・同じ時刻なら確認を求める(薬の並び順は問わない)", () => {
    expect(check(["200", "100"], ["08:00"], ["2026-12-28", "2026-12-29", "2026-12-30"])).toEqual([
      ["warning", "同じ注射が登録済みです: 2026-12-28〜2026-12-29（2日分） 08:00、20:00"],
    ]);
  });

  it("どちらかに時刻が無ければ重なるとみなし、時刻が分かれていれば表示だけにする", () => {
    expect(check(["100", "200"], [], ["2026-12-27"])[0][0]).toBe("warning");
    expect(check(["100", "200"], ["14:00"], ["2026-12-27"])).toEqual([
      ["info", "同じ薬剤の注射が別の時刻にあります: 2026-12-27 08:00、20:00"],
    ]);
  });

  it("薬剤の組が違う・日が違う・編集中のオーダー自身は出さない", () => {
    expect(check(["100"], ["08:00"], ["2026-12-27"])).toEqual([]);
    expect(check(["100", null], ["08:00"], ["2026-12-27"])).toEqual([]);
    expect(check(["100", "200"], ["08:00"], ["2026-12-30"])).toEqual([]);
    expect(check(["100", "200"], ["08:00"], ["2026-12-27"], saved[0].order.id)).toEqual([]);
  });
});
