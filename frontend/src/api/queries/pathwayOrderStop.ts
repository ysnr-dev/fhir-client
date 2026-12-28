import {
  pathwayContinuationEntries,
  pathwayOrderCancelEntries,
  pathwayOrderEndEntries,
  stopNeedsMedicationRequests,
  stopReleasesAppointments,
  type PathwayContinuation,
  type PathwayOrderStop,
} from "../../fhir/pathwayOrderStopHelpers";
import { transactionBundle } from "../../fhir/shared";
import { addDays } from "../../lib/dates";
import { fetchOrderAppointmentCancelEntries } from "./appointment";
import { searchAllPages } from "./core";
import { useActivityProvenance, useWithOrderProvenance } from "./provenance";

// パスから出したまま残ったオーダーを止めるエントリ(パスの終了・中止と退院が使う。
// docs/clinical-pathway-design.md §7.17)。

const MEDICATION_REQUEST_CHUNK = 50;

async function fetchMedicationRequestsOf(orderIds: string[]): Promise<fhir4.MedicationRequest[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < orderIds.length; i += MEDICATION_REQUEST_CHUNK) {
    chunks.push(orderIds.slice(i, i + MEDICATION_REQUEST_CHUNK));
  }
  const pages = await Promise.all(
    chunks.map((ids) => {
      const params = new URLSearchParams();
      params.set("based-on", ids.map((id) => `ServiceRequest/${id}`).join(","));
      return searchAllPages<fhir4.MedicationRequest>("MedicationRequest", params, { page: 500, maxPages: 4, complete: true });
    }),
  );
  return pages.flatMap((page) => page.matches);
}

/** 止めるオーダーと、続ける食事・安静度のエントリを組む関数を返す。中止・終了の来歴も付ける。 */
export function usePathwayOrderStopEntries() {
  const activityEntries = useActivityProvenance();
  const withOrderProvenance = useWithOrderProvenance({ existingOrders: true });
  return async (
    stops: PathwayOrderStop[],
    continuations: PathwayContinuation[],
    endDate: string,
  ): Promise<fhir4.BundleEntry[]> => {
    const targets = stops.filter((stop) => !stop.blocked);
    const cancelled = targets.filter((stop) => stop.action === "cancel");
    const [medicationRequests, appointmentEntries] = await Promise.all([
      fetchMedicationRequestsOf(targets.filter(stopNeedsMedicationRequests).map((stop) => stop.order.id ?? "")),
      Promise.all(
        targets
          .filter(stopReleasesAppointments)
          .map((stop) =>
            fetchOrderAppointmentCancelEntries(
              stop.order.id ?? "",
              stop.action === "end" ? { from: addDays(endDate, 1) } : {},
            ),
          ),
      ),
    ]);
    // 来歴は依頼医師ごとに 1 件(来歴の指示医師は 1 人なので)。
    const byRequester = new Map<string, fhir4.ServiceRequest[]>();
    for (const { order } of cancelled) {
      const key = order.requester?.reference ?? "";
      byRequester.set(key, [...(byRequester.get(key) ?? []), order]);
    }
    const updated = [...pathwayOrderEndEntries(targets, endDate), ...pathwayContinuationEntries(continuations)];
    return [
      ...pathwayOrderCancelEntries(targets, medicationRequests),
      ...appointmentEntries.flat(),
      ...[...byRequester.values()].flatMap((orders) => activityEntries(orders, "CANCEL")),
      ...(updated.length > 0 ? (withOrderProvenance(transactionBundle(updated)).entry ?? []) : []),
    ];
  };
}
