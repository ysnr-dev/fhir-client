import { describe, expect, it } from "vitest";
import { adverseEventsBeforeCycle, type AdverseEventRecord } from "./adverseEventHelpers";

function record(id: string, cycle: number, onset: string, resolved = "", treatmentSrId = "a"): AdverseEventRecord {
  return { id, treatmentSrId, cycle, term: id, grade: 2, onset, resolved, note: "" } as unknown as AdverseEventRecord;
}

describe("次のクールを決めるときに見る有害事象", () => {
  it("前のクールの記録と、それより前から継続しているものを、継続中から並べる", () => {
    const records = [
      record("回復済み", 1, "2026-10-01", "2026-10-05"),
      record("しびれ", 1, "2026-10-03"),
      record("好中球減少", 3, "2026-11-10", "2026-11-14"),
      record("別の治療", 3, "2026-11-10", "", "b"),
    ];
    expect(adverseEventsBeforeCycle(records, "a", 4).map((r) => r.id)).toEqual(["しびれ", "好中球減少"]);
  });
});
