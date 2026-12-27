import { describe, expect, it } from "vitest";
import { buildNoteProvenanceEntry, noteEditorsByTarget } from "./provenanceHelpers";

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
