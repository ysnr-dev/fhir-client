import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  NOTIFIABLE_EXCLUSION_CATEGORY_TOKEN,
  notifiableIcd10Tokens,
  parseNotifiableExclusion,
  type NotifiableExclusion,
} from "../../fhir/infectiousDiseaseReportHelpers";
import { ISOLATE_CODE_TOKEN } from "../../fhir/microResultHelpers";
import {
  ABNORMAL_INTERPRETATION_TOKENS,
  NON_SUSCEPTIBLE_TOKENS,
  NOTIFIABLE_LAB_CODE_BELOW,
  POSITIVE_VALUE_TOKENS,
  notifiableDetectionsOf,
  notifiableOrganismTokens,
  resistanceScreeningDrugTokens,
  resistanceScreeningMicTokens,
  type NotifiableDetection,
} from "../../fhir/notifiableDetectionHelpers";
import { postBundle } from "../fhirClient";
import { fetchConditionCandidates, fetchTemplateResponses } from "./cancerRegistry";
import { fetchMissingPatients, searchExtractRecords, type ExtractRecordPaging } from "./extractRecords";

// 感染症の発生届の届出対象と届出(docs/infectious-disease-report-design.md §4)。
// 病名と回答の引き方は院内がん登録と同じ(ICD-10 のトークンと、テンプレートの全版の canonical)。
// 検査結果からの検知は、届出対象に当たりうる結果だけを上流に絞らせて読む(菌名・感受性でない判定・MIC・陽性)。

/** 届出対象の病名(開始日が from〜to)。 */
export function useNotifiableConditions(from: string, to: string) {
  return useQuery({
    queryKey: ["Condition", "search", "infectious-disease-report", from, to],
    queryFn: () => fetchConditionCandidates(notifiableIcd10Tokens(), from, to, new AbortController().signal),
    enabled: Boolean(from) && Boolean(to),
    placeholderData: keepPreviousData,
  });
}

/** 発生届のテンプレート(全版)への回答のうち、候補の患者のもの。 */
export function useInfectiousDiseaseReports(templateUrl: string, patientIds: string[]) {
  const ids = [...new Set(patientIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["QuestionnaireResponse", "search", "infectious-disease-report", templateUrl, ids.join(",")],
    queryFn: () => fetchTemplateResponses(templateUrl, ids, new AbortController().signal),
    enabled: Boolean(templateUrl),
    placeholderData: keepPreviousData,
  });
}

export interface NotifiableDetections {
  detections: NotifiableDetection[];
  patients: Map<string, fhir4.Patient>;
  truncated: boolean;
}

/** 細菌検査は 1 件の結果にレポートの全結果(数十件)が添うので、1 ページを小さくする。 */
const MICRO_PAGING: ExtractRecordPaging = { page: 100, maxPages: 10 };

/**
 * 採取日が from〜to の検査結果のうち、届出対象に当たりうるもの。
 * 細菌検査は「菌名で決まる分離菌」「感受性でないと判定された結果」「MIC が基準以上の結果」の 3 通りで株を引き、
 * レポートごと(同じレポートの結果・検体)読んで届出基準に当てる。検体検査は陽性と異常の判定で引く。
 */
async function fetchNotifiableDetections(from: string, to: string, signal: AbortSignal): Promise<NotifiableDetections> {
  const search = (criteria: Record<string, string>, micro: boolean) => {
    const params = new URLSearchParams(criteria);
    params.append("date", `ge${from}`);
    params.append("date", `le${to}`);
    params.set("status:not", "entered-in-error,cancelled");
    params.append("_revinclude", "DiagnosticReport:result");
    if (micro) {
      params.append("_include:iterate", "DiagnosticReport:result");
      params.append("_include:iterate", "DiagnosticReport:specimen");
    }
    return searchExtractRecords<fhir4.Observation>("Observation", params, undefined, signal, micro ? MICRO_PAGING : undefined);
  };
  const pages = await Promise.all([
    search({ code: ISOLATE_CODE_TOKEN, "value-concept": notifiableOrganismTokens().join(",") }, true),
    search({ code: resistanceScreeningDrugTokens().join(","), interpretation: NON_SUSCEPTIBLE_TOKENS.join(",") }, true),
    search({ "code-value-quantity": resistanceScreeningMicTokens().join(",") }, true),
    search({ "code:below": NOTIFIABLE_LAB_CODE_BELOW, "value-concept": POSITIVE_VALUE_TOKENS.join(",") }, false),
    search({ "code:below": NOTIFIABLE_LAB_CODE_BELOW, interpretation: ABNORMAL_INTERPRETATION_TOKENS.join(",") }, false),
  ]);
  const detections = notifiableDetectionsOf(pages.flatMap((page) => [...page.matches, ...page.included]));
  const patients = new Map(pages.flatMap((page) => [...page.patients]));
  await fetchMissingPatients(
    detections.map((detection) => detection.patientId),
    patients,
    signal,
  );
  return { detections, patients, truncated: pages.some((page) => page.truncated) };
}

/** 検査結果からの届出対象の検知(採取日が from〜to)。 */
export function useNotifiableDetections(from: string, to: string) {
  return useQuery({
    queryKey: ["Observation", "search", "notifiable-detections", from, to],
    queryFn: () => fetchNotifiableDetections(from, to, new AbortController().signal),
    enabled: Boolean(from) && Boolean(to),
    placeholderData: keepPreviousData,
  });
}

/** 候補の患者の、届出対象外の判定(日付を問わない。過去の判定が後の検査結果にも効くため)。 */
export function useNotifiableExclusions(patientIds: string[]) {
  const ids = [...new Set(patientIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["Observation", "search", "notifiable-exclusions", ids.join(",")],
    queryFn: async (): Promise<{ exclusions: NotifiableExclusion[]; truncated: boolean }> => {
      const params = new URLSearchParams();
      params.set("category", NOTIFIABLE_EXCLUSION_CATEGORY_TOKEN);
      params.set("status:not", "entered-in-error");
      const page = await searchExtractRecords<fhir4.Observation>("Observation", params, ids, new AbortController().signal);
      return {
        exclusions: page.matches.flatMap((observation) => parseNotifiableExclusion(observation) ?? []),
        truncated: page.truncated,
      };
    },
    placeholderData: keepPreviousData,
  });
}

function invalidateExclusions(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ["Observation", "search", "notifiable-exclusions"] });
}

/** 対象外の判定の登録の transaction を送る(ビルダーが組んだ Bundle)。 */
export function useSaveNotifiableExclusion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bundle: fhir4.Bundle) => postBundle(bundle),
    onSuccess: () => invalidateExclusions(queryClient),
  });
}

export function useDeleteNotifiableExclusion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      postBundle({
        resourceType: "Bundle",
        type: "transaction",
        entry: [{ request: { method: "DELETE", url: `Observation/${id}` } }],
      }),
    onSuccess: () => invalidateExclusions(queryClient),
  });
}
