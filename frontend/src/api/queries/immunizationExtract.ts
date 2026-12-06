import { VACCINE_TYPE_SYSTEM } from "../../fhir/immunizationHelpers";
import { addDays } from "../../lib/dates";
import { searchExtractRecords, useRecordExtract } from "./extractRecords";

// 予防接種の抽出(docs/immunization-design.md §5.6)。接種記録を接種日の期間で引く。種類は上流で絞り、
// 接種区分・転記の絞り込みは読んだ記録に対して画面側で行う(上流は拡張を検索できない)。

export interface ImmunizationExtractCriteria {
  from: string;
  to: string;
  /** 種類のコード(施設マスタの code)。空なら絞らない。 */
  types: string[];
  /** 未接種の記録も含める。 */
  includeNotDone: boolean;
  patientIds?: string[];
}

export interface ImmunizationExtractResult {
  immunizations: fhir4.Immunization[];
  patients: Map<string, fhir4.Patient>;
  truncated: boolean;
}

export async function fetchImmunizationExtract(
  criteria: ImmunizationExtractCriteria,
  signal: AbortSignal,
): Promise<ImmunizationExtractResult> {
  const params = new URLSearchParams();
  params.set("status", criteria.includeNotDone ? "completed,not-done" : "completed");
  if (criteria.from) params.append("date", `ge${criteria.from}`);
  if (criteria.to) params.append("date", `lt${addDays(criteria.to, 1)}`);
  if (criteria.types.length > 0) {
    params.set("vaccine-code", criteria.types.map((code) => `${VACCINE_TYPE_SYSTEM}|${code}`).join(","));
  }
  params.set("_sort", "-date");
  const page = await searchExtractRecords<fhir4.Immunization>(
    "Immunization",
    params,
    criteria.patientIds,
    signal,
    undefined,
    "patient",
  );
  return { immunizations: page.matches, patients: page.patients, truncated: page.truncated };
}

/** 予防接種の抽出の実行。条件を変えても自動では走らせない。 */
export function useImmunizationExtract() {
  return useRecordExtract(fetchImmunizationExtract);
}
