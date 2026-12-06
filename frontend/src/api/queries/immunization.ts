import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  immunizationDay,
  immunizationListRows,
  OVERDUE_NEXT_DOSE_WINDOW_DAYS,
  overdueNextDoseRows,
  parseImmunization,
  screeningsByImmunizationId,
  unlinkedScreenings,
  type ImmunizationListRow,
  type ImmunizationRecord,
} from "../../fhir/immunizationHelpers";
import { questionnaireCanonical } from "../../fhir/questionnaireResponseHelpers";
import { deleteResource, postBundle, readResource, searchResource } from "../fhirClient";
import { addDays, today } from "../../lib/dates";
import { searchAllPages, type PagedItems } from "./core";

/** 患者 id をまとめて渡す検索の 1 回ぶんの人数。 */
const PATIENT_CHUNK = 50;

// ---- 予防接種の記録(docs/immunization-design.md) ----

/**
 * 患者の接種記録(接種済みと未接種。新しい順)。1 患者で有限なので全部読み、カルテのカード・
 * プロファイルの接種歴・登録フォームの回数の初期値が同じ結果を使う。
 */
export function usePatientImmunizations(patientId: string | undefined) {
  return useQuery({
    queryKey: ["Immunization", "search", patientId],
    queryFn: async (): Promise<PagedItems<ImmunizationRecord>> => {
      const params = new URLSearchParams();
      params.set("patient", `Patient/${patientId}`);
      params.set("status", "completed,not-done");
      params.set("_sort", "-date");
      const { matches, truncated } = await searchAllPages<fhir4.Immunization>("Immunization", params, {
        page: 500,
        maxPages: 2,
        strict: true,
      });
      return {
        items: matches.map(parseImmunization).filter((r): r is ImmunizationRecord => r !== null),
        truncated,
      };
    },
    enabled: Boolean(patientId),
  });
}

/**
 * 期間に打った(または見合わせた)接種の一覧。患者をまたいで読み、接種者一覧とワクチン別の本数に使う。
 * 転記は接種日が過去なので、期間に入るものだけが混ざる。
 */
export function useImmunizationList(from: string, to: string) {
  return useQuery({
    queryKey: ["Immunization", "list", from, to],
    queryFn: async (): Promise<PagedItems<ImmunizationListRow>> => {
      const params = new URLSearchParams();
      params.append("date", `ge${from}`);
      params.append("date", `le${to}`);
      params.set("status", "completed,not-done");
      params.set("_include", "Immunization:patient");
      params.set("_sort", "date");
      const { matches, bundles, truncated } = await searchAllPages<fhir4.Immunization>("Immunization", params, {
        page: 500,
        maxPages: 4,
        strict: true,
      });
      return { items: immunizationListRows(matches, bundles), truncated };
    },
    enabled: Boolean(from && to && from <= to),
    placeholderData: keepPreviousData,
  });
}

/**
 * 次回接種予定日を過ぎていて、同じ種類の次の接種がまだ無い接種(患者をまたぐ)。予定日が today から
 * さかのぼって OVERDUE_NEXT_DOSE_WINDOW_DAYS 日以内のものを見る。次の接種の有無は上流では結合できないので、
 * 該当した患者のそれ以降の接種を読んで照らす。
 */
