// 歯の部位の象限表記(Zsigmondy 式)。右上 765┘、左上 └12、右下 7┐、左下 ┌7。4 本以上続く歯は 7−4┘、
// 正中をまたいで 4 本以上続く歯は正中の線の両側に範囲の横棒を付けた 4−┘└−4。
// 並びは歯式図と同じく患者の右が左で、右側は遠心→近心、左側は近心→遠心(どちらも正中へ向かって線)。

import { isSupernumerary, sortToothCodes, toothDefOf, toothLabel } from "./oralExamHelpers";

/**
 * 象限の表記の区切り。範囲(「7−4」)は 1 つで 1 区切り、範囲の間の 1 本ずつの歯はまとめて 1 区切り。
 * 区切りの間は「,」で分ける(┌1−4,67)。
 */
export type ToothNotationSegment = string[];

/** 片方の顎の表記。 */
export interface JawNotation {
  right: ToothNotationSegment[];
  left: ToothNotationSegment[];
  /** 正中をまたいで続く歯があるか。あれば right の最後が「4−」、left の最初が「−4」。 */
  crossing: boolean;
}

export interface ToothNotationGroups {
  upper: JawNotation;
  lower: JawNotation;
}

export const SEGMENT_SEPARATOR = ",";

/** 連続する歯をまとめる本数(4 本以上は「7−4」)。 */
const RANGE_MIN = 4;
export const RANGE_MARK = "−";
/** 文字だけの表記の範囲の印(「右上7〜4」)。 */
const TEXT_RANGE_MARK = "〜";

interface QuadrantTooth {
  label: string;
  position: number;
  deciduous: boolean;
  supernumerary: boolean;
}

/** 隣り合う歯か(同じ歯列で位置が 1 つ違い。過剰歯は続きにしない)。 */
function adjacent(a: QuadrantTooth, b: QuadrantTooth): boolean {
  return (
    !a.supernumerary && !b.supernumerary && a.deciduous === b.deciduous && Math.abs(a.position - b.position) === 1
  );
}

/** 表示順の歯を、4 本以上の連続は「最初−最後」の区切りに、それ以外は 1 本ずつ並べた区切りにする。 */
function compress(teeth: QuadrantTooth[]): ToothNotationSegment[] {
  const segments: ToothNotationSegment[] = [];
  let singles: string[] = [];
  let start = 0;
  for (let i = 1; i <= teeth.length; i++) {
    if (i < teeth.length && adjacent(teeth[i - 1], teeth[i])) continue;
    const run = teeth.slice(start, i);
    if (run.length >= RANGE_MIN) {
      if (singles.length) segments.push(singles);
      singles = [];
      segments.push([`${run[0].label}${RANGE_MARK}${run[run.length - 1].label}`]);
    } else {
      singles.push(...run.map((t) => (t.supernumerary ? `${t.label}+` : t.label)));
    }
    start = i;
  }
  if (singles.length) segments.push(singles);
  return segments;
}

/** 正中から続く歯の本数(right は末尾から、left は先頭から数える)。 */
function midlineRunLength(teeth: QuadrantTooth[], fromEnd: boolean): number {
  const ordered = fromEnd ? [...teeth].reverse() : teeth;
  if (!ordered.length || ordered[0].supernumerary || ordered[0].position !== 1) return 0;
  let length = 1;
  while (length < ordered.length && adjacent(ordered[length - 1], ordered[length])) length++;
  return length;
}

/** 片方の顎。正中をまたいで 4 本以上続けば、両端の歯に正中へ向かう範囲の横棒を付ける(4−1┘└1−4 → 4−┘└−4)。 */
function jawNotation(right: QuadrantTooth[], left: QuadrantTooth[]): JawNotation {
  const rightRun = midlineRunLength(right, true);
  const leftRun = midlineRunLength(left, false);
  const sameDentition = rightRun > 0 && leftRun > 0 && right[right.length - 1].deciduous === left[0].deciduous;
  if (!sameDentition || rightRun + leftRun < RANGE_MIN) {
    return { right: compress(right), left: compress(left), crossing: false };
  }
  return {
    right: [...compress(right.slice(0, right.length - rightRun)), [`${right[right.length - rightRun].label}${RANGE_MARK}`]],
    left: [[`${RANGE_MARK}${left[leftRun - 1].label}`], ...compress(left.slice(leftRun))],
    crossing: true,
  };
}

