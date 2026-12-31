import { describe, expect, it, vi } from "vitest";
import { kartePaneKey, switchKartePane } from "./kartePaneSwitch";
import type { KartePaneState } from "./KarteRightPane";

const focus = (reference: string): fhir4.Extension[] => [{ url: "focus", valueReference: { reference } }];
const cold = { conditionId: "c1", display: "感冒" };

describe("kartePaneKey", () => {
  it.each<[KartePaneState, KartePaneState]>([
    [{ kind: "document-edit", documentId: "a" }, { kind: "document-edit", documentId: "b" }],
    [{ kind: "document-edit", documentId: "a" }, { kind: "document-edit", draftResponseId: "a" }],
    [{ kind: "document-create" }, { kind: "document-create", templateCode: "T1" }],
    [{ kind: "nursing-order-edit", srId: "a" }, { kind: "nursing-order-edit", srId: "b" }],
    [{ kind: "immunization-edit", immunizationId: "a" }, { kind: "immunization-edit", immunizationId: "b" }],
    [{ kind: "lab-order-edit", srId: "a" }, { kind: "lab-order-edit", srId: "b" }],
    [{ kind: "meal-order-create", startDate: "2026-12-30" }, { kind: "meal-order-create", startDate: "2026-12-31" }],
    [{ kind: "note-create" }, { kind: "note-create", problem: cold }],
    [
      { kind: "qr-create", templateCanonical: "u", extension: focus("Immunization/a") },
      { kind: "qr-create", templateCanonical: "u", extension: focus("Immunization/b") },
    ],
    [
      { kind: "qr-create", templateCanonical: "u", partOf: [{ reference: "Procedure/a" }] },
      { kind: "qr-create", templateCanonical: "u", partOf: [{ reference: "Procedure/b" }] },
    ],
    [{ kind: "note-edit", noteId: "a" }, { kind: "summary-edit", noteId: "a" }],
  ])("対象が違えばキーも違う: %j / %j", (a, b) => {
    expect(kartePaneKey(a)).not.toBe(kartePaneKey(b));
  });

  it.each<[KartePaneState, KartePaneState]>([
    [{ kind: "note-create" }, { kind: "note-create", problem: undefined, startDate: undefined }],
    [
      { kind: "note-create", problem: cold, startDate: "2026-12-31" },
      { startDate: "2026-12-31", problem: { conditionId: "c1", display: "" }, kind: "note-create" },
    ],
    [{ kind: "dpc-form1-create", encounterId: "e" }, { kind: "dpc-form1-create", encounterId: "e", tab: "coding" }],
  ])("対象が同じならキーも同じ: %j / %j", (a, b) => {
    expect(kartePaneKey(a)).toBe(kartePaneKey(b));
  });
});

describe("switchKartePane", () => {
  it("書きかけが無ければ、対象が替わってもそのまま替える", () => {
    const apply = vi.fn();
    const next: KartePaneState = { kind: "document-edit", documentId: "b" };
    switchKartePane({ kind: "document-edit", documentId: "a" }, next, apply);
    expect(apply).toHaveBeenCalledWith(next);
  });
});
