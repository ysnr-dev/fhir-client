import { diffDays } from "../lib/dates";

/**
 * 治療効果の判定の規則(docs/tumor-response-design.md §3)。React にも FHIR にも依らない純粋関数。
 *
 * RECIST 1.1(Eisenhauer ら 2009)の §4.3(標的・非標的の効果)と Table 1・Table 2(総合効果)をそのまま写し、
 * 派生の判定方式(mRECIST・iRECIST・Lugano・RANO。§3.8〜§3.11)は判定方式の定義(TUMOR_RESPONSE_CRITERIA)で差し替える。
 * 計算した総合効果は提案で、確定は医師が行う。
 */

/** 総合効果・標的の効果・非標的の効果に使う値。iUPD・iCPD は iRECIST だけが使う。 */
export type ResponseCode = "CR" | "PR" | "SD" | "PD" | "iUPD" | "iCPD" | "NE" | "non-CR-non-PD";

export const RESPONSE_OPTIONS: { code: ResponseCode; label: string; display: string }[] = [
  { code: "CR", label: "CR", display: "完全奏効" },
  { code: "PR", label: "PR", display: "部分奏効" },
  { code: "SD", label: "SD", display: "安定" },
  { code: "PD", label: "PD", display: "進行" },
  { code: "iUPD", label: "iUPD", display: "未確定の進行" },
  { code: "iCPD", label: "iCPD", display: "確定した進行" },
  { code: "NE", label: "NE", display: "評価不能" },
  { code: "non-CR-non-PD", label: "Non-CR/Non-PD", display: "非 CR 非 PD" },
];

export function isResponseCode(value: string | undefined): value is ResponseCode {
  return RESPONSE_OPTIONS.some((option) => option.code === value);
}

/** 進行と確定した総合効果(増悪日・マルチチャートの縦線に使う)。iUPD は確定前なので入れない。 */
export function isProgression(code: ResponseCode | null | undefined): boolean {
  return code === "PD" || code === "iCPD";
}

export type LesionRole = "target" | "non-target" | "new";

/**
 * その時点の病変の状態。標的は径で、非標的と新病変は有無で評価する。
 * `increased`(さらに増大)と新病変の `measured` は iRECIST だけが使う(進行の確定に要る)。
 */
export type LesionStatus =
  | "measured"
  | "too-small"
  | "absent"
  | "not-evaluable"
  | "present"
  | "progression"
  | "increased";

export const LESION_STATUS_LABELS: Record<LesionStatus, string> = {
  measured: "計測",
  "too-small": "測定不能(微小)",
  absent: "消失",
  "not-evaluable": "評価不能",
  present: "残存",
  progression: "明らかな増悪",
  increased: "さらに増大",
};

type StatusesByRole = Record<LesionRole, readonly LesionStatus[]>;

/** 区分ごとに選べる状態。先頭が既定。 */
const RECIST_STATUSES: StatusesByRole = {
  target: ["measured", "too-small", "absent", "not-evaluable"],
  "non-target": ["present", "absent", "progression", "not-evaluable"],
  new: ["present", "absent"],
};

const IRECIST_STATUSES: StatusesByRole = {
  target: RECIST_STATUSES.target,
  "non-target": ["present", "absent", "progression", "increased", "not-evaluable"],
  new: ["present", "measured", "increased", "absent"],
};

const RANO_STATUSES: StatusesByRole = {
  target: ["measured", "absent", "not-evaluable"],
  "non-target": RECIST_STATUSES["non-target"],
  new: RECIST_STATUSES.new,
};

/** 保存してある状態を読むときの受け皿(判定方式によらず、区分で取りうる状態すべて)。 */
export const LESION_STATUSES_BY_ROLE: StatusesByRole = IRECIST_STATUSES;

/** リンパ節が正常とみなされる短径(mm 未満)。 */
const NORMAL_NODE_SHORT_MM = 10;
/** 「小さすぎて測れない」病変に当てる径(mm)。二方向の判定方式では 5 mm × 5 mm。 */
const TOO_SMALL_MM = 5;

/** 判定に使う病変 1 つ(ある時点)。 */
export interface LesionPoint {
  /** 病変の鍵(時点をまたいで同じ病変を引く)。 */
  key: string;
  role: LesionRole;
  /** リンパ節。一方向の径和には短径を入れる。 */
  nodal: boolean;
  status: LesionStatus;
  longest: number | null;
  short: number | null;
}

/** 腫瘍量の数え方。一方向は径の和(mm)、二方向は直交する 2 径の積の和(mm²)。 */
export type TumorMeasure = "diameter" | "product";

