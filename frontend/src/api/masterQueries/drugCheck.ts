import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteDrugDiseaseRule,
  deleteDrugDoseRule,
  deleteDrugIncompatibility,
  deleteDrugInteraction,
  deleteDrugRouteRule,
  type DrugDiseaseRulePayload,
  type DrugDoseRulePayload,
  type DrugIncompatibilityPayload,
  type DrugInteractionPayload,
  type DrugRouteRulePayload,
  fetchDrugDiseaseRules,
  fetchDrugDoseRules,
  fetchDrugIncompatibilities,
  fetchDrugInteractions,
  fetchDrugRouteRules,
  saveDrugDiseaseRule,
  saveDrugDoseRule,
  saveDrugIncompatibility,
  saveDrugInteraction,
  saveDrugRouteRule,
} from "../masterClient";

// 薬剤チェックの施設マスタ。docs/drug-check-master-design.md

const INTERACTIONS_KEY = ["master", "drug_interactions"];
const DOSE_RULES_KEY = ["master", "drug_dose_rules"];
const DISEASE_RULES_KEY = ["master", "drug_disease_rules"];
const INCOMPATIBILITIES_KEY = ["master", "drug_incompatibilities"];
const ROUTE_RULES_KEY = ["master", "drug_route_rules"];

// オーダー画面は全件を読んで手元で照合する。開くたびに読み直さないよう 5 分は持つ。
const CHECK_STALE_TIME = 5 * 60 * 1000;

export function useDrugInteractions(q = "", enabled = true) {
  return useQuery({
    queryKey: [...INTERACTIONS_KEY, q],
    queryFn: () => fetchDrugInteractions(q || undefined),
    staleTime: CHECK_STALE_TIME,
    enabled,
  });
}

export function useDrugDoseRules(q = "", enabled = true) {
  return useQuery({
    queryKey: [...DOSE_RULES_KEY, q],
    queryFn: () => fetchDrugDoseRules(q || undefined),
    staleTime: CHECK_STALE_TIME,
    enabled,
  });
}

export function useDrugDiseaseRules(q = "", enabled = true) {
  return useQuery({
    queryKey: [...DISEASE_RULES_KEY, q],
    queryFn: () => fetchDrugDiseaseRules(q || undefined),
    staleTime: CHECK_STALE_TIME,
    enabled,
  });
}

/** 注射の配合変化。 */
export function useDrugIncompatibilities(q = "", enabled = true) {
  return useQuery({
    queryKey: [...INCOMPATIBILITIES_KEY, q],
    queryFn: () => fetchDrugIncompatibilities(q || undefined),
    staleTime: CHECK_STALE_TIME,
    enabled,
  });
}

/** 注射の投与経路の規則。 */
export function useDrugRouteRules(q = "", enabled = true) {
  return useQuery({
    queryKey: [...ROUTE_RULES_KEY, q],
    queryFn: () => fetchDrugRouteRules(q || undefined),
    staleTime: CHECK_STALE_TIME,
    enabled,
  });
}

export function useDrugCheckMutations() {
  const queryClient = useQueryClient();
  const invalidateInteractions = () => queryClient.invalidateQueries({ queryKey: INTERACTIONS_KEY });
  const invalidateDoseRules = () => queryClient.invalidateQueries({ queryKey: DOSE_RULES_KEY });
  const invalidateDiseaseRules = () => queryClient.invalidateQueries({ queryKey: DISEASE_RULES_KEY });
  const invalidateIncompatibilities = () => queryClient.invalidateQueries({ queryKey: INCOMPATIBILITIES_KEY });
  const invalidateRouteRules = () => queryClient.invalidateQueries({ queryKey: ROUTE_RULES_KEY });

  return {
    saveInteraction: useMutation({
      mutationFn: ({ id, payload }: { id?: number; payload: DrugInteractionPayload }) =>
        saveDrugInteraction(id, payload),
      retry: false,
      onSuccess: invalidateInteractions,
    }),
    removeInteraction: useMutation({
      mutationFn: (id: number) => deleteDrugInteraction(id),
      retry: false,
      onSuccess: invalidateInteractions,
    }),
    saveDoseRule: useMutation({
      mutationFn: ({ id, payload }: { id?: number; payload: DrugDoseRulePayload }) =>
        saveDrugDoseRule(id, payload),
      retry: false,
      onSuccess: invalidateDoseRules,
    }),
    removeDoseRule: useMutation({
      mutationFn: (id: number) => deleteDrugDoseRule(id),
      retry: false,
      onSuccess: invalidateDoseRules,
    }),
    saveDiseaseRule: useMutation({
      mutationFn: ({ id, payload }: { id?: number; payload: DrugDiseaseRulePayload }) =>
        saveDrugDiseaseRule(id, payload),
      retry: false,
      onSuccess: invalidateDiseaseRules,
    }),
    removeDiseaseRule: useMutation({
      mutationFn: (id: number) => deleteDrugDiseaseRule(id),
      retry: false,
      onSuccess: invalidateDiseaseRules,
    }),
    saveIncompatibility: useMutation({
      mutationFn: ({ id, payload }: { id?: number; payload: DrugIncompatibilityPayload }) =>
        saveDrugIncompatibility(id, payload),
      retry: false,
      onSuccess: invalidateIncompatibilities,
    }),
    removeIncompatibility: useMutation({
      mutationFn: (id: number) => deleteDrugIncompatibility(id),
      retry: false,
      onSuccess: invalidateIncompatibilities,
    }),
    saveRouteRule: useMutation({
      mutationFn: ({ id, payload }: { id?: number; payload: DrugRouteRulePayload }) => saveDrugRouteRule(id, payload),
      retry: false,
      onSuccess: invalidateRouteRules,
    }),
    removeRouteRule: useMutation({
      mutationFn: (id: number) => deleteDrugRouteRule(id),
      retry: false,
      onSuccess: invalidateRouteRules,
    }),
  };
}
