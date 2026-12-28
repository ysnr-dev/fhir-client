import { describe, expect, it } from "vitest";
import {
  type Advisory,
  type AdvisoryOverride,
  mergeAdvisories,
  overridesOf,
  sameAdvisories,
  stackAdvisories,
} from "./advisoryHelpers";

function advisory(key: string): Advisory {
  return { key, kind: "allergy", severity: "warning", message: key };
}

function override(target: Advisory): AdvisoryOverride {
  return { advisory: target, reasonCode: "judged", reasonName: "臨床判断", text: "" };
}

describe("積んだフォームの警告", () => {
  const allergy = advisory("allergy|ceftriaxone");
  const interaction = advisory("interaction|warfarin");

  it("複数のオーダーに出た同じ警告を 1 件にまとめ、出たオーダーを積んだ順に並べる", () => {
    const rows = stackAdvisories([
      [1, [allergy]],
      [2, []],
      [3, [interaction, allergy]],
    ]);
    expect(rows).toEqual([
      { advisory: allergy, owners: [1, 3] },
      { advisory: interaction, owners: [3] },
    ]);
  });

  it("1 つのオーダーの中で重なった警告は、オーダーを 1 回だけ数える", () => {
    expect(stackAdvisories([[1, [allergy, { ...allergy, scope: { rp: 1, line: 0 } }]]])).toEqual([
      { advisory: allergy, owners: [1] },
    ]);
  });

  it("まとめて選んだ理由は、その警告の出たオーダーにだけ付ける", () => {
    const overrides = [override(allergy), override(interaction)];
    expect(overridesOf([allergy], overrides)).toEqual([override(allergy)]);
    expect(overridesOf([], overrides)).toEqual([]);
  });

  it("1 つのオーダーの警告を、同じものは 1 件にして重い順に並べる", () => {
    const info: Advisory = { ...advisory("infection"), severity: "info" };
    expect(mergeAdvisories([[info, allergy], [allergy]])).toEqual([allergy, info]);
  });

  it("組み直しただけの警告は同じとみなし、重さが変われば別とみなす", () => {
    expect(sameAdvisories([allergy], [{ ...allergy }])).toBe(true);
    expect(sameAdvisories([allergy], [{ ...allergy, severity: "info" }])).toBe(false);
    expect(sameAdvisories([allergy], [])).toBe(false);
  });
});
