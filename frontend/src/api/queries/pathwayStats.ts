import { useQuery } from "@tanstack/react-query";
import { PATHWAY_MARKER_CODE, PATHWAY_MARKER_SYSTEM } from "../../fhir/pathwayApplyHelpers";
import { PATHWAY_APPLY_GOAL_ID_SYSTEM } from "../../fhir/pathwayCloseHelpers";
import { PATHWAY_OUTCOME_GOAL_ID_SYSTEM } from "../../fhir/pathwayEvaluationHelpers";
import { pathwayStatCases } from "../../fhir/pathwayStatsHelpers";
import { addDays } from "../../lib/dates";
import { resourcesOfType, searchAllPages } from "./core";

// パスの集計(docs/clinical-pathway-design.md §7.21)の読み込み。期間に終了・中止した適用(木の根)と、その患者の
// パスの Goal(適用の終了・中止と、アウトカムの評価)を引く。欠けると割合が狂うので、どちらも全件を読む。

const PAGE = 500;
const MAX_PAGES = 20;
/** subject= に 1 回で並べる患者の数(URL の長さ)。 */
const SUBJECT_CHUNK = 100;

export function usePathwayStats(from: string, to: string) {
  return useQuery({
    // 終了・中止と評価(CarePlan の読み直し)で追随するよう CarePlan 配下のキーにする。
    queryKey: ["CarePlan", "search", "pathway-stats", from, to],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      params.set("category", `${PATHWAY_MARKER_SYSTEM}|${PATHWAY_MARKER_CODE}`);
      params.set("part-of:missing", "true");
      params.set("status", "completed,revoked");
      // 期間の終わり(終了日)が from 以降、to の翌日より前。
      params.append("date", `ge${from}`);
      params.append("date", `eb${addDays(to, 1)}`);
      params.append("_include", "CarePlan:subject");
      params.append("_include", "CarePlan:encounter");
      params.set("_sort", "-date");
      const options = { page: PAGE, maxPages: MAX_PAGES, complete: true, signal };
      const { matches, bundles } = await searchAllPages<fhir4.CarePlan>("CarePlan", params, options);
      const byId = <T extends fhir4.Resource>(type: T["resourceType"]) =>
        new Map(bundles.flatMap((bundle) => resourcesOfType<T>(bundle, type)).map((r) => [r.id ?? "", r]));

      const patientRefs = [...new Set(matches.map((plan) => plan.subject.reference ?? "").filter(Boolean))];
      const goals: fhir4.Goal[] = [];
      for (let i = 0; i < patientRefs.length; i += SUBJECT_CHUNK) {
        const goalParams = new URLSearchParams();
        goalParams.set("identifier", `${PATHWAY_APPLY_GOAL_ID_SYSTEM}|,${PATHWAY_OUTCOME_GOAL_ID_SYSTEM}|`);
        goalParams.set("subject", patientRefs.slice(i, i + SUBJECT_CHUNK).join(","));
        const page = await searchAllPages<fhir4.Goal>("Goal", goalParams, options);
        goals.push(...page.matches);
      }
      return {
        cases: pathwayStatCases(matches, byId<fhir4.Encounter>("Encounter"), goals),
        patients: byId<fhir4.Patient>("Patient"),
      };
    },
    enabled: Boolean(from && to),
  });
}
