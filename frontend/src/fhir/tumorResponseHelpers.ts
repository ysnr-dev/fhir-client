import { TREATMENT_CONTEXT_EXT_URL } from "./adverseEventHelpers";
import { problemRefFromReference, type ProblemRef } from "./conditionHelpers";
import { withVersionLock } from "./shared";
import {
  bestResponse,
  criteriaOf,
  evaluateTimepoint,
  isResponseCode,
  lesionDiameter,
  LESION_STATUS_LABELS,
  LESION_STATUSES_BY_ROLE,
  MAX_TARGET_LESIONS,
  MAX_TARGET_LESIONS_PER_ORGAN,
  MIN_TARGET_LONGEST_MM,
  MIN_TARGET_NODE_SHORT_MM,
  responseLabel,
  type CriteriaCode,
  type LesionPoint,
  type LesionRole,
  type LesionStatus,
  type ResponseCode,
  type TimepointEvaluation,
} from "./tumorResponseRules";
import { VITAL_PROBLEM_EXT_URL } from "./vitalHelpers";

/**
 * 治療効果判定と病変の追跡(docs/tumor-response-design.md §2)。
 *
 * 評価 1 回を Observation 1 件、その時点の病変 1 つを Observation 1 件で持つ。
 *
 * 評価(category `tumor-response`)
 * - code: `baseline`(ベースライン)/ `overall-response`(効果判定)
 * - identifier: 系列の鍵(同じ系列の評価はすべて同じ値)。径和の最小値・最良総合効果・増悪日は系列の中で数える
 * - effectiveDateTime: 評価日(根拠の画像の検査日)
 * - valueCodeableConcept: 医師が確定した総合効果。ベースラインは持たない
 * - method: 判定方式(RECIST 1.1 / 臨床判断)
 * - basedOn: その評価のとき受けていた治療のヘッダ(レジメン適用 / 放射線治療の治療処方)。0 件以上
 * - hasMember: その時点の病変の計測
 * - component: 計算の写し(標的・非標的の効果、新病変、径和、提案)と、提案と違う判定にした理由
 * - extension `treatment-context`: 治療の種別と名前の写し(basedOn と同じ順)
 * - extension `observation-problem`: 対象の病名
 * - extension `tumor-response-source`: 根拠の読影レポート
 * - performer: 判定した医師
 *
 * 病変の計測(category `tumor-lesion`)
 * - code: LOINC 21889-1、text に病変の名前
 * - identifier: 病変の鍵(同じ病変は全時点で同じ値)
 * - bodySite: 部位(臓器の単位)
 * - component: 長径(LOINC 33728-7)・短径(33729-5)・その時点の状態
 * - extension `tumor-lesion`: 区分(標的 / 非標的 / 新病変)と区分ごとの連番
 *
 * 病変の区分・部位・名前は、その病変が最初に現れた評価のものを系列の定義として読む。
 */

const OBSERVATION_CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/observation-category";
export const TUMOR_RESPONSE_CATEGORY = { code: "tumor-response", display: "治療効果" };
export const TUMOR_LESION_CATEGORY = { code: "tumor-lesion", display: "病変" };

const RESPONSE_SYSTEM = "http://fhir-client.local/CodeSystem/tumor-response";
/** 総合効果(valueCodeableConcept)のコード体系。データ抽出の検索に使う。 */
export const TUMOR_RESPONSE_VALUE_SYSTEM = RESPONSE_SYSTEM;
const CRITERIA_SYSTEM = "http://fhir-client.local/CodeSystem/tumor-response-criteria";
const LESION_STATUS_SYSTEM = "http://fhir-client.local/CodeSystem/tumor-lesion-status";
const LESION_SITE_SYSTEM = "http://fhir-client.local/CodeSystem/tumor-lesion-site";
const SERIES_IDENTIFIER_SYSTEM = "http://fhir-client.local/tumor-response-series";
const LESION_IDENTIFIER_SYSTEM = "http://fhir-client.local/tumor-lesion";
const SOURCE_EXT_URL = "http://fhir-client.local/StructureDefinition/tumor-response-source";
const LESION_EXT_URL = "http://fhir-client.local/StructureDefinition/tumor-lesion";
const LOINC = "http://loinc.org";
const UCUM = "http://unitsofmeasure.org";

const BASELINE_CODE = "baseline";
const OVERALL_CODE = "overall-response";
const TUMOR_SIZE_CODE = { system: LOINC, code: "21889-1", display: "Size Tumor" };
const LONGEST_CODE = { system: LOINC, code: "33728-7", display: "Size.maximum dimension in Tumor" };
const SHORT_CODE = { system: LOINC, code: "33729-5", display: "Size additional dimension in Tumor" };

/** リンパ節の部位。径和には短径を入れ、まとめて 1 臓器として数える。 */
const LYMPH_NODE_SITE = "lymph-node";
const OTHER_SITE = "other";

/** 病変の部位(臓器の単位)。標的の「1 臓器 2 個まで」の判定に使う。 */
export const TUMOR_LESION_SITES = [
  { code: "lung", display: "肺" },
  { code: "liver", display: "肝" },
  { code: LYMPH_NODE_SITE, display: "リンパ節" },
  { code: "bone", display: "骨" },
  { code: "brain", display: "脳" },
  { code: "adrenal", display: "副腎" },
  { code: "kidney", display: "腎" },
  { code: "pancreas", display: "膵" },
  { code: "spleen", display: "脾" },
  { code: "peritoneum", display: "腹膜" },
  { code: "pleura", display: "胸膜" },
  { code: "head-neck", display: "頭頸部" },
  { code: "esophagus", display: "食道" },
  { code: "stomach", display: "胃" },
  { code: "colorectum", display: "大腸" },
  { code: "breast", display: "乳房" },
  { code: "uterus", display: "子宮" },
  { code: "ovary", display: "卵巣" },
  { code: "bladder", display: "膀胱" },
  { code: "prostate", display: "前立腺" },
  { code: "skin", display: "皮膚" },
  { code: "soft-tissue", display: "軟部組織" },
  { code: OTHER_SITE, display: "その他" },
] as const;

