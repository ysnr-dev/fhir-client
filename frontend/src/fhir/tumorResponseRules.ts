import { diffDays } from "../lib/dates";

/**
 * 治療効果の判定の規則(docs/tumor-response-design.md §3)。React にも FHIR にも依らない純粋関数。
 *
 * RECIST 1.1(Eisenhauer ら 2009)の §4.3(標的・非標的の効果)と Table 1・Table 2(総合効果)をそのまま写す。
 * 計算した総合効果は提案で、確定は医師が行う。
 */

/** 総合効果・標的の効果・非標的の効果に使う値。 */
export type ResponseCode = "CR" | "PR" | "SD" | "PD" | "NE" | "non-CR-non-PD";

export const RESPONSE_OPTIONS: { code: ResponseCode; label: string; display: string }[] = [
  { code: "CR", label: "CR", display: "完全奏効" },
  { code: "PR", label: "PR", display: "部分奏効" },
  { code: "SD", label: "SD", display: "安定" },
  { code: "PD", label: "PD", display: "進行" },
  { code: "NE", label: "NE", display: "評価不能" },
  { code: "non-CR-non-PD", label: "Non-CR/Non-PD", display: "非 CR 非 PD" },
];

export function responseLabel(code: ResponseCode | null | undefined): string {
  return RESPONSE_OPTIONS.find((option) => option.code === code)?.label ?? "";
}

export function isResponseCode(value: string | undefined): value is ResponseCode {
  return RESPONSE_OPTIONS.some((option) => option.code === value);
}

export type LesionRole = "target" | "non-target" | "new";

/** その時点の病変の状態。標的は径で、非標的と新病変は有無で評価する。 */
export type LesionStatus = "measured" | "too-small" | "absent" | "not-evaluable" | "present" | "progression";

export const LESION_STATUS_LABELS: Record<LesionStatus, string> = {
  measured: "計測",
  "too-small": "測定不能(微小)",
  absent: "消失",
  "not-evaluable": "評価不能",
  present: "残存",
  progression: "明らかな増悪",
};

/** 区分ごとに選べる状態。先頭が既定。 */
export const LESION_STATUSES_BY_ROLE: Record<LesionRole, readonly LesionStatus[]> = {
  target: ["measured", "too-small", "absent", "not-evaluable"],
  "non-target": ["present", "absent", "progression", "not-evaluable"],
  new: ["present", "absent"],
};

/** 標的病変の上限(全体・1 臓器)と、標的に選べる径の下限(mm)。 */
export const MAX_TARGET_LESIONS = 5;
export const MAX_TARGET_LESIONS_PER_ORGAN = 2;
export const MIN_TARGET_LONGEST_MM = 10;
export const MIN_TARGET_NODE_SHORT_MM = 15;
/** リンパ節が正常とみなされる短径(mm 未満)。 */
const NORMAL_NODE_SHORT_MM = 10;
/** 「小さすぎて測れない」病変に当てる径(mm)。 */
const TOO_SMALL_MM = 5;
/** PD に要る径和の増加(mm)。 */
const PD_ABSOLUTE_INCREASE_MM = 5;

/** 判定に使う病変 1 つ(ある時点)。 */
export interface LesionPoint {
  role: LesionRole;
  /** リンパ節。径和には短径を入れる。 */
  nodal: boolean;
  status: LesionStatus;
  longest: number | null;
  short: number | null;
}

/** 径和に入れる径(mm)。評価できない病変は null。標的以外は径和に入らない。 */
export function lesionDiameter(point: LesionPoint): number | null {
  if (point.role !== "target") return null;
  if (point.status === "absent") return 0;
  if (point.status === "too-small") return TOO_SMALL_MM;
  if (point.status !== "measured") return null;
  return point.nodal ? point.short : point.longest;
}

export interface DiameterSum {
  /** 測れた標的の径の合計。標的が無ければ null。 */
  sum: number | null;
  /** 標的をすべて測れた。false の sum は一部だけの合計。 */
  complete: boolean;
}

export function sumOfDiameters(points: LesionPoint[]): DiameterSum {
  const targets = points.filter((point) => point.role === "target");
  if (targets.length === 0) return { sum: null, complete: true };
  const diameters = targets.map(lesionDiameter);
  const measured = diameters.filter((d): d is number => d !== null);
  return {
    // 小数の径(12.5 mm)の足し算の誤差を落とす。
    sum: Math.round(measured.reduce((total, d) => total + d, 0) * 10) / 10,
    complete: measured.length === diameters.length,
  };
}

/** 最小径和から 20% 以上、かつ 5 mm 以上増えた(§4.3.1 PD)。整数の比較にして誤差を避ける。 */
function meetsProgression(sum: number, nadir: number): boolean {
  return sum * 10 >= nadir * 12 && sum - nadir >= PD_ABSOLUTE_INCREASE_MM;
}

/**
 * 標的の効果。標的が無い・基準(ベースライン径和・最小径和)が無いときは null。
 * 上から順に当てる(CR → PD → PR → SD)。測れない標的があるときは、測れたぶんだけで PD を満たすかを見る(§4.4.2)。
 */