function round1(value: number): number {
  // 小数の径(12.5 mm)の足し算・掛け算の誤差を落とす。
  return Math.round(value * 10) / 10;
}

/** 病変 1 つの大きさ(径 mm か積 mm²)。評価できなければ null。 */
export function lesionSize(point: LesionPoint, measure: TumorMeasure): number | null {
  if (point.status === "absent") return 0;
  if (point.status === "too-small") return measure === "product" ? TOO_SMALL_MM * TOO_SMALL_MM : TOO_SMALL_MM;
  if (point.status !== "measured") return null;
  if (measure === "product") {
    return point.longest === null || point.short === null ? null : round1(point.longest * point.short);
  }
  return point.nodal ? point.short : point.longest;
}

export interface TumorSum {
  /** 測れた病変の大きさの合計。その区分の病変が無ければ null。 */
  sum: number | null;
  /** すべて測れた。false の sum は一部だけの合計。 */
  complete: boolean;
}

function sumOfSizes(points: LesionPoint[], measure: TumorMeasure): TumorSum {
  if (points.length === 0) return { sum: null, complete: true };
  const sizes = points.map((point) => lesionSize(point, measure));
  const measured = sizes.filter((size): size is number => size !== null);
  return { sum: round1(measured.reduce((total, size) => total + size, 0)), complete: measured.length === sizes.length };
}

function targetsOf(points: LesionPoint[]): LesionPoint[] {
  return points.filter((point) => point.role === "target");
}

/** 標的の径和(二方向の判定方式では積和)。 */
export function sumOfTargets(points: LesionPoint[], measure: TumorMeasure): TumorSum {
  return sumOfSizes(targetsOf(points), measure);
}

/** 径を測った新病変の径和(iRECIST の「新病変の標的」)。測った新病変が無ければ null。 */
function sumOfNewLesions(points: LesionPoint[]): number | null {
  return sumOfSizes(
    points.filter((point) => point.role === "new" && point.status === "measured"),
    "diameter",
  ).sum;
}

interface ProgressionRule {
  /** PR に要る、ベースラインからの減少の割合。 */
  partialDecrease: number;
  /** PD に要る、最小値からの増加の割合。病変ごとに進行を見る判定方式(Lugano)は null。 */
  progressionIncrease: number | null;
  /** PD に要る増加の絶対値(mm)。 */
  progressionAbsolute: number;
}

/** 最小値から決めた割合以上、かつ決めた絶対値以上増えた。小数の誤差を避けて 1000 倍の整数で比べる。 */
function meetsProgression(sum: number, nadir: number, rule: ProgressionRule): boolean {
  if (rule.progressionIncrease === null) return false;
  const ratio = Math.round((1 + rule.progressionIncrease) * 1000);
  return Math.round(sum * 1000) >= Math.round(nadir * ratio) && sum - nadir >= rule.progressionAbsolute && sum > nadir;
}

function meetsPartial(sum: number, baseline: number, rule: ProgressionRule): boolean {
  return Math.round(sum * 1000) <= Math.round(baseline * Math.round((1 - rule.partialDecrease) * 1000));
}

/** その値を超えると PD になる径和(グラフの基準線)。病変ごとに進行を見る判定方式は null。 */
export function progressionThreshold(nadir: number, criteria: CriteriaCode): number | null {
  const rule = criteriaOf(criteria).rule;
  if (rule.progressionIncrease === null) return null;
  return Math.max(nadir * (1 + rule.progressionIncrease), nadir + rule.progressionAbsolute);
}

/**
 * 標的の効果(RECIST 1.1 §4.3.1 と、その派生)。標的が無い・基準(ベースライン径和・最小径和)が無いときは null。
 * 上から順に当てる(CR → PD → PR → SD)。測れない標的があるときは、測れたぶんだけで PD を満たすかを見る(§4.4.2)。
 */
function recistTargetResponse(
  points: LesionPoint[],
  baselineSum: number | null,
  nadirSum: number | null,
  rule: ProgressionRule,
): ResponseCode | null {
  const targets = targetsOf(points);
  const { sum, complete } = sumOfSizes(targets, "diameter");
  if (targets.length === 0 || sum === null || baselineSum === null || nadirSum === null) return null;
  if (!complete) return meetsProgression(sum, nadirSum, rule) ? "PD" : "NE";

  const allGone = targets.every((point) => {
    const diameter = lesionSize(point, "diameter") ?? 0;
    return point.nodal ? diameter < NORMAL_NODE_SHORT_MM : diameter === 0;
  });
  if (allGone) return "CR";
  if (meetsProgression(sum, nadirSum, rule)) return "PD";
  if (meetsPartial(sum, baselineSum, rule)) return "PR";
  return "SD";
}

