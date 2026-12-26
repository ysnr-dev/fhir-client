import { useState } from "react";
import { useCancelInjectionPerforms } from "../api/queries";
import { infusionPerforms, injectionPerformSlotLabel, type InjectionPerformDisplay } from "../fhir/injectionPerformHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { InjectionInfusionModal } from "./InjectionInfusionModal";
import { InjectionPerformModal } from "./InjectionPerformModal";
import { Modal } from "./Modal";

// 注射 1 日分の実施記録の一覧。1 件ずつ訂正・取消し、点滴は投与経過を開く。訂正は実施入力と同じ画面を記録の内容で開く。

interface Props {
  order: fhir4.ServiceRequest;
  medicationRequests: fhir4.MedicationRequest[];
  /** このオーダーの実施記録すべて。 */
  performs: InjectionPerformDisplay[];
  onClose: () => void;
}

export function InjectionPerformListModal({ order, medicationRequests, performs, onClose }: Props) {
  const cancel = useCancelInjectionPerforms();
  const [target, setTarget] = useState<InjectionPerformDisplay | null>(null);

  const [infusionId, setInfusionId] = useState<string | null>(null);
  const infusionIds = new Set(infusionPerforms(performs, medicationRequests).map((perform) => perform.id));

  function handleCancel(targets: InjectionPerformDisplay[], message: string) {
    if (!window.confirm(message)) return;
    cancel.mutate(
      { orderId: order.id ?? "", performIds: targets.map((perform) => perform.id) },
      // 記録が残っていなければ、一覧に出すものが無い。
      { onSuccess: () => targets.length === performs.length && onClose() },
    );
  }

  if (target) {
    return (
      <InjectionPerformModal
        order={order}
        medicationRequests={medicationRequests}
        performs={performs}
        target={target}
        onClose={() => setTarget(null)}
      />
    );
  }

  if (infusionId) {
    return (
      <InjectionInfusionModal
        order={order}
        medicationRequests={medicationRequests}
        performs={performs}
        initialId={infusionId}
        onClose={() => setInfusionId(null)}
      />
    );
  }

  return (
    <Modal title="実施記録" onClose={onClose} className="modal--wide">
      <ErrorBanner error={cancel.error} />
      <table className="injection-day__table">
        <thead>
          <tr>
            <th>日時</th>
            <th>予定</th>
            <th>結果</th>
            <th>薬剤</th>
            <th>実施者</th>
            <th>確認者</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {performs.map((perform) => (
            <tr key={perform.id}>
              <td>{perform.performedAt}</td>
              <td>{injectionPerformSlotLabel(perform) || "-"}</td>
              <td>{[perform.statusNote || "実施", perform.reason].filter(Boolean).join(" ")}</td>
              <td>
                {perform.medicines.length === 0
                  ? "-"
                  : perform.medicines.map((medicine, index) => <div key={index}>{medicine}</div>)}
              </td>
              <td>{perform.performerName || "-"}</td>
              <td>{perform.confirmerName || "-"}</td>
              <td className="injection-day__record-actions">
                {infusionIds.has(perform.id) && (
                  <button
                    type="button"
                    className="rp-card__compact-button"
                    disabled={cancel.isPending}
                    onClick={() => setInfusionId(perform.id)}
                  >
                    経過
                  </button>
                )}
                <button
                  type="button"
                  className="rp-card__compact-button"
                  disabled={cancel.isPending}
                  onClick={() => setTarget(perform)}
                >
                  訂正
                </button>
                <button
                  type="button"
                  className="rp-card__compact-button"
                  disabled={cancel.isPending}
                  onClick={() =>
                    handleCancel([perform], `${perform.performedAt} の実施記録を取り消します。よろしいですか?`)
                  }
                >
                  取消
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {performs.length > 1 && (
        <div className="lab-order-item__actions injection-day__record-all">
          <button
            type="button"
            className="rp-card__compact-button"
            disabled={cancel.isPending}
            onClick={() =>
              handleCancel(performs, `実施記録 ${performs.length} 件をすべて取り消します。よろしいですか?`)
            }
          >
            すべて取消
          </button>
        </div>
      )}
    </Modal>
  );
}
