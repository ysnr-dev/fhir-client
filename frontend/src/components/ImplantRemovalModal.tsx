import { useState } from "react";
import { useUpdateImplantProcedure } from "../api/queries";
import {
  IMPLANT_REMOVAL_OPTIONS,
  implantLabel,
  removeImplant,
  validateImplantRemoval,
  type ImplantRecord,
  type ImplantRemovalReason,
} from "../fhir/implantHelpers";
import { dateTimeLabel, nowDateTimeInput } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

/**
 * 体内にある機器の取り出し(docs/implant-device-design.md §2)。取り出し日時・区分・コメントを入れ、
 * 読んだ Procedure を completed に書き換えて PUT する。
 */
export function ImplantRemovalModal({ record, onClose }: { record: ImplantRecord; onClose: () => void }) {
  const update = useUpdateImplantProcedure();
  const [removedAt, setRemovedAt] = useState(() => nowDateTimeInput());
  const [reason, setReason] = useState<ImplantRemovalReason | "">("replacement");
  const [note, setNote] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  function handleSubmit() {
    const values = { removedAt, reason, note };
    const message = validateImplantRemoval(values, record);
    setValidationError(message);
    if (message) return;
    update.mutate(removeImplant(record.procedure, values), { onSuccess: onClose });
  }

  return (
    <Modal title="取り出し" onClose={onClose}>
      <ErrorBanner error={update.error} />
      {validationError && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}

      <div className="walk-in">
        <div className="walk-in__patient">
          <span>{implantLabel(record)}</span>
          {record.deviceLabel && <span>{record.deviceLabel}</span>}
          <span>{`植込み ${dateTimeLabel(record.implantedAt)}`}</span>
        </div>

        <div className="walk-in__fields">
          <label>
            取り出し日時
            <input type="datetime-local" value={removedAt} onChange={(e) => setRemovedAt(e.target.value)} />
          </label>
          <label>
            区分
            <select value={reason} onChange={(e) => setReason(e.target.value as ImplantRemovalReason | "")}>
              {IMPLANT_REMOVAL_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
            </select>
          </label>
          <label>
            コメント
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>

        <div className="walk-in__actions">
          <button type="button" onClick={handleSubmit} disabled={update.isPending}>
            取り出し
          </button>
          <button type="button" onClick={onClose} disabled={update.isPending}>
            キャンセル
          </button>
        </div>
      </div>
    </Modal>
  );
}
