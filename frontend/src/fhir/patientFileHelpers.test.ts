import { describe, expect, it } from "vitest";
import {
  buildDocumentFormReplaceBundle,
  buildPatientFileBundle,
  buildPatientFileReplaceBundle,
  parsePatientFile,
  type PatientFileDraft,
} from "./patientFileHelpers";

const draft: PatientFileDraft = {
  key: "k", title: "計画書.pdf", contentType: "application/pdf", size: 3, dataUrl: "data:application/pdf;base64,AAAA",
};

function documentOf(bundle: fhir4.Bundle): fhir4.DocumentReference {
  return bundle.entry?.map((e) => e.resource).find((r) => r?.resourceType === "DocumentReference") as fhir4.DocumentReference;
}

const formDocument: fhir4.DocumentReference = {
  resourceType: "DocumentReference",
  id: "d1",
  status: "current",
  content: [{ attachment: { contentType: "application/pdf", title: "計画書.pdf", url: "Binary/b1" } }],
  context: { related: [{ reference: "QuestionnaireResponse/q1" }] },
};

describe("様式文書の差し替えの印", () => {
  it("差し替えると付き、内容編集で更新すると外れる", () => {
    expect(parsePatientFile(formDocument).contentReplaced).toBe(false);
    const replaced = documentOf(buildPatientFileReplaceBundle(formDocument, draft, 'W/"1"'));
    expect(parsePatientFile(replaced).contentReplaced).toBe(true);
    const twice = documentOf(buildPatientFileReplaceBundle(replaced, draft, 'W/"2"'));
    expect(twice.extension).toHaveLength(1);

    const updated = documentOf(
      buildDocumentFormReplaceBundle({
        doc: replaced,
        docEtag: 'W/"2"',
        response: { resourceType: "QuestionnaireResponse", id: "q1", status: "completed" },
        responseEtag: 'W/"1"',
        draft,
        date: "2026-12-31",
      }),
    );
    expect(updated.extension).toBeUndefined();
    expect(parsePatientFile(updated).contentReplaced).toBe(false);
  });

  it("印が無くても PDF でなければ差し替えたものとみなす", () => {
    const word = structuredClone(formDocument);
    word.content[0].attachment.contentType = "application/msword";
    expect(parsePatientFile(word).contentReplaced).toBe(true);
  });

  it("様式から作っていないファイルには付けない", () => {
    const file = { ...formDocument, context: undefined };
    expect(documentOf(buildPatientFileReplaceBundle(file, draft, 'W/"1"')).extension).toBeUndefined();
  });
});

describe("buildPatientFileBundle", () => {
  it("入院中に作った文書は入院を指す", () => {
    const options = { patientId: "p1", date: "2026-12-31", category: null };
    expect(documentOf(buildPatientFileBundle(draft, options)).context).toBeUndefined();
    expect(documentOf(buildPatientFileBundle(draft, { ...options, encounterId: "e1" })).context).toEqual({
      encounter: [{ reference: "Encounter/e1" }],
    });
  });
});
