import type { NoteCountersignRow } from "../../fhir/countersignHelpers";

/** 診療記録の承認(研修医のカウンターサイン・代行入力)の内容セル。どの記録を誰が書いたか。 */
export function NoteCountersignNotificationCells({ row }: { row: NoteCountersignRow }) {
  return (
    <>
      <td className="notification__compact">{row.authoredOn.slice(0, 10)}</td>
      <td className="notification__content">
        <span className="notification__review-kind">{row.noteLabel}</span>
        {row.traineeName && <span className="order-select__muted">{`研修医: ${row.traineeName}`}</span>}
        {row.entererName && <span className="order-select__muted">{`入力: ${row.entererName}`}</span>}
      </td>
    </>
  );
}