/** 非標的の効果。非標的が無ければ null。 */
export function nonTargetResponse(points: LesionPoint[]): ResponseCode | null {
  const lesions = points.filter((point) => point.role === "non-target");
  if (lesions.length === 0) return null;
  if (lesions.some((point) => point.status === "progression" || point.status === "increased")) return "PD";
  if (lesions.some((point) => point.status === "not-evaluable")) return "NE";
  if (lesions.every((point) => point.status === "absent")) return "CR";
  return "non-CR-non-PD";
}

function presentNewLesions(points: LesionPoint[]): LesionPoint[] {
  return points.filter((point) => point.role === "new" && point.status !== "absent");
}

export function hasNewLesion(points: LesionPoint[]): boolean {
  return presentNewLesions(points).length > 0;
}

/** 総合効果(RECIST 1.1 Table 1。標的が無い系列は Table 2)。評価する病変が無ければ null。 */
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
  /** 標的の径和(二方向の判定方式では積和)。 */
  sum: number | null;
  sumComplete: boolean;
  /** ベースライン径和からの変化率(-0.35 = 35% 減)。出せなければ null。 */
  baselineChange: number | null;
  /** 最小径和からの変化率。 */
  nadirChange: number | null;
  target: ResponseCode | null;
  nonTarget: ResponseCode | null;
  newLesion: boolean;
  /** 径を測った新病変の径和(iRECIST)。 */
  newLesionSum: number | null;
  overall: ResponseCode | null;
  /** 計算の決め手(「PET」「標的 +5 mm」「ステロイド増量」など)。添えるものが無ければ空。 */
  basis: string;
}

function changeRatio(sum: number | null, reference: number | null): number | null {
  if (sum === null || reference === null || reference === 0) return null;
  return (sum - reference) / reference;
}

/** 判定方式ごとの追加の所見(病変の計測のほかに、判定に要る入力)。値は選択肢のコード。 */
export type FindingValues = Record<string, string>;

export interface FindingDefinition {
  code: string;
  label: string;
  options: readonly { value: string; label: string }[];
}

const CHANGE_OPTIONS = [
  { value: "improved", label: "改善" },
  { value: "stable", label: "不変" },
  { value: "worse", label: "増悪" },
] as const;

const LUGANO_FINDINGS: readonly FindingDefinition[] = [
  { code: "deauville", label: "Deauville", options: ["1", "2", "3", "4", "5"].map((value) => ({ value, label: value })) },
  {
    code: "uptake",
    label: "集積",
    options: [
      { value: "decreased", label: "減少" },
      { value: "stable", label: "不変" },
      { value: "increased", label: "増加" },
    ],
  },
];

const RANO_FINDINGS: readonly FindingDefinition[] = [
  { code: "flair", label: "T2/FLAIR", options: CHANGE_OPTIONS },
  {
    code: "steroid",
    label: "ステロイド",
    options: [
      { value: "none", label: "なし" },
      { value: "decreased", label: "減量" },
      { value: "stable", label: "不変" },
      { value: "increased", label: "増量" },
    ],
  },
  {
    code: "clinical",
    label: "臨床症状",
    options: [
      { value: "improved", label: "改善" },
      { value: "stable", label: "不変" },
      { value: "worse", label: "悪化" },
    ],
  },
];

/** 1 時点ぶんの入力(その時点で評価の対象になる病変と、判定方式ごとの所見)。 */
export interface TimepointInput {
  points: LesionPoint[];
  findings: FindingValues;
}

/** 計算を済ませた前の時点。response は記録にある(医師が確定した)総合効果。 */
export interface EvaluatedTimepoint {
  input: TimepointInput;
  evaluation: TimepointEvaluation;
  response: ResponseCode | null;
}

/** 標的に選べる病変の条件から外れた理由。外れていなければ null。 */
type TargetCheck = (point: LesionPoint) => string | null;

const recistTargetCheck: TargetCheck = (point) => {
  if (point.nodal) return point.short !== null && point.short < 15 ? "標的のリンパ節は短径 15 mm 以上" : null;
  return point.longest !== null && point.longest < 10 ? "標的病変は長径 10 mm 以上" : null;
};

const luganoTargetCheck: TargetCheck = (point) => {
  if (point.longest === null) return null;
  if (point.nodal) return point.longest <= 15 ? "標的のリンパ節は長径 15 mm 超" : null;
  return point.longest <= 10 ? "標的の節外病変は長径 10 mm 超" : null;
};

