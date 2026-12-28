import { localDay } from "../lib/dates";
import { DEFAULT_MEAL_SCHEDULE, isMealServiceRequest } from "./mealOrderHelpers";
import { DEFAULT_MEDICATION_SCHEDULE, expandUsageSchedule, isAsNeededUsage, isOralUsage } from "./medicationScheduleHelpers";
import { DEFAULT_NURSING_SCHEDULE } from "./nursingScheduleHelpers";
import { oralPerformsByOrderId } from "./oralPerformHelpers";
import type { OrderProgress } from "./orderProgressHelpers";
import { isPrescriptionServiceRequest, prescriptionCategoryOf, USAGE_CODE_SYSTEM } from "./prescriptionHelpers";
import { rxTasksByOrderId, rxTaskStatus, rxTaskStatusDisplay } from "./rxTaskHelpers";
import { careSettingOf, codingBySystem, referenceIdOfType } from "./shared";

// パスから出した処方・食事の実施(docs/clinical-pathway-design.md §7.18)。
//
// どちらも 1 件のオーダーが何日も続き、オーダーにも進捗の Task にも「実施済」が付かない
// (docs/flowsheet-design.md §8.4・§9.2)。そこで病棟と薬剤部の記録から、その日の実施を決める。
//
//   入院の定時の内服        その日の与薬の記録
//   入院の頓用だけの処方    与薬の記録(使わない日があるので、無くても未実施に数えない)
//   退院・外来・外用だけ    調剤済み(病棟は与薬を記録しない)
//   食事                    その日の食事摂取量の記録(食止めなど記録しない日があるので、無くても数えない)
//
// React に依存しない。

export interface PathwayOrderRecords {
  tasks: fhir4.Task[];
  /** オーダーを basedOn で指す Procedure(与薬のハブを含む)。 */
  performs: fhir4.Procedure[];
  /** 処方の薬剤行(用法を見る)。 */
  medicationRequests: fhir4.MedicationRequest[];
  /** 食事摂取量の Observation。 */
  mealIntakes: fhir4.Observation[];
}

type OralTiming = "scheduled" | "as-needed" | "none";

/** 処方に含まれる内服の用法。1 つでも予定時刻の決まる用法があれば scheduled。 */
function oralTimingOf(lines: fhir4.MedicationRequest[]): OralTiming {
  const codes = lines
    .filter((line) => line.status !== "cancelled" && line.status !== "entered-in-error")
    .map((line) => codingBySystem(line.dosageInstruction?.[0]?.timing?.code?.coding, USAGE_CODE_SYSTEM)?.code)
    .filter(isOralUsage);
  if (codes.length === 0) return "none";
  // 時刻が決まるかだけを見るので、施設の時刻の設定は要らない。
  const scheduled = codes.some(
    (code) =>
      !isAsNeededUsage(code) &&
      expandUsageSchedule(code, DEFAULT_MEAL_SCHEDULE, DEFAULT_MEDICATION_SCHEDULE, DEFAULT_NURSING_SCHEDULE).length > 0,
  );
  return scheduled ? "scheduled" : "as-needed";
}

function groupByOrder<T extends { basedOn?: fhir4.Reference[] }>(resources: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const resource of resources) {
    for (const ref of resource.basedOn ?? []) {
      const id = referenceIdOfType(ref.reference, "ServiceRequest");
      if (id) map.set(id, [...(map.get(id) ?? []), resource]);
    }
  }
  return map;
}

/** 処方・食事の進み具合に、日ごとの記録と調剤済みを足したもの。その他の種別はそのまま。 */
export function withPathwayOrderRecords(
  progress: Map<string, OrderProgress>,
  orders: Iterable<fhir4.ServiceRequest>,
  records: PathwayOrderRecords,
): Map<string, OrderProgress> {
  const result = new Map(progress);
  const rxTasks = rxTasksByOrderId(records.tasks);
  const administered = oralPerformsByOrderId(records.performs, []);
  const linesByOrder = groupByOrder(records.medicationRequests);
  const intakesByOrder = groupByOrder(records.mealIntakes.filter((o) => o.status !== "entered-in-error"));

  for (const order of orders) {
    const id = order.id ?? "";
    const base = progress.get(id);
    if (!base) continue;
    if (isMealServiceRequest(order)) {
      const dates = (intakesByOrder.get(id) ?? []).map((o) => localDay(o.effectiveDateTime)).filter(Boolean);
      result.set(id, { ...base, performedDates: new Set(dates), optional: true, manualCheck: true });
      continue;
    }
    if (!isPrescriptionServiceRequest(order)) continue;

    const status = rxTaskStatus(rxTasks.get(id));
    const label = order.status === "active" ? rxTaskStatusDisplay(status) : base.label;
    const performedDates = new Set<string>();
    const notDoneDates = new Set<string>();
    // 実施の日は、飲ませた時刻ではなく予定枠の日で見る(経過表と同じ)。
    for (const row of administered.get(id) ?? []) {
      (row.statusNote ? notDoneDates : performedDates).add(row.slotAt.slice(0, 10));
    }
    const timing =
      careSettingOf(order) === "inpatient" && prescriptionCategoryOf(order) !== "discharge"
        ? oralTimingOf(linesByOrder.get(id) ?? [])
        : "none";
    result.set(id, {
      ...base,
      label,
      status: status === "cancelled" ? status : base.status,
      performedDates,
      notDoneDates,
      dispensed: timing === "none" && (status === "in-progress" || status === "completed"),
      optional: timing === "as-needed",
      manualCheck: true,
    });
  }
  return result;
}
