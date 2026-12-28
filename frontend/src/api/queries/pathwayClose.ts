import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { PATHWAY_LEVEL_SYSTEM } from "../../fhir/pathwayApplyHelpers";
import type { PathwayContinuation, PathwayOrderStop } from "../../fhir/pathwayOrderStopHelpers";
import { transactionBundle } from "../../fhir/shared";
import { postBundle } from "../fhirClient";
import { invalidateAppointments } from "./appointment";
import { invalidateConsult } from "./consult";
import { NOTIFICATION_TASK_KEY, PATHWAY_TREE_KEY_PREFIX, searchAllPages } from "./core";
import { withInjectionChangeNotices } from "./injectionNotice";
import { invalidateNursing } from "./nursing";
import { fetchPathwayApplicationTree, usePathwayApplications } from "./pathway";
import { usePathwayOrderStopEntries } from "./pathwayOrderStop";
import { invalidateProvenance, useOrderEnterer } from "./provenance";

// ---- クリニカルパスの終了・中止と、残ったオーダーの締め(docs/clinical-pathway-design.md §7.5・§7.17) ----

/**
 * パスの終了・中止(適用の CarePlan と Goal)。未評価だったアウトカムの評価と、残ったオーダーの中止・終了も
 * 同じ transaction で書く(パスだけ終わってオーダーが残る状態を作らない)。
 */
export function useClosePathway() {
  const queryClient = useQueryClient();
  const stopEntries = usePathwayOrderStopEntries();
  const enterer = useOrderEnterer();
  return useMutation({
    mutationFn: async ({
      bundle,
      evaluationEntries = [],
      stops = [],
      continuations = [],
      endDate = "",
    }: {
      bundle: fhir4.Bundle;
      evaluationEntries?: fhir4.BundleEntry[];
      stops?: PathwayOrderStop[];
      continuations?: PathwayContinuation[];
      endDate?: string;
    }) => {
      const entry = [
        ...(bundle.entry ?? []),
        ...evaluationEntries,
        ...(await stopEntries(stops, continuations, endDate)),
      ];
      return postBundle(await withInjectionChangeNotices(transactionBundle(entry), enterer));
    },
    onSuccess: (_result, { evaluationEntries = [], stops = [], continuations = [] }) => {
      queryClient.invalidateQueries({ queryKey: ["CarePlan"] });
      queryClient.invalidateQueries({ queryKey: ["Procedure"] });
      queryClient.invalidateQueries({ queryKey: ["Goal"] });
      if (evaluationEntries.length > 0) {
        queryClient.invalidateQueries({ queryKey: ["Observation", "search", "pathway"] });
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_TASK_KEY });
      }
      if (stops.length > 0 || continuations.length > 0) {
        queryClient.invalidateQueries({ queryKey: ["ServiceRequest"] });
        queryClient.invalidateQueries({ queryKey: ["Task"] });
        invalidateNursing(queryClient);
        invalidateConsult(queryClient);
        invalidateAppointments(queryClient);
        invalidateProvenance(queryClient);
      }
    },
  });
}

/**
 * 適用(根)ごとの最終病日。終わったのに進行中のままのパスを見分けるのに使う。
 * 日程の変更・フェーズの追加で動くので、根ではなく病日の CarePlan から読む。
 */
export function usePathwayLastDates(applicationIds: string[]) {
  const ids = [...new Set(applicationIds.filter(Boolean))].sort();
  return useQuery({
    // 適用・日程の変更(CarePlan の読み直し)で追随するよう CarePlan 配下のキーにする。
    queryKey: ["CarePlan", "search", "pathway-last-dates", ids.join(",")],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("part-of", ids.map((id) => `CarePlan/${id}`).join(","));
      params.set("category", `${PATHWAY_LEVEL_SYSTEM}|event`);
      params.set("_elements", "partOf,period");
      const { matches } = await searchAllPages<fhir4.CarePlan>("CarePlan", params, {
        page: 500,
        maxPages: 10,
        complete: true,
      });
      const last = new Map<string, string>();
      for (const event of matches) {
        const date = event.period?.start?.slice(0, 10) ?? "";
        for (const ref of event.partOf ?? []) {
          const id = ref.reference?.split("/").pop() ?? "";
          if (date > (last.get(id) ?? "")) last.set(id, date);
        }
      }
      return last;
    },
    enabled: ids.length > 0,
  });
}

/** 退院する入院の、進行中のパス(適用の木つき)。入院と結びつかない適用も患者のものとして含める。 */
export function useDischargePathways(patientId: string | undefined, encounterId: string | undefined) {
  const applications = usePathwayApplications(patientId);
  const running = (applications.data?.applications ?? []).filter(
    (a) => a.status === "active" && (!a.encounterId || a.encounterId === encounterId),
  );
  const trees = useQueries({
    queries: running.map((a) => ({
      queryKey: [...PATHWAY_TREE_KEY_PREFIX, a.id],
      queryFn: () => fetchPathwayApplicationTree(a.id),
    })),
  });
  return {
    trees: trees.flatMap((tree) => (tree.data ? [tree.data] : [])),
    error: applications.error ?? trees.find((tree) => tree.error)?.error ?? null,
    ready: applications.isSuccess && trees.every((tree) => tree.isSuccess),
  };
}