const ranoTargetCheck: TargetCheck = (point) =>
  (point.longest !== null && point.longest < 10) || (point.short !== null && point.short < 10)
    ? "標的病変は 2 方向とも 10 mm 以上"
    : null;

interface CriteriaDefinition {
  code: string;
  display: string;
  /** 病変を計測する判定方式。false は総合効果を直接選ぶ。 */
  measured: boolean;
  measure: TumorMeasure;
  /** 腫瘍量の名前と単位(「径和 mm」「積和 mm²」)。 */
  sumLabel: string;
  sumUnit: string;
  /** 総合効果の略語に付ける接頭辞(iRECIST の「i」)。 */
  prefix: string;
  /** 選べる総合効果。 */
  responses: readonly ResponseCode[];
  statuses: StatusesByRole;
  findings: readonly FindingDefinition[];
  rule: ProgressionRule;
  /** 標的の上限(全体・1 臓器。上限が無ければ null)。 */
  maxTargets: number;
  maxTargetsPerOrgan: number | null;
  targetCheck: TargetCheck;
  /** 入力の表の長径の見出しに添える語(mRECIST の「濃染部」)。 */
  diameterNote: string;
}

const RECIST_RESPONSES: readonly ResponseCode[] = ["CR", "PR", "SD", "PD", "NE", "non-CR-non-PD"];
const RECIST_RULE: ProgressionRule = { partialDecrease: 0.3, progressionIncrease: 0.2, progressionAbsolute: 5 };

const RECIST: CriteriaDefinition = {
  code: "recist-1.1",
  display: "RECIST 1.1",
  measured: true,
  measure: "diameter",
  sumLabel: "径和",
  sumUnit: "mm",
  prefix: "",
  responses: RECIST_RESPONSES,
  statuses: RECIST_STATUSES,
  findings: [],
  rule: RECIST_RULE,
  maxTargets: 5,
  maxTargetsPerOrgan: 2,
  targetCheck: recistTargetCheck,
  diameterNote: "",
};

/** 判定方式。派生基準を足すときはここに 1 要素足し、evaluateTimepoint に計算を足す。 */
export const TUMOR_RESPONSE_CRITERIA = [
  RECIST,
  { ...RECIST, code: "mrecist", display: "mRECIST", diameterNote: "濃染部" },
  {
    ...RECIST,
    code: "irecist",
    display: "iRECIST",
    prefix: "i",
    responses: ["CR", "PR", "SD", "iUPD", "iCPD", "NE", "non-CR-non-PD"],
    statuses: IRECIST_STATUSES,
  },
  {
    ...RECIST,
    code: "lugano",
    display: "Lugano",
    measure: "product",
    sumLabel: "積和",
    sumUnit: "mm²",
    responses: ["CR", "PR", "SD", "PD", "NE"],
    findings: LUGANO_FINDINGS,
    rule: { partialDecrease: 0.5, progressionIncrease: null, progressionAbsolute: 0 },
    maxTargets: 6,
    maxTargetsPerOrgan: null,
    targetCheck: luganoTargetCheck,
  },
  {
    ...RECIST,
    code: "rano",
    display: "RANO-HGG",
    measure: "product",
    sumLabel: "積和",
    sumUnit: "mm²",
    responses: ["CR", "PR", "SD", "PD", "NE"],
    statuses: RANO_STATUSES,
    findings: RANO_FINDINGS,
    rule: { partialDecrease: 0.5, progressionIncrease: 0.25, progressionAbsolute: 0 },
    maxTargetsPerOrgan: null,
    targetCheck: ranoTargetCheck,
  },
  {
    ...RECIST,
    code: "clinical",
    display: "臨床判断",
    measured: false,
    responses: ["CR", "PR", "SD", "PD", "NE"],
  },
] as const satisfies readonly CriteriaDefinition[];

export type CriteriaCode = (typeof TUMOR_RESPONSE_CRITERIA)[number]["code"];

const CLINICAL: CriteriaDefinition & { code: CriteriaCode } = TUMOR_RESPONSE_CRITERIA[TUMOR_RESPONSE_CRITERIA.length - 1];

export function criteriaOf(code: string | undefined): CriteriaDefinition & { code: CriteriaCode } {
  return TUMOR_RESPONSE_CRITERIA.find((criteria) => criteria.code === code) ?? CLINICAL;
}

