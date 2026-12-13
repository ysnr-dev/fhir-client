import { useReceiptStatus } from "../api/receiptQueries";
import type { ReceiptPatientCandidate } from "../api/receiptClient";
import { hasProvisionalNumber } from "../fhir/patientHelpers";
import { Modal } from "./Modal";

// 患者登録で医事会計(レセコン)に確かめた結果の確認(登録の流れは hooks/usePatientRegistration)。

const GENDER_LABELS: Record<string, string> = { male: "男", female: "女" };

export interface ReceiptPatientPromptState {
  kind: "duplicates" | "unreachable";
  message: string;
  candidates: ReceiptPatientCandidate[];
}

// Modal は非ポータルで、フォームの中に出ることがある。<form> を置かず、ボタンには type="button" を付ける。
export function ReceiptPatientPrompt({
  prompt,
  submitting,
  onAdopt,
  onForce,
  onProvisional,
  onCancel,
}: {
  prompt: ReceiptPatientPromptState;
  submitting: boolean;
  onAdopt: (number: string) => void;
  onForce: () => void;
  onProvisional?: () => void;
  onCancel: () => void;
}) {
  if (prompt.kind === "unreachable") {
    return (
      <Modal title="医事会計に接続できません" onClose={onCancel}>
        <p className="receipt-patient-prompt__message" role="alert">
          {prompt.message}
        </p>
        <div className="lab-order-item__actions">
          {onProvisional && (
            <button type="button" onClick={onProvisional} disabled={submitting}>
              {submitting ? "登録中..." : "仮番号で登録"}
            </button>
          )}
          <button type="button" onClick={onCancel} disabled={submitting}>
            取消
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="医事会計に同じ患者がいます" onClose={onCancel} className="modal--lab-order-item">
      <table className="master-search__table receipt-patient-prompt__table">
        <thead>
          <tr>
            <th>患者番号</th>
            <th>氏名</th>
            <th>カナ</th>
            <th>生年月日</th>
            <th>性別</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {prompt.candidates.map((candidate) => (
            <tr key={candidate.number}>
              <td>{candidate.number}</td>
              <td>{candidate.name}</td>
              <td>{candidate.kana}</td>
              <td>{candidate.birth_date ?? "-"}</td>
              <td>{GENDER_LABELS[candidate.gender ?? ""] ?? "-"}</td>
              <td>
                <button
                  type="button"
                  className="rp-card__compact-button"
                  onClick={() => onAdopt(candidate.number)}
                  disabled={submitting}
                >
                  選択
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="lab-order-item__actions">
        <button type="button" onClick={onForce} disabled={submitting}>
          {submitting ? "登録中..." : "別の患者として登録"}
        </button>
        <button type="button" onClick={onCancel} disabled={submitting}>
          取消
        </button>
      </div>
    </Modal>
  );
}

/** 医事会計に未登録(仮番号のまま)の印。連携が有効なときだけ出す。 */
export function ReceiptUnregisteredMark({ patient }: { patient: fhir4.Patient }) {
  const status = useReceiptStatus();
  if (status.data?.enabled !== true || !hasProvisionalNumber(patient)) return null;
  return (
    <span className="receipt-unregistered-mark" title="仮番号です。保険・公費の「医事へ登録」で医事会計に登録します">
      医事未登録
    </span>
  );
}
