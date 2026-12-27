import { describe, expect, it } from "vitest";
import type { ResourceVersion } from "./karteCardHistory";
import { onceFinalizedNoteReferences } from "./karteDeletedItems";

function versions(id: string, statuses: (fhir4.Composition["status"] | null)[]): ResourceVersion[] {
  return statuses.map((status, index) => ({
    reference: `Composition/${id}`,
    lastModified: `2026-11-08T00:00:0${index}.000Z`,
    resource: status ? ({ resourceType: "Composition", id, status } as fhir4.Composition) : null,
  }));
}

describe("onceFinalizedNoteReferences", () => {
  it("確定後に下書きへ戻ってから消えた記録を含み、下書きのまま消えた記録は含まない", () => {
    const references = onceFinalizedNoteReferences([
      ...versions("final", ["final", null]),
      ...versions("returned", ["preliminary", "final", "preliminary", null]),
      ...versions("draft", ["preliminary", "preliminary", null]),
    ]);
    expect([...references]).toEqual(["Composition/final", "Composition/returned"]);
  });
});
