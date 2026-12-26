import type { InjectionChangeNoticeRow } from "../../fhir/injectionChangeNoticeHelpers";

/** 注射の変更連絡の内容セル。薬剤部のどの段階で何があったか(払出済の中止など)と、変わった内容。 */
export function InjectionChangeNoticeNotificationCells({ row }: { row: InjectionChangeNoticeRow }) {
  return (
    <>
      <td className="notification__compact">{row.day || "-"}</td>
      <td className="notification__content">
        <span className="notification__review-kind">{row.reason || "注射"}</span>
        {row.content}
      </td>
    </>
  );
}
