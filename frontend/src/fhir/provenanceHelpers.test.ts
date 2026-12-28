import { describe, expect, it } from "vitest";
import {
  buildNoteProvenanceEntry,
  isAdvisoryOverrideProvenance,
  noteEditorsByTarget,
  withAdvisoryOverrides,
} from "./provenanceHelpers";

function relayed(code: string, name: string, base?: string): fhir4.Provenance {
  return {
    resourceType: "Provenance",
    target: [{ reference: "Composition/n1" }],
    recorded: "2026-12-27T10:00:00+09:00",
    activity: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-DataOperation", code }] },
    agent: [
      {
        type: {
          coding: [{ system: "http://terminology.hl7.org/CodeSystem/provenance-participant-type", code: "enterer" }],
        },
        who: { reference: "Practitioner/p1", display: name },
      },
    ],
    ...(base ? { entity: [{ role: "revision", what: { reference: `Composition/n1/_history/${base}` } }] } : {}),
  };
}

describe("noteEditorsByTarget", () => {
  it("登録は第 1 版、編集はもとにした版の次の版の編集者になる", () => {
    const editors = noteEditorsByTarget([
      relayed("UPDATE", "児玉 義憲", "9"),
      relayed("CREATE", "医師 一郎"),
      relayed("UPDATE", "administrator", "1"),
    ]).get("Composition/n1");
    expect(Object.fromEntries(editors ?? [])).toEqual({ "1": "医師 一郎", "2": "administrator", "10": "児玉 義憲" });
  });

  it("もとの版が分からない編集と削除は入れない", () => {
    expect(noteEditorsByTarget([relayed("UPDATE", "医師 一郎"), relayed("DELETE", "医師 一郎", "1")]).size).toBe(0);
  });

  it("代行入力の来歴は、指示医師ではなく入力者を編集者にする", () => {
    const entry = buildNoteProvenanceEntry(
      "Composition/n1",
      { reference: "Practitioner/doctor", display: "医師 一郎" },
      "UPDATE",
      { practitionerId: "clerk", display: "事務 花子" },
      "3",
    );
    const editors = noteEditorsByTarget([entry.resource as fhir4.Provenance]).get("Composition/n1");
    expect(editors?.get("4")).toBe("事務 花子");
  });
});

describe("withAdvisoryOverrides", () => {
  const enterer = { practitionerId: "doctor", display: "医師 一郎" };
  const order: fhir4.Bundle = {
    resourceType: "Bundle",
    type: "transaction",
    entry: [
      {
        fullUrl: "urn:uuid:order",
        resource: {
          resourceType: "ServiceRequest",
          status: "active",
          intent: "order",
          subject: { reference: "Patient/p1" },
          requester: { reference: "Practitioner/doctor" },
        } as fhir4.ServiceRequest,
        request: { method: "POST", url: "ServiceRequest" },
      },
    ],
  };
  const overrides = [
    {
      advisory: { key: "k", kind: "allergy" as const, severity: "warning" as const, message: "ペニシリン" },
      reasonCode: "judged",
      reasonName: "臨床判断",
      text: "",
    },
  ];

  it("無視した警告があれば、そのオーダーを指す来歴を 1 件添える", () => {
    const added = withAdvisoryOverrides(order, enterer, overrides).entry?.slice(1) ?? [];
    expect(added).toHaveLength(1);
    const provenance = added[0].resource as fhir4.Provenance;
    expect(isAdvisoryOverrideProvenance(provenance)).toBe(true);
    expect(provenance.target).toEqual([{ reference: "urn:uuid:order" }]);
  });

  it("無視した警告が無いか、記録できるログインでなければ何も添えない", () => {
    expect(withAdvisoryOverrides(order, enterer, [])).toBe(order);
    expect(withAdvisoryOverrides(order, null, overrides)).toBe(order);
  });
});
