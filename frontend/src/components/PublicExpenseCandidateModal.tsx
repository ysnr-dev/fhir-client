import { candidateColumns, type PublicExpenseCandidate } from "../fhir/publicExpenseMaster";
import { Modal } from "./Modal";

interface PublicExpenseCandidateModalProps {
  candidates: PublicExpenseCandidate[];
  onSelect: (candidate: PublicExpenseCandidate) => void;
  onClose: () => void;
}

/**
 * 公費負担者番号に当たる制度が複数あるときに、どの行の内容を入れるかを選ぶ。
 * 対象者の条件と負担を列に分けて並べ(値を持つ候補の無い列は出さない)、行を押して選ぶ。
 */
export function PublicExpenseCandidateModal({ candidates, onSelect, onClose }: PublicExpenseCandidateModalProps) {
  const { showName, labels } = candidateColumns(candidates);
  const valueOf = (candidate: PublicExpenseCandidate, label: string) =>
    candidate.cells.find((cell) => cell.label === label)?.value ?? "";

  return (
    <Modal
      title={showName ? "制度の選択" : `制度の選択 - ${candidates[0]?.name ?? ""}`}
      onClose={onClose}
      className="modal--wide"
    >
      <div className="public-expense-candidates">
        <table className="lab-worklist">
          <thead>
            <tr>
              {showName && <th>制度</th>}
              {labels.map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {candidates.map((candidate) => (
              <tr
                key={candidate.key}
                className="public-expense-candidates__row"
                tabIndex={0}
                onClick={() => onSelect(candidate)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  onSelect(candidate);
                }}
              >
                {showName && <td>{candidate.name}</td>}
                {labels.map((label) => (
                  <td key={label}>{valueOf(candidate, label)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
