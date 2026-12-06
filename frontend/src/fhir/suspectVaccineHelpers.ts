import type { SuspectVaccine } from "./adverseEventHelpers";
import { immunizationDay, type ImmunizationRecord } from "./immunizationHelpers";

// 有害事象の原因のワクチンの候補(docs/immunization-design.md §6)。患者の接種記録のうち、発現日までに打ったもの。

/** 接種記録から原因のワクチン(記録した時点の写し)を作る。 */
export function suspectVaccineOfRecord(record: ImmunizationRecord): SuspectVaccine {
  return {
    immunizationId: record.id,
    type: record.typeName,
    name: record.productName,
    manufacturer: record.manufacturer,
    lot: record.lotNumber,
    doseNumber: record.doseNumber === null ? "" : String(record.doseNumber),
    occurredAt: record.occurredAt,
    site: record.siteName,
  };
}

/** 発現日までに打った接種(接種済みだけ。年・年月だけの転記は年・月の初めとして比べる)。新しい順。 */
export function suspectVaccineCandidates(records: ImmunizationRecord[], onset: string): ImmunizationRecord[] {
  return records
    .filter((record) => record.status === "completed" && immunizationDay(record) <= onset)
    .sort((a, b) => immunizationDay(b).localeCompare(immunizationDay(a)));
}

/** 原因のワクチンの補足(「ロット MR2601A ・ 2 回目 ・ 左上腕」)。 */
export function suspectVaccineMeta(vaccine: SuspectVaccine): string {
  return [
    vaccine.name,
    vaccine.lot && `ロット ${vaccine.lot}`,
    vaccine.doseNumber && `${vaccine.doseNumber} 回目`,
    vaccine.site,
  ]
    .filter(Boolean)
    .join(" ・ ");
}
