import { describe, expect, it } from "vitest";
import type { DocumentTemplateSummary } from "../api/adminClient";
import { documentTemplateCategories } from "./documentTemplateCategories";

const template = (id: number, kind: "form" | "office", category: string | null) =>
  ({
    id,
    code: `T${id}`,
    name: `文書${id}`,
    kind,
    file_category_code: category,
    file_category_name: category && `カテゴリ${category}`,
  }) as DocumentTemplateSummary;
const templates = [template(1, "office", "A"), template(2, "form", "A"), template(3, "form", null), template(4, "form", "B")];
const usage = (id: number, favorite: boolean, used_at: string | null) => ({ template_code: `T${id}`, favorite, used_at });
const shape = (categories: ReturnType<typeof documentTemplateCategories>) =>
  categories.map((category) => [category.label, ...category.options.map((option) => option.id)]);

describe("documentTemplateCategories", () => {
  it("印も使った記録も無ければカテゴリだけを出し、未分類は最後", () => {
    expect(shape(documentTemplateCategories(templates, []))).toEqual([
      ["カテゴリA", "2", "1"],
      ["カテゴリB", "4"],
      ["未分類", "3"],
    ]);
  });

  it("頻用は一覧の並び、最近は使った順で先頭に足す。一覧に無いテンプレートは落とす", () => {
    const usages = [
      usage(1, true, "2026-12-01T00:00:00Z"),
      usage(3, false, "2026-12-30T00:00:00Z"),
      usage(4, true, null),
      usage(9, true, "2026-12-31T00:00:00Z"),
    ];
    expect(shape(documentTemplateCategories(templates, usages)).slice(0, 2)).toEqual([
      ["頻用", "4", "1"],
      ["最近", "3", "1"],
    ]);
  });
});
