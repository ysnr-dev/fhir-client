import type { StackedAdvisoryConfirmation } from "../hooks/useStackedOrderForms";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";

// 積んだフォームの一括登録(hooks/useStackedOrderForms)の「警告の確認」。警告ごとに、出たオーダーを並べる。

interface StackedAdvisoryConfirmModalProps<K extends string | number> {
  confirmation: StackedAdvisoryConfirmation<K> | null;
  /** オーダーの呼び名(種別・名称・日付など、積んだ行の見出しと同じもの)。 */
  orderLabel: (key: K) => string;
}

export function StackedAdvisoryConfirmModal<K extends string | number>({
  confirmation,
  orderLabel,
}: StackedAdvisoryConfirmModalProps<K>) {
  if (!confirmation) return null;
  const { rows, confirm, cancel } = confirmation;
  return (
    <AdvisoryConfirmModal
      advisories={rows.map((row) => row.advisory)}
      renderExtra={(advisory) => (
        <ul className="advisory-confirm-modal__orders">
          {rows
            .find((row) => row.advisory.key === advisory.key)
            ?.owners.map((key) => <li key={key}>{orderLabel(key)}</li>)}
        </ul>
      )}
      onConfirm={confirm}
      onCancel={cancel}
    />
  );
}
