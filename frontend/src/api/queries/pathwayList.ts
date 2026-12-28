import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  parsePathwayApplication,
  PATHWAY_LEVEL_SYSTEM,
  PATHWAY_MARKER_CODE,
  PATHWAY_MARKER_SYSTEM,
} from "../../fhir/pathwayApplyHelpers";
import type { PathwayListTree } from "../../fhir/pathwayListHelpers";
import { resourcesOfType, searchAllPages } from "./core";

// パス一覧(docs/clinical-pathway-design.md §7.19)の読み込み。進行中の適用(木の根)を院内ぶん引き、
// 画面で病棟に絞ってから、その適用の病日・アウトカム・評価だけをまとめて引く。

/** 院内の進行中のパス。退院した患者の終了漏れも拾うので、在院中の患者からではなく適用から引く。 */
export function useActivePathways() {
  return useQuery({
    queryKey: ["CarePlan", "search", "pathway-active-all"],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("category", `${PATHWAY_MARKER_SYSTEM}|${PATHWAY_MARKER_CODE}`);
      params.set("part-of:missing", "true");
      params.set("status", "active");
      params.append("_include", "CarePlan:subject");
      params.append("_include", "CarePlan:encounter");
      params.set("_sort", "date");
      const { matches, bundles, truncated } = await searchAllPages<fhir4.CarePlan>("CarePlan", params, {
        page: 500,
        maxPages: 4,
      });
      const byId = <T extends fhir4.Resource>(type: T["resourceType"]) =>
        new Map(bundles.flatMap((bundle) => resourcesOfType<T>(bundle, type)).map((r) => [r.id ?? "", r]));
      return {
        roots: matches,
        patients: byId<fhir4.Patient>("Patient"),
        encounters: byId<fhir4.Encounter>("Encounter"),
        truncated,
      };
    },
  });
}

/** 適用の id → 病日・アウトカム・評価。観察項目とタスクは一覧に出さないので引かない。 */
export function usePathwayListTrees(roots: fhir4.CarePlan[]) {
  const ids = roots.map((root) => root.id ?? "").filter(Boolean).sort();
  return useQuery({
    // 評価・適用・日程の変更(CarePlan の読み直し)で追随するよう CarePlan 配下のキーにする。
    queryKey: ["CarePlan", "search", "pathway-list-trees", ids.join(",")],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("part-of", ids.map((id) => `CarePlan/${id}`).join(","));
      params.set("category", `${PATHWAY_LEVEL_SYSTEM}|event,${PATHWAY_LEVEL_SYSTEM}|oat-unit`);
      params.set("_include", "CarePlan:goal");
      // 欠けると未評価や最終病日を誤るので complete。
      const { matches, bundles } = await searchAllPages<fhir4.CarePlan>("CarePlan", params, {
        page: 500,
        maxPages: 40,
        complete: true,
      });
      const goals = new Map(
        bundles.flatMap((bundle) => resourcesOfType<fhir4.Goal>(bundle, "Goal")).map((goal) => [goal.id ?? "", goal]),
      );
      const byRoot = new Map<string, fhir4.CarePlan[]>();
      for (const carePlan of matches) {
        const rootId = carePlan.partOf?.[0]?.reference?.split("/").pop() ?? "";
        byRoot.set(rootId, [...(byRoot.get(rootId) ?? []), carePlan]);
      }
      const trees = new Map<string, PathwayListTree>();
      for (const root of roots) {
        const carePlans = byRoot.get(root.id ?? "") ?? [];
        const application = parsePathwayApplication([root, ...carePlans], goals);
        if (application) trees.set(application.id, { application, carePlans, goals });
      }
      return trees;
    },
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
  });
}
