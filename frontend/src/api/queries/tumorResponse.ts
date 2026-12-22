import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EXAM_REPORT_CONFIGS, examReportCategorySearch } from "../../fhir/examReportHelpers";
import {
  assessmentsOfSeries,
  buildTumorResponseBundle,
  buildTumorResponseDeleteBundle,
  parseTumorAssessments,
  TUMOR_LESION_CATEGORY,
  TUMOR_RESPONSE_CATEGORY,
  tumorResponseSeriesOf,
  type TumorAssessment,
  type TumorResponseSaveInput,
  type TumorResponseSeries,
  type TumorResponseSource,
} from "../../fhir/tumorResponseHelpers";
import { postBundle, searchResource } from "../fhirClient";
import { resourcesOfType, searchAllPages, WORKLIST_PAGE } from "./core";
import { useOrderEnterer } from "./provenance";

// 治療効果判定と病変の追跡(docs/tumor-response-design.md)。

/** 評価と病変の計測を読むページ数の上限。径和の最小値と最良総合効果は全件が要るので、超えたら読み込みを失敗にする。 */
const TUMOR_RESPONSE_MAX_PAGES = 4;

/**
 * 患者の治療効果の評価を、系列ごとにまとめて読む(系列は最初の評価日の新しい順)。
 * 評価と病変の計測を 1 回の検索で読み、hasMember は手元でたどる。タブ・化学療法タブ・カルテのカードが同じものを使う。
 */
function patientTumorResponsesQuery(patientId: string | undefined) {
  return {
    queryKey: ["Observation", "search", patientId, "tumor-response"],
    queryFn: async (): Promise<TumorResponseSeries[]> => {
      const params = new URLSearchParams();
      params.set("patient", `Patient/${patientId}`);
      params.set("category", `${TUMOR_RESPONSE_CATEGORY.code},${TUMOR_LESION_CATEGORY.code}`);
      params.set("_sort", "date");
      const { matches } = await searchAllPages<fhir4.Observation>("Observation", params, {
        page: WORKLIST_PAGE,
        maxPages: TUMOR_RESPONSE_MAX_PAGES,
        complete: true,
      });
      return tumorResponseSeriesOf(parseTumorAssessments(matches));
    },
    enabled: Boolean(patientId),
  };
}

export function usePatientTumorResponses(patientId: string | undefined) {
  return useQuery(patientTumorResponsesQuery(patientId));
}

/** 患者の評価を系列に分けずに並べたもの(カルテのタイムライン・マトリックス・印刷のカード)。 */
export function usePatientTumorAssessments(patientId: string | undefined) {
  return useQuery({ ...patientTumorResponsesQuery(patientId), select: assessmentsOfSeries });
}

/** 評価の根拠に選ぶ読影レポートの候補(新しい順)。表示は「検査日 診断」。 */
export function useTumorResponseSourceCandidates(patientId: string | undefined) {
  return useQuery({
    queryKey: ["DiagnosticReport", "search", "tumor-response-source", patientId],
    queryFn: async (): Promise<TumorResponseSource[]> => {
      const params = new URLSearchParams();
      params.set("patient", `Patient/${patientId}`);
      params.set("category", examReportCategorySearch(EXAM_REPORT_CONFIGS.rad));
      params.set("status:not", "entered-in-error,cancelled");
      params.set("_sort", "-date");
      params.set("_count", "100");
      params.set("_elements", "id,status,effectiveDateTime,conclusion");
      const { data: bundle } = await searchResource<fhir4.DiagnosticReport>("DiagnosticReport", params);
      return resourcesOfType<fhir4.DiagnosticReport>(bundle, "DiagnosticReport").flatMap((report) =>
        report.id
          ? [
              {
                reportId: report.id,
                display: [report.effectiveDateTime?.slice(0, 10), report.conclusion?.split("\n")[0].slice(0, 40)]
                  .filter(Boolean)
                  .join(" "),
              },
            ]
          : [],
      );
    },
    enabled: Boolean(patientId),
  });
}

function invalidateTumorResponses(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ["Observation", "search"] });
}

/** 評価 1 回ぶん(評価 + 病変の計測)を保存する。新規は判定した医師としてログイン中の本人を入れる。 */
export function useSaveTumorResponse() {
  const queryClient = useQueryClient();
  const enterer = useOrderEnterer();
  return useMutation({
    mutationFn: (input: Omit<TumorResponseSaveInput, "performer">) => {
      const performer =
        input.existing?.performer ??
        (enterer
          ? { reference: `Practitioner/${enterer.practitionerId}`, display: enterer.display || undefined }
          : undefined);
      return postBundle(buildTumorResponseBundle({ ...input, performer }));
    },
    onSuccess: () => invalidateTumorResponses(queryClient),
  });
}

export function useDeleteTumorResponse() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (assessment: TumorAssessment) => postBundle(buildTumorResponseDeleteBundle(assessment)),
    onSuccess: () => invalidateTumorResponses(queryClient),
  });
}
