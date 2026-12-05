import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { questionnaireCanonical } from "../../fhir/questionnaireResponseHelpers";
import { searchResource } from "../fhirClient";
import { fetchAdverseEventExtract } from "./adverseEventExtract";
import { fetchMissingPatients, searchExtractRecords, subjectIdOf } from "./extractRecords";

// 医薬品の安全性情報報告の候補(有害事象の記録)と報告書(docs/safety-report-design.md §4)。
// 候補は有害事象の抽出と同じ検索(発現日の期間)で引く。報告書は記録を持たないものも一覧に出すので、
// 患者で絞らずテンプレートの全版の canonical で引く。

/** 発現日が from〜to の有害事象の記録。 */
export function useSafetyReportCandidates(from: string, to: string) {
  return useQuery({
    queryKey: ["Observation", "search", "safety-report-candidates", from, to],
    queryFn: () => fetchAdverseEventExtract({ from, to }, new AbortController().signal),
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
