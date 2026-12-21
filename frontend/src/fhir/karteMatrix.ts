import { addDays, isDateOnly, localDay } from "../lib/dates";
import {
  isOrderItem,
  KARTE_UNSCHEDULED_DAY,
  karteItemKey,
  type KarteDayGroup,
  type KarteItemKind,
  type KarteOrderItem,
  type KarteTimelineItem,
} from "./karteTimeline";
import { ORDER_KIND_CORE } from "./orderKinds";

// マトリックスビュー(種別 × 診療日の表)を組み立てる純粋ロジック。
// セルに置くのはタイムラインのカードそのもので、置く日もカードの載る診療日と同じ。
// 期間継続型のオーダー(食事・リハビリなど)は開始日のセルに置き、終了日まで帯を引く。

export const MATRIX_DAY_CHOICES = [14, 28, 56, 84] as const;
export const DEFAULT_MATRIX_DAYS = 28;

/** 既定の左端。基準日の 1 週間先までを見せ、残りを過去に充てる。 */
export function defaultMatrixStart(baseDate: string, days: number): string {
  return addDays(baseDate, -(days - 7));
}

export function matrixColumns(startDate: string, days: number): string[] {
  return Array.from({ length: days }, (_, index) => addDays(startDate, index));
}

/** 期間継続型のオーダー 1 件の帯。 */
export interface KarteMatrixBand {
  item: KarteOrderItem;
  /** 開始日(カードの載る日)。 */
  start: string;
  /** 終了日。決まっていなければ null(継続中)。 */
  end: string | null;
}

export interface KarteMatrix {
  /** 種別 → 診療日(日付未定は KARTE_UNSCHEDULED_DAY)→ カード。 */
  cells: Map<KarteItemKind, Map<string, KarteTimelineItem[]>>;
  bands: Map<KarteItemKind, KarteMatrixBand[]>;
  /** 日付未定のオーダーがある(「未定」の列を出す)。 */
  hasUnscheduled: boolean;
}

/** 中止されたカードか。進捗(Task)の中止と、オーダーそのものの取消の両方を見る。 */
export function isCancelledItem(item: KarteTimelineItem): boolean {
  if ("status" in item && item.status === "cancelled") return true;
  return "serviceRequest" in item && item.serviceRequest.status === "revoked";
}

function bandOf(item: KarteTimelineItem): KarteMatrixBand | null {
  if (!isOrderItem(item) || !isDateOnly(item.day)) return null;
  const orderEnd = ORDER_KIND_CORE[item.kind].orderEnd;
  if (!orderEnd) return null;
  const end = localDay(orderEnd(item.serviceRequest)) || null;
  // 終了を書かずに中止したオーダーは続いていないので、帯にしない。
  if (!end && isCancelledItem(item)) return null;
  if (end && end <= item.day) return null;
  return { item, start: item.day, end };
}

export function buildKarteMatrix(groups: readonly KarteDayGroup[], from: string, to: string): KarteMatrix {
  const cells: KarteMatrix["cells"] = new Map();
  const bands: KarteMatrix["bands"] = new Map();
  let hasUnscheduled = false;

  for (const group of groups) {
    const unscheduled = group.day === KARTE_UNSCHEDULED_DAY;
    const inRange = isDateOnly(group.day) && group.day >= from && group.day <= to;
    for (const item of group.items) {
      if (unscheduled || inRange) {
        let row = cells.get(item.kind);
        if (!row) cells.set(item.kind, (row = new Map()));
        const cell = row.get(group.day);
        if (cell) cell.push(item);
        else row.set(group.day, [item]);
        if (unscheduled) hasUnscheduled = true;
      }
      const band = bandOf(item);
      if (band && band.start <= to && (band.end === null || band.end >= from)) {
        const list = bands.get(item.kind);
        if (list) list.push(band);
        else bands.set(item.kind, [band]);
      }
    }
  }
  return { cells, bands, hasUnscheduled };
}

/** その日に掛かっている帯(開始日・終了日を含む)。 */
export function bandsOn(bands: readonly KarteMatrixBand[] | undefined, day: string): KarteMatrixBand[] {
  return (bands ?? []).filter((band) => band.start <= day && (band.end === null || day <= band.end));
}

/** セルのポップオーバーに出すカード。その日のカードに、その日に掛かっている帯のオーダーを足す。 */
export function matrixCellItems(
  cellItems: readonly KarteTimelineItem[] | undefined,
  dayBands: readonly KarteMatrixBand[],
): KarteTimelineItem[] {
  const items = [...(cellItems ?? [])];
  const keys = new Set(items.map(karteItemKey));
  for (const band of dayBands) {
    if (!keys.has(karteItemKey(band.item))) items.push(band.item);
  }
  return items;
}

// ---- 月次スケール ----

export interface MatrixMonth {
  /** "YYYY-MM"。 */
  month: string;
  year: number;
  monthNumber: number;
  /** その月の診療日の数。 */
  days: number;
  /** 濃淡の段階(0 = 記録なし 〜 4)。 */
  level: 0 | 1 | 2 | 3 | 4;
}

/** スケールに並べる月数の上限(日付の誤入力で何十年も伸びないようにする)。 */
const MAX_SCALE_MONTHS = 240;

function levelOf(days: number): MatrixMonth["level"] {
  if (days === 0) return 0;
  if (days <= 2) return 1;
  if (days <= 6) return 2;
  if (days <= 14) return 3;
  return 4;
}

/**
 * 診療日の一覧から、最初の月〜最後の月を 1 か月ずつ並べる。`include` の日(今日・表示中の期間の両端)の月は
 * 診療日が無くても範囲に入れる。
 */
export function matrixMonthScale(days: readonly string[], include: readonly string[]): MatrixMonth[] {
  const counts = new Map<string, number>();
  for (const day of days) {
    if (!isDateOnly(day)) continue;
    const month = day.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  const bounds = [...counts.keys(), ...include.filter(isDateOnly).map((day) => day.slice(0, 7))].sort();
  if (bounds.length === 0) return [];
  const last = bounds[bounds.length - 1];
  const [lastYear, lastMonth] = last.split("-").map(Number);
  const [firstYear, firstMonth] = bounds[0].split("-").map(Number);
  const span = Math.min((lastYear - firstYear) * 12 + (lastMonth - firstMonth) + 1, MAX_SCALE_MONTHS);

  const months: MatrixMonth[] = [];
  for (let index = span - 1; index >= 0; index -= 1) {
    const date = new Date(lastYear, lastMonth - 1 - index, 1);
    const year = date.getFullYear();
    const monthNumber = date.getMonth() + 1;
    const month = `${year}-${String(monthNumber).padStart(2, "0")}`;
    const count = counts.get(month) ?? 0;
    months.push({ month, year, monthNumber, days: count, level: levelOf(count) });
  }
  return months;
}