/** 総合効果の略語。iRECIST は「iCR」「iPR」「iSD」「Non-iCR/Non-iUPD」で、区分ごとの効果の PD は「iUPD」。 */
export function responseLabel(code: ResponseCode | null | undefined, criteria?: string): string {
  const option = RESPONSE_OPTIONS.find((one) => one.code === code);
  if (!option) return "";
  const prefix = criteria ? criteriaOf(criteria).prefix : "";
  if (!prefix) return option.label;
  if (option.code === "non-CR-non-PD") return `Non-${prefix}CR/Non-${prefix}UPD`;
  if (option.code === "PD") return `${prefix}UPD`;
  return option.code === "CR" || option.code === "PR" || option.code === "SD" ? `${prefix}${option.label}` : option.label;
}

/** 「径和 52 mm」「積和 1200 mm²」。 */
export function tumorSumLabel(sum: number, criteria: string | undefined): string {
  const definition = criteriaOf(criteria);
  return `${definition.sumLabel} ${sum} ${definition.sumUnit}`;
}

/** 判定に要るのに入っていない所見の名前。そろっていれば null。 */
export function missingFinding(criteria: CriteriaCode, findings: FindingValues): string | null {
  if (criteria === "rano") {
    return RANO_FINDINGS.find((finding) => !findings[finding.code])?.label ?? null;
  }
  if (criteria === "lugano" && (findings.deauville === "4" || findings.deauville === "5") && !findings.uptake) {
    return "集積";
  }
  return null;
}

/** 腫瘍量の最小値(増悪の基準)。ベースラインと、その時点より前の評価のうち、標的をすべて測れたものから数える。 */
export function nadirSumOf(baseline: EvaluatedTimepoint, prior: EvaluatedTimepoint[]): number | null {
  const sums = [baseline, ...prior].flatMap(({ evaluation }) =>
    evaluation.sumComplete && evaluation.sum !== null ? [evaluation.sum] : [],
  );
  return sums.length > 0 ? Math.min(...sums) : null;
}

function baselineSumOf(baseline: EvaluatedTimepoint): number | null {
  return baseline.evaluation.sumComplete ? baseline.evaluation.sum : null;
}

/** ベースラインの計算。腫瘍量だけを出し、効果は判定しない。 */
export function evaluateBaseline(criteria: CriteriaCode, input: TimepointInput): TimepointEvaluation {
  const { sum, complete } = sumOfTargets(input.points, criteriaOf(criteria).measure);
  return {
    sum,
    sumComplete: complete,
    baselineChange: null,
    nadirChange: null,
    target: null,
    nonTarget: null,
    newLesion: false,
    newLesionSum: null,
    overall: null,
    basis: "",
  };
}

/** 腫瘍量と変化率、非標的・新病変まで(どの判定方式にも共通の部分)。標的の効果と総合効果は判定方式ごとに埋める。 */
function measureTimepoint(
  criteria: CriteriaCode,
  input: TimepointInput,
  baseline: EvaluatedTimepoint,
  prior: EvaluatedTimepoint[],
): TimepointEvaluation {
  const { sum, complete } = sumOfTargets(input.points, criteriaOf(criteria).measure);
  return {
    sum,
    sumComplete: complete,
    baselineChange: complete ? changeRatio(sum, baselineSumOf(baseline)) : null,
    nadirChange: complete ? changeRatio(sum, nadirSumOf(baseline, prior)) : null,
    target: null,
    nonTarget: nonTargetResponse(input.points),
    newLesion: hasNewLesion(input.points),
    newLesionSum: sumOfNewLesions(input.points),
    overall: null,
    basis: "",
  };
}

function evaluateRecist(
  criteria: CriteriaCode,
  input: TimepointInput,
  baseline: EvaluatedTimepoint,
  prior: EvaluatedTimepoint[],
): TimepointEvaluation {
  const measured = measureTimepoint(criteria, input, baseline, prior);
  const target = recistTargetResponse(
    input.points,
    baselineSumOf(baseline),
    nadirSumOf(baseline, prior),
    criteriaOf(criteria).rule,
  );
  return { ...measured, target, overall: overallResponse(target, measured.nonTarget, measured.newLesion) };
}

// ---- iRECIST(Seymour ら 2017。docs/tumor-response-design.md §3.9) ----

/** 進行の確定に要る、iUPD からの増加(mm)。 */
const ICPD_INCREASE_MM = 5;

function isProgressedStatus(status: LesionStatus | undefined): boolean {
  return status === "progression" || status === "increased";
}

function minOf(values: (number | null)[]): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length > 0 ? Math.min(...present) : null;
}

