import { describe, expect, it } from "vitest";
import { normalizeLayout, problemFields, problemText } from "./documentFormLayout";

const layout = normalizeLayout({
  schema_version: 1,
  fields: [
    { id: "f_back", type: "text", label: "裏面", page: 2, x: 10, y: 10, w: 100, h: 20, font_size: 10, align: "left" },
    { id: "f_low", type: "textarea", label: "備考", page: 1, x: 10, y: 500, w: 100, h: 20, font_size: 10, align: "left" },
    { id: "f_top", type: "text", label: "氏名", page: 1, x: 10, y: 20, w: 100, h: 20, font_size: 10, align: "left" },
  ],
});

describe("problemText", () => {
  it("超過の文字数と印字できない文字を並べる", () => {
    expect(problemText({ link_id: "a", overflow: 320, missing: [] })).toBe("約 320 文字超過");
    expect(problemText({ link_id: "a", overflow: null, missing: ["𠮷", "👍"] })).toBe("印字不可: 𠮷 👍");
    expect(problemText({ link_id: "a", overflow: 3, missing: ["𠮷"] })).toBe("約 3 文字超過 / 印字不可: 𠮷");
  });
});

describe("problemFields", () => {
  const problems = ["f_back", "f_low", "f_top", "f_unknown"].map((link_id) => ({ link_id, overflow: 1, missing: [] }));

  it("紙の上から順に並べ、空にした項目と配置に無い項目を除く", () => {
    const ids = (values: Record<string, string>) => problemFields(layout, problems, values).map((field) => field.id);
    expect(ids({ f_back: "a", f_low: "b", f_top: "c" })).toEqual(["f_top", "f_low", "f_back"]);
    expect(ids({ f_back: "a", f_low: "", f_top: "c" })).toEqual(["f_top", "f_back"]);
  });
});
