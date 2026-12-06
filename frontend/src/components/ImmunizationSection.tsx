import { useMemo, useState } from "react";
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
import { ImmunizationScheduleModal } from "./ImmunizationScheduleModal";
import { TruncatedNotice } from "./TruncatedNotice";

// プロファイルの「予防接種歴」区画(docs/immunization-design.md §4.3)。種類ごとに接種日を回数の順で並べる。
// 年ごとに打つ種類は新しい順。登録は右ペインから行い、ここでは読むことと編集を開くことだけをする。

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
  const [scheduleOpen, setScheduleOpen] = useState(false);

  const doseButton = (record: ImmunizationRecord, label: string) => (
    <button
      key={record.id}
      type="button"
      className="immunization-history__dose"
      title={doseTitle(record) || undefined}
      onClick={() => onEdit?.(record.id)}
      disabled={!onEdit}
    >
      {label}
    </button>
  );

  return (
    <section className="karte-profile__section">
      <div className="karte-tabpanel__header">
        <h3>予防接種歴</h3>
        <span className="immunization-history__actions">
          <button type="button" onClick={() => setScheduleOpen(true)}>
            スケジュール
          </button>
          <a className="button" href={immunizationRecordPrintUrl(patientId)} target="_blank" rel="noopener">
            印刷
          </a>
        </span>
      </div>
      {scheduleOpen && <ImmunizationScheduleModal patientId={patientId} onClose={() => setScheduleOpen(false)} />}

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
                  <th>種類</th>
                  <th>接種日</th>
                  <th>次回接種予定</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.typeCode}>
                    <td>{row.typeName}</td>
                    <td>
                      <span className="immunization-history__doses">
                        {row.doses.map((record, index) =>
                          doseButton(
                            record,
                            row.seasonal
                              ? immunizationDay(record)
                              : `${record.doseNumber ?? index + 1} 回目 ${immunizationDay(record)}`,
                          ),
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
            <table className="lab-worklist immunization-history">
              <thead>
                <tr>
                  <th>未接種</th>
                  <th>種類</th>
                  <th>理由</th>
                </tr>
              </thead>
              <tbody>
                {notDone.map((record) => (
                  <tr key={record.id}>
                    <td>{doseButton(record, immunizationDay(record))}</td>
                    <td>{record.typeName}</td>
                    <td>{record.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
