import type { DocumentFormField, DocumentFormLayout, DocumentFormValues } from "./documentFormLayout";
import { isCalculated, withCalculations } from "./documentFormRules";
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

/**
 * 控えを保存済みの最新の内容に重ねる。控えで書き換えた項目だけを控えの値にし、ほかは最新の値を残す。
 * グループのチェックはグループごとに 1 つの項目として扱い(両方のチェックが残らないように)、計算の項目は重ねたあとの値で入れ直す。
 */
export function restoreDocumentForm(
  layout: DocumentFormLayout,
  draft: DocumentFormDraft,
  latest: DocumentFormContent,
): RestoredDocumentForm {
  const conflicts: { label: string; field?: DocumentFormField }[] = [];
  let updated = false;

  function merge(label: string, base: string[], mine: string[], theirs: string[], field?: DocumentFormField): string[] {
    const same = (a: string[], b: string[]) => a.every((value, index) => value === b[index]);
    if (!same(theirs, base)) updated = true;
    if (same(mine, base)) return theirs;
    if (!same(theirs, base) && !same(theirs, mine)) conflicts.push({ label, field });
    return mine;
  }

  const [date] = merge("診療日", [draft.base.date], [draft.date], [latest.date]);
  const units = new Map<string, DocumentFormField[]>();
  for (const field of layout.fields) {
    const key = field.group ? `group:${field.group}` : field.id;
    units.set(key, [...(units.get(key) ?? []), field]);
  }
  const merged: DocumentFormValues = {};
  for (const fields of units.values()) {
    const [field] = fields;
    const read = (source: DocumentFormValues) => fields.map(({ id }) => source[id] ?? "");
    const label = field.group || field.label || field.id;
    merge(label, read(draft.base.values), read(draft.values), read(latest.values), field).forEach((value, index) => {
      if (value) merged[fields[index].id] = value;
    });
  }
  const values = withCalculations(layout, latest.values, merged);
  return {
    values,
    date,
    updated,
    // 計算で決まる項目は選びようが無いので、重なりとして知らせない。
    conflicts: conflicts.filter(({ field }) => !field || !isCalculated(layout, field, values)).map(({ label }) => label),
  };
}
