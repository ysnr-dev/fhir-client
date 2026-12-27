// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { hasNoteChanges } from "./clinicalNoteDraft";
import { noteAssessmentText, replaceSections, titleSectionOptions, titleSections } from "./clinicalNoteTitleSections";
import {
  buildClinicalNote,
  emptyClinicalNoteForm,
  isUntouchedSection,
  parseClinicalNoteForm,
  validateClinicalNote,
  type ClinicalNoteFormValues,
} from "./clinicalNoteHelpers";

const S = "61150-9";
const O = "61149-1";
const A = "51848-0";
const P = "18776-5";
const AP = "51847-2";

const first = {
  mode: "soap" as const,
  sections: [
    { code: S, title: "主訴", initial_text: "" },
    { code: O, title: "身体所見", initial_text: "体温: \n血圧  & 脈拍:" },
    { code: P, title: "", initial_text: "" },
  ],
};

function form(patch: Partial<ClinicalNoteFormValues> = {}): ClinicalNoteFormValues {
  return { ...emptyClinicalNoteForm(), date: "2026-12-27T10:00", sections: titleSections("soap", first), ...patch };
}

describe("titleSections", () => {
  it("マスタのセクションと初期文を並べ、既定と同じ見出しは持たない", () => {
    expect(titleSections("soap", first).map((s) => [s.code, s.title, s.html])).toEqual([
      [S, "主訴", ""],
      [O, "身体所見", "<p>体温:</p><p>血圧 &amp; 脈拍:</p>"],
      [P, undefined, ""],
    ]);
  });

  it("セクションを決めていないか記載形式が違えば、記載形式の既定にする", () => {
    expect(titleSections("soap", { mode: "soap", sections: [] }).map((s) => s.code)).toEqual([S, O, A, P]);
    expect(titleSections("free", first)).toHaveLength(1);
    expect(titleSections("free", first)[0].html).toBe("");
  });
});

describe("初期文のままの欄", () => {
  it("書きかけに数えず、すべて初期文のままなら登録させない", () => {
    const values = form();
    expect(values.sections.every(isUntouchedSection)).toBe(true);
    expect(hasNoteChanges(values, emptyClinicalNoteForm())).toBe(false);
    expect(validateClinicalNote(values, "p1")).toContain("本文が空です");
  });

  it("どれかに書けば、初期文のままの欄も保存する", () => {
    const values = form();
    values.sections[0] = { ...values.sections[0], html: "<p>頭痛</p>" };
    expect(hasNoteChanges(values, form())).toBe(true);
    expect(validateClinicalNote(values, "p1")).toBeNull();
    const { composition } = buildClinicalNote(values, { patientId: "x", practitioner: null });
    expect(composition.section?.map((s) => [s.title, s.code?.coding?.[0].code])).toEqual([
      ["主訴", S],
      ["身体所見", O],
    ]);
    expect(JSON.stringify(composition)).not.toContain("preset");
  });
});

describe("parseClinicalNoteForm", () => {
  it("見出しを引き継ぎ、編集して保存しても変わらない", () => {
    const values = form();
    values.sections = values.sections.map((s) => ({ ...s, html: "<p>あり</p>" }));
    const { composition } = buildClinicalNote(values, { patientId: "x", practitioner: null });
    const parsed = parseClinicalNoteForm(composition);
    expect(parsed.sections.map((s) => s.title)).toEqual(["主訴", "身体所見", undefined]);
    const again = buildClinicalNote(parsed, { patientId: "x", existing: composition }).composition;
    expect(again.section?.map((s) => s.title)).toEqual(composition.section?.map((s) => s.title));
  });
});

describe("replaceSections", () => {
  it("書いた欄は同じセクションの位置か先頭に残し、ほかは新しい並びにする", () => {
    const current = titleSections("soap", undefined);
    current[0] = { ...current[0], html: "<p>頭痛</p>" };
    current[3] = { ...current[3], html: "<p>再診</p>" };
    const next = replaceSections(current, titleSections("soap", first));
    expect(next.map((s) => [s.code, s.title, s.uid === current[0].uid || s.uid === current[3].uid])).toEqual([
      [S, undefined, true],
      [S, "主訴", false],
      [O, "身体所見", false],
      [P, undefined, true],
    ]);
  });
});

describe("titleSectionOptions", () => {
  it("マスタのセクションを既定の種別の前に、重ねずに並べる", () => {
    const doubled = { ...first, sections: [...first.sections, first.sections[0]] };
    expect(titleSectionOptions(doubled).map((o) => o.title).slice(0, 3)).toEqual(["主訴", "身体所見", "主観的情報(S)"]);
    expect(titleSectionOptions(undefined)).toHaveLength(6);
  });
});

describe("noteAssessmentText", () => {
  function note(sections: [string, string, string][]): fhir4.Composition {
    return {
      resourceType: "Composition",
      status: "final",
      type: {},
      date: "2026-12-27",
      author: [],
      title: "記録",
      section: sections.map(([code, title, text]) => ({
        title,
        code: { coding: [{ code }] },
        text: { status: "additional", div: `<div xmlns="http://www.w3.org/1999/xhtml"><p>${text}</p></div>` },
      })),
    };
  }

  it("同じ種別の欄をすべて読む", () => {
    expect(noteAssessmentText(note([[A, "評価(A)", "安定"], [P, "治療計画(P)", "継続"], [P, "次回", "採血"]]))).toBe(
      "評価(A) 安定 / 治療計画(P) 継続 / 次回 採血",
    );
    expect(noteAssessmentText(note([[AP, "説明", "手術"], [AP, "回答", "同意"]]))).toBe("説明 手術 / 回答 同意");
  });

  it("A/P が 1 欄なら本文だけ、無ければ空", () => {
    expect(noteAssessmentText(note([[AP, "評価と計画(A/P)", "継続"]]))).toBe("継続");
    expect(noteAssessmentText(note([[S, "主訴", "頭痛"]]))).toBe("");
  });
});
