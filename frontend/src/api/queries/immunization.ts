import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  immunizationListRows,
  parseImmunization,
  type ImmunizationListRow,
  type ImmunizationRecord,
} from "../../fhir/immunizationHelpers";
import { deleteResource, postBundle, readResource } from "../fhirClient";
import { searchAllPages, type PagedItems } from "./core";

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
