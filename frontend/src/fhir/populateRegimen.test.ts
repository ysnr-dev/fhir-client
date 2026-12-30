import { describe, expect, it } from "vitest";
import type { AdverseEventRecord } from "./adverseEventHelpers";
import { medicineCodesWithoutYj, regimenPopulateValue } from "./populateRegimen";
import { MEDICINE_CODE_SYSTEM, YJ_CODE_SYSTEM } from "./prescriptionHelpers";
import type { RegimenDayOrder } from "./regimenOrderHelpers";

const BASE = "http://fhir-client.local";
const TODAY = "2026-09-07";

function header(id: string, name: string, start: string, status: fhir4.ServiceRequest["status"] = "active") {
  return {
    resourceType: "ServiceRequest",
    id,
    status,
    intent: "plan",
    subject: {},
    identifier: [{ system: `${BASE}/Identifier/regimen-instance`, value: `i-${id}` }],
    category: [{ coding: [{ system: `${BASE}/CodeSystem/order-type`, code: "chemo-regimen" }] }],
    code: { coding: [{ system: `${BASE}/CodeSystem/regimen`, code: "1", display: name }] },
    occurrenceDateTime: start,
    reasonReference: [{ reference: "Condition/c1", display: "#2 Ｓ状結腸癌" }],
    extension: [
      { url: `${BASE}/StructureDefinition/regimen`, extension: [{ url: "plannedCycles", valueInteger: 12 }] },
    ],
  } as fhir4.ServiceRequest;
}

function drug(text: string, yj: string, value: number, ratio = 100): fhir4.MedicationRequest {
  return {
    resourceType: "MedicationRequest",
    status: "active",
    intent: "order",
    subject: {},
    medicationCodeableConcept: { text, coding: [{ system: YJ_CODE_SYSTEM, code: yj }] },
    dosageInstruction: [{ doseAndRate: [{ doseQuantity: { value, unit: "mg" } }] }],
    extension: [
      {
        url: `${BASE}/StructureDefinition/regimen-dose`,
        extension: [
          { url: "drug", valueInteger: 1 },
          { url: "ratio", valueDecimal: ratio },
        ],
      },
    ],
  };
}

function day(
  regimenSrId: string,
  cycle: number,
  date: string,
  status: RegimenDayOrder["status"],
  medicationRequests: fhir4.MedicationRequest[] = [],
  ref: Partial<RegimenDayOrder["ref"]> = {},
): RegimenDayOrder {
  return {
    kind: "injection",
    date,
    status,
    serviceRequest: { resourceType: "ServiceRequest", status: "active", intent: "order", subject: {} },
    medicationRequests,
    ref: { regimenSrId, cycle, day: 1, reduction: "", withheld: [], withheldReason: "", ...ref } as RegimenDayOrder["ref"],
  };
}

const event = (term: string, grade: number, onset: string, resolved = "", treatmentSrId = "a") =>
  ({ treatmentSrId, term, grade, onset, resolved, cycle: 1 }) as AdverseEventRecord;

describe("regimenPopulateValue", () => {
  const orders = [
    day("a", 1, "2026-08-10", "completed"),
    day("a", 2, "2026-08-24", "completed"),
    day("a", 3, "2026-09-07", "completed", [
      drug("オキサリプラチン", "4291410A1", 130, 80),
      drug("大塚生食注", "3311401A3", 100),
    ], { reduction: "末梢神経障害" }),
    day("a", 4, "2026-09-21", "cancelled"),
    day("a", 4, "2026-09-28", "requested"),
  ];

  it("今回の投与日と、実施済の経過・抗悪性腫瘍剤の量・次の投与日を入れる", () => {
    const value = regimenPopulateValue(
      { headers: [header("a", "mFOLFOX6", "2026-08-10")], orders, adverseEvents: [], yakkaCodes: new Map() },
      TODAY,
    );
    expect(value).toMatchObject({
      name: "mFOLFOX6",
      problem: "Ｓ状結腸癌",
      date: "2026-09-07",
      cycleText: "第 3 クール Day 1（予定 12 クール）",
      progress: "第 1 クール: 2026/08/10\n第 2 クール: 2026/08/24\n第 3 クール: 2026/09/07",
      doses: "オキサリプラチン 130 mg （標準量の 80%）",
      reduction: "末梢神経障害",
      nextDate: "2026-09-28",
    });
  });

  it("副作用は継続中と今回のクールで回復したものだけ、別のレジメンの記録は入れない", () => {
    const value = regimenPopulateValue(
      {
        headers: [header("a", "mFOLFOX6", "2026-08-10")],
        orders,
        adverseEvents: [
          event("悪心", 1, "2026-08-11", "2026-08-14"),
          event("好中球数減少", 3, "2026-08-31", "2026-09-07"),
          event("末梢性感覚ニューロパチー", 2, "2026-09-03"),
          event("脱毛症", 1, "2026-09-01", "", "b"),
        ],
        yakkaCodes: new Map(),
      },
      TODAY,
    );
    expect(value?.adverseEvents).toBe(
      "末梢性感覚ニューロパチー Grade 2（2026/09/03〜）\n好中球数減少 Grade 3（2026/08/31〜2026/09/07 回復）",
    );
  });

  it("YJ コードの無い薬剤は薬価基準コードで見分け、どちらも無ければ落とさない", () => {
    const withoutYj = (text: string, code: string): fhir4.MedicationRequest => ({
      ...drug(text, "", 100),
      medicationCodeableConcept: { text, coding: [{ system: MEDICINE_CODE_SYSTEM, code }] },
      dosageInstruction: [{ text: "点滴 静脈内", doseAndRate: [{ doseQuantity: { value: 100, unit: "mg" } }] }],
    });
    const given = [
      day("a", 1, TODAY, "requested", [
        withoutYj("オキサリプラチン", "1"),
        withoutYj("制吐剤", "2"),
        withoutYj("不明の薬", "3"),
        drug("大塚生食注", "3311401A3", 100),
      ]),
    ];
    expect(medicineCodesWithoutYj(given)).toEqual(["1", "2", "3"]);
    const yakkaCodes = new Map([
      ["1", "4291410A2017"],
      ["2", "2391404A1038"],
    ]);
    const headers = [header("a", "A", TODAY)];
    expect(regimenPopulateValue({ headers, orders: given, adverseEvents: [], yakkaCodes }, TODAY)?.doses).toBe(
      "オキサリプラチン 100 mg 点滴 静脈内\n不明の薬 100 mg 点滴 静脈内",
    );
  });

  it("今日投与するレジメン、無ければ適用中のものを対象にする", () => {
    const headers = [header("a", "A", "2026-08-10"), header("b", "B", "2026-09-01"), header("c", "C", "2026-10-01", "revoked")];
    expect(regimenPopulateValue({ headers, orders, adverseEvents: [], yakkaCodes: new Map() }, TODAY)?.name).toBe("A");
    expect(regimenPopulateValue({ headers, orders, adverseEvents: [], yakkaCodes: new Map() }, "2026-09-08")?.name).toBe("B");
  });

  it("投与前は実施状況を空にし、適用が無ければ値を作らない", () => {
    const value = regimenPopulateValue(
      { headers: [header("a", "A", "2026-10-01")], orders: [day("a", 1, "2026-10-01", "requested")], adverseEvents: [], yakkaCodes: new Map() },
      TODAY,
    );
    expect(value).toMatchObject({ cycleText: "", doses: "", progress: "", nextDate: "2026-10-01" });
    expect(regimenPopulateValue({ headers: [], orders: [], adverseEvents: [], yakkaCodes: new Map() }, TODAY)).toBeUndefined();
  });
});