export function lesionSiteDisplay(code: string): string {
  return TUMOR_LESION_SITES.find((site) => site.code === code)?.display ?? "";
}

export function isNodalSite(site: string): boolean {
  return site === LYMPH_NODE_SITE;
}

export const LESION_ROLE_OPTIONS: { value: LesionRole; label: string }[] = [
  { value: "target", label: "標的" },
  { value: "non-target", label: "非標的" },
  { value: "new", label: "新病変" },
];

const LESION_ROLES: readonly LesionRole[] = ["target", "non-target", "new"];

function lesionRoleLabel(role: LesionRole): string {
  return LESION_ROLE_OPTIONS.find((option) => option.value === role)?.label ?? "";
}

/** 評価が結び付く治療。 */
export type TumorResponseTreatmentType = "chemo-regimen" | "radiotherapy";

export interface TumorResponseTreatment {
  /** 治療のヘッダ(レジメン適用 / 治療処方)。 */
  srId: string;
  type: TumorResponseTreatmentType;
  /** 治療の名前の写し(レジメン名 /「第1コース 左乳房」)。 */
  name: string;
}

/** 根拠の読影レポート。 */
export interface TumorResponseSource {
  reportId: string;
  /** 「2026-11-26 肝転移は縮小」のような、選んだ時点の写し。 */
  display: string;
}

/** 根拠の読影レポートの写し。「検査日 診断の 1 行目」。 */
export function tumorResponseSourceDisplay(date: string | undefined, conclusion: string | undefined): string {
  return [date?.slice(0, 10), conclusion?.split("\n")[0].slice(0, 40)].filter(Boolean).join(" ");
}

/** ある時点の病変の計測。 */
export interface TumorLesionMeasurement {
  /** Observation の id。 */
  id: string;
  /** 病変の鍵。 */
  key: string;
  role: LesionRole;
  number: number;
  site: string;
  name: string;
  longest: number | null;
  short: number | null;
  status: LesionStatus;
  observation: fhir4.Observation;
}

export interface TumorAssessment {
  id: string;
  seriesKey: string;
  /** 評価日。 */
  date: string;
  baseline: boolean;
  criteria: CriteriaCode;
  /** 確定した総合効果。ベースラインは null。 */
  response: ResponseCode | null;
  /** 保存したときの提案。臨床判断とベースラインは null。 */
  suggested: ResponseCode | null;
  /** 保存したときの径和(mm)。カルテのカードに出す。計測の無い評価は null。 */
  sum: number | null;
  treatments: TumorResponseTreatment[];
  problem: ProblemRef | null;
  sources: TumorResponseSource[];
  /** 提案と違う総合効果にした理由。 */
  reason: string;
  note: string;
  performer: fhir4.Reference | undefined;
  lesions: TumorLesionMeasurement[];
  observation: fhir4.Observation;
}

// ---- 読む ----

function hasCategory(observation: fhir4.Observation, code: string): boolean {
  return (observation.category ?? []).some((c) =>
    (c.coding ?? []).some((x) => x.system === OBSERVATION_CATEGORY_SYSTEM && x.code === code),
  );
}

export function isTumorResponseObservation(observation: fhir4.Observation): boolean {
  return hasCategory(observation, TUMOR_RESPONSE_CATEGORY.code);
}

function identifierOf(observation: fhir4.Observation, system: string): string {
  return observation.identifier?.find((identifier) => identifier.system === system)?.value ?? "";
}

function componentOf(observation: fhir4.Observation, system: string, code: string) {
  return observation.component?.find((component) =>
    component.code?.coding?.some((coding) => coding.system === system && coding.code === code),
  );
}

function responseOf(concept: fhir4.CodeableConcept | undefined): ResponseCode | null {
  const code = concept?.coding?.find((coding) => coding.system === RESPONSE_SYSTEM)?.code;
  return isResponseCode(code) ? code : null;
}

function isLesionRole(value: string | undefined): value is LesionRole {
  return LESION_ROLES.some((role) => role === value);
}

function parseLesionMeasurement(observation: fhir4.Observation): TumorLesionMeasurement | null {
  const key = identifierOf(observation, LESION_IDENTIFIER_SYSTEM);
  if (!observation.id || !key || !hasCategory(observation, TUMOR_LESION_CATEGORY.code)) return null;
  const definition = observation.extension?.find((e) => e.url === LESION_EXT_URL);
  const roleCode = definition?.extension?.find((e) => e.url === "role")?.valueCode;
  const role: LesionRole = isLesionRole(roleCode) ? roleCode : "target";
  const statusCode = componentOf(observation, RESPONSE_SYSTEM, "lesion-status")?.valueCodeableConcept?.coding?.find(
    (coding) => coding.system === LESION_STATUS_SYSTEM,
  )?.code;
  const statuses = LESION_STATUSES_BY_ROLE[role];
  return {
    id: observation.id,
    key,
    role,
    number: definition?.extension?.find((e) => e.url === "number")?.valueInteger ?? 0,
    site: observation.bodySite?.coding?.find((coding) => coding.system === LESION_SITE_SYSTEM)?.code ?? OTHER_SITE,
    name: observation.code?.text ?? "",
    longest: componentOf(observation, LOINC, LONGEST_CODE.code)?.valueQuantity?.value ?? null,
    short: componentOf(observation, LOINC, SHORT_CODE.code)?.valueQuantity?.value ?? null,
    status: statuses.find((status) => status === statusCode) ?? statuses[0],
    observation,
  };
}

