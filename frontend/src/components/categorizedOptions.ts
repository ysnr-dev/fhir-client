import { foldText } from "../lib/medicineNameMatch";

// カテゴリごとの選択肢(components/CategorizedSelect)の形と検索。

export interface CategorizedOption {
  id: string;
  label: string;
  /** 右の列で続けて並ぶ同じ値の選択肢の上に見出しを出す(任意)。 */
  section?: string;
}

/** 左の列の 1 項目。選択肢の無いカテゴリは渡さない。 */
export interface CategorizedSelectCategory {
  key: string;
  label: string;
  options: CategorizedOption[];
  /** 左の列で続けて並ぶ同じ値のカテゴリの上に見出しを出す(任意)。 */
  section?: string;
  /** ほかのカテゴリにある選択肢を集めた入口(頻用など)。検索の対象にしない。 */
  shortcut?: boolean;
}

/**
 * 名称かカテゴリ名に検索語を含む選択肢を、カテゴリの並び順で返す。見出し(section)はカテゴリ名にする。
 * 検索語は空白で区切るとすべて含むものに絞り、かな・全半角・大文字小文字の違いは無視する。
 */
export function searchCategorizedOptions(categories: CategorizedSelectCategory[], query: string): CategorizedOption[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return categories
    .filter((category) => !category.shortcut)
    .flatMap((category) =>
      category.options
        .filter((option) => {
          const text = foldText(`${option.label}\n${category.label}`);
          return words.every((word) => text.includes(word));
        })
        .map((option) => ({ ...option, section: category.label })),
    );
}
