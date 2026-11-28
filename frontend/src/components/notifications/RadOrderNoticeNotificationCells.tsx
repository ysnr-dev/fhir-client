import type { RadOrderNoticeRow } from "../../fhir/radOrderNoticeHelpers";

/** 放射線オーダー連絡の内容セル。何の連絡か(至急・受付後の変更)と撮影内容。 */
export function RadOrderNoticeNotificationCells({ row }: { row: RadOrderNoticeRow }) {
  return (
    <>
      <td className="notification__compact">{row.day || "-"}</td>
      <td className="notification__content">
        <span className="notification__review-kind">{row.reason || "放射線検査"}</span>
        {row.content}
      </td>
    </>
  );
}
