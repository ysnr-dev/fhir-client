import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchDocumentTemplateUsages,
  updateDocumentTemplateUsage,
  type DocumentTemplateUsageChange,
} from "../masterClient";

const DOCUMENT_TEMPLATE_USAGES_KEY = ["master", "document_template_usages"];

/** 自分の文書テンプレートの頻用と最近。administrator(practitionerId 無し)は読まない。 */
export function useDocumentTemplateUsages(practitionerId: string | null) {
  return useQuery({
    queryKey: [...DOCUMENT_TEMPLATE_USAGES_KEY, practitionerId ?? ""],
    queryFn: () => fetchDocumentTemplateUsages(practitionerId ?? ""),
    enabled: Boolean(practitionerId),
  });
}

export function useUpdateDocumentTemplateUsage(practitionerId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: DocumentTemplateUsageChange) => {
      if (practitionerId) await updateDocumentTemplateUsage(practitionerId, change);
    },
    retry: false,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DOCUMENT_TEMPLATE_USAGES_KEY }),
  });
}