function parseAssessment(
  observation: fhir4.Observation,
  lesionsById: Map<string, TumorLesionMeasurement>,
): TumorAssessment | null {
  const seriesKey = identifierOf(observation, SERIES_IDENTIFIER_SYSTEM);
  if (!observation.id || !seriesKey || !isTumorResponseObservation(observation)) return null;
  const contexts = (observation.extension ?? []).filter((e) => e.url === TREATMENT_CONTEXT_EXT_URL);
  const treatments = (observation.basedOn ?? []).flatMap((reference, index): TumorResponseTreatment[] => {
    const srId = reference.reference?.match(/^ServiceRequest\/(.+)$/)?.[1];
    if (!srId) return [];
    const context = contexts[index];
    return [
      {
        srId,
        type: context?.extension?.find((e) => e.url === "type")?.valueCode === "radiotherapy" ? "radiotherapy" : "chemo-regimen",
        name: context?.extension?.find((e) => e.url === "name")?.valueString ?? "",
      },
    ];
  });
  return {
    id: observation.id,
    seriesKey,
    date: observation.effectiveDateTime?.slice(0, 10) ?? "",
    baseline: observation.code?.coding?.some((c) => c.system === RESPONSE_SYSTEM && c.code === BASELINE_CODE) ?? false,
    criteria: criteriaOf(observation.method?.coding?.find((c) => c.system === CRITERIA_SYSTEM)?.code).code,
    response: responseOf(observation.valueCodeableConcept),
    suggested: responseOf(componentOf(observation, RESPONSE_SYSTEM, "suggested-response")?.valueCodeableConcept),
    sum: componentOf(observation, RESPONSE_SYSTEM, "sum-of-diameters")?.valueQuantity?.value ?? null,
    treatments,
    problem: problemRefFromReference(
      observation.extension?.find((e) => e.url === VITAL_PROBLEM_EXT_URL)?.valueReference,
    ),
    sources: (observation.extension ?? [])
      .filter((e) => e.url === SOURCE_EXT_URL)
      .flatMap((e) => {
        const reportId = e.valueReference?.reference?.match(/^DiagnosticReport\/(.+)$/)?.[1];
        return reportId ? [{ reportId, display: e.valueReference?.display ?? "" }] : [];
      }),
    reason: componentOf(observation, RESPONSE_SYSTEM, "override-reason")?.valueString ?? "",
    note: observation.note?.[0]?.text ?? "",
    performer: observation.performer?.[0],
    lesions: (observation.hasMember ?? []).flatMap((reference) => {
      const lesion = lesionsById.get(reference.reference?.split("/").pop() ?? "");
      return lesion ? [lesion] : [];
    }),
    observation,
  };
}

/** 患者の評価と病変の計測(2 つの category をまとめて読んだもの)を、評価の並びにする。 */
export function parseTumorAssessments(observations: fhir4.Observation[]): TumorAssessment[] {
  const lesionsById = new Map<string, TumorLesionMeasurement>();
  for (const observation of observations) {
    const lesion = parseLesionMeasurement(observation);
    if (lesion) lesionsById.set(lesion.id, lesion);
  }
  return observations.flatMap((observation) => parseAssessment(observation, lesionsById) ?? []);
}

/** 評価 1 件だけを読む(病変の計測は付けない)。カルテのカードの版を組み直すのに使う。 */
export function parseTumorAssessment(observation: fhir4.Observation): TumorAssessment | null {
  return parseAssessment(observation, new Map());
}

// ---- 系列 ----

/** 系列の病変の定義(最初に現れた評価のもの)。 */
export interface SeriesLesion {
  key: string;
  role: LesionRole;
  number: number;
  site: string;
  name: string;
  /** 最初に現れた評価日。 */
  firstDate: string;
}

export interface TumorResponseTimepoint {
  assessment: TumorAssessment;
  /** 径和と効果の計算。計測のある判定方式で、ベースライン以降の評価だけ。 */
  evaluation: TimepointEvaluation | null;
  /** その時点より前の最小径和(増悪の基準)。 */
  nadirSum: number | null;
  /** 保存してある提案が、読み直した計算と食い違う(前の評価を後から直した)。 */
  stale: boolean;
}

export interface TumorResponseSeries {
  key: string;
  /** 「2026-09-01〜 mFOLFOX6」。 */
  label: string;
  startDate: string;
  /** 評価日の古い順。 */
  timepoints: TumorResponseTimepoint[];
  lesions: SeriesLesion[];
  baselineSum: number | null;
  /** 最新の効果判定(ベースラインを除く)。 */
  latest: TumorResponseTimepoint | null;
  /** 最良総合効果。 */
  best: ResponseCode | null;
  /** 最初に PD と確定した評価日。無ければ空。 */
  progressionDate: string;
}

function seriesLesionsOf(assessments: TumorAssessment[]): SeriesLesion[] {
  const lesions = new Map<string, SeriesLesion>();
  for (const assessment of assessments) {
    for (const lesion of assessment.lesions) {
      if (lesions.has(lesion.key)) continue;
      lesions.set(lesion.key, {
        key: lesion.key,
        role: lesion.role,
        number: lesion.number,
        site: lesion.site,
        name: lesion.name,
        firstDate: assessment.date,
      });
    }
  }
  return [...lesions.values()].sort(
    (a, b) => LESION_ROLES.indexOf(a.role) - LESION_ROLES.indexOf(b.role) || a.number - b.number,
  );
}

function lesionPoint(definition: SeriesLesion, measurement: TumorLesionMeasurement | undefined): LesionPoint {
  return {
    role: definition.role,
    nodal: isNodalSite(definition.site),
    // 続いているはずの病変に計測が無い時点は、評価不能として数える。
    status: measurement?.status ?? "not-evaluable",
    longest: measurement?.longest ?? null,
    short: measurement?.short ?? null,
  };
}

/** その時点で評価の対象になる病変(その時点までに現れたもの)。 */
function pointsAt(lesions: SeriesLesion[], assessment: TumorAssessment): LesionPoint[] {
  const measured = new Map(assessment.lesions.map((lesion) => [lesion.key, lesion]));
  return lesions
    .filter((lesion) => lesion.firstDate <= assessment.date)
    .map((lesion) => lesionPoint(lesion, measured.get(lesion.key)));
}

