// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  clinicalNoteDraftExcerpt,
  hasNoteChanges,
  parseClinicalNoteDraft,
  rebaseNoteValues,
  sameNoteValues,
  type ClinicalNoteDraft,
} from "./clinicalNoteDraft";
import {
  FREE_TEXT_SECTION_CODE,
  SECTION_QR_EXT_URL,
  htmlToXhtml,
  type ClinicalNoteFormValues,
  type ClinicalNoteSectionDraft,
} from "./clinicalNoteHelpers";
import type { TemplateDraft } from "./questionnaireResponseHelpers";

function section(patch: Partial<ClinicalNoteSectionDraft> = {}): ClinicalNoteSectionDraft {
  return { uid: "u1", code: FREE_TEXT_SECTION_CODE, html: "<p>胸痛なし</p>", ...patch };
}

function values(sections: ClinicalNoteSectionDraft[]): ClinicalNoteFormValues {
  return { mode: "soap", title: "診療記録", status: "final", date: "2026-12-27T10:00", problem: null, sections };
}

const entry: TemplateDraft = {
  questionnaire: { resourceType: "Questionnaire", status: "active", title: "問診" },
  response: { resourceType: "QuestionnaireResponse", id: "qr-1", status: "completed", authored: "2026-12-27T10:00:00+09:00" },
  imageEntries: [],
};

function latest(responseIds: string[]): fhir4.Composition {
  return {
    resourceType: "Composition",
    status: "final",
    type: {},
    date: "2026-12-27",
    author: [],
    title: "診療記録",
    section: responseIds.map((id) => ({
      extension: [{ url: SECTION_QR_EXT_URL, valueReference: { reference: `QuestionnaireResponse/${id}` } }],
      text: { status: "additional", div: htmlToXhtml("<p>最新の回答</p>") },
    })),
  };
}

describe("sameNoteValues", () => {
  it("打って消した空欄は変更とみなさない", () => {
    expect(sameNoteValues(values([section({ html: "" })]), values([section({ html: "<p></p>" })]))).toBe(true);
  });

  it("本文・項目・セクションの数・テンプレートの記入の違いは変更とみなす", () => {
    const base = values([section()]);
    expect(sameNoteValues(base, values([section({ html: "<p>胸痛あり</p>" })]))).toBe(false);
    expect(sameNoteValues(base, { ...base, title: "初診" })).toBe(false);
    expect(sameNoteValues(base, values([section(), section({ uid: "u2" })]))).toBe(false);
    expect(
      sameNoteValues(
        values([section({ template: { responseId: "qr-1", draft: null } })]),
        values([section({ template: { responseId: "qr-1", draft: entry } })]),
      ),
    ).toBe(false);
  });
});

describe("hasNoteChanges", () => {
  it("本文が空の新規は、記載形式やタイトルを替えただけなら数えない", () => {
    const opened = values([section({ html: "" })]);
    expect(hasNoteChanges({ ...opened, title: "初診", mode: "free" }, opened)).toBe(false);
    expect(hasNoteChanges(values([section()]), opened)).toBe(true);
  });

  it("本文のある記録は、タイトルだけの変更や本文を空にした変更も数える", () => {
    const opened = values([section()]);
    expect(hasNoteChanges({ ...opened, title: "初診" }, opened)).toBe(true);
    expect(hasNoteChanges(values([section({ html: "" })]), opened)).toBe(true);
    expect(hasNoteChanges(opened, opened)).toBe(false);
  });
});

describe("parseClinicalNoteDraft", () => {
  it("書き出した控えを読み戻す", () => {
    const draft: ClinicalNoteDraft = { values: values([section()]), questionnaireId: "q1", templateEntry: entry };
    expect(parseClinicalNoteDraft(JSON.stringify(draft))).toEqual(draft);
  });

  it("形の合わない控えは null", () => {
    expect(parseClinicalNoteDraft("{")).toBeNull();
    expect(parseClinicalNoteDraft("null")).toBeNull();
    expect(parseClinicalNoteDraft('{"values":{}}')).toBeNull();
  });
});

describe("clinicalNoteDraftExcerpt", () => {
  it("セクションの文字をつなぎ、長ければ切る", () => {
    const draft: ClinicalNoteDraft = {
      values: values([section({ html: "<p>頭痛</p><p>発熱</p>" }), section({ html: "" }), section({ html: "<p>様子見</p>" })]),
      questionnaireId: "",
      templateEntry: null,
    };
    expect(clinicalNoteDraftExcerpt(draft)).toBe("頭痛 発熱 / 様子見");
    expect(clinicalNoteDraftExcerpt(draft, 3)).toBe("頭痛 …");
  });
});

describe("rebaseNoteValues", () => {
  it("手で書いた本文は入力のまま残す", () => {
    const mine = values([section()]);
    expect(rebaseNoteValues(mine, latest([])).sections).toEqual(mine.sections);
  });

  it("触っていないテンプレートの本文は最新の版にそろえる", () => {
    const mine = values([section({ template: { responseId: "qr-1", draft: null } })]);
    const [result] = rebaseNoteValues(mine, latest(["qr-1"])).sections;
    expect(result.html).toBe("<p>最新の回答</p>");
    expect(result.template?.responseId).toBe("qr-1");
  });

  it("最新の版で外れた回答は、触っていなければ文字だけにし、記入し直していれば新しい回答にする", () => {
    const untouched = values([section({ template: { responseId: "qr-1", draft: null } })]);
    expect(rebaseNoteValues(untouched, latest([])).sections[0]).toMatchObject({
      html: "<p>胸痛なし</p>",
      template: undefined,
    });

    const edited = values([section({ template: { responseId: "qr-1", draft: entry } })]);
    const [result] = rebaseNoteValues(edited, latest([])).sections;
    expect(result.template?.responseId).toBeNull();
    expect(result.template?.draft?.response.id).toBeUndefined();
    expect(entry.response.id).toBe("qr-1");
  });
});