function completeSum(evaluation: TimepointEvaluation): number | null {
  return evaluation.sumComplete ? evaluation.sum : null;
}

/** 前から続いているだけの進行(残っている新病変・変わらない非標的の増悪)。iCR を止め、iUPD のあとの戻りの条件になる。 */
function hasCarriedProgression(points: LesionPoint[]): boolean {
  return hasNewLesion(points) || points.some((point) => point.role === "non-target" && point.status === "progression");
}

/** 前から続いているだけの進行を数えない総合効果(iUPD のあと縮小した時点と、その後の時点)。 */
function carriedResponse(base: TimepointEvaluation, points: LesionPoint[]): ResponseCode | null {
  const nonTarget = nonTargetResponse(
    points.map((point) =>
      point.role === "non-target" && point.status === "progression" ? { ...point, status: "present" as const } : point,
    ),
  );
  const response = overallResponse(base.target, nonTarget, false);
  return response === "CR" && hasCarriedProgression(points) ? "PR" : response;
}

/**
 * iRECIST。RECIST 1.1 で PD になる時点を iUPD(未確定)とし、次の評価でさらに悪くなっていれば iCPD(確定)にする。
 * iUPD のあと縮小して iCR・iPR・iSD を満たせば、そこから数え直す。前の時点の状態は、記録にある総合効果で読む。
 */
function evaluateIrecist(
  input: TimepointInput,
  baseline: EvaluatedTimepoint,
  prior: EvaluatedTimepoint[],
): TimepointEvaluation {
  const base = evaluateRecist("irecist", input, baseline, prior);
  // 評価不能の時点は飛ばして、その次の評価を「次の評価」として読む。
  const evaluable = prior.filter((timepoint) => timepoint.response !== null && timepoint.response !== "NE");
  if (evaluable.some((timepoint) => timepoint.response === "iCPD")) return { ...base, overall: "iCPD" };
  const previous = evaluable.at(-1) ?? baseline;
  // 直前まで続いている iUPD の並び。
  const run: EvaluatedTimepoint[] = [];
  for (let i = evaluable.length - 1; i >= 0 && evaluable[i].response === "iUPD"; i--) run.unshift(evaluable[i]);

  const previousStatus = new Map(previous.input.points.map((point) => [point.key, point.status]));
  const seenNew = new Set(
    prior.flatMap((timepoint) => timepoint.input.points.filter((point) => point.role === "new").map((point) => point.key)),
  );
  const newLesions = presentNewLesions(input.points);
  const nonTargets = input.points.filter((point) => point.role === "non-target");
  const targetProgressed = base.target === "PD";
  const nonTargetIncreased = nonTargets.some((point) => point.status === "increased");
  const nonTargetNewlyProgressed = nonTargets.some(
    (point) => point.status === "progression" && !isProgressedStatus(previousStatus.get(point.key)),
  );
  const newLesionAdded = newLesions.some((point) => !seenNew.has(point.key));
  const newLesionIncreased = newLesions.some((point) => point.status === "increased");

  if (run.length === 0) {
    // 数え直したあとに残っている新病変は、増えるか、その径和が RECIST の PD を満たすまで進行に数えない。
    const newSumNadir = minOf(prior.map((timepoint) => timepoint.evaluation.newLesionSum));
    const newSumProgressed =
      base.newLesionSum !== null && newSumNadir !== null && meetsProgression(base.newLesionSum, newSumNadir, RECIST_RULE);
    const progressed =
      targetProgressed ||
      nonTargetIncreased ||
      nonTargetNewlyProgressed ||
      newLesionAdded ||
      newLesionIncreased ||
      newSumProgressed;
    return { ...base, overall: progressed ? "iUPD" : carriedResponse(base, input.points) };
  }

  const causes: string[] = [];
  if (targetProgressed) {
    const runSum = minOf(run.map((timepoint) => completeSum(timepoint.evaluation)));
    const sum = completeSum(base);
    if (!run.some((timepoint) => timepoint.evaluation.target === "PD")) causes.push("標的の進行");
    else if (sum !== null && runSum !== null && sum - runSum >= ICPD_INCREASE_MM) causes.push(`標的 +${ICPD_INCREASE_MM} mm`);
  }
  if (nonTargetIncreased) causes.push("非標的の増大");
  else if (nonTargetNewlyProgressed) causes.push("非標的の進行");
  if (newLesionAdded) causes.push("新病変の追加");
  const runNewSum = minOf(run.map((timepoint) => timepoint.evaluation.newLesionSum));
  if (
    newLesionIncreased ||
    (base.newLesionSum !== null && runNewSum !== null && base.newLesionSum - runNewSum >= ICPD_INCREASE_MM)
  ) {
    causes.push("新病変の増大");
  }
  if (causes.length > 0) return { ...base, overall: "iCPD", basis: causes.join("・") };
  if (targetProgressed) return { ...base, overall: "iUPD" };
  if (!hasCarriedProgression(input.points)) return { ...base, overall: carriedResponse(base, input.points) };

  // 新病変や非標的の増悪が残っているときは、iUPD の時点より良くなっていなければ iUPD のままにする。
  const last = run[run.length - 1];
  const fell = (now: number | null, before: number | null) =>
    now !== null && before !== null && before - now >= ICPD_INCREASE_MM;
  const progressedCount = (points: LesionPoint[]) =>
    points.filter((point) => point.role === "non-target" && isProgressedStatus(point.status)).length;
  const improved =
    fell(completeSum(base), completeSum(last.evaluation)) ||
    fell(base.newLesionSum, last.evaluation.newLesionSum) ||
    newLesions.length < presentNewLesions(last.input.points).length ||
    progressedCount(input.points) < progressedCount(last.input.points);
  return { ...base, overall: improved ? carriedResponse(base, input.points) : "iUPD" };
}

