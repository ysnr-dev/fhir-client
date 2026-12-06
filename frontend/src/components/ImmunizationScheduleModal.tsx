import { useMemo } from "react";
import { useVaccineTypes } from "../api/masterQueries";
import { usePatient, usePatientImmunizations } from "../api/queries";
import { immunizationDay, immunizationSchedule, type ImmunizationRecord } from "../fhir/immunizationHelpers";
import { today } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";
import { TruncatedNotice } from "./TruncatedNotice";

// 接種スケジュール表(月齢 × 種類。docs/immunization-design.md §5.6)。種類マスタの標準の接種時期を塗り、
// 打った接種をその月齢の帯に置く。

function doseLabel(record: ImmunizationRecord, seasonal: boolean): string {
  return seasonal || record.doseNumber === null ? "済" : `${record.doseNumber}`;
}

export function ImmunizationScheduleModal({ patientId, onClose }: { patientId: string; onClose: () => void }) {
  const patient = usePatient(patientId);
  const history = usePatientImmunizations(patientId);
  const types = useVaccineTypes();
  const birthDate = patient.data?.data?.birthDate;
  const schedule = useMemo(
    () => immunizationSchedule(history.data?.items ?? [], types, birthDate, today()),
    [history.data, types, birthDate],
  );

  return (
    <Modal title="接種スケジュール" onClose={onClose} className="modal--wide">
      <ErrorBanner error={patient.error ?? history.error} />
      <TruncatedNotice show={history.data?.truncated} />
      {patient.isPending || history.isPending ? (
        <p>読み込み中...</p>
      ) : !birthDate ? (
        <p className="patient-table__empty">生年月日が登録されていないため表示できません。</p>
      ) : schedule.rows.length === 0 ? (
        <p className="patient-table__empty">予防接種の記録がありません。</p>
      ) : (
        <>
          <div className="immunization-schedule__wrap">
            <table className="lab-worklist immunization-schedule">
              <thead>
                <tr>
                  <th>種類</th>
                  {schedule.bands.map((band) => (
                    <th key={band.label}>{band.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {schedule.rows.map((row) => {
                  const seasonal = Boolean(types.find((t) => t.code === row.typeCode)?.seasonal);
                  return (
                    <tr key={row.typeCode}>
                      <th scope="row" className={row.overdue ? "immunization-history__overdue" : undefined}>
                        {row.typeName}
                      </th>
                      {row.cells.map((cell, index) => (
                        <td
                          key={schedule.bands[index].label}
                          className={cell.inWindow ? "immunization-schedule__cell immunization-schedule__cell--window" : "immunization-schedule__cell"}
                        >
                          {cell.doses.length > 3 ? (
                            <span title={cell.doses.map(immunizationDay).join(" ・ ")}>{`${cell.doses.length} 回`}</span>
                          ) : (
                            cell.doses.map((record) => (
                              <span key={record.id} className="immunization-schedule__dose" title={immunizationDay(record)}>
                                {doseLabel(record, seasonal)}
                              </span>
                            ))
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {schedule.unplaced > 0 && (
            <p className="order-select__muted">{`接種日が年・年月だけの記録 ${schedule.unplaced} 件は表に出していません。`}</p>
          )}
        </>
      )}
    </Modal>
  );
}
