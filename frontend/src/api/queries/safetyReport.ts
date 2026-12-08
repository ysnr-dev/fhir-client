import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { IMPLANT_REMOVAL_SYSTEM } from "../../fhir/implantHelpers";
import { questionnaireCanonical } from "../../fhir/questionnaireResponseHelpers";
import type { SafetyReportCandidateSources } from "../../fhir/safetyReportHelpers";
import {
  OBSERVATION_SYSTEM as TRANSFUSION_OBSERVATION_SYSTEM,
  REACTION_CODE as TRANSFUSION_REACTION_CODE,
  REACTION_SYSTEM as TRANSFUSION_REACTION_SYSTEM,
} from "../../fhir/transfusionResultHelpers";
import { addDays } from "../../lib/dates";
import { searchResource } from "../fhirClient";
import { fetchAdverseEventExtract } from "./adverseEventExtract";
import { searchAllPages } from "./core";
import {
  EXTRACT_RECORD_MAX_PAGES,
  EXTRACT_RECORD_PAGE,
  fetchMissingPatients,
  searchExtractRecords,
  subjectIdOf,
} from "./extractRecords";
import { IMPLANT_CATEGORY_TOKEN } from "./implant";

// 医薬品の安全性情報報告の候補と報告書(docs/safety-report-design.md §4)。
// 候補は有害事象の記録(有害事象の抽出と同じ検索)・医薬品のアレルギー・輸血副作用(あり)を発現日の期間で、
// 不具合で取り出した植込み機器を取り出し日の期間で引く。
// 報告書は記録を持たないものも一覧に出すので、患者で絞らずテンプレートの全版の canonical で引く。

export interface SafetyReportCandidatesResult extends SafetyReportCandidateSources {
  patients: Map<string, fhir4.Patient>;
  truncated: boolean;
}

/**
 * 医薬品のアレルギーのうち、発現日が from〜to のもの。発現日の無いものは記録日が from〜to のもの
 * (登録した日に出た副作用として扱う)。否定・誤登録は除く。
 */
async function fetchMedicationAllergies(
  from: string,
  to: string,
  patients: Map<string, fhir4.Patient>,
  signal: AbortSignal,
): Promise<{ allergies: fhir4.AllergyIntolerance[]; truncated: boolean }> {
  const allergies = new Map<string, fhir4.AllergyIntolerance>();
  let truncated = false;
  for (const dateParam of ["onset", "date"] as const) {
    const params = new URLSearchParams();
    params.set("category", "medication");
    params.set("verification-status", "confirmed,unconfirmed");
    params.append(dateParam, `ge${from}`);
    params.append(dateParam, `le${to}`);
    if (dateParam === "date") params.set("onset:missing", "true");
    params.set("_include", "AllergyIntolerance:patient");
    const page = await searchAllPages<fhir4.AllergyIntolerance>("AllergyIntolerance", params, {
      page: EXTRACT_RECORD_PAGE,
      maxPages: EXTRACT_RECORD_MAX_PAGES,
      strict: true,
      signal,
    });
    for (const allergy of page.matches) allergies.set(allergy.id ?? `${allergies.size}`, allergy);
    for (const entry of page.bundles.flatMap((bundle) => bundle.entry ?? [])) {
      if (entry.resource?.resourceType === "Patient" && entry.resource.id) {
        patients.set(entry.resource.id, entry.resource as fhir4.Patient);
      }
    }
    truncated ||= page.truncated;
  }
  return { allergies: [...allergies.values()], truncated };
}

/** 輸血副作用「あり」のうち発症日が from〜to のものと、同じ実施記録(ハブ)のバッグ。 */
async function fetchTransfusionReactions(from: string, to: string, signal: AbortSignal) {
  const params = new URLSearchParams();
  params.set("code", `${TRANSFUSION_OBSERVATION_SYSTEM}|${TRANSFUSION_REACTION_CODE.code}`);
  params.set("value-concept", `${TRANSFUSION_REACTION_SYSTEM}|present`);
  params.append("date", `ge${from}`);
  params.append("date", `le${to}`);
  params.set("_include", "Observation:part-of");
  params.set("_revinclude:iterate", "MedicationAdministration:part-of");
  return searchExtractRecords<fhir4.Observation>("Observation", params, undefined, signal);
}

