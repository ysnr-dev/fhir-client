import { useOrderAppointments } from "../api/queries";
import { cycleDayLabel } from "../fhir/regimenOrderHelpers";
import { selectedRegimenStops, type RegimenOrderStop } from "../fhir/regimenStopHelpers";
import { ORDER_SET_TYPE_LABELS } from "./orderSetRegistry";

interface RegimenOrderStopListProps {
  stops: RegimenOrderStop[];
  /** 触ったチェック(オーダーの id → 止めるか)。 */
  checks: Map<string, boolean>;
  onChange: (checks: Map<string, boolean>) => void;
}

/** レジメンの完了・中止で一緒に止める日オーダーの選択。 */
export function RegimenOrderStopList({ stops, checks, onChange }: RegimenOrderStopListProps) {
  const appointments = useOrderAppointments(
    stops.filter((stop) => stop.order.kind === "injection").map((stop) => stop.order.serviceRequest.id ?? ""),
  );
  if (stops.length === 0) return null;
  const booked = selectedRegimenStops(stops, checks).filter((order) =>
    appointments.data?.has(order.serviceRequest.id ?? ""),
  ).length;

  return (
    <fieldset className="regimen-apply__fields">
      <legend>残ったオーダー</legend>
      <div className="pathway-close__scroll">
        <table className="master-search__table pathway-close__table">
          <tbody>
            {stops.map(({ order, blocked, checked, progressLabel }) => {
              const id = order.serviceRequest.id ?? "";
              return (
                <tr key={id}>
                  <td>
                    <label className="pathway-close__check">
                      <input
                        type="checkbox"
                        disabled={blocked}
                        checked={!blocked && (checks.get(id) ?? checked)}
                        onChange={(e) => onChange(new Map(checks).set(id, e.target.checked))}
                      />
                      {blocked ? "部門で中止" : "中止"}
                    </label>
                  </td>
                  <td className="pathway-close__date">{order.date}</td>
                  <td>
                    <span className="pathway-task__template-label">{ORDER_SET_TYPE_LABELS[order.kind]}</span>
                  </td>
                  <td className="pathway-close__name">{cycleDayLabel(order.ref)}</td>
                  <td className="pathway-close__status">{progressLabel}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {booked > 0 && <p className="injection-scope__note">{`外来化学療法室の予約 ${booked} 件も取り消します。`}</p>}
    </fieldset>
  );
}