/** ベースラインの計算。径和だけを出し、効果は判定しない。 */
function evaluateBaseline(points: LesionPoint[]): TimepointEvaluation {
  return { ...evaluateTimepoint(points, null, null), nonTarget: null, overall: null };
}

function seriesLabel(assessments: TumorAssessment[]): string {
  const names = [...new Set(assessments.flatMap((a) => a.treatments.map((t) => t.name)).filter(Boolean))];
  const subject = names.join("・") || assessments.find((a) => a.problem)?.problem?.display || "";
  return [`${assessments[0]?.date ?? ""}〜`, subject].filter(Boolean).join(" ");
}

function buildSeries(key: string, unsorted: TumorAssessment[]): TumorResponseSeries {
  const assessments = [...unsorted].sort((a, b) => a.date.localeCompare(b.date));
  const lesions = seriesLesionsOf(assessments);
  const baseline = assessments.find((a) => a.baseline);
  let baselineSum: number | null = null;
  let nadirSum: number | null = null;

  const timepoints = assessments.map((assessment): TumorResponseTimepoint => {
    const measured = criteriaOf(assessment.criteria).measured;
    if (!measured || !baseline || assessment.date < baseline.date) {
      return { assessment, evaluation: null, nadirSum: null, stale: false };
    }
    const points = pointsAt(lesions, assessment);
    if (assessment === baseline) {
      const evaluation = evaluateBaseline(points);
      baselineSum = evaluation.sumComplete ? evaluation.sum : null;
      nadirSum = baselineSum;
      return { assessment, evaluation, nadirSum: null, stale: false };
    }
    const before = nadirSum;
    const evaluation = evaluateTimepoint(points, baselineSum, before);
    if (evaluation.sumComplete && evaluation.sum !== null && (nadirSum === null || evaluation.sum < nadirSum)) {
      nadirSum = evaluation.sum;
    }
    return { assessment, evaluation, nadirSum: before, stale: assessment.suggested !== evaluation.overall };
  });

  const judged = timepoints.filter((timepoint) => !timepoint.assessment.baseline);
  return {
    key,
    label: seriesLabel(assessments),
    startDate: assessments[0]?.date ?? "",
    timepoints,
    lesions,
    baselineSum,
    latest: judged.at(-1) ?? null,
    best: bestResponse(judged.map((timepoint) => timepoint.assessment.response)),
    progressionDate: judged.find((timepoint) => timepoint.assessment.response === "PD")?.assessment.date ?? "",
  };
}

/** 評価を系列ごとにまとめる。最初の評価日の新しい順。 */
export function tumorResponseSeriesOf(assessments: TumorAssessment[]): TumorResponseSeries[] {
  const byKey = new Map<string, TumorAssessment[]>();
  for (const assessment of assessments) {
    byKey.set(assessment.seriesKey, [...(byKey.get(assessment.seriesKey) ?? []), assessment]);
  }
  return [...byKey.entries()]
    .map(([key, list]) => buildSeries(key, list))
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
}

export interface TreatmentResponse {
  series: TumorResponseSeries;
  timepoint: TumorResponseTimepoint;
}

/** ある治療(レジメン適用 / 治療処方)に結び付く最新の効果判定。 */
export function latestResponseOfTreatment(series: TumorResponseSeries[], srId: string): TreatmentResponse | null {
  let latest: TreatmentResponse | null = null;
  for (const one of series) {
    for (const timepoint of one.timepoints) {
      const { assessment } = timepoint;
      if (assessment.baseline || !assessment.treatments.some((treatment) => treatment.srId === srId)) continue;
      if (!latest || assessment.date > latest.timepoint.assessment.date) latest = { series: one, timepoint };
    }
  }
  return latest;
}

/** その治療の評価を含む系列(新しい順の先頭)。 */
export function seriesOfTreatment(series: TumorResponseSeries[], srId: string): TumorResponseSeries | undefined {
  return series.find((one) =>
    one.timepoints.some((timepoint) => timepoint.assessment.treatments.some((treatment) => treatment.srId === srId)),
  );
}

/** レジメン中止の根拠に選べる評価(効果判定の新しい順)。 */
export function progressionEvidenceCandidates(series: TumorResponseSeries[]): TumorAssessment[] {
  return assessmentsOfSeries(series)
    .filter((assessment) => !assessment.baseline && assessment.response)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** 中止の根拠の初期値。その治療に結び付く最新の PD。 */
export function defaultProgressionEvidence(candidates: TumorAssessment[], srId: string): TumorAssessment | undefined {
  return candidates.find(
    (assessment) => assessment.response === "PD" && assessment.treatments.some((treatment) => treatment.srId === srId),
  );
}

/** 根拠の評価の写し。「2026-12-10 PD」。 */
export function tumorAssessmentEvidenceLabel(assessment: TumorAssessment): string {
  return `${assessment.date} ${responseLabel(assessment.response)}`.trim();
}

// ---- 表示 ----

/** 「-35%」「+20%」。出せなければ空。 */
export function changeLabel(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined) return "";
  const percent = Math.round(ratio * 100);
  return `${percent > 0 ? "+" : ""}${percent}%`;
}

/** 「標的 1 肝 S6」。リンパ節の標的は径が短径であることを添える。 */
export function seriesLesionLabel(lesion: Pick<SeriesLesion, "role" | "number" | "site" | "name">): string {
  const name = lesion.name || lesionSiteDisplay(lesion.site);
  const suffix = lesion.role === "target" && isNodalSite(lesion.site) ? "(短径)" : "";
  return `${lesionRoleLabel(lesion.role)} ${lesion.number} ${name}${suffix}`.trim();
}

/** 追跡表のセル。標的は径和に入る径(mm)、それ以外は状態。 */
export function lesionCellLabel(definition: SeriesLesion, measurement: TumorLesionMeasurement | undefined): string {
  if (!measurement) return "";
  if (definition.role !== "target" || measurement.status !== "measured") return LESION_STATUS_LABELS[measurement.status];
  const diameter = lesionDiameter(lesionPoint(definition, measurement));
  return diameter === null ? "" : String(diameter);
}

