import { addDays } from "../lib/dates";
import type { SuspectDrug } from "./adverseEventHelpers";
import {
  CHART_DRUG_GAP_DAYS,
  activeOrders,
  medicationRequestsByOrderId,
  type ChartMedicationOrders,
} from "./chartDefinitionHelpers";
import { orderProblem } from "./conditionHelpers";
import { groupInjectionByRp } from "./injectionHelpers";
import { doseText, groupByRp, hasDoseDays } from "./prescriptionHelpers";
import { regimenOrderOf } from "./regimenOrderHelpers";
import { orderDay } from "./shared";

// 有害事象の被疑薬の候補(docs/safety-report-design.md §2.4)。患者の処方・注射(化学療法の日オーダーを除く)を
// 「薬剤ごとの投与期間」にまとめ、発現日の前に使っていたものを候補にする。同じ薬が続けて出ていれば 1 つの期間に
// つなぎ、参照する薬剤(MedicationRequest)は発現日までで最後のものにする。

/** 発現日からこの日数より前に終わった薬剤は候補にしない。 */
export const SUSPECT_DRUG_LOOKBACK_DAYS = 30;

/** 薬剤 1 件(MedicationRequest)の投与期間。 */
interface DrugInterval extends SuspectDrug {
  key: string;
}

function prescriptionIntervals(data: ChartMedicationOrders): DrugInterval[] {
  const byOrderId = medicationRequestsByOrderId(data.medicationRequests);
  return activeOrders(data.orders, data.tasks).flatMap((order) => {
    const start = orderDay(order);
    if (!order.id || !start) return [];
    const reason = orderProblem(order)?.display ?? "";
    return (byOrderId.get(order.id) ?? []).flatMap((request): DrugInterval[] => {
      const [rp] = groupByRp([request]);
      const line = rp?.medicines[0];
      if (!request.id || !rp || !line) return [];
      const days = hasDoseDays(rp.usageCode, rp.basicCategory) ? (rp.doseDays ?? 0) : 0;
      return [
        {
          key: `prescription|${line.code || line.name}`,
          requestId: request.id,
          orderId: order.id ?? "",
          orderType: "prescription",
          name: line.name,
          route: rp.basicCategory === "内服" ? "経口" : (rp.basicCategory ?? ""),
          dose: [line.unevenLabel || doseText(line.amounts ?? {}, line.unit), rp.usageName].filter(Boolean).join(" "),
          start,
          end: days > 0 ? addDays(start, days - 1) : start,
          reason,
        },
      ];
    });
  });
}

function injectionIntervals(data: ChartMedicationOrders): DrugInterval[] {
  const byOrderId = medicationRequestsByOrderId(data.medicationRequests);
  return activeOrders(data.orders, data.tasks).flatMap((order) => {
    const day = orderDay(order);
    // 化学療法の日オーダーは除く(レジメンの有害事象は化学療法タブの記録で書く)。
    if (!order.id || !day || regimenOrderOf(order)) return [];
    const reason = orderProblem(order)?.display ?? "";
    return (byOrderId.get(order.id) ?? []).flatMap((request): DrugInterval[] => {
      const [rp] = groupInjectionByRp([request]);
      const line = rp?.medicines[0];
      if (!request.id || !rp || !line) return [];
      return [
        {
          key: `injection|${line.code || line.name}`,
          requestId: request.id,
          orderId: order.id ?? "",
          orderType: "injection",
          name: line.name,
          route: rp.routeDisplay ?? rp.methodDisplay ?? "",
          dose: line.dose === undefined ? "" : `${line.dose}${line.unit ?? ""}`,
          start: day,
          end: day,
          reason,
        },
      ];
    });
  });
}

/**
 * 被疑薬の候補。発現日以前に始まり、発現日の `SUSPECT_DRUG_LOOKBACK_DAYS` 日前より後まで使っていた薬剤を、
 * 終了日の新しい順に並べる。
 */
export function suspectDrugCandidates(
  prescriptions: ChartMedicationOrders | undefined,
  injections: ChartMedicationOrders | undefined,
  onset: string,
): SuspectDrug[] {
  if (!onset) return [];
  const intervals = [
    ...(prescriptions ? prescriptionIntervals(prescriptions) : []),
    ...(injections ? injectionIntervals(injections) : []),
  ].sort((a, b) => a.key.localeCompare(b.key) || a.start.localeCompare(b.start));

  // 同じ薬剤で、間が CHART_DRUG_GAP_DAYS 日までの投与は続けていたとみなしてつなぐ。
  const runs: { key: string; start: string; end: string; items: DrugInterval[] }[] = [];
  for (const interval of intervals) {
    const run = runs[runs.length - 1];
    if (run && run.key === interval.key && interval.start <= addDays(run.end, CHART_DRUG_GAP_DAYS + 1)) {
      run.items.push(interval);
      if (interval.end > run.end) run.end = interval.end;
    } else {
      runs.push({ key: interval.key, start: interval.start, end: interval.end, items: [interval] });
    }
  }

  const earliestEnd = addDays(onset, -SUSPECT_DRUG_LOOKBACK_DAYS);
  return runs
    .filter((run) => run.start <= onset && run.end >= earliestEnd)
    .map((run): SuspectDrug => {
      const { key: _key, ...latest } = run.items.filter((item) => item.start <= onset).pop() ?? run.items[0];
      return { ...latest, start: run.start, end: run.end };
    })
    .sort((a, b) => b.end.localeCompare(a.end) || a.name.localeCompare(b.name));
}
