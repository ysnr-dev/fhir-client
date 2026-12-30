import type { RegimenDoseTable, RegimenDrug } from "../api/masterClient";
import { inputText, newDraftKey, numOrNull } from "../lib/form";
import { ingredientKey } from "./medicationSafetyHelpers";
import { isAsNeededUsage, timesPerDay } from "./medicationScheduleHelpers";

// 内服の用量表(docs/chemo-regimen-design.md §8.35)。体表面積の区分ごとの 1 回量を、減量の段階ごとに持つ。
// 添付文書の表をそのまま写せるように、量は 1 回量で、区分は段階ごとに持つ(カペシタビンは減量段階で区切りが違う)。

/** 先頭の段階の名前。率はこの段階の量を 100% として出す。 */
export const STANDARD_DOSE_LEVEL = "標準";

/** 用量表の 1 回量に掛ける、用法の 1 日の回数。頓用や回数の決まらない用法は null。 */
export function dailyTimesOf(usageCode: string | null | undefined): number | null {
  const code = usageCode ?? undefined;
  return isAsNeededUsage(code) ? null : timesPerDay(code);
}

/** その段階・体表面積の 1 回量。体表面積で分けない(1 行だけの)段階は、体表面積が無くても出せる。 */
export function singleDoseAt(table: RegimenDoseTable | null, level: string, bsa: number | null): number | null {
  const rows = table?.levels.find((l) => l.name === level)?.rows ?? [];
  if (bsa === null && rows.length !== 1) return null;
  return rows.find((row) => row.under === null || (bsa !== null && bsa < row.under))?.dose ?? null;
}

type GroupedDrug = Pick<RegimenDrug, "dose_basis" | "medicine_code" | "yj_code" | "yakka_code">;

/**
 * 1 つの用量表として一緒に動かす薬剤か。規格違い(S-1 の 20 mg と 25 mg)を組み合わせて 1 回量を作る薬は、
 * 同じステップに規格ごとの行を置き、段階と休薬を揃える。
 */
export function sharesDoseTable(a: GroupedDrug, b: GroupedDrug): boolean {
  const key = (drug: GroupedDrug) => ingredientKey(drug) ?? drug.medicine_code;
  return a.dose_basis === "table" && b.dose_basis === "table" && key(a) === key(b);
}

/** 「1.36 m² 未満」「1.36〜1.66 m²」「1.96 m² 以上」。体表面積で分けないときは空。 */
export function bsaRangeLabel(lower: number | null, upper: number | null): string {
  if (lower !== null && upper !== null) return `${lower}〜${upper} m²`;
  if (upper !== null) return `${upper} m² 未満`;
  return lower !== null ? `${lower} m² 以上` : "";
}

/** 段階ごとに 1 行の文。「標準: 1.36 m² 未満 1200 mg、1.36〜1.66 m² 1500 mg」 */
export function doseTableLines(table: RegimenDoseTable | null, unit: string): string[] {
  return (table?.levels ?? []).map(({ name, rows }) => {
    const cells = rows.map((row, i) =>
      [bsaRangeLabel(rows[i - 1]?.under ?? null, row.under), `${row.dose ?? "—"} ${unit}`].filter(Boolean).join(" "),
    );
    return `${name}: ${cells.join("、")}`;
  });
}

// ---- 編集画面の入力値 ----

export interface DoseTableRowDraft {
  key: number;
  /** 体表面積の上限(この値は含まない)。最後の区分では使わない。 */
  under: string;
  /** 1 回量。 */
  dose: string;
}

export interface DoseTableLevelDraft {
  key: number;
  name: string;
  rows: DoseTableRowDraft[];
}

function rowDraft(under = "", dose = ""): DoseTableRowDraft {
  return { key: newDraftKey(), under, dose };
}

export function emptyDoseTableDraft(): DoseTableLevelDraft[] {
  return [{ key: newDraftKey(), name: STANDARD_DOSE_LEVEL, rows: [rowDraft()] }];
}

export function draftFromDoseTable(table: RegimenDoseTable | null): DoseTableLevelDraft[] {
  return (table?.levels ?? []).map((level) => ({
    key: newDraftKey(),
    name: level.name,
    rows: level.rows.map((row) => rowDraft(inputText(row.under), inputText(row.dose))),
  }));
}

export function doseTableFromDraft(levels: DoseTableLevelDraft[]): RegimenDoseTable {
  return {
    levels: levels.map((level) => ({
      name: level.name.trim(),
      rows: level.rows.map((row, i) => ({
        under: i === level.rows.length - 1 ? null : numOrNull(row.under),
        dose: numOrNull(row.dose),
      })),
    })),
  };
}

/** 減量段階を足す。区分は前の段階から写し、量は空にする。 */
export function addDoseLevel(levels: DoseTableLevelDraft[]): DoseTableLevelDraft[] {
  const names = new Set(levels.map((level) => level.name.trim()));
  let number = levels.length;
  while (names.has(`減量段階${number}`)) number += 1;
  const rows = (levels.at(-1)?.rows ?? []).map((row) => rowDraft(row.under));
  return [...levels, { key: newDraftKey(), name: `減量段階${number}`, rows: rows.length > 0 ? rows : [rowDraft()] }];
}

/** 区分を末尾に足す。 */
export function addDoseRow(level: DoseTableLevelDraft): DoseTableLevelDraft {
  return { ...level, rows: [...level.rows, rowDraft()] };
}
