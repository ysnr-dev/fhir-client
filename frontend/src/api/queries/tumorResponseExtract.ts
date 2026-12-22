import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import type { TumorResponseRowMode, TumorResponseTreatmentFilter } from "../../fhir/tumorResponseExtractHelpers";
import {
  TUMOR_LESION_CATEGORY,
  TUMOR_RESPONSE_CATEGORY,
  TUMOR_RESPONSE_VALUE_SYSTEM,
} from "../../fhir/tumorResponseHelpers";
import type { ResponseCode } from "../../fhir/tumorResponseRules";
import { fetchMissingPatients, searchExtractRecords, subjectIdOf, useRecordExtract } from "./extractRecords";

// 治療効果の抽出(docs/data-extract-design.md §26)。治療効果の評価の Observation を評価日の期間で引き、
// 治療の種別は治療のヘッダ(basedOn)の order-type、総合効果は valueCodeableConcept で上流が絞る。
// 径和の最小値・最良総合効果・増悪日は系列の全部の評価から数えるので、当たった評価の患者について、
// 評価と病変の計測を期間を付けずに読み直す。

export interface TumorResponseExtractCriteria {
  from: string;
  to: string;
  treatmentType?: TumorResponseTreatmentFilter;
  /** 総合効果。評価ごとは評価の総合効果、系列ごとは最良総合効果に当てる。 */
  responses: ResponseCode[];
  mode: TumorResponseRowMode;
  patientIds?: string[];
}

export interface TumorResponseExtractResult {
  /** 条件に当たった評価の id。 */
  matchedIds: Set<string>;
  /** 当たった評価の患者の、評価と病変の計測すべて。 */
  observations: fhir4.Observation[];
  patients: Map<string, fhir4.Patient>;
  /** 読み込みに使った行の単位と総合効果。 */
  mode: TumorResponseRowMode;
  responses: ResponseCode[];
  /** 条件に当たった評価を読み切れなかった。 */
  truncated: boolean;
  /** 患者の評価と計測を読み切れなかった(径和の変化率・最良総合効果を出せない)。 */
  incomplete: boolean;
}

/** 治療効果の抽出を読む。中止は signal で伝える。 */
export async function fetchTumorResponseExtract(
  criteria: TumorResponseExtractCriteria,
  signal: AbortSignal,
): Promise<TumorResponseExtractResult> {
  const params = new URLSearchParams();
  params.set("category", TUMOR_RESPONSE_CATEGORY.code);
  if (criteria.from) params.append("date", `ge${criteria.from}`);
  if (criteria.to) params.append("date", `le${criteria.to}`);
  if (criteria.treatmentType === "none") params.set("based-on:missing", "true");
  else if (criteria.treatmentType) params.set("based-on.category", `${ORDER_TYPE_SYSTEM}|${criteria.treatmentType}`);
  // 系列ごとの総合効果は最良総合効果に当てるので、評価の値では絞らない。
  if (criteria.mode === "assessment" && criteria.responses.length > 0) {
    params.set("value-concept", criteria.responses.map((code) => `${TUMOR_RESPONSE_VALUE_SYSTEM}|${code}`).join(","));
  }
  params.set("_sort", "-date");
  const matched = await searchExtractRecords<fhir4.Observation>("Observation", params, criteria.patientIds, signal);
  await fetchMissingPatients(matched.matches.map(subjectIdOf), matched.patients, signal);

  const patientIds = [...new Set(matched.matches.map(subjectIdOf).filter(Boolean))];
  const allParams = new URLSearchParams();
  allParams.set("category", `${TUMOR_RESPONSE_CATEGORY.code},${TUMOR_LESION_CATEGORY.code}`);
  allParams.set("_sort", "date");
  const all = await searchExtractRecords<fhir4.Observation>("Observation", allParams, patientIds, signal);

  return {
    matchedIds: new Set(matched.matches.flatMap((observation) => (observation.id ? [observation.id] : []))),
    observations: all.matches,
    patients: matched.patients,
    mode: criteria.mode,
    responses: criteria.responses,
    truncated: matched.truncated,
    incomplete: all.truncated,
  };
}

/** 治療効果の抽出の実行。条件を変えても自動では走らせない。 */
export function useTumorResponseExtract() {
  return useRecordExtract(fetchTumorResponseExtract);
}
