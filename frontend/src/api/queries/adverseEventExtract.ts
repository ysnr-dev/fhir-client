import { ADVERSE_EVENT_CATEGORY, type TreatmentType } from "../../fhir/adverseEventHelpers";
import { causeOrderTypeCodes } from "../../fhir/causeOrderHelpers";
import { INJECTION_ORDER_TYPE } from "../../fhir/injectionHelpers";
import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import { PRESCRIPTION_ORDER_TYPE } from "../../fhir/prescriptionHelpers";
import { fetchMissingPatients, searchExtractRecords, subjectIdOf, useRecordExtract } from "./extractRecords";

// 有害事象の抽出(docs/data-extract-design.md §12)。有害事象の Observation を発現日(effectivePeriod.start)の
// 期間で引く。治療の種別は原因の治療のヘッダ(basedOn)の order-type を、用語は code.text の完全一致で上流が絞る。
// 右ペインで登録する有害事象は、原因が薬剤なら被疑薬の処方・注射のヘッダを、部門オーダーならそのヘッダを指すので
// その order-type で引く。原因が予防接種の記録は接種記録を partOf で指し、「その他」の記録は何も指さないので、
// `based-on:missing=true` に `part-of:missing=`(予防接種は false、その他は true)を合わせて引く。

export interface AdverseEventExtractCriteria {
  from: string;
  to: string;
  treatmentType?: TreatmentType;
  /** CTCAE 用語(code.text)。どれかに一致する記録。 */
  terms?: string[];
  patientIds?: string[];
}

function orderTypesOf(type: TreatmentType): string[] {
  if (type === "medication") return [PRESCRIPTION_ORDER_TYPE.code, INJECTION_ORDER_TYPE.code];
  if (type === "order") return causeOrderTypeCodes();
  return [type];
}

export interface AdverseEventExtractResult {
  observations: fhir4.Observation[];
  patients: Map<string, fhir4.Patient>;
  truncated: boolean;
}

/** 有害事象の抽出を読む(docs/data-extract-design.md)。中止は signal で伝える。 */
export async function fetchAdverseEventExtract(
  criteria: AdverseEventExtractCriteria,
  signal: AbortSignal,
): Promise<AdverseEventExtractResult> {
  const params = new URLSearchParams();
  params.set("category", ADVERSE_EVENT_CATEGORY.code);
  if (criteria.from) params.append("date", `ge${criteria.from}`);
  if (criteria.to) params.append("date", `le${criteria.to}`);
  params.set("status:not", "entered-in-error,cancelled");
  if (criteria.treatmentType === "other" || criteria.treatmentType === "immunization") {
    params.set("based-on:missing", "true");
    params.set("part-of:missing", criteria.treatmentType === "other" ? "true" : "false");
  } else if (criteria.treatmentType) {
    params.set(
      "based-on.category",
      orderTypesOf(criteria.treatmentType)
        .map((code) => `${ORDER_TYPE_SYSTEM}|${code}`)
        .join(","),
    );
  }
  if (criteria.terms?.length) params.set("code:exact", criteria.terms.join(","));
  params.set("_sort", "-date");
  const page = await searchExtractRecords<fhir4.Observation>("Observation", params, criteria.patientIds, signal);
  await fetchMissingPatients(page.matches.map(subjectIdOf), page.patients, signal);
  return { observations: page.matches, patients: page.patients, truncated: page.truncated };
}

/** 有害事象の抽出の実行。条件を変えても自動では走らせない。 */
export function useAdverseEventExtract() {
  return useRecordExtract(fetchAdverseEventExtract);
}
