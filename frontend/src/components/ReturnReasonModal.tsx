import { useState } from "react";
import { Modal } from "./Modal";

/** 差戻しの理由。Modal はポータルではないので <form> は書かない。 */
export function ReturnReasonModal({
  submitting,
  onSubmit,
  onClose,
}: {
  submitting: boolean;
  onSubmit: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Modal title="差戻し" onClose={onClose}>
      <div className="prescription-form">
        <label>
          理由
          <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="lab-order-item__actions">
          <button type="button" disabled={!reason.trim() || submitting} onClick={() => onSubmit(reason.trim())}>
            差戻し
          </button>
        </div>
      </div>
    </Modal>
  );
}
