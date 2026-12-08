import { useState } from "react";
import { useOrderEnterer, useSaveNotifiableExclusion } from "../api/queries";
import {
  NOTIFIABLE_EXCLUSION_REASONS,
  buildNotifiableExclusionBundle,
  type InfectiousDiseaseReportRow,
  type NotifiableExclusionValues,
} from "../fhir/infectiousDiseaseReportHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

interface NotifiableExclusionModalProps {
  row: InfectiousDiseaseReportRow;
  /** 対象の見出し(患者・感染症名・病名や検査結果)。 */
  summary: string[];
  onClose: () => void;
}

/**
 * 届出対象外の判定(docs/infectious-disease-report-design.md §2.5)。保菌・既感染・偽陽性など、
 * 届け出ないと決めた理由を 1 件の Observation で残す。
 */
export function NotifiableExclusionModal({ row, summary, onClose }: NotifiableExclusionModalProps) {
  const save = useSaveNotifiableExclusion();
  const enterer = useOrderEnterer();
  const [values, setValues] = useState<NotifiableExclusionValues>({ reason: "", note: "" });
  const [validationError, setValidationError] = useState<string | null>(null);

  function handleSubmit() {
    const message = !values.reason
      ? "理由を選んでください"
      : values.reason === "other" && !values.note.trim()
        ? "コメントを入力してください"
        : null;
    setValidationError(message);
    if (message) return;
    const performer = enterer
      ? { reference: `Practitioner/${enterer.practitionerId}`, ...(enterer.display ? { display: enterer.display } : {}) }
      : undefined;
    save.mutate(buildNotifiableExclusionBundle(row, values, performer), { onSuccess: onClose });
  }

  return (
    <Modal title="届出対象外の判定" onClose={onClose}>
      <ErrorBanner error={save.error} />
      {validationError && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}

      <div className="walk-in">
        <div className="walk-in__patient">
          {summary.filter(Boolean).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </div>

        <div className="walk-in__fields">
          <label>
            理由
            <select
              value={values.reason}
              onChange={(e) => setValues({ ...values, reason: e.target.value as NotifiableExclusionValues["reason"] })}
            >
              <option value=""></option>
              {NOTIFIABLE_EXCLUSION_REASONS.map((reason) => (
                <option key={reason.code} value={reason.code}>
                  {reason.display}
                </option>
              ))}
            </select>
          </label>
          <label className="admission__note">
            コメント
            <input type="text" value={values.note} onChange={(e) => setValues({ ...values, note: e.target.value })} />
          </label>
        </div>

        <div className="walk-in__actions">
          <button type="button" onClick={handleSubmit} disabled={save.isPending}>
            登録
          </button>
          <button type="button" onClick={onClose} disabled={save.isPending}>
            キャンセル
          </button>
        </div>
      </div>
    </Modal>
  );
}
