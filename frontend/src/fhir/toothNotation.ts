// 歯の部位の象限表記(Zsigmondy 式)。右上 765┘、左上 └12、右下 7┐、左下 ┌7。
// 並びは歯式図と同じく患者の右が左で、右側は遠心→近心、左側は近心→遠心(どちらも正中へ向かって線)。

import { isSupernumerary, sortToothCodes, toothDefOf, toothLabel } from "./oralExamHelpers";

export interface ToothNotationGroups {
  upperRight: string[];
  upperLeft: string[];
  lowerRight: string[];
  lowerLeft: string[];
}

/** 象限ごとの表記(永久歯 1〜8・乳歯 A〜E、近傍過剰歯は「+」を付ける)を表示順に。 */
export function toothNotationGroups(codes: string[]): ToothNotationGroups {
  const groups: ToothNotationGroups = { upperRight: [], upperLeft: [], lowerRight: [], lowerLeft: [] };
  for (const code of sortToothCodes([...new Set(codes)])) {
    const def = toothDefOf(code);
    if (!def) continue;
    const label = isSupernumerary(code) ? `${def.label}+` : def.label;
    const key = def.upper ? (def.right ? "upperRight" : "upperLeft") : def.right ? "lowerRight" : "lowerLeft";
    groups[key].push(label);
  }
  return groups;
}

/** 罫線の文字で書いた表記(CSV・帳票など線を引けない出力先用)。上顎と下顎は空白で区切る。 */
export function toothNotationText(codes: string[]): string {
  const g = toothNotationGroups(codes);
  const side = (right: string[], rightMark: string, left: string[], leftMark: string) =>
    `${right.length ? `${right.join("")}${rightMark}` : ""}${left.length ? `${leftMark}${left.join("")}` : ""}`;
  return [side(g.upperRight, "┘", g.upperLeft, "└"), side(g.lowerRight, "┐", g.lowerLeft, "┌")]
    .filter(Boolean)
    .join(" ");
}

/** 読み上げ・ツールチップ用(「右上7、右上6」)。 */
export function toothNotationLabel(codes: string[]): string {
  return sortToothCodes([...new Set(codes)]).map(toothLabel).join("、");
}
