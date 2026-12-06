import { useMemo } from "react";
import { usePatientImmunizations } from "../api/queries";
import type { SuspectVaccine } from "../fhir/adverseEventHelpers";
import { immunizationOccurredLabel } from "../fhir/immunizationHelpers";
import { suspectVaccineCandidates, suspectVaccineOfRecord } from "../fhir/suspectVaccineHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";
import { TruncatedNotice } from "./TruncatedNotice";

// 有害事象の原因にする接種記録を、患者の接種歴から選ぶ(docs/immunization-design.md §6)。
// 発現日までに打った接種を新しい順に並べる。

interface Props {
  patientId: string;
  onset: string;
  /** 選択済みの接種記録(候補から外す)。 */
  selected: SuspectVaccine[];
  onSelect: (vaccine: SuspectVaccine) => void;
  onClose: () => void;
}

export function SuspectVaccinePickerModal({ patientId, onset, selected, onSelect, onClose }: Props) {
  const { data, isLoading, error } = usePatientImmunizations(patientId);
  const rows = useMemo(() => {
    const taken = new Set(selected.map((vaccine) => vaccine.immunizationId));
    return suspectVaccineCandidates(data?.items ?? [], onset).filter((record) => !taken.has(record.id));
  }, [data, onset, selected]);

  return (
    <Modal title="接種記録の選択" onClose={onClose} className="modal--wide">
      <ErrorBanner error={error} />
      <TruncatedNotice show={data?.truncated} />
      {isLoading ? (
        <p>読み込み中...</p>
      ) : rows.length === 0 ? (
        <p className="patient-table__empty">発現日({onset})までの接種記録がありません。</p>
      ) : (
        <table className="master-search__table">
          <thead>
            <tr>
              <th className="suspect-drug__nowrap">接種日時</th>
              <th>種類</th>
              <th>製品</th>
              <th className="suspect-drug__nowrap">ロット番号</th>
              <th className="suspect-drug__nowrap">回数</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((record) => (
              <tr key={record.id} className="master-search__row" onClick={() => onSelect(suspectVaccineOfRecord(record))}>
                <td className="suspect-drug__nowrap">{immunizationOccurredLabel(record)}</td>
                <td>{record.typeName}</td>
                <td>{record.productName}</td>
                <td className="suspect-drug__nowrap">{record.lotNumber}</td>
                <td className="suspect-drug__nowrap">{record.doseNumber ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
