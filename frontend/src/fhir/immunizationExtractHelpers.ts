import type { VaccineProgram } from "../api/masterClient";
import { patientColumnLabel, patientColumnsOf, patientRowOf, type ExtractOutput, type ExtractPatientRow } from "./extractQueryHelpers";
import {
  immunizationOccurredLabel,
  originLabel,
  parseImmunization,
  programLabel,
} from "./immunizationHelpers";
import { referenceIdOfType } from "./shared";

// 予防接種の抽出(docs/immunization-design.md §5.6)。接種記録 1 件を 1 行にし、接種日・種類・製品・ロット・
// 回数・接種区分・接種者などを列にする。

export interface ImmunizationExtractFilter {
  /** 接種区分のコード。空なら絞らない。 */
  program?: VaccineProgram;
  /** 転記(他院・母子手帳などの記録)を除く。 */
  excludeTranscribed: boolean;
}

export interface ImmunizationExtractRow extends ExtractPatientRow {
  rowKey: string;
  occurredAt: string;
  fixed: string[];
  values: string[];
}

const FIXED_HEADERS = ["接種日", "状態", "種類", "回数", "接種区分"];
const VALUE_HEADERS = ["製品", "ロット番号", "有効期限", "部位", "経路", "接種量(mL)", "接種者", "予診医", "転記", "次回接種予定日", "理由", "コメント"];

export function immunizationExtractRows(
  immunizations: fhir4.Immunization[],
  patients: Map<string, fhir4.Patient>,
  filter: ImmunizationExtractFilter,
): ImmunizationExtractRow[] {
  const rows: ImmunizationExtractRow[] = [];
  for (const immunization of immunizations) {
    const record = parseImmunization(immunization);
    if (!record) continue;
    if (filter.program && record.program !== filter.program) continue;
    if (filter.excludeTranscribed && record.transcribed) continue;
    const patientId = referenceIdOfType(immunization.patient?.reference, "Patient");
    rows.push({
      ...patientRowOf(patientId, patients.get(patientId)),
      rowKey: record.id,
      occurredAt: record.occurredAt,
      fixed: [
        immunizationOccurredLabel(record),
        record.status === "not-done" ? "未接種" : "接種",
        record.typeName,
        record.doseNumber === null ? "" : String(record.doseNumber),
        programLabel(record.program),
      ],
      values: [
        record.productName,
        record.lotNumber,
        record.expirationDate,
        record.siteName,
        record.routeName,
        record.doseMl,
        record.performer?.display ?? "",
        record.screener?.display ?? "",
        record.transcribed ? originLabel(record.origin) || "転記" : "",
        record.nextDue,
        record.reason,
        record.note,
      ],
    });
  }
  rows.sort(
    (a, b) =>
      b.occurredAt.localeCompare(a.occurredAt) ||
      a.patientNumber.localeCompare(b.patientNumber, undefined, { numeric: true }),
  );
  return rows;
}

export function immunizationExtractHeader(output: ExtractOutput | undefined): string[] {
  return ["患者番号", "氏名", ...patientColumnsOf(output).map(patientColumnLabel), ...FIXED_HEADERS, ...VALUE_HEADERS];
}
