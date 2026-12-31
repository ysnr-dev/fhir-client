import { describe, expect, it } from "vitest";
import type { DocumentFormField } from "./documentFormLayout";
import { documentFormInitialValues, replaceAuthorValues } from "./documentPlaceholders";

describe("documentFormInitialValues", () => {
  it("日付の項目は和暦の値も日付にし、読めない値は空のままにする", () => {
    const field = (id: string, expression: string) =>
      ({ id, type: "date", label: id, initial_expression: expression }) as DocumentFormField;
    const values = documentFormInitialValues(
      [field("wareki", "%a"), field("iso", "%b"), field("text", "%c"), field("none", "%d")],
      { patient: { resourceType: "Patient" }, a: "令和8年10月1日", b: "2026-10-01", c: "退院後", d: [] },
    );
    expect(values).toEqual({ wareki: "2026-10-01", iso: "2026-10-01" });
  });
});

function field(id: string, initial_expression?: string): DocumentFormField {
  return { id, type: "text", label: id, initial_expression } as DocumentFormField;
}

const author = (authorName: string, authorDepartment: string) => ({
  patient: { resourceType: "Patient" },
  authorName,
  authorDepartment,
});

describe("replaceAuthorValues", () => {
  const fields = [
    field("doctor", "%authorName"),
    field("department", "%authorDepartment"),
    field("mixed", "%authorName & ' ' & %today"),
    field("memo"),
  ];

  it("入れたときの値のままの項目だけを、替えた医師の値にする", () => {
    const values = { doctor: "医師 一郎", department: "循環器内科", mixed: "医師 一郎 2026-12-31", memo: "医師 一郎" };
    expect(replaceAuthorValues(fields, values, author("医師 一郎", "内科"), author("医師 二郎", "外科"))).toEqual({
      ...values,
      doctor: "医師 二郎",
    });
  });

  it("指示医師を選ぶ前に始めた空の項目には、選んだ医師の値を入れる", () => {
    expect(replaceAuthorValues(fields, { memo: "x" }, author("", ""), author("医師 二郎", "外科"))).toEqual({
      doctor: "医師 二郎",
      department: "外科",
      memo: "x",
    });
  });
});
