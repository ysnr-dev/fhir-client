import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { extractPlaceholders, fillOfficeTemplate, officeTemplateKindOf } from "./officeTemplate";

const BODY = "<w:document><w:body><w:p><w:r><w:t>{{患者番号}}</w:t></w:r></w:p></w:body></w:document>";

describe("Word の本文", () => {
  it.each(["word/document.xml", "word/document2.xml"])("%s を本文として読んで差し込む", (path) => {
    const bytes = zipSync({ [path]: strToU8(BODY) });
    expect(officeTemplateKindOf("a.docx", bytes)).toBe("docx");
    expect(extractPlaceholders(bytes, "docx")).toEqual(["患者番号"]);
    const filled = unzipSync(fillOfficeTemplate(bytes, "docx", new Map([["患者番号", "00002"]])));
    expect(strFromU8(filled[path])).toContain("00002");
  });

  it("本文の無いファイルは対応しない", () => {
    expect(officeTemplateKindOf("a.docx", zipSync({ "word/styles.xml": strToU8("<w:styles/>") }))).toBeNull();
  });
});
