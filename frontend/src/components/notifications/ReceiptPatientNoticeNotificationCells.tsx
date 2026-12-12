import { localDay } from "../../lib/dates";
import type { ReceiptPatientNoticeRow } from "../../fhir/receiptPatientNoticeHelpers";

/** 医事の患者と不一致の内容セル。医事会計側の患者と、カルテの患者と違った項目。 */
export function ReceiptPatientMismatchNotificationCells({ row }: { row: ReceiptPatientNoticeRow }) {
  return (
    <>
      <td className="notification__compact">{row.authoredOn ? localDay(row.authoredOn) : "-"}</td>
      <td className="notification__content">
        <span className="notification__review-kind">医事会計</span>
        {row.receiptPatient}(違う項目: {row.differences})
      </td>
    </>
  );
}

/** 医事の患者削除の内容セル。医事会計で削除された患者番号。 */
export function ReceiptPatientDeletedNotificationCells({ row }: { row: ReceiptPatientNoticeRow }) {
  return (
    <>
      <td className="notification__compact">{row.authoredOn ? localDay(row.authoredOn) : "-"}</td>
      <td className="notification__content">
        <span className="notification__review-kind">医事会計</span>
        患者 {row.receiptPatient} が削除されました
      </td>
    </>
  );
}