// ---- Lugano 分類(Cheson ら 2014。§3.10) ----

/** 正常とみなすリンパ節の長径(mm 以下)。 */
const LUGANO_NORMAL_NODE_MM = 15;
/** 病変ごとの進行に要る積の増加の割合。 */
const LUGANO_PROGRESSION_INCREASE = 0.5;

function luganoLesionProgression(point: LesionPoint, earlier: LesionPoint[]): string | null {
  if (point.status !== "measured" || point.longest === null || point.short === null) return null;
  const product = point.longest * point.short;
  // 積が最小だった時点(同じ積なら古い方)。
  let nadir: { product: number; point: LesionPoint } | null = null;
  for (const one of earlier) {
    const size = lesionSize(one, "product");
    if (size !== null && (nadir === null || size < nadir.product)) nadir = { product: size, point: one };
  }
  if (nadir === null) return null;
  if (nadir.product === 0) return product > 0 ? "消失した病変の再増大" : null;
  if (point.longest <= LUGANO_NORMAL_NODE_MM) return null;
  if (Math.round(product * 1000) < Math.round(nadir.product * (1 + LUGANO_PROGRESSION_INCREASE) * 1000)) return null;
  // 径の増加は 20 mm 以下の病変で 5 mm、20 mm を超える病変で 10 mm。
  const required = point.longest <= 20 ? 5 : 10;
  const nadirLongest = nadir.point.status === "too-small" ? TOO_SMALL_MM : (nadir.point.longest ?? 0);
  const nadirShort = nadir.point.status === "too-small" ? TOO_SMALL_MM : (nadir.point.short ?? 0);
  return point.longest - nadirLongest >= required || point.short - nadirShort >= required ? "標的の増大" : null;
}

/**
 * Lugano 分類。Deauville スコアがあれば PET-CT の判定(スコアと集積の変化)、無ければ CT の判定
 * (標的 6 個までの積和と、病変ごとの進行)。脾腫と骨髄は非標的の病変として入れる。
 */
function evaluateLugano(
  input: TimepointInput,
  baseline: EvaluatedTimepoint,
  prior: EvaluatedTimepoint[],
): TimepointEvaluation {
  const measured = measureTimepoint("lugano", input, baseline, prior);
  const { nonTarget, newLesion } = measured;
  const outside = newLesion ? "新病変" : nonTarget === "PD" ? "非標的の増悪" : "";

  const score = Number(input.findings.deauville);
  if (score >= 1 && score <= 5) {
    const basis = (detail: string) => ["PET", detail].filter(Boolean).join(" ");
    if (outside) return { ...measured, overall: "PD", basis: basis(outside) };
    if (score <= 3) return { ...measured, overall: "CR", basis: basis("") };
    const uptake = input.findings.uptake;
    const overall = uptake === "decreased" ? "PR" : uptake === "stable" ? "SD" : uptake === "increased" ? "PD" : null;
    return { ...measured, overall, basis: basis(uptake === "increased" ? "集積の増加" : "") };
  }

  const targets = targetsOf(input.points);
  const earlier = [baseline, ...prior].map((timepoint) => new Map(timepoint.input.points.map((point) => [point.key, point])));
  const progression = targets
    .map((point) => luganoLesionProgression(point, earlier.flatMap((points) => points.get(point.key) ?? [])))
    .find((reason) => reason !== null);
  const baselineSum = baselineSumOf(baseline);
  let target: ResponseCode | null = null;
  if (targets.length > 0 && baselineSum !== null) {
    const regressed = targets.every((point) => {
      const size = lesionSize(point, "product");
      if (size === null) return false;
      return point.nodal ? size === 0 || (point.longest ?? 0) <= LUGANO_NORMAL_NODE_MM : size === 0;
    });
    if (progression) target = "PD";
    else if (!measured.sumComplete || measured.sum === null) target = "NE";
    else if (regressed) target = "CR";
    else target = meetsPartial(measured.sum, baselineSum, criteriaOf("lugano").rule) ? "PR" : "SD";
  }
  const overall = outside ? "PD" : overallResponse(target, nonTarget, false);
  return {
    ...measured,
    target,
    // 標的が無い系列の Non-CR/Non-PD は、Lugano の区分では SD。
    overall: overall === "non-CR-non-PD" ? "SD" : overall,
    basis: ["CT", outside || (target === "PD" ? progression : "")].filter(Boolean).join(" "),
  };
}