export function targetResponse(
  points: LesionPoint[],
  baselineSum: number | null,
  nadirSum: number | null,
): ResponseCode | null {
  const targets = points.filter((point) => point.role === "target");
  const { sum, complete } = sumOfDiameters(points);
  if (targets.length === 0 || sum === null || baselineSum === null || nadirSum === null) return null;
  if (!complete) return meetsProgression(sum, nadirSum) ? "PD" : "NE";

  const allGone = targets.every((point) => {
    const diameter = lesionDiameter(point) ?? 0;
    return point.nodal ? diameter < NORMAL_NODE_SHORT_MM : diameter === 0;
  });
  if (allGone) return "CR";
  if (meetsProgression(sum, nadirSum)) return "PD";
  if (sum * 10 <= baselineSum * 7) return "PR";
  return "SD";
}

/** 非標的の効果。非標的が無ければ null。 */
export function nonTargetResponse(points: LesionPoint[]): ResponseCode | null {
  const lesions = points.filter((point) => point.role === "non-target");
  if (lesions.length === 0) return null;
  if (lesions.some((point) => point.status === "progression")) return "PD";
  if (lesions.some((point) => point.status === "not-evaluable")) return "NE";
  if (lesions.every((point) => point.status === "absent")) return "CR";
  return "non-CR-non-PD";
}

export function hasNewLesion(points: LesionPoint[]): boolean {
  return points.some((point) => point.role === "new" && point.status === "present");
}

/** 総合効果(Table 1。標的が無い系列は Table 2)。評価する病変が無ければ null。 */
export function overallResponse(
  target: ResponseCode | null,
  nonTarget: ResponseCode | null,
  newLesion: boolean,
): ResponseCode | null {
  if (newLesion || target === "PD" || nonTarget === "PD") return "PD";
  if (target === null) return nonTarget;
  if (target === "CR") return nonTarget === null || nonTarget === "CR" ? "CR" : "PR";
  return target;
}

export interface TimepointEvaluation {
  sum: number | null;
  sumComplete: boolean;
  /** ベースライン径和からの変化率(-0.35 = 35% 減)。出せなければ null。 */
  baselineChange: number | null;
  /** 最小径和からの変化率。 */
  nadirChange: number | null;
  target: ResponseCode | null;
  nonTarget: ResponseCode | null;
  newLesion: boolean;
  overall: ResponseCode | null;
}

function changeRatio(sum: number | null, reference: number | null): number | null {
  if (sum === null || reference === null || reference === 0) return null;
  return (sum - reference) / reference;
}

/** 1 時点ぶんの評価。baselineSum・nadirSum はその時点より前の評価から数えたもの。 */
export function evaluateTimepoint(
  points: LesionPoint[],
  baselineSum: number | null,
  nadirSum: number | null,
): TimepointEvaluation {
  const { sum, complete } = sumOfDiameters(points);
  const target = targetResponse(points, baselineSum, nadirSum);
  const nonTarget = nonTargetResponse(points);
  const newLesion = hasNewLesion(points);
  return {
    sum,
    sumComplete: complete,
    baselineChange: complete ? changeRatio(sum, baselineSum) : null,
    nadirChange: complete ? changeRatio(sum, nadirSum) : null,
    target,
    nonTarget,
    newLesion,
    overall: overallResponse(target, nonTarget, newLesion),
  };
}

/** 判定方式。派生基準を足すときはここに 1 要素足す。 */
export const TUMOR_RESPONSE_CRITERIA = [
  { code: "recist-1.1", display: "RECIST 1.1", measured: true },
  { code: "clinical", display: "臨床判断", measured: false },
] as const;

export type CriteriaCode = (typeof TUMOR_RESPONSE_CRITERIA)[number]["code"];

export function criteriaOf(code: string | undefined): (typeof TUMOR_RESPONSE_CRITERIA)[number] {
  return TUMOR_RESPONSE_CRITERIA.find((criteria) => criteria.code === code) ?? TUMOR_RESPONSE_CRITERIA[1];
}

/** 最良総合効果の順(先頭ほど良い)。 */
const BEST_RESPONSE_ORDER: readonly ResponseCode[] = ["CR", "PR", "SD", "non-CR-non-PD", "PD", "NE"];

export function bestResponse(responses: (ResponseCode | null)[]): ResponseCode | null {
  const present = responses.filter((r): r is ResponseCode => r !== null);
  if (present.length === 0) return null;
  return present.reduce((best, r) => (BEST_RESPONSE_ORDER.indexOf(r) < BEST_RESPONSE_ORDER.indexOf(best) ? r : best));
}

/** 奏効の確定に要る再評価までの間隔(日)。 */
export const RESPONSE_CONFIRMATION_DAYS = 28;

/**
 * 確定した奏効(docs/tumor-response-design.md §3.7)。奏効(CR・PR)の評価から 28 日以上あけた後ろの評価でも
 * 奏効が続いていれば確定とする(CR は CR、PR は PR か CR)。間の評価は奏効か評価不能だけを許し、
 * それ以外(SD・PD など)をはさんだら数え直す。確定した奏効が無ければ null。points は評価日の古い順。
 */
export function confirmedResponse(points: { date: string; response: ResponseCode | null }[]): "CR" | "PR" | null {
  for (const level of ["CR", "PR"] as const) {
    const holds = (response: ResponseCode | null) => response === "CR" || (level === "PR" && response === "PR");
    for (let first = 0; first < points.length; first++) {
      if (!holds(points[first].response)) continue;
      for (let later = first + 1; later < points.length; later++) {
        const { date, response } = points[later];
        if (response === "NE") continue;
        if (!holds(response)) break;
        if (diffDays(points[first].date, date) >= RESPONSE_CONFIRMATION_DAYS) return level;
      }
    }
  }
  return null;
}
