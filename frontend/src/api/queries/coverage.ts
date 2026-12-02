import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createResource, type FhirResult, readResource, updateResource } from "../fhirClient";
import { searchAllPages } from "./core";

const EMPTY: fhir4.Coverage[] = [];

// 患者の保険・公費。レセコンから取り込んだものと、カルテで登録したものの両方を返す。
// 使えなくなった保険も status=cancelled として残るため、期間や履歴を見せられる。
// 切り替わるたびに 1 件足すので件数が積み上がる。上限で欠けたら truncated を画面に出す。
export function useCoverages(patientId: string | undefined) {
  const query = useQuery({
    queryKey: ["coverages", patientId],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ beneficiary: `Patient/${patientId}` });
      const { matches, truncated } = await searchAllPages<fhir4.Coverage>("Coverage", params, {
        page: 200,
        maxPages: 5,
        signal,
      });
      return { coverages: matches, truncated };
    },
    enabled: Boolean(patientId),
  });

  return { ...query, coverages: query.data?.coverages ?? EMPTY, truncated: query.data?.truncated ?? false };
}

export function useCoverage(id: string | undefined) {
  return useQuery({
    queryKey: ["Coverage", id],
    queryFn: () => readResource<fhir4.Coverage>("Coverage", id as string),
    enabled: Boolean(id),
  });
}

export function useCreateCoverage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (coverage: fhir4.Coverage) => createResource(coverage),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["coverages"] });
    },
  });
}

// 削除は用意しない。使えなくなった保険は「失効」で残す。
export function useUpdateCoverage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ coverage, etag }: { coverage: fhir4.Coverage; etag: string }) =>
      updateResource(coverage, etag),
    onSuccess: (result: FhirResult<fhir4.Coverage>) => {
      queryClient.invalidateQueries({ queryKey: ["coverages"] });
      queryClient.invalidateQueries({ queryKey: ["Coverage", result.data.id] });
    },
  });
}
