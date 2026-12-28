import type { PathwayOrderStop } from "../fhir/pathwayOrderStopHelpers";
import { ORDER_SET_TYPE_LABELS } from "./orderSetRegistry";

/** 退院の画面に出す、退院の後に残るパスのオーダー。 */
export function PathwayOrderStopList({ stops }: { stops: PathwayOrderStop[] }) {
  return (
    <ul className="discharge__meal-list">
      {stops.map((stop) => (
        <li key={stop.order.id}>
          {stop.date || "日付未定"} {ORDER_SET_TYPE_LABELS[stop.kind]} {stop.taskName}
        </li>
      ))}
    </ul>
  );
}
