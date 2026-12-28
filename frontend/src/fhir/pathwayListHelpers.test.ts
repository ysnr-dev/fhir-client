import { describe, expect, it } from "vitest";
import type { PathwayDetail } from "../api/masterClient";
import { buildPathwayApplyBundle, parsePathwayApplication, pathwayOfPhase } from "./pathwayApplyHelpers";
import { ACHIEVEMENT_SYSTEM } from "./pathwayEvaluationHelpers";
import { matchesPathwayListFilter, pathwayListRow, type PathwayListTree } from "./pathwayListHelpers";

// 病日 1〜3(12-26〜12-28)のフェーズ a を適用した状態。
const event = (elapsed_days: number, phase_key: string) => ({
  elapsed_days,
  path_step: 1,
  path_step_name: null,
  title: `${elapsed_days}日目`,
  phase_key,
  oat_units: [{ unit_key: "u1", name: "状態が安定している", assessments: [], tasks: [] }],
});

function pathwayWith(branches: { to_phase_key: string | null }[]): PathwayDetail {
  return {
    pathway_code: "900005",
    name: "検証",
    setting: "inpatient",
    scheduled_days: 5,
    indications: [],
    phases: [
      { phase_key: "a", name: "初期治療", branches },
      { phase_key: "b", name: "継続", branches: [] },
    ],
    events: [event(1, "a"), event(2, "a"), event(3, "a"), event(4, "b")],
  } as unknown as PathwayDetail;
}

const branched = pathwayWith([{ to_phase_key: "b" }, { to_phase_key: null }]);

/** 適用の木。achievements は病日の順の達成状態(空は未評価)。 */
function treeOf(achievements: string[] = []): PathwayListTree {
  const { bundle } = buildPathwayApplyBundle({
    pathway: pathwayOfPhase(branched, "a"),
    patientId: "p1",
    admissionDate: "2026-12-26",
    institutionNumber: "1234567",
    adaptiveCriteriaConfirmed: true,
  });
  let json = JSON.stringify(bundle.entry);
  bundle.entry?.forEach((entry, i) => {
    if (entry.fullUrl) json = json.replaceAll(entry.fullUrl, `${entry.resource?.resourceType}/r${i}`);
  });
  const carePlans = (JSON.parse(json) as fhir4.BundleEntry[])
    .map((entry, i) => ({ ...entry.resource, id: `r${i}` }) as fhir4.Resource)
    .filter((r): r is fhir4.CarePlan => r.resourceType === "CarePlan");
  const goals = new Map<string, fhir4.Goal>();
  const units = carePlans.filter((cp) => cp.title === "状態が安定している");
  achievements.forEach((code, i) => {
    if (!code) return;
    units[i].goal = [{ reference: `Goal/g${i}` }];
    goals.set(`g${i}`, {
      resourceType: "Goal",
      id: `g${i}`,
      achievementStatus: { coding: [{ system: ACHIEVEMENT_SYSTEM, code }] },
    } as fhir4.Goal);
  });
  return { application: parsePathwayApplication(carePlans, goals)!, carePlans, goals };
}

describe("pathwayListRow", () => {
  it("今日の病日・フェーズ・最終病日と、今日までの未評価・バリアンスを出す", () => {
    const row = pathwayListRow(treeOf(["1", "2", ""]), branched, false, "2026-12-27");
    expect(row).toMatchObject({
      dayLabel: "病日 2 2日目",
      phaseName: "初期治療",
      lastDate: "2026-12-28",
      pending: 0,
      variance: 1,
    });
    expect(pathwayListRow(treeOf(["1"]), branched, false, "2026-12-28").pending).toBe(2);
    expect(pathwayListRow(treeOf(), branched, false, "2026-12-25").dayLabel).toBe("開始前");
  });

  it("次のフェーズがあれば、最終病日の前日から次のフェーズ待ちにする", () => {
    const stateOn = (today: string) => pathwayListRow(treeOf(), branched, false, today).state;
    expect(stateOn("2026-12-26")).toBe("");
    expect(stateOn("2026-12-27")).toBe("next-phase");
    expect(stateOn("2026-12-30")).toBe("next-phase");
  });

  it("続きが無いパスは、最終病日を過ぎたら超過にする", () => {
    for (const pathway of [pathwayWith([]), pathwayWith([{ to_phase_key: null }])]) {
      expect(pathwayListRow(treeOf(), pathway, false, "2026-12-28").state).toBe("");
      expect(pathwayListRow(treeOf(), pathway, false, "2026-12-29").state).toBe("overdue");
    }
  });

  it("退院した患者のパスは、次のフェーズがあっても終わらせる対象にする", () => {
    const row = pathwayListRow(treeOf(), branched, true, "2026-12-27");
    expect(row.state).toBe("discharged");
    expect(matchesPathwayListFilter(row, "overdue")).toBe(true);
    expect(matchesPathwayListFilter(row, "next-phase")).toBe(false);
  });
});