// ---- RANO(高悪性度神経膠腫。Wen ら 2010。§3.11) ----

/**
 * RANO。造影病変の積和に、T2/FLAIR・ステロイド・臨床症状を合わせて判定する。
 * 積和の増加と T2/FLAIR の増悪は、ステロイドが不変か増量(使っていない場合を含む)のときだけ PD に数える。
 */
function evaluateRano(
  input: TimepointInput,
  baseline: EvaluatedTimepoint,
  prior: EvaluatedTimepoint[],
): TimepointEvaluation {
  const measured = measureTimepoint("rano", input, baseline, prior);
  const { flair, steroid, clinical } = input.findings;
  const rule = criteriaOf("rano").rule;
  const targets = targetsOf(input.points);
  const baselineSum = baselineSumOf(baseline);
  const nadirSum = nadirSumOf(baseline, prior);
  const grown = measured.sum !== null && nadirSum !== null && meetsProgression(measured.sum, nadirSum, rule);

  let target: ResponseCode | null = null;
  if (targets.length > 0 && measured.sum !== null && baselineSum !== null) {
    if (grown) target = "PD";
    else if (!measured.sumComplete) target = "NE";
    else if (measured.sum === 0) target = "CR";
    else target = meetsPartial(measured.sum, baselineSum, rule) ? "PR" : "SD";
  }
  const result = (overall: ResponseCode | null, basis = ""): TimepointEvaluation => ({ ...measured, target, overall, basis });

  const tapering = steroid === "decreased";
  if (measured.newLesion) return result("PD", "新病変");
  if (measured.nonTarget === "PD") return result("PD", "非標的の増悪");
  if (clinical === "worse") return result("PD", "臨床症状の悪化");
  if (grown && !tapering) return result("PD", "造影病変の増大");
  if (flair === "worse" && !tapering) return result("PD", "T2/FLAIR の増悪");
  if (!flair || !steroid || !clinical) return result(null);
  // ステロイドの減量中の増大と、増量だけがあった時点は、SD とも PD とも決めない。
  if (grown || flair === "worse") return result("NE", "ステロイド減量中の増大");
  if (steroid === "increased") return result("NE", "ステロイド増量");
  if (target === "NE" || measured.nonTarget === "NE") return result("NE");
  // 測れる病変が無い系列は、良くても SD。
  if (target === null) return result(measured.nonTarget === null ? null : "SD");
  const cleared = measured.nonTarget === null || measured.nonTarget === "CR";
  if (target === "CR") return result(cleared && steroid === "none" ? "CR" : "PR");
  return result(target);
}

/**
 * 1 時点ぶんの評価。baseline はその系列のベースライン、prior はベースラインより後でその時点より前の評価(古い順)。
 */
export function evaluateTimepoint(
  criteria: CriteriaCode,
  input: TimepointInput,
  baseline: EvaluatedTimepoint,
  prior: EvaluatedTimepoint[],
): TimepointEvaluation {
  if (criteria === "irecist") return evaluateIrecist(input, baseline, prior);
  if (criteria === "lugano") return evaluateLugano(input, baseline, prior);
  if (criteria === "rano") return evaluateRano(input, baseline, prior);
  return evaluateRecist(criteria, input, baseline, prior);
}

/** 最良総合効果の順(先頭ほど良い)。 */
const BEST_RESPONSE_ORDER: readonly ResponseCode[] = ["CR", "PR", "SD", "non-CR-non-PD", "PD", "iCPD", "iUPD", "NE"];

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
