import { describe, expect, it } from "vitest";
import { restoreDocumentForm } from "./documentFormDraft";
import {
  CHECKED_VALUE,
  fieldSetChanged,
  missingRequiredLabels,
  normalizeLayout,
  removeFields,
  type DocumentFormLayout,
} from "./documentFormLayout";
import { buildDocumentFormQuestionnaire, previousValuesToCopy } from "./documentFormQuestionnaire";
import {
  calculatedValue,
  calculationError,
  isCalculated,
  withCalculations,
  withCheck,
  withFirstChecks,
} from "./documentFormRules";

const field = (id: string, type: string, extra: Record<string, unknown> = {}) => ({
  id, type, label: id, page: 1, x: 10, y: 10, w: 100, h: 20, font_size: 10, align: "left", ...extra,
});
const layoutOf = (...fields: unknown[]) => normalizeLayout({ schema_version: 1, fields });
const fieldOf = (layout: DocumentFormLayout, id: string) => {
  const found = layout.fields.find((item) => item.id === id);
  if (!found) throw new Error(id);
  return found;
};
const on = CHECKED_VALUE;

const medication = layoutOf(
  field("yes", "checkbox", { group: "服薬" }),
  field("no", "checkbox", { group: "服薬" }),
  field("free", "checkbox"),
);

describe("グループ", () => {
  it("チェックすると同じグループのほかを外し、もう一度押すとどれも選ばない", () => {
    const values = withCheck(medication, { yes: on, free: on }, fieldOf(medication, "no"), true);
    expect(values).toEqual({ yes: "", no: on, free: on });
    expect(withCheck(medication, values, fieldOf(medication, "no"), false)).toEqual({ yes: "", no: "", free: on });
  });

  it("初期値で 2 つ以上当てはまったら、配置の並びで最初のものだけを残す", () => {
    expect(withFirstChecks(medication, { yes: on, no: on, free: on })).toEqual({ yes: on, no: "", free: on });
  });

  it("必須はグループのどれか 1 つでよく、Questionnaire の項目は必須にしない", () => {
    const required = layoutOf(
      field("yes", "checkbox", { group: "服薬", required: true }),
      field("no", "checkbox", { group: "服薬", required: true }),
      field("name", "text", { required: true }),
    );
    expect(missingRequiredLabels(required, {})).toEqual(["服薬", "name"]);
    expect(missingRequiredLabels(required, { no: on, name: "a" })).toEqual([]);
    const items = buildDocumentFormQuestionnaire({ code: "c", name: "n" }, required, "1").item ?? [];
    expect(items.map((item) => item.required ?? false)).toEqual([false, false, true]);
  });

  it("グループを付けただけでは Questionnaire の版を上げず、必須の扱いが変わるときは上げる", () => {
    const plain = layoutOf(field("yes", "checkbox"), field("no", "checkbox"), field("free", "checkbox"));
    expect(fieldSetChanged(plain, medication)).toBe(false);
    expect(
      fieldSetChanged(
        layoutOf(field("yes", "checkbox", { required: true })),
        layoutOf(field("yes", "checkbox", { required: true, group: "服薬" })),
      ),
    ).toBe(true);
  });

  it("前回値の複写は、もう選んであるグループには写さない", () => {
    const previous: fhir4.QuestionnaireResponse = {
      resourceType: "QuestionnaireResponse",
      status: "completed",
      item: ["yes", "no", "free"].map((linkId) => ({ linkId, answer: [{ valueCoding: { code: linkId } }] })),
    };
    expect(previousValuesToCopy(previous, medication, { no: on })).toEqual({ free: on });
    expect(previousValuesToCopy(previous, medication, {})).toEqual({ yes: on, free: on });
  });

  it("控えの復元で、両方のチェックを残さない", () => {
    const base = { values: { yes: on }, date: "2026-12-31" };
    const draft = { values: { no: on }, date: "2026-12-31", base };
    const latest = { values: { yes: on, free: on }, date: "2026-12-31" };
    expect(restoreDocumentForm(medication, draft, latest)).toMatchObject({ values: { no: on, free: on }, conflicts: [] });

    const three = layoutOf(...["a", "b", "c"].map((id) => field(id, "checkbox", { group: "程度" })));
    const restored = restoreDocumentForm(
      three,
      { values: { b: on }, date: "", base: { values: { a: on }, date: "" } },
      { values: { c: on }, date: "" },
    );
    expect(restored.values).toEqual({ b: on });
    expect(restored.conflicts).toEqual(["程度"]);
  });
});

