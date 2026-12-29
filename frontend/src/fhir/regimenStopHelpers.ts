import { canCancelInjection, injectionTaskStatusDisplay, type InjectionTaskStatus } from "./injectionTaskHelpers";
import type { RegimenDayOrder } from "./regimenOrderHelpers";
import { rxTaskActions, rxTaskStatusDisplay, type RxTaskStatus } from "./rxTaskHelpers";

/** レジメンを完了・中止するときに残っている日オーダー 1 件。 */
export interface RegimenOrderStop {
  order: RegimenDayOrder;
  /** 初めから止める側にするか。 */
  checked: boolean;
  /** 部門の作業が進んでいて、ここからは止められないか。 */
  blocked: boolean;
  progressLabel: string;
}

function isCancellable(order: RegimenDayOrder): boolean {
  return order.kind === "injection"
    ? canCancelInjection(order.status as InjectionTaskStatus)
    : rxTaskActions(order.status as RxTaskStatus).some((action) => action.next === "cancelled");
}

/**
 * レジメンの完了・中止で残っている日オーダー(docs/chemo-regimen-design.md §8.31)。今日より後のものは
 * 初めから止める側にし、当日までの未実施は選んでもらう(実施の記録が遅れているだけのことがある)。
 * 今日より前に始まった内服は、服用の終わりを処方の側で決めるので出さない。
 */
export function planRegimenOrderStops(orders: RegimenDayOrder[], today: string): RegimenOrderStop[] {
  return orders
    .filter((order) => order.status !== "completed" && order.status !== "cancelled")
    .filter((order) => order.kind === "injection" || order.date >= today)
    .map((order) => {
      const blocked = !isCancellable(order);
      return {
        order,
        blocked,
        checked: !blocked && order.date > today,
        progressLabel:
          order.kind === "injection"
            ? injectionTaskStatusDisplay(order.status as InjectionTaskStatus)
            : rxTaskStatusDisplay(order.status as RxTaskStatus),
      };
    })
    .sort((a, b) => a.order.date.localeCompare(b.order.date) || a.order.kind.localeCompare(b.order.kind));
}

/** 止めると決めた日オーダー。`checks` は触ったものだけを持つ(オーダーの id → 止めるか)。 */
export function selectedRegimenStops(stops: RegimenOrderStop[], checks: Map<string, boolean>): RegimenDayOrder[] {
  return stops
    .filter((stop) => !stop.blocked && (checks.get(stop.order.serviceRequest.id ?? "") ?? stop.checked))
    .map((stop) => stop.order);
}
