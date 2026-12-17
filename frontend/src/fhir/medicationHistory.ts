import { diffDays, localDay } from "../lib/dates";
import { ingredientKey } from "./medicationSafetyHelpers";
import { GENERAL_ORDER_CODE_SYSTEM, MEDICINE_CODE_SYSTEM, YJ_CODE_SYSTEM } from "./prescriptionHelpers";
import { codingBySystem } from "./shared";

// %medicationHistory(テンプレート・文書・警告の規則の変数)。院内で出した処方・注射の薬剤を、
// 成分(YJ コードの上 7 桁)ごとに最後に出した日で 1 件ずつ持つ。中止した後もリスクが残る薬
// (骨吸収抑制薬など)を、投与中かどうかによらず判定するのに使う。

export const MEDICATION_HISTORY_POPULATE_VARIABLES = ["medicationHistory"] as const;

/** 遡る日数(5 年)。 */
export const MEDICATION_HISTORY_DAYS = 1826;

/** MedicationRequest 1 件から読んだ薬剤。成分は薬価基準コードを補ってから決める。 */
export interface MedicationHistoryLine {
  /** レセ電コード、一般名処方なら一般名処方コード。 */
  medicineCode: string;
  generic: boolean;
  yjCode?: string;
  name: string;
  /** 処方・注射を出した日(authoredOn の日付)。 */
  date: string;
}

export interface MedicationHistoryEntry {
  /** 成分コード(YJ コードの上 7 桁)。 */
  ingredient: string;
  name: string;
  /** 最後に出した日。 */
  lastDate: string;
}

/** 式から読む形。daysAgo は最後に出した日から今日までの日数。 */
export interface MedicationHistoryValue extends MedicationHistoryEntry {
  daysAgo: number;
}

export function medicationHistoryLines(requests: fhir4.MedicationRequest[]): MedicationHistoryLine[] {
  return requests.flatMap((request) => {
    const date = localDay(request.authoredOn);
    const coding = request.medicationCodeableConcept?.coding;
    const genericCoding = codingBySystem(coding, GENERAL_ORDER_CODE_SYSTEM);
    const medicineCoding = genericCoding ?? codingBySystem(coding, MEDICINE_CODE_SYSTEM);
    if (!date || !medicineCoding?.code) return [];
    return [
      {
        medicineCode: medicineCoding.code,
        generic: Boolean(genericCoding),
        yjCode: codingBySystem(coding, YJ_CODE_SYSTEM)?.code,
        name: medicineCoding.display ?? request.medicationCodeableConcept?.text ?? "",
        date,
      },
    ];
  });
}

/** YJ コードも一般名処方コードも無い薬(統一名収載品など)。薬価基準コードを引いて成分を補う。 */
export function medicationHistoryCodesWithoutIngredient(lines: MedicationHistoryLine[]): string[] {
  const codes = lines
    .filter((line) => !ingredientKey({ yj_code: line.yjCode, medicine_code: line.medicineCode, generic: line.generic }))
    .map((line) => line.medicineCode);
  return [...new Set(codes)];
}

/** 成分ごとに最後に出した日の 1 件。新しい順。成分の分からない薬は落とす。 */
export function medicationHistoryEntries(
  lines: MedicationHistoryLine[],
  yakkaCodes: Map<string, string>,
): MedicationHistoryEntry[] {
  const latest = new Map<string, MedicationHistoryEntry>();
  for (const line of lines) {
    const ingredient = ingredientKey({
      yj_code: line.yjCode,
      medicine_code: line.medicineCode,
      generic: line.generic,
      yakka_code: yakkaCodes.get(line.medicineCode),
    });
    if (!ingredient) continue;
    const current = latest.get(ingredient);
    if (!current || line.date > current.lastDate) {
      latest.set(ingredient, { ingredient, name: line.name, lastDate: line.date });
    }
  }
  return [...latest.values()].sort((a, b) => b.lastDate.localeCompare(a.lastDate));
}

export function medicationHistoryValues(entries: MedicationHistoryEntry[], today: string): MedicationHistoryValue[] {
  return entries.map((entry) => ({ ...entry, daysAgo: diffDays(entry.lastDate, today) }));
}
