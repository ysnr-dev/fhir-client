import { diffDays } from "../lib/dates";
import {
  patientColumnLabel,
  patientColumnsOf,
  patientRowOf,
  type ExtractOutput,
  type ExtractPatientRow,
} from "./extractQueryHelpers";
import {
  findingsLabel,
  parseTumorAssessments,
  tumorResponseSeriesOf,
  type TumorAssessment,
  type TumorResponseSeries,
  type TumorResponseTimepoint,
  type TumorResponseTreatmentType,
} from "./tumorResponseHelpers";
import { confirmedResponse, criteriaOf, responseLabel, type ResponseCode } from "./tumorResponseRules";

// 治療効果の抽出(docs/data-extract-design.md §26)。治療効果の評価を「評価 1 回 = 1 行」か、
// 「系列(1 つのベースラインと比べる評価の並び)= 1 行」の表にする。系列ごとの表は最良総合効果・増悪日・確定した奏効を出し、
// 奏効率を件数に添える。径和の変化率と計算した総合効果は、カルテのタブ「治療効果」と同じく読んだ記録から数え直す。

export type TumorResponseRowMode = "assessment" | "series";

export const TUMOR_RESPONSE_ROW_MODES: { value: TumorResponseRowMode; label: string }[] = [
  { value: "assessment", label: "評価ごと" },
  { value: "series", label: "系列ごと" },
];

/** 治療の種別での絞り込み。none は治療に結び付かない評価。 */
export type TumorResponseTreatmentFilter = TumorResponseTreatmentType | "none";

export const TUMOR_RESPONSE_TREATMENT_FILTERS: { value: TumorResponseTreatmentFilter; label: string }[] = [
  { value: "chemo-regimen", label: "化学療法" },
  { value: "radiotherapy", label: "放射線治療" },
  { value: "none", label: "治療なし" },
];

function treatmentTypeLabel(type: TumorResponseTreatmentType): string {
  return TUMOR_RESPONSE_TREATMENT_FILTERS.find((option) => option.value === type)?.label ?? type;
}

export interface TumorResponseExtractTable {
  header: string[];
  /** 折り返さない列の数(患者の列の後ろ)。 */
  fixedCount: number;
  rows: { key: string; patient: ExtractPatientRow; cells: string[] }[];
  /** 系列ごとの表の奏効率。「奏効率 40%(4/10) 確定 30%(3/10)」。効果判定のある系列が無ければ出さない。 */
  responseRate?: string;
}

const ASSESSMENT_HEADERS = [
  "評価日",
  "区分",
  "判定方式",
  "治療の種別",
  "治療",
  "病名",
  "総合効果",
  "計算",
  "径和",
  "ベースライン比(%)",
  "最小値比(%)",
  "標的",
  "非標的",
  "新病変",
  "所見",
  "判定医",
  "根拠",
  "理由",
  "コメント",
];
const ASSESSMENT_FIXED = 16;

const SERIES_HEADERS = [
  "開始日",
  "治療の種別",
  "治療",
  "病名",
  "判定方式",
  "評価回数",
  "ベースライン径和",
  "最小径和",
  "最良の径和変化率(%)",
  "最良総合効果",
  "奏効",
  "確定した奏効",
  "増悪日",
  "増悪までの日数",
  "最新の評価日",
  "最新の総合効果",
];

/** 複数の値を 1 セルにまとめる(内訳の「分割」で値ごとに数えられる区切り)。 */
function joined(values: string[]): string {
  return [...new Set(values.filter(Boolean))].join("、");
}

