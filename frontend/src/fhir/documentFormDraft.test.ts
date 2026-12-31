import { describe, expect, it } from "vitest";
import { documentFormDraftExcerpt, parseDocumentFormDraft, restoreDocumentForm } from "./documentFormDraft";
import { CHECKED_VALUE, normalizeLayout } from "./documentFormLayout";

const field = (id: string, type: string, label: string) => ({
  id, type, label, page: 1, x: 10, y: 10, w: 100, h: 20, font_size: 10, align: "left",
});
const layout = normalizeLayout({
  schema_version: 1,
  fields: [field("f_name", "text", "氏名"), field("f_note", "textarea", "所見"), field("f_ok", "checkbox", "同意")],
});
const base = { values: { f_name: "テスト 太郎", f_note: "経過良好" }, date: "2026-12-30" };
const draft = { values: { f_name: "テスト 太郎", f_note: "発熱\nあり", f_ok: CHECKED_VALUE }, date: "2026-12-30", base };

describe("parseDocumentFormDraft", () => {
  it("書き出した控えを読み、形の違うものは捨てる", () => {
    expect(parseDocumentFormDraft(JSON.stringify(draft))).toEqual(draft);
    for (const payload of ["", "null", "{}", '{"values":{},"date":"2026-12-30"}', '{"values":{"a":1},"date":"","base":{}}']) {
      expect(parseDocumentFormDraft(payload)).toBeNull();
    }
  });
});

describe("documentFormDraftExcerpt", () => {
  it("書き換えた項目だけを 1 行にする", () => {
    expect(documentFormDraftExcerpt(layout, draft)).toBe("所見: 発熱 あり / 同意");
    expect(documentFormDraftExcerpt(layout, draft, 6)).toBe("所見: 発熱…");
  });
});

describe("restoreDocumentForm", () => {
  it("保存済みの内容が変わっていなければ控えのまま戻す", () => {
    expect(restoreDocumentForm(layout, draft, base)).toEqual({
      values: draft.values, date: "2026-12-30", updated: false, conflicts: [],
    });
  });

  it("ほかの更新を残し、書き換えた項目だけを重ねる", () => {
    const latest = { values: { f_name: "検証 太郎", f_note: "経過良好" }, date: "2026-12-31" };
    expect(restoreDocumentForm(layout, draft, latest)).toEqual({
      values: { f_name: "検証 太郎", f_note: "発熱\nあり", f_ok: CHECKED_VALUE },
      date: "2026-12-31", updated: true, conflicts: [],
    });
  });

  it("同じ項目が両方で変わっていれば控えを採り、ラベルを返す", () => {
    const latest = { values: { ...base.values, f_note: "退院予定" }, date: base.date };
    const restored = restoreDocumentForm(layout, draft, latest);
    expect(restored.values.f_note).toBe("発熱\nあり");
    expect(restored.conflicts).toEqual(["所見"]);
  });

  it("消した項目は空のまま戻し、配置から外れた項目は捨てる", () => {
    const erased = { ...draft, values: { f_name: "", f_old: "x" } };
    expect(restoreDocumentForm(layout, erased, base).values).toEqual({});
  });
});
