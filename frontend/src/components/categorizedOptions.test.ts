import { describe, expect, it } from "vitest";
import { searchCategorizedOptions, type CategorizedSelectCategory } from "./categorizedOptions";

const categories: CategorizedSelectCategory[] = [
  { key: "favorite", label: "頻用", shortcut: true, options: [{ id: "1", label: "手術同意書" }] },
  {
    key: "consent",
    label: "同意書",
    options: [
      { id: "1", label: "手術同意書" },
      { id: "2", label: "輸血(ﾕｹﾂ)", section: "様式" },
    ],
  },
  { key: "plan", label: "計画書", options: [{ id: "3", label: "リハビリテーション実施計画書 A4" }] },
];
const ids = (query: string) => searchCategorizedOptions(categories, query).map((option) => option.id);

describe("searchCategorizedOptions", () => {
  it("名称とカテゴリ名から探し、頻用などの入口とは重ねない", () => {
    expect(ids("手術")).toEqual(["1"]);
    expect(ids("同意書")).toEqual(["1", "2"]);
    expect(searchCategorizedOptions(categories, "ユケツ")).toEqual([{ id: "2", label: "輸血(ﾕｹﾂ)", section: "同意書" }]);
  });

  it("かな・全半角・大文字小文字の違いを無視し、空白で区切るとすべて含むものに絞る", () => {
    expect(ids("りはびり")).toEqual(["3"]);
    expect(ids("計画　ａ４")).toEqual(["3"]);
    expect(ids("計画 手術")).toEqual([]);
  });

  it("空の検索語では何も返さない", () => {
    expect(ids(" 　")).toEqual([]);
  });
});
