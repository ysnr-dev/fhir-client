import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type IncidentReportListParams,
  type IncidentReportPayload,
  type IncidentReviewPayload,
  createIncidentReport,
  deleteIncidentReport,
  fetchIncidentReports,
  fetchIncidentStats,
  reviewIncidentReport,
  updateIncidentReport,
} from "../masterClient";

// ---- インシデント報告 ----

const INCIDENT_REPORTS_KEY = ["master", "incident_reports"];

// 報告の画面・一覧・集計が同じキーの下に乗るので、報告や確認を書くと全部が引き直される。
export function useIncidentReports(params: IncidentReportListParams, enabled = true) {
  return useQuery({
    queryKey: [...INCIDENT_REPORTS_KEY, "list", params],
    queryFn: () => fetchIncidentReports(params),
    enabled,
  });
}

export function useIncidentStats(params: IncidentReportListParams) {
  return useQuery({
    queryKey: [...INCIDENT_REPORTS_KEY, "stats", params],
    queryFn: () => fetchIncidentStats(params),
  });
}

export function useIncidentReportMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: INCIDENT_REPORTS_KEY });

  return {
    create: useMutation({
      mutationFn: (payload: IncidentReportPayload) => createIncidentReport(payload),
      retry: false,
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({ id, payload }: { id: number; payload: IncidentReportPayload }) =>
        updateIncidentReport(id, payload),
      retry: false,
      onSuccess: invalidate,
    }),
    review: useMutation({
      mutationFn: ({ id, payload }: { id: number; payload: IncidentReviewPayload }) =>
        reviewIncidentReport(id, payload),
      retry: false,
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: number) => deleteIncidentReport(id),
      retry: false,
      onSuccess: invalidate,
    }),
  };
}