/** カルテのカードと一覧に出す 1 行。「PR(径和 -35%)」「ベースライン」。 */
export function tumorResponseSummary(timepoint: TumorResponseTimepoint): string {
  if (timepoint.assessment.baseline) return "ベースライン";
  const change = changeLabel(timepoint.evaluation?.baselineChange);
  return `${responseLabel(timepoint.assessment.response)}${change ? `(径和 ${change})` : ""}`;
}

/** 系列に分ける前の評価の並び(カルテのタイムラインに 1 件ずつ置く)。 */
export function assessmentsOfSeries(series: TumorResponseSeries[]): TumorAssessment[] {
  return series.flatMap((s) => s.timepoints.map((timepoint) => timepoint.assessment));
}

/** カルテのカードの見出し。「PR mFOLFOX6」「ベースライン mFOLFOX6」。 */
export function tumorAssessmentLabel(assessment: TumorAssessment): string {
  return [assessment.baseline ? "ベースライン" : responseLabel(assessment.response), treatmentNames(assessment)]
    .filter(Boolean)
    .join(" ");
}

export function treatmentNames(assessment: TumorAssessment): string {
  return assessment.treatments.map((treatment) => treatment.name).filter(Boolean).join("・");
}

// ---- 入力 ----

export interface LesionRowValues {
  /** 画面の行の鍵。 */
  rowId: string;
  /** 病変の鍵。 */
  key: string;
  /** 編集中の評価にある計測の Observation id。無ければ空。 */
  measurementId: string;
  /** 前の評価から続いている病変。区分・部位・名前は直せない。 */
  carried: boolean;
  /** 後ろの評価にも計測がある病変。行を消せず、区分を変えられない。 */
  locked: boolean;
  /** 区分ごとの連番。0 は保存のときに振る。 */
  number: number;
  role: LesionRole;
  site: string;
  name: string;
  longest: string;
  short: string;
  status: LesionStatus;
  /** 前回の値(表示のみ)。 */
  previous: string;
}

export interface TumorResponseFormValues {
  date: string;
  criteria: CriteriaCode;
  treatments: TumorResponseTreatment[];
  problem: ProblemRef | null;
  sources: TumorResponseSource[];
  lesions: LesionRowValues[];
  /** 医師が選んだ総合効果。空は提案に従う。 */
  response: ResponseCode | "";
  reason: string;
  note: string;
}

function numberText(value: number | null): string {
  return value === null ? "" : String(value);
}

function parseDiameter(text: string): number | null {
  const value = Number(text);
  return text.trim() === "" || !Number.isFinite(value) || value < 0 ? null : value;
}

export function emptyLesionRow(role: LesionRole): LesionRowValues {
  return {
    rowId: crypto.randomUUID(),
    key: crypto.randomUUID(),
    measurementId: "",
    carried: false,
    locked: false,
    number: 0,
    role,
    site: "",
    name: "",
    longest: "",
    short: "",
    status: LESION_STATUSES_BY_ROLE[role][0],
    previous: "",
  };
}

/**
 * ほかの系列の病変を、新しい系列のベースラインの行として写す(径は測り直すので空)。
 * 最後の計測で消失していた病変は写さず、新病変は非標的にする。同じ区分・部位・名前の行があれば足さない。
 */
export function copiedLesionRows(source: TumorResponseSeries, current: LesionRowValues[]): LesionRowValues[] {
  const copied: LesionRowValues[] = [];
  for (const definition of source.lesions) {
    const last = source.timepoints
      .flatMap((timepoint) => timepoint.assessment.lesions.filter((lesion) => lesion.key === definition.key))
      .at(-1);
    if (last?.status === "absent") continue;
    const role: LesionRole = definition.role === "new" ? "non-target" : definition.role;
    const same = (row: LesionRowValues) => row.role === role && row.site === definition.site && row.name === definition.name;
    if ([...current, ...copied].some(same)) continue;
    copied.push({ ...emptyLesionRow(role), site: definition.site, name: definition.name });
  }
  return copied;
}

/** その評価日の直前の計測(前回の値の表示に使う)。 */
function previousMeasurement(
  series: TumorResponseSeries | null,
  key: string,
  date: string,
  excludeId: string | undefined,
): { definition: SeriesLesion; measurement: TumorLesionMeasurement } | null {
  const definition = series?.lesions.find((lesion) => lesion.key === key);
  if (!series || !definition) return null;
  const earlier = series.timepoints
    .filter((timepoint) => timepoint.assessment.id !== excludeId && (!date || timepoint.assessment.date < date))
    .flatMap((timepoint) => timepoint.assessment.lesions.filter((lesion) => lesion.key === key));
  const measurement = earlier.at(-1);
  return measurement ? { definition, measurement } : null;
}

/**
 * 評価の入力の初期値。新規は、系列に続いている病変を前回の値つきで並べる(径は空)。
 * 編集は、保存してある計測を並べる。
 */
