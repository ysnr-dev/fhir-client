import { describe, expect, it } from "vitest";
import { staysOnPathwayDay } from "./karteUrl";
import { formsLeftBy } from "./unsavedGuard";

describe("formsLeftBy", () => {
  const pane = {};
  const day = { leavesOn: (search: string) => !staysOnPathwayDay(search, "a1") };
  const at = (search: string, pathname = "/patients/p1/karte") => ({ pathname, search });
  const here = at("?tab=pathway&view=a1~day@e1");

  it("別の画面への移動では、すべてのフォームが対象になる", () => {
    const left = formsLeftBy(here, at("", "/patients"));
    expect([left(pane), left(day)]).toEqual([true, true]);
  });

  it("タブ・表示・適用の切り替えでは、日めくりだけが対象になる", () => {
    for (const search of ["?tab=karte", "?tab=pathway&view=a1~sheet", "?tab=pathway&view=a2~day@e9", "?tab=pathway"]) {
      const left = formsLeftBy(here, at(search));
      expect([left(pane), left(day)]).toEqual([false, true]);
    }
  });

  it("病日をめくる・全画面にするだけなら対象にしない", () => {
    for (const search of ["?tab=pathway&view=a1~day@e2", "?tab=pathway&view=a1~day@e1!"]) {
      expect(formsLeftBy(here, at(search))(day)).toBe(false);
    }
  });
});
