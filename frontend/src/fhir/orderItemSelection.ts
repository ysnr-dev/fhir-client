// オーダー画面で選んだ項目の並び(セット・パネルとその構成項目を parentCode でつないだ平坦な一覧)から
// 項目を外す処理。検体検査・画像検査・生理検査・内視鏡・処置のフォームで共用する。

/** 選んだ項目 1 行のうち、親子をたどるのに要る値。 */
export interface SelectionLine {
  code: string;
  /** 親(セット・パネル)の項目コード。単独で選んだ項目は空。 */
  parentCode: string;
}

/** 指定した項目と、その下にぶら下がる構成項目すべてのコード。 */
export function subtreeCodes(lines: SelectionLine[], codes: string[]): Set<string> {
  const reached = new Set(codes);
  let size = 0;
  while (reached.size !== size) {
    size = reached.size;
    for (const line of lines) if (reached.has(line.parentCode)) reached.add(line.code);
  }
  return reached;
}

/**
 * 項目を外した一覧を返す。セットを外すと構成項目も一緒に外れるが、残っているセットの構成に
 * 入っている項目は外さず、そちらにぶら下げ直す(同じ項目は一覧に 1 行しか無いため)。
 *
 * memberCodesOf はセットの構成項目のコード。セットでない項目には空を返す。
 */
export function releaseItems<L extends SelectionLine>(
  lines: L[],
  codes: string[],
  memberCodesOf: (code: string) => string[],
): L[] {
  const targets = new Set(codes);
  const subtree = subtreeCodes(lines, codes);
  const parentByCode = new Map<string, string>();
  for (const line of lines) if (!subtree.has(line.code)) parentByCode.set(line.code, line.parentCode);

  // 残した項目がセットなら、その構成項目も残る。増えなくなるまで繰り返す。
  let size = -1;
  while (parentByCode.size !== size) {
    size = parentByCode.size;
    for (const line of lines) {
      if (parentByCode.has(line.code) || targets.has(line.code)) continue;
      const parent = parentByCode.has(line.parentCode)
        ? line.parentCode
        : Array.from(parentByCode.keys()).find((code) => memberCodesOf(code).includes(line.code));
      if (parent !== undefined) parentByCode.set(line.code, parent);
    }
  }

  return lines.flatMap((line) => {
    const parentCode = parentByCode.get(line.code);
    if (parentCode === undefined) return [];
    return [parentCode === line.parentCode ? line : { ...line, parentCode }];
  });
}
