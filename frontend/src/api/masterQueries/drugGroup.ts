import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteDrugGroup,
  type DrugGroup,
  type DrugGroupPayload,
  fetchDrugGroups,
  previewDrugGroup,
  saveDrugGroup,
} from "../masterClient";

// 薬剤群。docs/drug-group-design.md

const KEY = ["master", "drug_groups"];

// 画面は全件を読んで手元で引く。開くたびに読み直さないよう 5 分は持つ。
const STALE_TIME = 5 * 60 * 1000;

export function useDrugGroups(q = "", enabled = true) {
  return useQuery({
    queryKey: [...KEY, q],
    queryFn: () => fetchDrugGroups(q || undefined),
    staleTime: STALE_TIME,
    enabled,
  });
}

/** 保存前の構成・除外に当たる医薬品。`entries` が null のあいだは読まない。 */
export function useDrugGroupPreview(entries: Pick<DrugGroup, "members" | "excludes"> | null) {
  return useQuery({
    queryKey: [...KEY, "preview", entries],
    queryFn: () => previewDrugGroup(entries!),
    enabled: entries !== null,
    retry: false,
  });
}

export function useDrugGroupMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: KEY });

  return {
    save: useMutation({
      mutationFn: ({ id, payload }: { id?: number; payload: DrugGroupPayload }) => saveDrugGroup(id, payload),
      retry: false,
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: number) => deleteDrugGroup(id),
      retry: false,
      onSuccess: invalidate,
    }),
  };
}
