// 診療記録の本文に貼り付けた表(Excel・Word・Web)を、行ごとの段落にする。
//
// 本文は表を持たないので、そのまま渡すとセルの文字が 1 つにつながり、数値の境目が分からなくなる。
// 1 行を 1 段落、セルの境目を「 | 」にする。結合したセルは左上にだけ文字を置き、残りは空の欄として
// 数えるので、欄の数は行ごとにそろう。

const SEPARATOR = " | ";
const BLOCK_SELECTOR = "p,div,br,ul,ol,li,h1,h2,h3,h4,h5,h6,pre,blockquote,section,article";

export function flattenPastedTables(html: string): string {
  if (!/<table/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  // 入れ子の表は内側から開く。
  for (const table of Array.from(doc.body.querySelectorAll("table")).reverse()) {
    table.replaceWith(...tableBlocks(table));
  }
  return doc.body.innerHTML;
}

/** 表の升目。結合で隠れる欄は null。 */
function cellGrid(table: HTMLTableElement): (HTMLTableCellElement | null)[][] {
  const rows = Array.from(table.rows);
  const grid: (HTMLTableCellElement | null)[][] = rows.map(() => []);
  rows.forEach((row, top) => {
    let left = 0;
    for (const cell of Array.from(row.cells)) {
      while (grid[top][left] !== undefined) left += 1;
      const bottom = cell.rowSpan === 0 ? rows.length : Math.min(rows.length, top + cell.rowSpan);
      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < left + cell.colSpan; x += 1) grid[y][x] = y === top && x === left ? cell : null;
      }
      left += cell.colSpan;
    }
  });
  return grid;
}

function tableBlocks(table: HTMLTableElement): Element[] {
  const doc = table.ownerDocument;
  const blocks: Element[] = [];
  const caption = table.caption;
  if (caption?.textContent?.trim()) blocks.push(inlineParagraph(doc, [caption]));

  const grid = cellGrid(table);
  // 1 列だけの表は枠として使われているもの。中の段落をそのまま残す。
  if (grid.every((row) => row.length <= 1)) {
    for (const [cell] of grid) {
      if (!cell) continue;
      const div = doc.createElement("div");
      div.append(...Array.from(cell.childNodes));
      blocks.push(div);
    }
    return blocks;
  }

  for (const row of grid) {
    const cells = Array.from(row, (cell) => cell ?? null);
    if (!cells.some((cell) => cell?.textContent?.trim() || cell?.querySelector("img"))) continue;
    // 行末まで結合した見出しの行に、空の欄を並べない。
    while (cells.length > 1 && cells[cells.length - 1] === null) cells.pop();
    blocks.push(inlineParagraph(doc, cells));
  }
  return blocks;
}

/** セルの中身を 1 段落に並べる。セルの中の改行・段落は空白にする。 */
function inlineParagraph(doc: Document, cells: (Element | null)[]): Element {
  const paragraph = doc.createElement("p");
  cells.forEach((cell, index) => {
    if (index > 0) paragraph.append(SEPARATOR);
    if (!cell) return;
    for (const block of Array.from(cell.querySelectorAll(BLOCK_SELECTOR)).reverse()) {
      block.replaceWith(" ", ...Array.from(block.childNodes), " ");
    }
    paragraph.append(...Array.from(cell.childNodes));
  });
  return paragraph;
}