export function tumorResponseFormOf(args: {
  series: TumorResponseSeries | null;
  existing?: TumorAssessment;
  date: string;
  criteria: CriteriaCode;
  treatments: TumorResponseTreatment[];
  problem: ProblemRef | null;
  sources?: TumorResponseSource[];
}): TumorResponseFormValues {
  const { series, existing } = args;
  const date = existing?.date ?? args.date;
  const laterKeys = new Set(
    (series?.timepoints ?? [])
      .filter((timepoint) => existing && timepoint.assessment.id !== existing.id && timepoint.assessment.date > existing.date)
      .flatMap((timepoint) => timepoint.assessment.lesions.map((lesion) => lesion.key)),
  );
  const previousLabel = (key: string) => {
    const previous = previousMeasurement(series, key, date, existing?.id);
    return previous ? lesionCellLabel(previous.definition, previous.measurement) : "";
  };

  const lesions: LesionRowValues[] = existing
    ? existing.lesions.map((lesion) => {
        const definition = series?.lesions.find((one) => one.key === lesion.key);
        const carried = Boolean(definition && definition.firstDate < existing.date);
        return {
          rowId: lesion.id,
          key: lesion.key,
          measurementId: lesion.id,
          carried,
          locked: laterKeys.has(lesion.key),
          number: definition?.number ?? lesion.number,
          role: definition?.role ?? lesion.role,
          site: definition?.site ?? lesion.site,
          name: definition?.name ?? lesion.name,
          longest: numberText(lesion.longest),
          short: numberText(lesion.short),
          status: lesion.status,
          previous: carried ? previousLabel(lesion.key) : "",
        };
      })
    : criteriaOf(args.criteria).measured
      ? (series?.lesions ?? []).map((definition) => ({
          rowId: definition.key,
          key: definition.key,
          measurementId: "",
          carried: true,
          locked: false,
          number: definition.number,
          role: definition.role,
          site: definition.site,
          name: definition.name,
          longest: "",
          short: "",
          status: LESION_STATUSES_BY_ROLE[definition.role][0],
          previous: previousLabel(definition.key),
        }))
      : [];

  return {
    date,
    criteria: existing?.criteria ?? args.criteria,
    treatments: existing?.treatments ?? args.treatments,
    problem: existing?.problem ?? args.problem,
    sources: existing?.sources ?? args.sources ?? [],
    lesions,
    // 提案どおりに確定した評価は空にして、開き直したときの計算に従わせる。
    response: existing?.response && existing.response !== existing.suggested ? existing.response : "",
    reason: existing?.reason ?? "",
    note: existing?.note ?? "",
  };
}

function rowPoint(row: LesionRowValues): LesionPoint {
  return {
    role: row.role,
    nodal: isNodalSite(row.site),
    status: row.status,
    longest: parseDiameter(row.longest),
    short: parseDiameter(row.short),
  };
}

export interface DraftEvaluation {
  /** この評価がベースラインになる(計測のある判定方式で、系列にまだベースラインが無い)。 */
  baseline: boolean;
  evaluation: TimepointEvaluation | null;
}

/**
 * 入力中の評価を、系列の前の評価に照らして計算する。
 * ベースラインかどうかは入力では選ばせず、系列の状態から決める。
 */
export function evaluateDraft(
  values: TumorResponseFormValues,
  series: TumorResponseSeries | null,
  existing: TumorAssessment | undefined,
): DraftEvaluation {
  if (!criteriaOf(values.criteria).measured) return { baseline: false, evaluation: null };
  const others = (series?.timepoints ?? []).filter((timepoint) => timepoint.assessment.id !== existing?.id);
  const seriesBaseline = others.find((timepoint) => timepoint.assessment.baseline);
  const points = values.lesions.map(rowPoint);
  if (!seriesBaseline) return { baseline: true, evaluation: evaluateBaseline(points) };

  const baselineSum = seriesBaseline.evaluation?.sumComplete ? seriesBaseline.evaluation.sum : null;
  const earlierSums = others
    .filter((timepoint) => timepoint.assessment.date < values.date && timepoint.evaluation?.sumComplete)
    .flatMap((timepoint) => (timepoint.evaluation?.sum === null || timepoint.evaluation?.sum === undefined ? [] : [timepoint.evaluation.sum]));
  const nadirSum = earlierSums.length > 0 ? Math.min(...earlierSums) : null;
  return { baseline: false, evaluation: evaluateTimepoint(points, baselineSum, nadirSum) };
}

/** 入力中の評価の総合効果(医師が選んでいなければ提案)。 */
export function draftResponse(values: TumorResponseFormValues, draft: DraftEvaluation): ResponseCode | "" {
  if (draft.baseline) return "";
  return values.response || draft.evaluation?.overall || "";
}

/**
 * 基準から外れた標的の行(行の鍵 → 理由)。保存は止めず、行に印を出すだけ。
 * 径の下限はベースラインのときだけ見る(縮小した病変を弾かない)。
 */
export function lesionRowNotices(rows: LesionRowValues[], baseline: boolean): Map<string, string> {
  const notices = new Map<string, string>();
  const targets = rows.filter((row) => row.role === "target");
  const perSite = new Map<string, number>();
  targets.forEach((row, index) => {
    const reasons: string[] = [];
    if (index >= MAX_TARGET_LESIONS) reasons.push(`標的病変は ${MAX_TARGET_LESIONS} 個まで`);
    if (row.site && row.site !== OTHER_SITE) {
      const count = (perSite.get(row.site) ?? 0) + 1;
      perSite.set(row.site, count);
      if (count > MAX_TARGET_LESIONS_PER_ORGAN) reasons.push(`標的病変は 1 臓器 ${MAX_TARGET_LESIONS_PER_ORGAN} 個まで`);
    }
    if (baseline && row.status === "measured") {
      const point = rowPoint(row);
      if (point.nodal && point.short !== null && point.short < MIN_TARGET_NODE_SHORT_MM) {
        reasons.push(`標的のリンパ節は短径 ${MIN_TARGET_NODE_SHORT_MM} mm 以上`);
      }
      if (!point.nodal && point.longest !== null && point.longest < MIN_TARGET_LONGEST_MM) {
        reasons.push(`標的病変は長径 ${MIN_TARGET_LONGEST_MM} mm 以上`);
      }
    }
    if (reasons.length > 0) notices.set(row.rowId, reasons.join("、"));
  });
  return notices;
}

