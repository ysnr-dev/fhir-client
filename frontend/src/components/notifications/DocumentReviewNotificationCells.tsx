import type { DocumentReviewRow } from "../../fhir/documentReviewHelpers";

/** 文書確認の内容セル。どの文書を誰が入力したか。 */
export function DocumentReviewNotificationCells({ row }: { row: DocumentReviewRow }) {
  return (
    <>
      <td className="notification__compact">{row.authoredOn.slice(0, 10)}</td>
      <td className="notification__content">
        <span className="notification__review-kind">{row.title}</span>
        確認待ち{row.requesterName && ` (入力: ${row.requesterName})`}
      </td>
    </>
  );
}

/** 文書差戻しの内容セル。どの文書を誰が差し戻したかと理由。 */
export function DocumentReturnedNotificationCells({ row }: { row: DocumentReviewRow }) {
  return (
    <>
      <td className="notification__compact">{row.authoredOn.slice(0, 10)}</td>
      <td className="notification__content">
        <span className="notification__review-kind">{row.title}</span>
        {row.reason}
        {row.requesterName && ` (${row.requesterName})`}
      </td>
    </>
  );
}