function numberCell(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

/** 変化率を % の整数にする(-0.35 → "-35")。 */
function percentCell(ratio: number | null | undefined): string {
  return ratio === null || ratio === undefined ? "" : String(Math.round(ratio * 100));
}

function treatmentTypes(assessments: TumorAssessment[]): string {
  return joined(assessments.flatMap((a) => a.treatments.map((treatment) => treatmentTypeLabel(treatment.type))));
}

function treatmentNamesOf(assessments: TumorAssessment[]): string {
  return joined(assessments.flatMap((a) => a.treatments.map((treatment) => treatment.name)));
}

function subjectIdOf(assessment: TumorAssessment): string {
  return assessment.observation.subject?.reference?.split("/").pop() ?? "";
}

function assessmentCells({ assessment, evaluation }: TumorResponseTimepoint): string[] {
  const judged = !assessment.baseline;
  return [
    assessment.date,
    assessment.baseline ? "ベースライン" : "効果判定",
    criteriaOf(assessment.criteria).display,
    treatmentTypes([assessment]),
    treatmentNamesOf([assessment]),
    assessment.problem?.display ?? "",
    responseLabel(assessment.response, assessment.criteria),
    judged ? responseLabel(evaluation?.overall, assessment.criteria) : "",
    numberCell(evaluation?.sum ?? assessment.sum),
    judged ? percentCell(evaluation?.baselineChange) : "",
    judged ? percentCell(evaluation?.nadirChange) : "",
    judged ? responseLabel(evaluation?.target, assessment.criteria) : "",
    judged ? responseLabel(evaluation?.nonTarget, assessment.criteria) : "",
    judged && evaluation ? (evaluation.newLesion ? "あり" : "なし") : "",
    findingsLabel(assessment),
    assessment.performer?.display ?? "",
    joined(assessment.sources.map((source) => source.display)),
    assessment.reason,
    assessment.note,
  ];
}

function isResponder(response: ResponseCode | null): boolean {
  return response === "CR" || response === "PR";
}

/** 系列の確定した奏効(判定の規則 §3.7)。 */
function confirmedOf(series: TumorResponseSeries): "CR" | "PR" | null {
  return confirmedResponse(
    series.timepoints
      .filter((timepoint) => !timepoint.assessment.baseline)
      .map(({ assessment }) => ({ date: assessment.date, response: assessment.response })),
  );
}

function seriesCells(series: TumorResponseSeries): string[] {
  const assessments = series.timepoints.map((timepoint) => timepoint.assessment);
  const judged = series.timepoints.filter((timepoint) => !timepoint.assessment.baseline);
  const sums = series.timepoints.flatMap(({ evaluation }) =>
    evaluation?.sumComplete && evaluation.sum !== null ? [evaluation.sum] : [],
  );
  const changes = judged.flatMap(({ evaluation }) =>
    evaluation?.baselineChange === null || evaluation?.baselineChange === undefined ? [] : [evaluation.baselineChange],
  );
  return [
    series.startDate,
    treatmentTypes(assessments),
    treatmentNamesOf(assessments),
    assessments.find((a) => a.problem)?.problem?.display ?? "",
    joined(assessments.map((a) => criteriaOf(a.criteria).display)),
    String(judged.length),
    numberCell(series.baselineSum),
    numberCell(sums.length > 0 ? Math.min(...sums) : null),
    percentCell(changes.length > 0 ? Math.min(...changes) : null),
    responseLabel(series.best, series.criteria),
    judged.length > 0 ? (isResponder(series.best) ? "あり" : "なし") : "",
    responseLabel(confirmedOf(series), series.criteria),
    series.progressionDate,
    series.progressionDate ? String(diffDays(series.startDate, series.progressionDate)) : "",
    series.latest?.assessment.date ?? "",
    responseLabel(series.latest?.assessment.response, series.latest?.assessment.criteria),
  ];
}

function rateLabel(count: number, total: number): string {
  return `${Math.round((count / total) * 100)}%(${count}/${total})`;
}

/**
 * 治療効果の評価を表にする。observations は当たった評価の患者の評価と病変の計測すべて(径和の最小値と最良総合効果は
 * 期間の外の評価も要る)、matchedIds は条件に当たった評価。評価ごとは評価日の新しい順、系列ごとは患者番号 → 開始日の順。
 * 系列ごとの総合効果の絞り込み(responses)は最良総合効果に当てる。
 */
export function tumorResponseExtractTable(
  observations: fhir4.Observation[],
  matchedIds: ReadonlySet<string>,
  patients: Map<string, fhir4.Patient>,
  mode: TumorResponseRowMode,
  responses: ResponseCode[],
): TumorResponseExtractTable {
  const seriesList = tumorResponseSeriesOf(parseTumorAssessments(observations));
  const patientOf = (assessment: TumorAssessment | undefined) => {
    const patientId = assessment ? subjectIdOf(assessment) : "";
    return patientRowOf(patientId, patients.get(patientId));
  };
  const byPatientNumber = (a: ExtractPatientRow, b: ExtractPatientRow) =>
    a.patientNumber.localeCompare(b.patientNumber, undefined, { numeric: true });

  if (mode === "assessment") {
    const rows = seriesList
      .flatMap((series) => series.timepoints)
      .filter((timepoint) => matchedIds.has(timepoint.assessment.id))
      .map((timepoint) => ({
        key: timepoint.assessment.id,
        patient: patientOf(timepoint.assessment),
        date: timepoint.assessment.date,
        cells: assessmentCells(timepoint),
      }))
      .sort((a, b) => b.date.localeCompare(a.date) || byPatientNumber(a.patient, b.patient));
    return {
      header: ASSESSMENT_HEADERS,
      fixedCount: ASSESSMENT_FIXED,
      rows: rows.map(({ key, patient, cells }) => ({ key, patient, cells })),
    };
  }

  const matched = seriesList
    .filter((series) => series.timepoints.some((timepoint) => matchedIds.has(timepoint.assessment.id)))
    .filter((series) => responses.length === 0 || (series.best !== null && responses.includes(series.best)));
  const rows = matched
    .map((series) => ({
      key: series.key,
      patient: patientOf(series.timepoints[0]?.assessment),
      startDate: series.startDate,
      cells: seriesCells(series),
    }))
    .sort((a, b) => byPatientNumber(a.patient, b.patient) || a.startDate.localeCompare(b.startDate));

  const judged = matched.filter((series) => series.latest !== null);
  const responders = judged.filter((series) => isResponder(series.best)).length;
  const confirmed = judged.filter((series) => confirmedOf(series) !== null).length;
  return {
    header: SERIES_HEADERS,
    fixedCount: SERIES_HEADERS.length,
    rows: rows.map(({ key, patient, cells }) => ({ key, patient, cells })),
    responseRate:
      judged.length > 0
        ? `奏効率 ${rateLabel(responders, judged.length)} 確定 ${rateLabel(confirmed, judged.length)}`
        : undefined,
  };
}

export function tumorResponseExtractHeader(table: TumorResponseExtractTable, output: ExtractOutput | undefined): string[] {
  return ["患者番号", "氏名", ...patientColumnsOf(output).map(patientColumnLabel), ...table.header];
}