export function validateTumorResponse(
  values: TumorResponseFormValues,
  draft: DraftEvaluation,
  series: TumorResponseSeries | null,
  existing: TumorAssessment | undefined,
): string | null {
  if (!values.date) return "評価日を入力してください";
  const others = (series?.timepoints ?? []).filter((timepoint) => timepoint.assessment.id !== existing?.id);
  if (others.some((timepoint) => timepoint.assessment.date === values.date)) {
    return "この系列には同じ評価日の評価があります";
  }
  const measured = criteriaOf(values.criteria).measured;
  if (measured) {
    const seriesBaseline = others.find((timepoint) => timepoint.assessment.baseline);
    if (seriesBaseline && seriesBaseline.assessment.date >= values.date) {
      return "評価日はベースラインより後の日にしてください";
    }
    const later = others.filter((timepoint) => criteriaOf(timepoint.assessment.criteria).measured);
    if (draft.baseline && later.some((timepoint) => timepoint.assessment.date <= values.date)) {
      return "ベースラインの評価日は、ほかの評価より前の日にしてください";
    }
    if (draft.baseline && values.lesions.length === 0) return "病変を 1 つ以上入力してください";
    for (const row of values.lesions) {
      if (!row.site) return "病変の部位を選んでください";
      if (row.role !== "target" || row.status !== "measured") continue;
      const point = rowPoint(row);
      if ((point.nodal ? point.short : point.longest) === null) {
        return point.nodal ? "リンパ節の標的病変は短径を入力してください" : "標的病変の長径を入力してください";
      }
    }
  }
  if (draft.baseline) return null;
  const response = draftResponse(values, draft);
  if (!response) return "総合効果を選んでください";
  const suggested = draft.evaluation?.overall ?? null;
  if (measured && suggested && response !== suggested && !values.reason.trim()) {
    return "計算と違う総合効果にする理由を入力してください";
  }
  return null;
}

// ---- 書く ----

function responseConcept(code: ResponseCode): fhir4.CodeableConcept {
  return { coding: [{ system: RESPONSE_SYSTEM, code, display: responseLabel(code) }] };
}

function component(code: string, display: string): fhir4.CodeableConcept {
  return { coding: [{ system: RESPONSE_SYSTEM, code, display }] };
}

function millimeters(value: number): fhir4.Quantity {
  return { value, unit: "mm", system: UCUM, code: "mm" };
}

function lesionDefinitionOf(row: Pick<LesionRowValues, "role" | "site" | "name" | "number">) {
  const name = row.name.trim();
  return {
    code: { coding: [TUMOR_SIZE_CODE], ...(name ? { text: name } : {}) },
    bodySite: {
      coding: [{ system: LESION_SITE_SYSTEM, code: row.site, display: lesionSiteDisplay(row.site) }],
      ...(name ? { text: name } : {}),
    },
    extension: [
      {
        url: LESION_EXT_URL,
        extension: [
          { url: "role", valueCode: row.role },
          { url: "number", valueInteger: row.number },
        ],
      },
    ],
  };
}

function buildLesionMeasurement(row: LesionRowValues, patientId: string, date: string): fhir4.Observation {
  const point = rowPoint(row);
  const measured = row.role === "target" && row.status === "measured";
  return {
    resourceType: "Observation",
    ...(row.measurementId ? { id: row.measurementId } : {}),
    status: "final",
    category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, ...TUMOR_LESION_CATEGORY }] }],
    ...lesionDefinitionOf(row),
    identifier: [{ system: LESION_IDENTIFIER_SYSTEM, value: row.key }],
    subject: { reference: `Patient/${patientId}` },
    effectiveDateTime: date,
    component: [
      ...(measured && point.longest !== null
        ? [{ code: { coding: [LONGEST_CODE] }, valueQuantity: millimeters(point.longest) }]
        : []),
      ...(measured && point.short !== null
        ? [{ code: { coding: [SHORT_CODE] }, valueQuantity: millimeters(point.short) }]
        : []),
      {
        code: component("lesion-status", "状態"),
        valueCodeableConcept: {
          coding: [{ system: LESION_STATUS_SYSTEM, code: row.status, display: LESION_STATUS_LABELS[row.status] }],
        },
      },
    ],
  };
}

/** 区分ごとの連番を、まだ振っていない行に振る(系列で使った番号の続き)。 */
function numberedRows(rows: LesionRowValues[], series: TumorResponseSeries | null): LesionRowValues[] {
  const next = new Map<LesionRole, number>();
  for (const role of LESION_ROLES) {
    const used = [
      ...(series?.lesions ?? []).filter((lesion) => lesion.role === role).map((lesion) => lesion.number),
      ...rows.filter((row) => row.role === role).map((row) => row.number),
    ];
    next.set(role, Math.max(0, ...used) + 1);
  }
  return rows.map((row) => {
    if (row.number > 0) return row;
    const number = next.get(row.role) ?? 1;
    next.set(row.role, number + 1);
    return { ...row, number };
  });
}

export interface TumorResponseSaveInput {
  patientId: string;
  /** 系列の鍵。新しい系列なら新規の uuid。 */
  seriesKey: string;
  series: TumorResponseSeries | null;
  values: TumorResponseFormValues;
  draft: DraftEvaluation;
  existing?: TumorAssessment;
  /** 判定した医師。編集では元の医師を残す。 */
  performer?: fhir4.Reference;
}

/**
 * 評価 1 回ぶんの保存(評価 + その時点の病変の計測)を 1 本の transaction にする。
 * 外した行の計測は消し、病変の部位・名前を直したときは後ろの評価の計測にも写す。
 */
