import { useMemo } from "react";
import { useVaccineTypes } from "../api/masterQueries";
import { usePatientImmunizations } from "../api/queries";
import { immunizationRecordPrintUrl } from "../api/reportsClient";
import {
  immunizationDay,
  immunizationHistoryRows,
  type ImmunizationRecord,
} from "../fhir/immunizationHelpers";
import { today } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { ImmunizationSchedule } from "./ImmunizationSchedule";
import { TruncatedNotice } from "./TruncatedNotice";

// カルテの「予防接種歴」タブ(docs/immunization-design.md §4.3)。種類ごとに接種日を回数の順で並べる。
// 年ごとに打つ種類は新しい順。下に接種スケジュール表(月齢 × 種類)を出す(記録が無くても、時期を過ぎた種類を示すため出す)。登録は右ペインから行い、ここでは読むことと編集を開くことだけをする。

function doseTitle(record: ImmunizationRecord): string {
  return [
    record.productName,
    record.lotNumber && `ロット ${record.lotNumber}`,
    record.performer?.display && `接種 ${record.performer.display}`,
    record.transcribed && "転記",
  ]
    .filter(Boolean)
    .join(" ・ ");
}

export function ImmunizationSection({
  patientId,
  onEdit,
}: {
  patientId: string;
  onEdit?: (immunizationId: string) => void;
}) {
  const { data, isLoading, error } = usePatientImmunizations(patientId);
  const types = useVaccineTypes();
  const rows = useMemo(() => immunizationHistoryRows(data?.items ?? [], types), [data, types]);
  const notDone = (data?.items ?? []).filter((r) => r.status === "not-done");
  const todayValue = today();

  // 接種 1 回のチップ。回数のある種類は回数の印を頭に付ける。押すと編集が開く。
  const doseButton = (record: ImmunizationRecord, doseNumber?: number) => (
    <button
      key={record.id}
      type="button"
      className="immunization-history__dose"
      title={doseTitle(record) || undefined}
      onClick={() => onEdit?.(record.id)}
      disabled={!onEdit}
    >
      {doseNumber !== undefined && (
        <span className="immunization-history__dose-number" aria-label={`${doseNumber} 回目`}>
          {doseNumber}
        </span>
      )}
      {immunizationDay(record)}
    </button>
  );

  return (
    <section className="karte-profile__section">
      <div className="karte-tabpanel__header">
        <h3>予防接種歴</h3>
        <a className="button" href={immunizationRecordPrintUrl(patientId)} target="_blank" rel="noopener">
          印刷
        </a>
      </div>

      <ErrorBanner error={error} />
      <TruncatedNotice show={data?.truncated} />

      {isLoading ? (
        <p>読み込み中...</p>
      ) : rows.length === 0 && notDone.length === 0 ? (
        <p className="patient-table__empty">予防接種の記録がありません。</p>
      ) : (
        <>
          {rows.length > 0 && (
            <table className="lab-worklist immunization-history">
              <thead>
                <tr>
                  <th className="immunization-history__type">種類</th>
                  <th>接種日</th>
                  <th className="immunization-history__next">次回接種予定</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.typeCode}>
                    <th scope="row" className="immunization-history__type">
                      {row.typeName}
                    </th>
                    <td>
                      <span className="immunization-history__doses">
                        {row.doses.map((record, index) =>
                          doseButton(record, row.seasonal ? undefined : (record.doseNumber ?? index + 1)),
                        )}
                      </span>
                    </td>
                    <td className={row.nextDue && row.nextDue < todayValue ? "immunization-history__overdue" : undefined}>
                      {row.nextDue}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {notDone.length > 0 && (
            <>
              <h4 className="immunization-history__subtitle">未接種</h4>
              <table className="lab-worklist immunization-history">
                <thead>
                  <tr>
                    <th className="immunization-history__type">種類</th>
                    <th className="immunization-history__day">日付</th>
                    <th>理由</th>
                  </tr>
                </thead>
                <tbody>
                  {notDone.map((record) => (
                    <tr key={record.id}>
                      <th scope="row" className="immunization-history__type">
                        {record.typeName}
                      </th>
                      <td className="immunization-history__day">{doseButton(record)}</td>
                      <td className="immunization-history__reason">{record.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
      {data && <ImmunizationSchedule patientId={patientId} records={data.items} />}
    </section>
  );
}
