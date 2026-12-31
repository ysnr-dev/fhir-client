import type { DocumentFormLayout, DocumentFormValues } from "./documentFormLayout";
import { isDocumentPartner, type DocumentPartner } from "./documentPartner";

// 様式文書の入力途中の控え(docs/features/karte.md「入力途中の内容の保護」)。

export interface DocumentFormContent {
  values: DocumentFormValues;
  /** 診療日。 */
  date: string;
}

export interface DocumentFormDraft extends DocumentFormContent {
  /** 入力を始めたときの内容。どの項目を書き換えたかを見分けるのに使う。 */
  base: DocumentFormContent;
  /** 代行入力なら、医師氏名などに入れた指示医師の id。 */
  authorId?: string;
  /** 「宛先」で選んだ連携先。 */
  partner?: DocumentPartner;
}

function isContent(value: unknown): value is DocumentFormContent {
  if (typeof value !== "object" || value === null) return false;
  const { values, date } = value as Partial<DocumentFormContent>;
  return (
    typeof date === "string" &&
    typeof values === "object" &&
    values !== null &&
    Object.values(values).every((item) => typeof item === "string")
  );
}

/** 控えの JSON を読む。形が合わなければ null。 */
export function parseDocumentFormDraft(payload: string): DocumentFormDraft | null {
  try {
    const draft: unknown = JSON.parse(payload);
    if (!isContent(draft)) return null;
    const { base, authorId, partner } = draft as Partial<DocumentFormDraft>;
    if (!isContent(base)) return null;
    return {
      values: draft.values,
      date: draft.date,
      base,
      ...(typeof authorId === "string" ? { authorId } : {}),
      ...(isDocumentPartner(partner) ? { partner } : {}),
    };
  } catch {
    return null;
  }
}

/** 書き換えた項目の「ラベル: 値」(どの控えかを見分けるための 1 行)。 */
export function documentFormDraftExcerpt(layout: DocumentFormLayout, draft: DocumentFormDraft, length = 120): string {
  const text = layout.fields
    .filter((field) => field.type !== "image" && draft.values[field.id])
    .filter((field) => draft.values[field.id] !== draft.base.values[field.id])
    .map((field) => (field.type === "checkbox" ? field.label : `${field.label}: ${draft.values[field.id]}`))
    .join(" / ")
    .replace(/\s+/g, " ");
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

export interface RestoredDocumentForm extends DocumentFormContent {
  /** 控えを取ったあとに、保存済みの内容が変わっていたか。 */
  updated: boolean;
  /** 控えとほかの更新の両方で違う値になった項目のラベル(控えの値を採る)。 */
  conflicts: string[];
}

/** 控えを保存済みの最新の内容に重ねる。控えで書き換えた項目だけを控えの値にし、ほかは最新の値を残す。 */
export function restoreDocumentForm(
  layout: DocumentFormLayout,
  draft: DocumentFormDraft,
  latest: DocumentFormContent,
): RestoredDocumentForm {
  const values: DocumentFormValues = {};
  const conflicts: string[] = [];
  let updated = false;

  function merge(label: string, base: string, mine: string, theirs: string): string {
    if (theirs !== base) updated = true;
    if (mine === base) return theirs;
    if (theirs !== base && theirs !== mine) conflicts.push(label);
    return mine;
  }

  const date = merge("診療日", draft.base.date, draft.date, latest.date);
  for (const { id, label } of layout.fields) {
    const value = merge(label || id, draft.base.values[id] ?? "", draft.values[id] ?? "", latest.values[id] ?? "");
    if (value) values[id] = value;
  }
  return { values, date, updated, conflicts };
}