export function buildTumorResponseBundle(input: TumorResponseSaveInput): fhir4.Bundle {
  const { patientId, seriesKey, series, values, draft, existing } = input;
  const measured = criteriaOf(values.criteria).measured;
  const rows = measured ? numberedRows(values.lesions, series) : [];
  const evaluation = draft.evaluation;
  const response = draftResponse(values, draft);
  const suggested = draft.baseline ? null : (evaluation?.overall ?? null);

  const lesionEntries = rows.map((row): fhir4.BundleEntry => {
    const resource = buildLesionMeasurement(row, patientId, values.date);
    return row.measurementId
      ? { resource, request: { method: "PUT", url: `Observation/${row.measurementId}` } }
      : { fullUrl: `urn:uuid:${crypto.randomUUID()}`, resource, request: { method: "POST", url: "Observation" } };
  });

  const criteria = criteriaOf(values.criteria);
  const assessment: fhir4.Observation = {
    resourceType: "Observation",
    ...(existing ? { id: existing.id } : {}),
    status: "final",
    category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, ...TUMOR_RESPONSE_CATEGORY }] }],
    code: {
      coding: [
        draft.baseline
          ? { system: RESPONSE_SYSTEM, code: BASELINE_CODE, display: "ベースライン" }
          : { system: RESPONSE_SYSTEM, code: OVERALL_CODE, display: "総合効果" },
      ],
    },
    identifier: [{ system: SERIES_IDENTIFIER_SYSTEM, value: seriesKey }],
    subject: { reference: `Patient/${patientId}` },
    effectiveDateTime: values.date,
    ...(response ? { valueCodeableConcept: responseConcept(response) } : {}),
    method: { coding: [{ system: CRITERIA_SYSTEM, code: criteria.code, display: criteria.display }] },
    ...(values.treatments.length > 0
      ? { basedOn: values.treatments.map((treatment) => ({ reference: `ServiceRequest/${treatment.srId}` })) }
      : {}),
    ...(lesionEntries.length > 0
      ? {
          hasMember: lesionEntries.map((entry) => ({
            reference: entry.fullUrl ?? `Observation/${entry.resource?.id}`,
          })),
        }
      : {}),
    ...(input.performer ? { performer: [input.performer] } : {}),
    extension: [
      ...values.treatments.map((treatment) => ({
        url: TREATMENT_CONTEXT_EXT_URL,
        extension: [
          { url: "type", valueCode: treatment.type },
          { url: "name", valueString: treatment.name },
        ],
      })),
      ...(values.problem
        ? [
            {
              url: VITAL_PROBLEM_EXT_URL,
              valueReference: { reference: `Condition/${values.problem.conditionId}`, display: values.problem.display },
            },
          ]
        : []),
      ...values.sources.map((source) => ({
        url: SOURCE_EXT_URL,
        valueReference: { reference: `DiagnosticReport/${source.reportId}`, display: source.display },
      })),
    ],
    ...(values.note.trim() ? { note: [{ text: values.note.trim() }] } : {}),
  };
  const components: fhir4.ObservationComponent[] = [];
  if (measured && evaluation) {
    if (evaluation.sum !== null) {
      components.push({ code: component("sum-of-diameters", "径和"), valueQuantity: millimeters(evaluation.sum) });
    }
    if (evaluation.target) {
      components.push({ code: component("target-response", "標的病変の効果"), valueCodeableConcept: responseConcept(evaluation.target) });
    }
    if (evaluation.nonTarget) {
      components.push({ code: component("non-target-response", "非標的病変の効果"), valueCodeableConcept: responseConcept(evaluation.nonTarget) });
    }
    if (!draft.baseline) components.push({ code: component("new-lesion", "新病変"), valueBoolean: evaluation.newLesion });
    if (suggested) {
      components.push({ code: component("suggested-response", "計算した総合効果"), valueCodeableConcept: responseConcept(suggested) });
    }
  }
  if (suggested && response && response !== suggested && values.reason.trim()) {
    components.push({ code: component("override-reason", "理由"), valueString: values.reason.trim() });
  }
  if (components.length > 0) assessment.component = components;
  if (assessment.extension?.length === 0) delete assessment.extension;

  const keptIds = new Set(rows.map((row) => row.measurementId).filter(Boolean));
  const removed = (existing?.lesions ?? []).filter((lesion) => !keptIds.has(lesion.id));

  // 病変の定義(部位・名前・区分)は最初に現れた評価のものを読むが、後ろの計測の写しもそろえておく。
  const definitionUpdates = rows
    .filter((row) => !row.carried)
    .flatMap((row) =>
      (series?.timepoints ?? [])
        .filter((timepoint) => timepoint.assessment.id !== existing?.id)
        .flatMap((timepoint) => timepoint.assessment.lesions.filter((lesion) => lesion.key === row.key))
        .filter((lesion) => lesion.site !== row.site || lesion.name !== row.name.trim() || lesion.role !== row.role)
        .map((lesion): fhir4.BundleEntry => ({
          resource: { ...lesion.observation, ...lesionDefinitionOf(row) },
          request: { method: "PUT", url: `Observation/${lesion.id}` },
        })),
    );

  const bundle: fhir4.Bundle = {
    resourceType: "Bundle",
    type: "transaction",
    entry: [
      ...lesionEntries,
      existing
        ? { resource: assessment, request: { method: "PUT", url: `Observation/${existing.id}` } }
        : { fullUrl: `urn:uuid:${crypto.randomUUID()}`, resource: assessment, request: { method: "POST", url: "Observation" } },
      ...definitionUpdates,
      ...removed.map((lesion): fhir4.BundleEntry => ({ request: { method: "DELETE", url: `Observation/${lesion.id}` } })),
    ],
  };
  return withVersionLock(bundle, existing?.observation, ...(existing?.lesions ?? []).map((lesion) => lesion.observation));
}

/** 評価とその時点の病変の計測をまとめて消す。 */
export function buildTumorResponseDeleteBundle(assessment: TumorAssessment): fhir4.Bundle {
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: [assessment.id, ...assessment.lesions.map((lesion) => lesion.id)].map((id) => ({
      request: { method: "DELETE", url: `Observation/${id}` },
    })),
  };
}

/** 削除できない理由。消せるなら null。後ろに計測のある評価が続くベースラインは、径和の基準なので残す。 */
export function tumorResponseDeleteBlock(series: TumorResponseSeries, assessment: TumorAssessment): string | null {
  if (!assessment.baseline) return null;
  const followed = series.timepoints.some(
    (timepoint) => !timepoint.assessment.baseline && criteriaOf(timepoint.assessment.criteria).measured,
  );
  return followed ? "後ろに評価が続くベースラインは削除できません" : null;
}
