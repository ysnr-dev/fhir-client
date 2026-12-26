import { useState } from "react";
import { Modal } from "./Modal";

// 処方の投与日数の一括変更。処方フォームの中に重ねるので <form> は使わず Enter で適用する。

export function DoseDaysBulkModal({
  initialDays,
  onApply,
  onClose,
}: {
  initialDays: string;
  onApply: (days: string) => void;
  onClose: () => void;
}) {
  const [days, setDays] = useState(initialDays);
  const valid = /^[1-9]\d*$/.test(days);

  return (
    <Modal title="日数一括変更" onClose={onClose} className="modal--dose-days-bulk">
      <label className="dose-days-bulk__field">
        投与日数
        <span className="rp-card__dose-count">
          <input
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
