import { describe, expect, it } from "vitest";
import type { DocumentFormField } from "./documentFormLayout";
import { documentFormInitialValues } from "./documentPlaceholders";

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
