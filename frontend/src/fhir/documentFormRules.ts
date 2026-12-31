import {
  CHECKED_VALUE,
  type DocumentFormField,
  type DocumentFormLayout,
  type DocumentFormValues,
} from "./documentFormLayout";

// 様式の入力の補助(docs/document-template-design.md §7.8)。
//
// グループ … 同じ名前の group を持つチェックは、1 つだけ選べる。
// 計算 … calculation を持つテキストは、元の項目がすべて数字になったとき合計・差が入り、手では直せない。
//        そろわない間は手で書ける(途中までの合計を文書に残さないため、計算はしない)。

// ---- グループ ----

function groupMembers(layout: DocumentFormLayout, group: string): DocumentFormField[] {
  return layout.fields.filter((field) => field.type === "checkbox" && field.group === group);
}

/** チェックを付ける・外す。付けたら同じグループのほかのチェックを外す。 */
export function withCheck(
  layout: DocumentFormLayout,
  values: DocumentFormValues,
  field: DocumentFormField,
  checked: boolean,
): DocumentFormValues {
  const next = { ...values };
  if (checked && field.group) {
    for (const { id } of groupMembers(layout, field.group)) if (next[id]) next[id] = "";
  }
  next[field.id] = checked ? CHECKED_VALUE : "";
  return next;
}

/** グループごとに、配置の並びで最初のチェックだけを残す(初期値の条件が 2 つ以上に当てはまったとき)。 */
export function withFirstChecks(layout: DocumentFormLayout, values: DocumentFormValues): DocumentFormValues {
  const next = { ...values };
  const chosen = new Set<string>();
  for (const field of layout.fields) {
    if (field.type !== "checkbox" || !field.group || !next[field.id]) continue;
    if (chosen.has(field.group)) next[field.id] = "";
    else chosen.add(field.group);
  }
  return next;
}

/** デザイナで付けてあるグループの名前(配置の並び)。 */
export function groupNames(layout: DocumentFormLayout): string[] {
  return [...new Set(layout.fields.flatMap((field) => (field.type === "checkbox" && field.group ? [field.group] : [])))];
}

// ---- 計算 ----

/** 計算の元にできる項目か(数字を書くテキストと、数字の選択肢を持つ選択)。 */
export function isCalculationSource(field: DocumentFormField): boolean {
  return (
    field.type === "text" || (field.type === "select" && (field.options ?? []).some((option) => numberText(option) !== null))
  );
}

/** 数字だけの値なら半角の数字にする。空や、文字の混じった値は null。 */
function numberText(value: string): string | null {
  const text = value.normalize("NFKC").replace(/−/g, "-").replace(/,/g, "").trim();
  return /^[+-]?\d+(\.\d+)?$/.test(text) ? text : null;
}

const decimalsOf = (text: string) => text.split(".")[1]?.length ?? 0;

/** 計算の結果。計算の無い項目と、元の項目がそろっていない間は null。小数の桁は元の値のいちばん多い桁にそろえる。 */
export function calculatedValue(
  layout: DocumentFormLayout,
  field: DocumentFormField,
  values: DocumentFormValues,
): string | null {
  const calculation = field.type === "text" ? field.calculation : undefined;
  if (!calculation || calculation.fields.length === 0) return null;
  const numbers: string[] = [];
  for (const id of calculation.fields) {
    const text = layout.fields.some((item) => item.id === id) ? numberText(values[id] ?? "") : null;
    if (text === null) return null;
    numbers.push(text);
  }
  const [first, ...rest] = numbers.map(Number);
  const result = rest.reduce((total, n) => (calculation.kind === "sum" ? total + n : total - n), first);
  return result.toFixed(Math.max(...numbers.map(decimalsOf)));
}

/** 計算で入った値か(手では直せない)。 */
export function isCalculated(layout: DocumentFormLayout, field: DocumentFormField, values: DocumentFormValues): boolean {
  const result = calculatedValue(layout, field, values);
  return result !== null && result === values[field.id];
}

/** 計算の項目を、元になる項目が先に来る順に並べる。循環している項目は cyclic に分ける。 */
function calculationOrder(layout: DocumentFormLayout): { ordered: DocumentFormField[]; cyclic: DocumentFormField[] } {
  const byId = new Map(layout.fields.map((field) => [field.id, field]));
  const ordered: DocumentFormField[] = [];
  const cyclic: DocumentFormField[] = [];
  const state = new Map<string, "visiting" | "done">();

  /** 循環に行き着いたら false。 */
  function visit(field: DocumentFormField): boolean {
    if (!field.calculation) return true;
    if (state.has(field.id)) return state.get(field.id) === "done" && !cyclic.includes(field);
    state.set(field.id, "visiting");
    const sources = field.calculation.fields.flatMap((id) => byId.get(id) ?? []);
    const ok = sources.map(visit).every(Boolean);
    state.set(field.id, "done");
    (ok ? ordered : cyclic).push(field);
    return ok;
  }

  layout.fields.forEach(visit);
  return { ordered, cyclic };
}

/**
 * 入力の変化(before → after)に合わせて計算の項目を入れ直す。動かすのは元の項目が変わって結果の変わったものだけで、
 * 作成済みの文書に手で書いてある合計は、元の項目を直すまでそのまま残す。
 * 元の項目がそろわなくなったら、計算で入れた値は消す。
 */
export function withCalculations(
  layout: DocumentFormLayout,
  before: DocumentFormValues,
  after: DocumentFormValues,
): DocumentFormValues {
  let next = after;
  for (const field of calculationOrder(layout).ordered) {
    const previous = calculatedValue(layout, field, before);
    const result = calculatedValue(layout, field, next);
    if (result === previous) continue;
    if (result !== null) next = { ...next, [field.id]: result };
    else if ((next[field.id] ?? "") === (before[field.id] ?? "")) next = { ...next, [field.id]: "" };
  }
  return next;
}

/** 計算の設定の誤り。問題が無ければ null。 */
export function calculationError(layout: DocumentFormLayout): string | null {
  const byId = new Map(layout.fields.map((field) => [field.id, field]));
  for (const field of layout.fields) {
    if (!field.calculation) continue;
    const name = field.label || field.id;
    const { kind, fields } = field.calculation;
    if (fields.length === 0) return `${name}: 計算する項目を選択してください。`;
    if (kind === "difference" && fields.filter(Boolean).length !== 2) return `${name}: 差を計算する項目を 2 つ選択してください。`;
    for (const id of fields) {
      const source = byId.get(id);
      if (!source) return `${name}: 計算する項目を選択し直してください。`;
      if (!isCalculationSource(source)) return `${name}: 「${source.label || id}」は計算に使えません。`;
    }
  }
  const [cyclic] = calculationOrder(layout).cyclic;
  return cyclic ? `${cyclic.label || cyclic.id}: 計算が循環しています。` : null;
}
