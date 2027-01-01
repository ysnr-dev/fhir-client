import { describe, expect, it } from "vitest";
import { foldAtLine, mergeLines } from "./foldLines";

// 高さ 16px の文字が 20px おきに並ぶ本文。
const lines = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ top: i * 20, bottom: i * 20 + 16 }));

describe("mergeLines", () => {
  it("横に並んだ箱を 1 行にまとめる", () => {
    expect(
      mergeLines([
        { top: 0, bottom: 16 },
        { top: 2, bottom: 15 },
        { top: 20, bottom: 36 },
      ]),
    ).toEqual([
      { top: 0, bottom: 16 },
      { top: 20, bottom: 36 },
    ]);
  });

  it("行間が狭く僅かに重なる行は分けたままにする", () => {
    expect(
      mergeLines([
        { top: 0, bottom: 18 },
        { top: 16, bottom: 34 },
      ]),
    ).toHaveLength(2);
  });
});

describe("foldAtLine", () => {
  it("すべて収まるなら折りたたまない", () => {
    expect(foldAtLine(lines(5), 96)).toBeNull();
  });

  it("途中で切れる行の手前で折りたたみ、隠れる行を数える", () => {
    expect(foldAtLine(lines(10), 90)).toEqual({ height: 76, hiddenLines: 6 });
  });

  it("先頭の画像が上限より高いときは上限で切る", () => {
    expect(foldAtLine([{ top: 0, bottom: 300 }, { top: 304, bottom: 320 }], 220)).toEqual({
      height: 220,
      hiddenLines: 2,
    });
  });
});
