import { useCauseOrderCandidates } from "../api/queries";
import type { CauseOrder } from "../fhir/adverseEventHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";
import { TruncatedNotice } from "./TruncatedNotice";

// 有害事象の原因にする部門オーダー(処置・手術・輸血など)を、患者のオーダーから選ぶ
// (docs/safety-report-design.md §2.4)。発現日の 30 日前から発現日までのオーダーを並べる。

interface Props {
  patientId: string;
  onset: string;
  onSelect: (order: CauseOrder) => void;
  onClose: () => void;
}

export function CauseOrderPickerModal({ patientId, onset, onSelect, onClose }: Props) {
  const { data, isLoading, error } = useCauseOrderCandidates(patientId, onset);
  const rows = data?.candidates ?? [];

  return (
    <Modal title="原因のオーダーの選択" onClose={onClose} className="modal--wide">
      <ErrorBanner error={error} />
      <TruncatedNotice show={data?.truncated} />
      {isLoading ? (
        <p>読み込み中...</p>
      ) : rows.length === 0 ? (
        <p className="patient-table__empty">発現日({onset})までの 30 日に出したオーダーがありません。</p>
      ) : (
        <table className="master-search__table">
          <thead>
            <tr>
              <th className="suspect-drug__nowrap">日付</th>
              <th>オーダー</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((order) => (
              <tr key={order.orderId} className="master-search__row" onClick={() => onSelect(order)}>
                <td className="suspect-drug__nowrap">{order.date}</td>
                <td>{order.name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
