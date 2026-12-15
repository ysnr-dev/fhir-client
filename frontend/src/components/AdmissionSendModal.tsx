import { useState } from "react";
import { useAdmissionSyncPreview, useSyncAdmission } from "../api/receiptQueries";
import { displayName } from "../fhir/patientHelpers";
import { AdmissionReceiptBadge } from "./AdmissionReceiptBadge";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

/** 請求セットの選択肢のうち「仮」。保険を決めずに入院登録する。 */
const PROVISIONAL = "";

/**
 * 入院 1 件を医事会計と揃える(入院患者一覧の行の「医事送信」)。カルテの入院の経過と医事会計の今の姿を
 * そのつど比べ、これから送る処理(入院登録・移動・退院など)と、送れずに止まっている理由を見せて送る。
 */
export function AdmissionSendModal({
  encounter,
  patient,
  onClose,
}: {
  encounter: fhir4.Encounter;
  patient?: fhir4.Patient;
  onClose: () => void;
}) {
  const encounterId = encounter.id ?? "";
  const preview = useAdmissionSyncPreview(encounterId);
  const send = useSyncAdmission();
  const [coverageSet, setCoverageSet] = useState<string | null>(null);

  const result = send.data;
  // 送ったあとは、送り残した処理と理由を結果の方から出す。
  const plan = result ?? preview.data;
  const sets = preview.data?.coverage_sets ?? [];
  const choosing = !result && preview.data?.needs_coverage === true;
  const selected = coverageSet ?? sets[0]?.key ?? PROVISIONAL;
  const steps = plan?.steps ?? [];

  function handleSend(mode?: "current") {
    send.mutate({
      encounter_id: encounterId,
      coverage_set_key: choosing && selected ? selected : undefined,
      mode,
    });
  }

  return (
    <Modal title="医事送信(入院)" onClose={onClose}>
      <div className="receipt-send">
        <ErrorBanner error={preview.error ?? send.error} />

        <p className="receipt-send__patient">
          {patient ? displayName(patient) : (encounter.subject?.display ?? "")}
          <AdmissionReceiptBadge state={plan?.state} />
        </p>

        {preview.isLoading ? (
          <p>読み込み中...</p>
        ) : (
          plan && (
            <>
              {choosing && (
                <label className="receipt-send__field">
                  保険
                  <select value={selected} onChange={(e) => setCoverageSet(e.target.value)}>
                    {sets.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                    <option value={PROVISIONAL}>仮</option>
                  </select>
                </label>
              )}

              {result && result.sent.length > 0 && (
                <>
                  <h3 className="receipt-mapping__title">送信結果</h3>
                  <ul className="receipt-send__steps">
                    {result.sent.map((step, index) => (
                      <li key={`${step.kind}-${index}`}>
                        {step.label}
                        <span className={step.outcome === "failed" ? "receipt-send__ng" : "receipt-send__ok"}>
                          {step.outcome === "failed" ? `送信失敗: ${step.message ?? ""}` : "送信済"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <h3 className="receipt-mapping__title">{result ? "未送信の内容" : "送信内容"}</h3>
              {steps.length === 0 ? (
                <p className="receipt-mapping__empty">
                  {plan.state === "synced" ? "医事会計システムと差異はありません" : "送信する内容はありません"}
                </p>
              ) : (
                <ol className="receipt-send__steps">
                  {steps.map((step, index) => (
                    <li key={`${step.kind}-${index}`}>{step.label}</li>
                  ))}
                </ol>
              )}

              {plan.problems.map((problem) => (
                <p key={problem} className="receipt-send__locked" role="status">
                  {problem}
                </p>
              ))}
            </>
          )
        )}

        <div className="connection-settings-form__actions">
          <button
            type="button"
            disabled={send.isPending || preview.isLoading || steps.length === 0}
            onClick={() => handleSend()}
          >
            {send.isPending ? "送信中..." : "送信"}
          </button>
          {plan?.ambiguous && (
            <button
              type="button"
              disabled={send.isPending}
              onClick={() => handleSend("current")}
              title="途中の移動は送らず、今の病棟・病室・診療科だけを医事会計に送ります"
            >
              今の居場所だけ送信
            </button>
          )}
          <button type="button" onClick={onClose}>
            閉じる
          </button>
        </div>
      </div>
    </Modal>
  );
}
