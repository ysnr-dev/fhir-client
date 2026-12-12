import { useState } from "react";
import { useCoverages } from "../api/queries";
import { useDiagnosisSyncPreview, useSendDiagnosisSync } from "../api/receiptQueries";
import type { DiagnosisSyncRow } from "../api/receiptClient";
import { coverageSetsOf } from "../fhir/coverageHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

const STATE_LABELS: Record<DiagnosisSyncRow["state"], string> = {
  new: "追加",
  changed: "更新",
  same: "送信済",
  ended: "対象外",
  unsendable: "コードなし",
};

const OUTCOME_LABELS: Record<string, string> = {
  resolved: "治癒",
  inactive: "中止",
  dead: "死亡",
};

function outcomeLabel(outcome: string | null): string {
  return outcome ? (OUTCOME_LABELS[outcome] ?? outcome) : "-";
}

function MainBadge({ main }: { main: boolean }) {
  return main ? <span className="condition-badge condition-badge--main">主病</span> : null;
}

/**
 * 病名だけを医事会計へ送る(病名タブ)。カルテの保険病名と医事会計の病名をそのつど突き合わせ、
 * 追加・更新する病名と、医事会計にだけある病名(消すものを選ぶ)を並べる。
 */
export function DiagnosisSendModal({ patientId, onClose }: { patientId: string; onClose: () => void }) {
  const { coverages } = useCoverages(patientId);
  const preview = useDiagnosisSyncPreview(patientId);
  const send = useSendDiagnosisSync();
  const [coverageSet, setCoverageSet] = useState("");
  const [deleteKeys, setDeleteKeys] = useState<string[]>([]);

  const sets = coverageSetsOf(coverages);
  const selected = coverageSet || sets[0]?.key || "";
  const rows = preview.data?.diagnoses ?? [];
  const recordOnly = preview.data?.record_only ?? [];
  const sendCount = rows.filter((r) => r.state === "new" || r.state === "changed").length;
  const chosenDeletes = deleteKeys.filter((key) => recordOnly.some((r) => r.key === key));
  const result = send.data;

  function toggleDelete(key: string, checked: boolean) {
    setDeleteKeys((keys) => (checked ? [...keys, key] : keys.filter((k) => k !== key)));
  }

  function handleSend() {
    send.mutate(
      { patient_id: patientId, coverage_set_key: selected || undefined, delete_keys: chosenDeletes },
      { onSuccess: () => setDeleteKeys([]) },
    );
  }

  return (
    <Modal title="医事送信(病名)" onClose={onClose}>
      <div className="receipt-send">
        <ErrorBanner error={preview.error ?? send.error} />

        <label className="receipt-send__field">
          保険
          <select value={selected} onChange={(e) => setCoverageSet(e.target.value)}>
            {sets.length === 0 && <option value="">（登録なし）</option>}
            {sets.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        {preview.isLoading ? (
          <p>読み込み中...</p>
        ) : (
          <>
            {preview.data?.overflow && (
              <p className="receipt-send__locked" role="status">
                医事会計の病名が多く、一部しか突き合わせられていません
              </p>
            )}

            <h3 className="receipt-mapping__title">保険病名</h3>
            {rows.length === 0 ? (
              <p className="receipt-mapping__empty">保険病名はありません</p>
            ) : (
              <table className="patient-table receipt-send__diagnoses">
                <thead>
                  <tr>
                    <th>病名</th>
                    <th>開始日</th>
                    <th>終了日</th>
                    <th>転帰</th>
                    <th>状態</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={row.key ?? `row-${index}`}>
                      <td>
                        {row.name} <MainBadge main={row.main} />
                      </td>
                      <td>{row.start_date ?? "-"}</td>
                      <td>{row.end_date ?? "-"}</td>
                      <td>{outcomeLabel(row.outcome)}</td>
                      <td className={row.state === "unsendable" ? "receipt-send__ng" : undefined}>
                        {STATE_LABELS[row.state]}
                        {row.changes.length > 0 && `(${row.changes.join("・")})`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {recordOnly.length > 0 && (
              <>
                <h3 className="receipt-mapping__title">医事会計にだけある病名</h3>
                <table className="patient-table receipt-send__diagnoses">
                  <thead>
                    <tr>
                      <th>削除</th>
                      <th>病名</th>
                      <th>開始日</th>
                      <th>終了日</th>
                      <th>転帰</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recordOnly.map((row, index) => (
                      <tr key={row.key ?? `record-${index}`}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`${row.name ?? "病名"}を削除`}
                            disabled={!row.key}
                            checked={!!row.key && chosenDeletes.includes(row.key)}
                            onChange={(e) => row.key && toggleDelete(row.key, e.target.checked)}
                          />
                        </td>
                        <td>
                          {row.name} <MainBadge main={row.main} />
                        </td>
                        <td>{row.start_date ?? "-"}</td>
                        <td>{row.end_date ?? "-"}</td>
                        <td>{outcomeLabel(row.outcome)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </>
        )}

        {result && (
          <p
            className={
              result.outcome === "failed"
                ? "connection-settings-form__test-error"
                : "connection-settings-form__success"
            }
            role="status"
          >
            {result.message}
            {result.warnings.length > 0 && `（警告 ${result.warnings.length} 件）`}
            {result.skipped.length > 0 && `（送れなかった病名 ${result.skipped.length} 件）`}
          </p>
        )}

        <div className="connection-settings-form__actions">
          <button
            type="button"
            disabled={send.isPending || preview.isLoading || (sendCount === 0 && chosenDeletes.length === 0)}
            onClick={handleSend}
          >
            {send.isPending ? "送信中..." : "送信"}
          </button>
          <button type="button" onClick={onClose}>
            閉じる
          </button>
        </div>
      </div>
    </Modal>
  );
}
