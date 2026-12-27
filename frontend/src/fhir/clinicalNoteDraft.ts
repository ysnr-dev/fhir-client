import {
  FREE_TEXT_SECTION_CODE,
  isEmptyNoteHtml,
  isUntouchedSection,
  narrativePlainText,
  sectionResponseId,
  templateHtml,
  xhtmlToHtml,
  type ClinicalNoteFormValues,
  type ClinicalNoteSectionDraft,
} from "./clinicalNoteHelpers";
import type { TemplateDraft } from "./questionnaireResponseHelpers";

// 診療記録フォームの入力途中の内容(docs/features/karte.md「入力途中の内容の保護」)。
// 控えの読み書き、変更の有無の判定、ほかの人の更新と重なったときの組み直しを扱う。

export interface ClinicalNoteDraft {
  values: ClinicalNoteFormValues;
  /** 記載形式「テンプレート」で選んでいるテンプレート(Questionnaire.id)。 */
  questionnaireId: string;
  /** 記載形式「テンプレート」で記入している途中の回答。まだ触っていなければ null。 */
  templateEntry: TemplateDraft | null;
}

function sameSection(a: ClinicalNoteSectionDraft, b: ClinicalNoteSectionDraft): boolean {
  return (
    a.code === b.code &&
    a.title === b.title &&
    a.template?.responseId === b.template?.responseId &&
    !a.template?.draft === !b.template?.draft &&
    a.template?.draft?.response.authored === b.template?.draft?.response.authored &&
    // 打って消した欄はエディタが空の段落を返すので、空どうしは同じとみなす。
    (a.html === b.html || (isEmptyNoteHtml(a.html) && isEmptyNoteHtml(b.html)))
  );
}

/** フォームの内容が同じか(開いたときから変わっていなければ、確認も控えも要らない)。 */
export function sameNoteValues(a: ClinicalNoteFormValues, b: ClinicalNoteFormValues): boolean {
  if (a === b) return true;
  return (
    a.mode === b.mode &&
    a.title === b.title &&
    a.status === b.status &&
    a.date === b.date &&
    a.problem?.conditionId === b.problem?.conditionId &&
    a.sections.length === b.sections.length &&
    a.sections.every((section, index) => sameSection(section, b.sections[index]))
  );
}

/**
 * 残しておく書きかけがあるか。新規の記録で本文がまだ空か初期文のままなら、記載形式やタイトルを選んだだけなので数えない。
 */
export function hasNoteChanges(values: ClinicalNoteFormValues, opened: ClinicalNoteFormValues): boolean {
  if (sameNoteValues(values, opened)) return false;
  return [...values.sections, ...opened.sections].some((s) => !isUntouchedSection(s));
}

/** 記載形式「テンプレート」の回答を、記録の唯一のセクションに入れる。見出しはテンプレート名。 */
export function withTemplateEntry(values: ClinicalNoteFormValues, entry: TemplateDraft): ClinicalNoteFormValues {
  const current = values.sections[0];
  return {
    ...values,
    sections: [
      {
        uid: current?.uid ?? crypto.randomUUID(),
        code: FREE_TEXT_SECTION_CODE,
        html: templateHtml(entry.questionnaire, entry.response),
        template: { responseId: current?.template?.responseId ?? null, draft: entry },
        title: entry.questionnaire.title ?? entry.questionnaire.name,
      },
    ],
  };
}

/** いま登録したら保存される内容。 */
export function noteDraftValues(draft: ClinicalNoteDraft): ClinicalNoteFormValues {
  return draft.templateEntry ? withTemplateEntry(draft.values, draft.templateEntry) : draft.values;
}

/** 控えの JSON を読む。形が合わなければ null。 */
export function parseClinicalNoteDraft(payload: string): ClinicalNoteDraft | null {
  try {
    const draft = JSON.parse(payload) as Partial<ClinicalNoteDraft> | null;
    if (!draft?.values || !Array.isArray(draft.values.sections)) return null;
    return {
      values: draft.values,
      questionnaireId: draft.questionnaireId ?? "",
      templateEntry: draft.templateEntry ?? null,
    };
  } catch {
    return null;
  }
}

/** 控えの本文の書き出し(どの控えかを見分けるための 1 行)。 */
export function clinicalNoteDraftExcerpt(draft: ClinicalNoteDraft, length = 120): string {
  const text = noteDraftValues(draft)
    .sections.map((section) => narrativePlainText(section.html.replaceAll("</p>", " </p>")))
    .filter(Boolean)
    .join(" / ");
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

/**
 * 入力中の内容を、ほかの人が更新した最新の版(latest)の上に保存できる形へ直す。
 *
 * 手で書いた本文は入力のまま。テンプレート由来で触っていないセクションは、本文が回答の写しなので
 * 最新の版の本文にそろえる。最新の版で外れた(回答が消えた)セクションは、触っていなければ文字だけの
 * 本文に、記入し直していれば新しい回答にする(消えた回答を指したまま保存しない)。
 */
export function rebaseNoteValues(values: ClinicalNoteFormValues, latest: fhir4.Composition): ClinicalNoteFormValues {
  const latestSections = new Map(
    (latest.section ?? []).flatMap((section) => {
      const id = sectionResponseId(section);
      return id ? [[id, section] as const] : [];
    }),
  );
  return {
    ...values,
    sections: values.sections.map((section) => {
      const responseId = section.template?.responseId;
      if (!section.template || !responseId) return section;
      const current = latestSections.get(responseId);
      const { draft } = section.template;
      if (current) return draft ? section : { ...section, html: xhtmlToHtml(current.text?.div) };
      if (!draft) return { ...section, template: undefined };
      const response = { ...draft.response };
      delete response.id;
      return { ...section, template: { responseId: null, draft: { ...draft, response } } };
    }),
  };
}
