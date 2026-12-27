// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { flattenPastedTables } from "./pastedTable";

/** 段落ごとの文字(連続する空白は 1 つに)。 */
function lines(html: string): string[] {
  const doc = new DOMParser().parseFromString(flattenPastedTables(html), "text/html");
  return Array.from(doc.body.querySelectorAll("p")).map((p) => (p.textContent ?? "").replace(/\s+/g, " ").trim());
}

describe("flattenPastedTables", () => {
  it("表が無ければそのまま返す", () => {
    expect(flattenPastedTables("<p>a</p><ul><li>b</li></ul>")).toBe("<p>a</p><ul><li>b</li></ul>");
  });

  it("行を段落に、セルの境目を区切りにする", () => {
    expect(
      lines(
        "<table><thead><tr><th>項目</th><th>前回</th><th>今回</th></tr></thead>" +
          "<tbody><tr><td>HbA1c</td><td>7.6</td><td>7.1</td></tr></tbody></table>",
      ),
    ).toEqual(["項目 | 前回 | 今回", "HbA1c | 7.6 | 7.1"]);
  });

  it("空のセルも欄として残す", () => {
    expect(lines("<table><tr><td>LDL-C</td><td></td><td>118</td></tr></table>")).toEqual(["LDL-C | | 118"]);
  });

  it("結合したセルの分も欄を数え、行末まで結合した見出しには並べない", () => {
    expect(
      lines(
        "<table><tr><td colspan='3'>血液検査</td></tr>" +
          "<tr><td rowspan='2'>腎</td><td>Cre</td><td>0.9</td></tr>" +
          "<tr><td>BUN</td><td>15</td></tr></table>",
      ),
    ).toEqual(["血液検査", "腎 | Cre | 0.9", "| BUN | 15"]);
  });

  it("セルの中の改行と段落は空白にし、装飾は残す", () => {
    const html = "<table><tr><td><p>a</p><p>b</p></td><td>c<br><strong>d</strong></td></tr></table>";
    expect(lines(html)).toEqual(["a b | c d"]);
    expect(flattenPastedTables(html)).toContain("<strong>d</strong>");
  });

  it("1 列だけの表は中の段落をそのまま残し、内側の表は行にする", () => {
    expect(
      lines("<table><tr><td><p>所見</p><table><tr><td>右</td><td>左</td></tr></table></td></tr></table>"),
    ).toEqual(["所見", "右 | 左"]);
  });

  it("前後の文と題名を残し、空の行は出さない", () => {
    expect(
      lines("<p>前</p><table><caption>題</caption><tr><td>1</td><td>2</td></tr><tr><td></td><td></td></tr></table><p>後</p>"),
    ).toEqual(["前", "題", "1 | 2", "後"]);
  });
});
