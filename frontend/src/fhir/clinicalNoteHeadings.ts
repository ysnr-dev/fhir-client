import type { ClinicalNoteTitle } from "../api/masterClient";
import {
  customSectionTitle,
  defaultSectionsForMode,
  isUntouchedSection,
  narrativePlainText,
  newSectionDraft,
  plainTextHtml,
  SECTION_OPTIONS,
  sectionTitle,
  stripSchemaImageNotes,
  type ClinicalNoteMode,
  type ClinicalNoteSectionDraft,
  type SectionOption,
} from "./clinicalNoteHelpers";

// 診療記録タイトルのマスタが持つ見出しの並びと初期文を、フォームのセクションに当てる
// (docs/features/karte.md「診療記録のタイトルと見出し」)。

type TitleHeadings = Pick<ClinicalNoteTitle, "mode" | "sections">;

/**
 * 初期文を本文の HTML にする。エディタは段落の前後と連続する空白を落とすので、同じ形にそろえておく
 * (触っていない欄を、初期文と同じ HTML かどうかで見分けるため)。
 */
function presetHtml(text: string): string {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/[ \t]+/g, " ").replace(/^ | $/g, ""));
  return plainTextHtml(lines.join("\n"));
}

/** その記載形式で、タイトルが見出しの並びか初期文を決めているか。 */
export function hasHeadings(title: TitleHeadings | undefined, mode: ClinicalNoteMode): boolean {
  return title?.mode === mode && title.sections.length > 0;
}

/** タイトルを選んで始める記録のセクション。タイトルが決めていなければ記載形式の既定。 */
export function headingSections(
  mode: ClinicalNoteMode,
  title: TitleHeadings | undefined,
): ClinicalNoteSectionDraft[] {
  if (!title || !hasHeadings(title, mode)) return defaultSectionsForMode(mode);
  return title.sections.map((heading) => {
    const preset = heading.initial_text.trim() ? presetHtml(heading.initial_text) : undefined;
    return {
      ...newSectionDraft(heading.code),
      html: preset ?? "",
      title: customSectionTitle(heading.code, heading.title),
      preset,
    };
  });
}

/**
 * 入力の途中でタイトルを変えたときのセクション。書いた欄は残し、書いていない欄だけを新しい並びに入れ替える。
 * 書いた欄は、新しい並びに同じ見出しがあればその位置に、無ければ先頭に置く。
 */
export function replaceHeadings(
  current: ClinicalNoteSectionDraft[],
  next: ClinicalNoteSectionDraft[],
): ClinicalNoteSectionDraft[] {
  const written = current.filter((section) => !isUntouchedSection(section));
  const placed = next.map((section) => {
    const index = written.findIndex((w) => w.code === section.code && w.title === section.title);
    return index < 0 ? section : written.splice(index, 1)[0];
  });
  return [...written, ...placed];
}

/** セクションの選択肢。タイトルが決めた見出しを、既定の種別の前に並べる。 */
export function headingOptions(title: TitleHeadings | undefined): SectionOption[] {
  const custom = new Map<string, SectionOption>();
  for (const heading of title?.mode === "soap" ? title.sections : []) {
    const name = customSectionTitle(heading.code, heading.title);
    const kind = SECTION_OPTIONS.find((o) => o.code === heading.code);
    if (name && kind) custom.set(`${heading.code}:${name}`, { ...kind, title: name });
  }
  return [...custom.values(), ...SECTION_OPTIONS];
}

// 評価と計画(A/P)。まとめて 1 セクションに書く形と、評価(A)・治療計画(P)を分ける形の両方がある。
const COMBINED_CODE = "51847-2";
const ASSESSMENT_CODE = "51848-0";
const PLAN_CODE = "18776-5";

/** その種別のセクションの見出しと平文(書いてあるものだけ。同じ種別が複数あればすべて)。 */
function writtenSections(note: fhir4.Composition, code: string): { title: string; body: string }[] {
  return (note.section ?? [])
    .filter((section) => section.code?.coding?.some((c) => c.code === code))
    .map((section) => ({
      title: section.title || sectionTitle(code),
      body: narrativePlainText(stripSchemaImageNotes(section.text?.div)),
    }))
    .filter((section) => section.body);
}

/** 記録 1 件の評価・計画の平文。A/P の 1 欄だけなら本文だけ、ほかは見出しを添えて繋ぐ。無ければ空。 */
export function noteAssessmentText(note: fhir4.Composition): string {
  const combined = writtenSections(note, COMBINED_CODE);
  if (combined.length === 1) return combined[0].body;
  const sections = combined.length
    ? combined
    : [ASSESSMENT_CODE, PLAN_CODE].flatMap((code) => writtenSections(note, code));
  return sections.map((section) => `${section.title} ${section.body}`).join(" / ");
}
