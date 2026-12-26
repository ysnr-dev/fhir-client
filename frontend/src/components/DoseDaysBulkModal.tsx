import { useRef, useState } from "react";
import { useNextConsultationAppointments } from "../api/queries";
import { appointmentDepartmentLabel, appointmentScheduleLabel } from "../fhir/appointmentHelpers";
import { WEEKDAY_LABELS, diffDays, localDay, weekdayOf } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

// 処方の投与日数の一括変更。処方フォームの中に重ねるので <form> は使わず Enter で適用する。

// 次回の診察予約があれば、投与開始日からその前日までの日数を候補に出し、選ぶと日数欄に入れる。

export function DoseDaysBulkModal({
  patientId,
  startDate,
  initialDays,
  onApply,
  onClose,
}: {
  /** セットの編集など、患者がいないときは空。次回予約の候補を出さない。 */
  patientId: string;
  startDate: string;
  initialDays: string;
  onApply: (days: string) => void;
  onClose: () => void;
}) {
  const [days, setDays] = useState(initialDays);
  const inputRef = useRef<HTMLInputElement>(null);
  const { appointments, error } = useNextConsultationAppointments(patientId, startDate);
  const valid = /^[1-9]\d*$/.test(days);

  return (
    <Modal title="日数一括変更" onClose={onClose} className="modal--dose-days-bulk">
      <label className="dose-days-bulk__field">
        投与日数
        <span className="rp-card__dose-count">
          <input
            ref={inputRef}
            type="number"
            min="1"
            className="rp-card__dose-count-input"
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.repeat || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (valid) onApply(days);
            }}
          />
          <span className="rp-card__dose-count-suffix">日分</span>
        </span>
      </label>
      <ErrorBanner error={error} />
      {appointments.length > 0 && (
        <div className="dose-days-bulk__visits" role="group" aria-label="次回予約">
          <span>次回予約</span>
          {appointments.map((appointment) => {
            const day = localDay(appointment.start);
            const count = diffDays(startDate, day);
            const weekday = weekdayOf(day);
            return (
              <button
                key={appointment.id}
                type="button"
                className="rp-card__compact-button dose-days-bulk__visit"
                onClick={() => {
                  setDays(String(count));
                  inputRef.current?.focus();
                }}
              >
                <span>
                  {day}
                  {weekday !== null && `(${WEEKDAY_LABELS[weekday]})`}
                </span>
                <span className="dose-days-bulk__visit-name">
                  {appointmentDepartmentLabel(appointment) || appointmentScheduleLabel(appointment)}
                </span>
                <span>{count}日分</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="chart-editor__actions">
        <button type="button" disabled={!valid} onClick={() => onApply(days)}>
          適用
        </button>
        <button type="button" onClick={onClose}>
          取消
        </button>
      </div>
    </Modal>
  );
}
