// 長い本文を折りたたむ高さを、行の途中で切れない位置に決める。

export interface LineBox {
  top: number;
  bottom: number;
}

export interface Fold {
  /** 折りたたんだときの高さ(px)。 */
  height: number;
  /** 隠れる行数。 */
  hiddenLines: number;
}

// 文字の箱どうしは行間が狭いと僅かに重なる。これを超えて重なるものを同じ行とみなす。
const SAME_LINE_OVERLAP_PX = 3;

/** 文字・画像の箱を、縦に重なるもの(横に並んだもの)ごとに 1 行へまとめる。 */
export function mergeLines(boxes: LineBox[]): LineBox[] {
  const lines: LineBox[] = [];
  for (const box of [...boxes].sort((a, b) => a.top - b.top || a.bottom - b.bottom)) {
    const last = lines[lines.length - 1];
    if (last && box.top < last.bottom - SAME_LINE_OVERLAP_PX) {
      last.bottom = Math.max(last.bottom, box.bottom);
    } else {
      lines.push({ ...box });
    }
  }
  return lines;
}

/**
 * limit に収まる最後の行の下端で折りたたむ。1 行も収まらないとき(大きな画像が先頭にあるなど)は
 * limit で切る。隠れる行が無ければ null。
 */
export function foldAtLine(boxes: LineBox[], limit: number): Fold | null {
  const lines = mergeLines(boxes);
  const firstHidden = lines.findIndex((line) => line.bottom > limit);
  if (firstHidden < 0) return null;
  return {
    height: firstHidden === 0 ? limit : Math.ceil(lines[firstHidden - 1].bottom),
    hiddenLines: lines.length - firstHidden,
  };
}