export function useOverdueNextDoses(today: string) {
  return useQuery({
    queryKey: ["Immunization", "overdue-next-dose", today],
    queryFn: async (): Promise<PagedItems<ImmunizationListRow>> => {
      const params = new URLSearchParams();
      params.append("next-dose-date", `ge${addDays(today, -OVERDUE_NEXT_DOSE_WINDOW_DAYS)}`);
      params.append("next-dose-date", `lt${today}`);
      params.set("status", "completed");
      params.set("_include", "Immunization:patient");
      params.set("_sort", "next-dose-date");
      const paging = { page: 500, maxPages: 2, strict: true };
      const due = await searchAllPages<fhir4.Immunization>("Immunization", params, paging);
      const candidates = immunizationListRows(due.matches, due.bundles);
      if (candidates.length === 0) return { items: [], truncated: due.truncated };

      const patientIds = [...new Set(candidates.map((row) => row.patientId).filter(Boolean))];
      const since = candidates.map((row) => immunizationDay(row.record)).sort()[0];
      const later: fhir4.Immunization[] = [];
      // 次の接種の有無の判定に使うので、欠けたまま使わない。
      const laterPaging = { ...paging, complete: true };
      for (let index = 0; index < patientIds.length; index += PATIENT_CHUNK) {
        const laterParams = new URLSearchParams();
        laterParams.set("patient", patientIds.slice(index, index + PATIENT_CHUNK).map((id) => `Patient/${id}`).join(","));
        laterParams.set("status", "completed");
        laterParams.append("date", `ge${since}`);
        laterParams.set("_elements", "status,vaccineCode,patient,occurrenceDateTime");
        const result = await searchAllPages<fhir4.Immunization>("Immunization", laterParams, laterPaging);
        later.push(...result.matches);
      }
      return { items: overdueNextDoseRows(candidates, later), truncated: due.truncated };
    },
    staleTime: 5 * 60_000,
  });
}

export interface PatientImmunizationScreenings {
  /** 接種記録 id → その接種を対象にした予診票。 */
  byImmunizationId: Map<string, fhir4.QuestionnaireResponse>;
  /** まだ接種記録に結び付いていない最近の予診票(新しい順)。 */
  unlinked: fhir4.QuestionnaireResponse[];
}

/** 患者の予診票(テンプレートの全版への回答)。対象の接種記録 id で引けるものと、まだ結び付いていないもの。 */
export function usePatientImmunizationScreenings(patientId: string | undefined, templateUrl: string) {
  return useQuery({
    queryKey: ["QuestionnaireResponse", "search", "immunization-screening", patientId, templateUrl],
    queryFn: async ({ signal }): Promise<PatientImmunizationScreenings> => {
      const versionParams = new URLSearchParams({ url: templateUrl, _elements: "url,version", _count: "100" });
      const { data } = await searchResource<fhir4.Questionnaire>("Questionnaire", versionParams, { strict: true, signal });
      const canonicals = [
        ...new Set(
          (data.entry ?? [])
            .map((entry) => entry.resource)
            .filter((r): r is fhir4.Questionnaire => r?.resourceType === "Questionnaire")
            .map(questionnaireCanonical),
        ),
      ];
      if (canonicals.length === 0) return { byImmunizationId: new Map(), unlinked: [] };
      const params = new URLSearchParams();
      params.set("subject", `Patient/${patientId}`);
      params.set("questionnaire", canonicals.join(","));
      params.set("status", "in-progress,completed,amended");
      const result = await searchAllPages<fhir4.QuestionnaireResponse>("QuestionnaireResponse", params, {
        page: 200,
        maxPages: 5,
        strict: true,
        complete: true,
        signal,
      });
      return {
        byImmunizationId: screeningsByImmunizationId(result.matches),
        unlinked: unlinkedScreenings(result.matches, today()),
      };
    },
    enabled: Boolean(patientId && templateUrl),
  });
}

/** 編集フォームが読む接種記録(版を持つ)。 */
export function useImmunization(immunizationId: string | undefined) {
  return useQuery({
    queryKey: ["Immunization", immunizationId],
    queryFn: async () => {
      const { data } = await readResource<fhir4.Immunization>("Immunization", immunizationId as string);
      return parseImmunization(data);
    },
    enabled: Boolean(immunizationId),
  });
}

function invalidateImmunizations(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ["Immunization"] });
  // 登録で予診票(回答)を接種記録に結ぶ。
  queryClient.invalidateQueries({ queryKey: ["QuestionnaireResponse"] });
  // 定期検査の最終実施日(種類「予防接種」)。
  queryClient.invalidateQueries({ queryKey: ["health-maintenance"] });
}

/** 登録・編集の transaction を送る(ビルダーが組んだ Bundle。編集は版が ifMatch に付いている)。 */
export function useSaveImmunization() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bundle: fhir4.Bundle) => postBundle(bundle),
    onSuccess: () => invalidateImmunizations(queryClient),
  });
}

export function useDeleteImmunization() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteResource("Immunization", id),
    onSuccess: () => invalidateImmunizations(queryClient),
  });
}
