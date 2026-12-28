import { describe, expect, it } from "vitest";
import { releaseItems } from "./orderItemSelection";

const line = (code: string, parentCode = "") => ({ code, parentCode });
const sets: Record<string, string[]> = { A: ["x", "y"], B: ["y", "z"], C: ["B"] };
const membersOf = (code: string) => sets[code] ?? [];

describe("releaseItems", () => {
  it("セットを外すと構成項目も外れる", () => {
    expect(releaseItems([line("A"), line("x", "A"), line("y", "A"), line("w")], ["A"], membersOf)).toEqual([
      line("w"),
    ]);
  });

  it("残っているセットの構成項目は、そちらにぶら下げ直して残す", () => {
    const lines = [line("A"), line("x", "A"), line("y", "A"), line("B"), line("z", "B")];
    expect(releaseItems(lines, ["A"], membersOf)).toEqual([line("y", "B"), line("B"), line("z", "B")]);
  });

  it("残した項目がセットなら、その下も残す", () => {
    const lines = [line("P"), line("B", "P"), line("z", "B"), line("C")];
    expect(releaseItems(lines, ["P"], membersOf)).toEqual([line("B", "C"), line("z", "B"), line("C")]);
  });

  it("外すと指定した項目は、残っているセットの構成項目でも外れる", () => {
    const lines = [line("A"), line("x", "A"), line("y", "A"), line("B"), line("z", "B")];
    expect(releaseItems(lines, ["y"], membersOf).map((l) => l.code)).toEqual(["A", "x", "B", "z"]);
    expect(releaseItems(lines, ["A", "B"], membersOf)).toEqual([]);
  });
});
