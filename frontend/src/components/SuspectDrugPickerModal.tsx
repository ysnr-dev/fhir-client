import { useSuspectDrugCandidates } from "../api/queries";
import { suspectDrugPeriod, type SuspectDrug } from "../fhir/adverseEventHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";
import { TruncatedNotice } from "./TruncatedNotice";

// 有害事象の被疑薬を、患者の処方・注射から選ぶ(docs/safety-report-design.md §2.4)。
// 発現日の前に使っていた薬剤を、薬剤ごとの投与期間にまとめて並べる。

interface Props {
  patientId: string;
  /** 発現日。この日より前に使っていた薬剤を候補にする。 */
  onset: string;
  /** 選択済みの被疑薬(候補から外す)。 */
  selected: SuspectDrug[];
  onSelect: (drug: SuspectDrug) => void;
  onClose: () => void;
}

const ORDER_TYPE_LABELS: Record<SuspectDrug["orderType"], string> = { prescription: "処方", injection: "注射" };

export function SuspectDrugPickerModal({ patientId, onset, selected, onSelect, onClose }: Props) {
  const { candidates, isLoading, error, truncated } = useSuspectDrugCandidates(patientId, onset);
  const taken = new Set(selected.map((drug) => `${drug.orderType}|${drug.name}`));
  const rows = candidates.filter((drug) => !taken.has(`${drug.orderType}|${drug.name}`));

  return (
    <Modal title="被疑薬の選択" onClose={onClose} className="modal--wide">
      <ErrorBanner error={error} />
      <TruncatedNotice show={truncated} />
      {isLoading ? (
        <p>読み込み中...</p>
      ) : rows.length === 0 ? (
        <p className="patient-table__empty">発現日({onset})の前に使っていた処方・注射がありません。</p>
      ) : (
        <table className="master-search__table">
          <thead>
            <tr>
              <th className="suspect-drug__nowrap">区分</th>
              <th>薬剤</th>
              <th className="suspect-drug__nowrap">投与経路</th>
              <th>投与量</th>
              <th>投与期間</th>
              <th className="suspect-drug__nowrap">使用理由</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((drug) => (
              <tr key={drug.requestId} className="master-search__row" onClick={() => onSelect(drug)}>
                <td className="suspect-drug__nowrap">{ORDER_TYPE_LABELS[drug.orderType]}</td>
                <td>{drug.name}</td>
                <td className="suspect-drug__nowrap">{drug.route}</td>
                <td>{drug.dose}</td>
                <td className="suspect-drug__nowrap">{suspectDrugPeriod(drug)}</td>
                <td>{drug.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
