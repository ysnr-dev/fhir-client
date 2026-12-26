import { Link } from "react-router-dom";
import { INJECTION_RECEIPT_LABELS, needsInjectionReceipt, type InjectionReceiptRow } from "../fhir/injectionReceiptHelpers";
import { displayName } from "../fhir/patientHelpers";
import type { useReturnLinkState } from "../returnTo";
import { PatientKana } from "./PatientRowCells";

// 病棟の指示簿の「注射」。基準日から先の注射の指示受けを、患者ごとに並べる
// (docs/injection-order-design.md §7.2)。連日の注射は同じ内容の日を 1 行にまとめ、まとめて受ける。

interface InjectionReceiptSectionProps {
  /** 病室順。 */
  rows: InjectionReceiptRow[];
  patientsById: Map<string, fhir4.Patient>;
  /** 患者 id → 「301号室 ベッド1」。 */
  bedByPatientId: Map<string, string>;
  selected: Set<string>;
  canAccept: boolean;
  accepting: boolean;
  onToggle: (key: string) => void;
  onAccept: (rows: InjectionReceiptRow[]) => void;
  returnLinkState: ReturnType<typeof useReturnLinkState>;
}

export function InjectionReceiptSection({
  rows,
  patientsById,
  bedByPatientId,
  selected,
  canAccept,
  accepting,
  onToggle,
  onAccept,
  returnLinkState,
}: InjectionReceiptSectionProps) {
  const pendingRows = rows.filter((row) => needsInjectionReceipt(row.state));
  const selectedRows = pendingRows.filter((row) => selected.has(row.key));

  return (
    <section className="nursing-worklist__pathway">
      <div className="lab-order-item__section-head">
        <h3>注射</h3>
      </div>
      {pendingRows.length > 0 && (
        <div className="nursing-tab__accept">
          <span>指示受け待ち {pendingRows.length} 件</span>
          <button
            type="button"
            disabled={!canAccept || accepting || selectedRows.length === 0}
            onClick={() => onAccept(selectedRows)}
            title={canAccept ? undefined : "医療従事者に紐づくアカウントでログインしてください"}
          >
            {selectedRows.length} 件指示受け
          </button>
          <button type="button" disabled={!canAccept || accepting} onClick={() => onAccept(pendingRows)}>
            すべて指示受け
          </button>
        </div>
      )}
      <div className="lab-worklist-wrap sticky-table-wrap">
        <table className="lab-worklist sticky-table">
          <thead>
            <tr>
              <th className="nursing-worklist__check"></th>
              <th className="lab-worklist__compact">病室</th>
              <th className="lab-worklist__compact">患者</th>
              <th className="lab-worklist__compact">注射日</th>
              <th>薬剤</th>
              <th>用法</th>
              <th className="lab-worklist__compact">指示受け</th>
              <th className="lab-worklist__compact">指示</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const patient = patientsById.get(row.patientId);
              return (
                <tr key={row.key}>
                  <td className="nursing-worklist__check">
                    {needsInjectionReceipt(row.state) && (
                      <input
                        type="checkbox"
                        checked={selected.has(row.key)}
                        onChange={() => onToggle(row.key)}
                        aria-label="指示受けの対象にする"
                      />
                    )}
                  </td>
                  <td className="lab-worklist__compact">
                    {(bedByPatientId.get(row.patientId) ?? "").split(" ")[0] || "-"}
                  </td>
                  <td className="lab-worklist__compact">
                    <Link to={`/patients/${row.patientId}/karte?tab=injection`} state={returnLinkState}>
                      {patient ? displayName(patient) : row.patientId}
                    </Link>
                    {patient && <PatientKana patient={patient} />}
                  </td>
                  <td className="lab-worklist__compact">{row.days}</td>
                  <td className={row.revoked ? "injection-receipt__cancelled" : undefined}>
                    {row.regimen && <div>{row.regimen}</div>}
                    {row.rps.map((rp, index) => (
                      <div key={index}>{rp.medicines.join("、")}</div>
                    ))}
                  </td>
                  <td className={row.revoked ? "injection-receipt__cancelled" : undefined}>
                    {row.rps.map((rp, index) => (
                      <div key={index}>{rp.usage}</div>
                    ))}
                  </td>
                  <td className="lab-worklist__compact">
                    <span className={`injection-receipt__state injection-receipt__state--${row.state}`}>
                      {INJECTION_RECEIPT_LABELS[row.state]}
                    </span>
                    {row.ownerName && <span className="nursing-tab__owner"> {row.ownerName}</span>}
                  </td>
                  <td className="lab-worklist__compact">{row.requesterName || "-"}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="master-search__empty">
                  指示受け待ちの注射はありません。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
