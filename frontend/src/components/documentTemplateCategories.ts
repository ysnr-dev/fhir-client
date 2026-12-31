import type { DocumentTemplateSummary } from "../api/adminClient";
import type { DocumentTemplateUsage } from "../api/masterClient";
import type { CategorizedOption, CategorizedSelectCategory } from "./categorizedOptions";

// 文書作成のテンプレート選択の並び(docs/features/templates.md)。

// ファイルカテゴリ未設定のテンプレートを表す左の列の項目。
const UNCATEGORIZED = "uncategorized";
const RECENT_LIMIT = 10;

// 選択肢は種類で分ける(画面で入力して PDF を残すものか、ファイルを作ってダウンロードするものか)。
const TEMPLATE_GROUPS: { kind: DocumentTemplateSummary["kind"]; label: string }[] = [
  { kind: "form", label: "様式" },
  { kind: "office", label: "Word / Excel" },
];

function optionOf(template: DocumentTemplateSummary, section?: string): CategorizedOption {
  return { id: String(template.id), label: template.name, section };
}

/**
 * 左の列は「頻用」「最近」、テンプレートのあるファイルカテゴリ、「未分類」の順。該当の無い項目は出さない。
 * 「最近」は使った順、ほかはカテゴリの中を種類(様式 / Word・Excel)ごとに見出しを付けて並べる。
 */
export function documentTemplateCategories(
  templates: DocumentTemplateSummary[],
  usages: DocumentTemplateUsage[],
): CategorizedSelectCategory[] {
  const favoriteCodes = new Set(usages.filter((usage) => usage.favorite).map((usage) => usage.template_code));
  const favorites: CategorizedSelectCategory = { key: "favorite", label: "頻用", options: [], shortcut: true };
  const byKey = new Map<string, CategorizedSelectCategory>();
  for (const group of TEMPLATE_GROUPS) {
    for (const template of templates) {
      if (template.kind !== group.kind) continue;
      const option = optionOf(template, group.label);
      if (favoriteCodes.has(template.code)) favorites.options.push(option);
      const key = template.file_category_code ?? UNCATEGORIZED;
      let category = byKey.get(key);
      if (!category) {
        category = { key: `category:${key}`, label: template.file_category_name ?? "未分類", options: [] };
        byKey.set(key, category);
      }
      category.options.push(option);
    }
  }

  const byCode = new Map(templates.map((template) => [template.code, template]));
  const recent: CategorizedSelectCategory = {
    key: "recent",
    label: "最近",
    options: usages
      .filter((usage) => usage.used_at && byCode.has(usage.template_code))
      .sort((a, b) => Date.parse(b.used_at ?? "") - Date.parse(a.used_at ?? ""))
      .slice(0, RECENT_LIMIT)
      .map((usage) => optionOf(byCode.get(usage.template_code)!)),
    shortcut: true,
  };

  const uncategorized = byKey.get(UNCATEGORIZED);
  byKey.delete(UNCATEGORIZED);
  return [favorites, recent, ...byKey.values(), ...(uncategorized ? [uncategorized] : [])].filter(
    (category) => category.options.length > 0,
  );
}