/**
 * 顎ごと・左右ごとの表記(永久歯 1〜8・乳歯 A〜E、近傍過剰歯は「+」を付ける)を表示順に。
 * 4 本以上続く歯は「7−4」のようにまとめ、正中をまたいで続く歯は「4−┘└−4」にする。
 */
export function toothNotationGroups(codes: string[]): ToothNotationGroups {
  const teeth: Record<"upperRight" | "upperLeft" | "lowerRight" | "lowerLeft", QuadrantTooth[]> = {
    upperRight: [],
    upperLeft: [],
    lowerRight: [],
    lowerLeft: [],
  };
  for (const code of sortToothCodes([...new Set(codes)])) {
    const def = toothDefOf(code);
    if (!def) continue;
    const key = def.upper ? (def.right ? "upperRight" : "upperLeft") : def.right ? "lowerRight" : "lowerLeft";
    teeth[key].push({
      label: def.label,
      position: def.position,
      deciduous: def.deciduous,
      supernumerary: isSupernumerary(code),
    });
  }
  return {
    upper: jawNotation(teeth.upperRight, teeth.upperLeft),
    lower: jawNotation(teeth.lowerRight, teeth.lowerLeft),
  };
}

/** 正中をまたいで左右同じ番号まで続く歯だけの顎なら、その番号(「7〜7」の 7)。 */
function symmetricSpan({ right, left, crossing }: JawNotation): string | undefined {
  if (!crossing || right.length !== 1 || left.length !== 1) return undefined;
  const from = right[0][0].slice(0, -RANGE_MARK.length);
  return left[0][0].slice(RANGE_MARK.length) === from ? from : undefined;
}

/**
 * 象限の名前で書いた表記(文書・CSV など線を引けない出力先用)。「右上765・左上12」「右上7〜4,2」、
 * 正中をまたいで続く歯は「右上4〜左上2」。象限の間は「・」で区切る。
 * 正中をまたいで左右同じ番号まで続く歯だけの顎は「上顎7〜7」、上下とも同じなら「上下顎7〜7」。
 */
export function toothNotationText(codes: string[]): string {
  const g = toothNotationGroups(codes);
  const text = (segments: ToothNotationSegment[]) =>
    segments
      .map((segment) => segment.join(""))
      .join(SEGMENT_SEPARATOR)
      .replaceAll(RANGE_MARK, TEXT_RANGE_MARK);
  const span = (tooth: string) => `${tooth}${TEXT_RANGE_MARK}${tooth}`;
  const upperSpan = symmetricSpan(g.upper);
  if (upperSpan && upperSpan === symmetricSpan(g.lower)) return `上下顎${span(upperSpan)}`;
  const jaw = (notation: JawNotation, jawName: string, rightName: string, leftName: string): string[] => {
    const { right, left, crossing } = notation;
    if (!crossing) {
      return [right.length ? `${rightName}${text(right)}` : "", left.length ? `${leftName}${text(left)}` : ""];
    }
    const symmetric = symmetricSpan(notation);
    if (symmetric) return [`${jawName}${span(symmetric)}`];
    const from = right[right.length - 1][0].slice(0, -RANGE_MARK.length);
    const to = left[0][0].slice(RANGE_MARK.length);
    const rightRest = right.slice(0, -1);
    const leftRest = left.slice(1);
    return [
      rightRest.length ? `${rightName}${text(rightRest)}` : "",
      `${rightName}${from}${TEXT_RANGE_MARK}${leftName}${to}`,
      leftRest.length ? `${leftName}${text(leftRest)}` : "",
    ];
  };
  return [...jaw(g.upper, "上顎", "右上", "左上"), ...jaw(g.lower, "下顎", "右下", "左下")].filter(Boolean).join("・");
}

/** 読み上げ・ツールチップ用(「右上7、右上6」)。 */
export function toothNotationLabel(codes: string[]): string {
  return sortToothCodes([...new Set(codes)]).map(toothLabel).join("、");
}
