import { describe, expect, it } from "vitest";
import type { PathwayDetail } from "../api/masterClient";
import { buildPathwayApplyBundle } from "./pathwayApplyHelpers";
import { parsePathwayWardTasks } from "./pathwayWorklistHelpers";

function task(key: string, name: string, orderType: string | null) {
  return { task_key: key, assessment_key: null, name, category_lv1: "TP", category_lv2: null, code: null, order_type: orderType };
}

const pathway = {
  pathway_code: "900001",
  name: "検証",
  setting: "inpatient",
  scheduled_days: 1,
  phases: [],
  events: [
    {
      elapsed_days: 1,
      path_step: 1,
      path_step_name: null,
      title: "入院日",
      phase_key: "",
      oat_units: [
        {
          unit_key: "u1",
          name: "状態が安定している",
          assessments: [],
          tasks: [task("t1", "点滴", "injection"), task("t2", "採血", "lab-order"), task("t3", "説明", null)],
        },
      ],
    },
  ],
} as unknown as PathwayDetail;

/** transaction の応答のように、fullUrl を「種別/id」に置き換えて id を振る。 */
function saved(bundle: fhir4.Bundle): fhir4.Resource[] {
  let json = JSON.stringify(bundle.entry);
  bundle.entry?.forEach((entry, i) => {
    if (entry.fullUrl) json = json.replaceAll(entry.fullUrl, `${entry.resource?.resourceType}/r${i}`);
  });
  return (JSON.parse(json) as fhir4.BundleEntry[]).map((entry, i) => ({ ...entry.resource, id: `r${i}` }) as fhir4.Resource);
}

describe("parsePathwayWardTasks", () => {
  it("オーダー雛形を持つタスクは、適用時にオーダーを外していても出さない", () => {
    const { bundle } = buildPathwayApplyBundle({
      pathway,
      patientId: "p1",
      admissionDate: "2026-12-28",
      institutionNumber: "1234567",
      adaptiveCriteriaConfirmed: true,
      // 採血だけオーダーを出し、点滴は外した。
      orderHeaderUrls: new Map([["1/t2", ["ServiceRequest/sr1"]]]),
    });
    const resources = saved(bundle);
    expect(resources.filter((r) => r.resourceType === "Procedure")).toHaveLength(3);
    expect(parsePathwayWardTasks(resources).map((t) => t.name)).toEqual(["説明"]);
  });
});