/** 区分「不具合」で取り出した植込みのうち取り出し日が from〜to のものと、その機器。 */
async function fetchImplantMalfunctions(from: string, to: string, signal: AbortSignal) {
  const params = new URLSearchParams();
  params.set("category", IMPLANT_CATEGORY_TOKEN);
  params.set("status", "completed");
  params.set("outcome", `${IMPLANT_REMOVAL_SYSTEM}|malfunction`);
  // 植込みの期間の終わり(取り出し)で絞る。eb は「その日より前に終わった」。
  params.append("date", `ge${from}`);
  params.append("date", `eb${addDays(to, 1)}`);
  params.append("_include", "Procedure:focal-device");
  return searchExtractRecords<fhir4.Procedure>("Procedure", params, undefined, signal);
}

/** 発現日が from〜to の報告の候補(有害事象の記録・医薬品のアレルギー・輸血副作用・植込み機器の不具合)。 */
export function useSafetyReportCandidates(from: string, to: string) {
  return useQuery({
    queryKey: ["Observation", "search", "safety-report-candidates", from, to],
    queryFn: async (): Promise<SafetyReportCandidatesResult> => {
      const signal = new AbortController().signal;
      const allergyPatients = new Map<string, fhir4.Patient>();
      const [events, transfusion, allergies, implants] = await Promise.all([
        fetchAdverseEventExtract({ from, to }, signal),
        fetchTransfusionReactions(from, to, signal),
        fetchMedicationAllergies(from, to, allergyPatients, signal),
        fetchImplantMalfunctions(from, to, signal),
      ]);
      const patients = new Map([...events.patients, ...transfusion.patients, ...allergyPatients, ...implants.patients]);
      await fetchMissingPatients([...transfusion.matches, ...implants.matches].map(subjectIdOf), patients, signal);
      return {
        adverseEvents: events.observations,
        allergies: allergies.allergies,
        transfusion: [...transfusion.matches, ...transfusion.included],
        implants: [...implants.matches, ...implants.included],
        patients,
        truncated: events.truncated || transfusion.truncated || allergies.truncated || implants.truncated,
      };
    },
    enabled: Boolean(from) && Boolean(to),
    placeholderData: keepPreviousData,
  });
}

export interface SafetyReports {
  questionnaires: fhir4.Questionnaire[];
  responses: fhir4.QuestionnaireResponse[];
  patients: Map<string, fhir4.Patient>;
  truncated: boolean;
}

/** 報告書のテンプレート(全版)への回答と、その患者。 */
export function useSafetyReports(templateUrl: string) {
  return useQuery({
    queryKey: ["QuestionnaireResponse", "search", "safety-reports", templateUrl],
    queryFn: async (): Promise<SafetyReports> => {
      const signal = new AbortController().signal;
      const versionParams = new URLSearchParams({ url: templateUrl, _count: "100" });
      const { data } = await searchResource<fhir4.Questionnaire>("Questionnaire", versionParams, { strict: true, signal });
      const questionnaires = (data.entry ?? [])
        .map((entry) => entry.resource)
        .filter((r): r is fhir4.Questionnaire => r?.resourceType === "Questionnaire");
      const canonicals = [...new Set(questionnaires.map(questionnaireCanonical))];
      const patients = new Map<string, fhir4.Patient>();
      if (canonicals.length === 0) return { questionnaires, responses: [], patients, truncated: false };
      const params = new URLSearchParams();
      params.set("questionnaire", canonicals.join(","));
      params.set("status", "in-progress,completed,amended");
      params.set("_sort", "-authored");
      const page = await searchExtractRecords<fhir4.QuestionnaireResponse>("QuestionnaireResponse", params, undefined, signal);
      await fetchMissingPatients(page.matches.map(subjectIdOf), patients, signal);
      return { questionnaires, responses: page.matches, patients, truncated: page.truncated };
    },
    enabled: Boolean(templateUrl),
    placeholderData: keepPreviousData,
  });
}