const score = (id: string) => field(id, "select", { options: ["0", "5", "10"] });
const scores = layoutOf(
  field("total", "text", { calculation: { kind: "sum", fields: ["sub", "c"] } }),
  field("sub", "text", { calculation: { kind: "sum", fields: ["a", "b"] } }),
  score("a"),
  score("b"),
  score("c"),
  field("note", "text"),
);

describe("計算", () => {
  it("元の項目がそろったときだけ計算し、小計を使う合計も続けて入れる", () => {
    const partial = withCalculations(scores, {}, { a: "10", c: "5" });
    expect(partial).toEqual({ a: "10", c: "5" });
    const full = withCalculations(scores, partial, { ...partial, b: "0" });
    expect(full).toMatchObject({ sub: "10", total: "15" });
    expect(isCalculated(scores, fieldOf(scores, "total"), full)).toBe(true);
    expect(withCalculations(scores, full, { ...full, c: "10" })).toMatchObject({ sub: "10", total: "20" });
  });

  it("そろわなくなったら計算で入れた値を消し、そろう前に手で書いた値は残す", () => {
    const full = withCalculations(scores, {}, { a: "10", b: "0", c: "5" });
    expect(withCalculations(scores, full, { ...full, b: "" })).toMatchObject({ sub: "", total: "" });
    const manual = { a: "10", total: "40" };
    expect(withCalculations(scores, manual, { ...manual, c: "5" }).total).toBe("40");
    expect(isCalculated(scores, fieldOf(scores, "total"), manual)).toBe(false);
  });

  it("手で書いてある合計は、元の項目を直すまで変えない", () => {
    const stored = { a: "10", b: "5", c: "5", sub: "15", total: "99" };
    expect(withCalculations(scores, stored, { ...stored, note: "x" }).total).toBe("99");
    expect(withCalculations(scores, stored, { ...stored, c: "10" }).total).toBe("25");
  });

  it("全角の数字と小数を読み、桁は元の値にそろえる。文字の混じった値では計算しない", () => {
    const weight = layoutOf(
      field("diff", "text", { calculation: { kind: "difference", fields: ["now", "before"] } }),
      field("now", "text"),
      field("before", "text"),
    );
    const diff = (now: string, before: string) => calculatedValue(weight, fieldOf(weight, "diff"), { now, before });
    expect(diff("５２．３", "55")).toBe("-2.7");
    expect(diff("0.3", "0.1")).toBe("0.2");
    expect(diff("1,200", "200")).toBe("1000");
    expect(diff("52kg", "55")).toBeNull();
    expect(diff("", "55")).toBeNull();
  });

  it("控えの復元では重ねたあとの値で計算し、合計の食い違いは知らせない", () => {
    const base = { values: { a: "0", b: "0", c: "0", sub: "0", total: "0" }, date: "" };
    const mine = { ...base.values, a: "10", sub: "10", total: "10" };
    const theirs = { ...base.values, c: "5", total: "5" };
    const restored = restoreDocumentForm(scores, { values: mine, date: "", base }, { values: theirs, date: "" });
    expect(restored.values).toMatchObject({ a: "10", c: "5", sub: "10", total: "15" });
    expect(restored.conflicts).toEqual([]);
  });

  it("使えない項目・循環を知らせ、項目を消すと計算からも外す", () => {
    expect(calculationError(scores)).toBeNull();
    const error = (calculation: unknown) => calculationError(layoutOf(field("t", "text", { calculation }), field("d", "date"), field("n", "text")));
    expect(error({ kind: "sum", fields: [] })).toContain("選択してください");
    expect(error({ kind: "difference", fields: ["n", ""] })).toContain("2 つ");
    expect(error({ kind: "sum", fields: ["d"] })).toContain("「d」は計算に使えません");
    const loop = layoutOf(
      field("x", "text", { calculation: { kind: "sum", fields: ["y"] } }),
      field("y", "text", { calculation: { kind: "sum", fields: ["x"] } }),
    );
    expect(calculationError(loop)).toContain("循環");
    expect(withCalculations(loop, {}, { x: "1", y: "2" })).toEqual({ x: "1", y: "2" });
    expect(fieldOf(removeFields(scores, ["b"]), "sub").calculation?.fields).toEqual(["a"]);
  });
});
