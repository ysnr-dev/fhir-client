import { consultTasksByOrderId, consultTaskStatus, consultTaskStatusDisplay, buildConsultTaskUpdate } from "./consultTaskHelpers";
import { buildConsultOrderStatusEntry } from "./consultOrderHelpers";
import { buildDialysisTaskUpdate, dialysisTasksByOrderId, dialysisTaskStatus, dialysisTaskStatusDisplay } from "./dialysisTaskHelpers";
import { buildDialysisOrderStopEntries, dialysisOrderNeedsStop } from "./dialysisOrderHelpers";
import { buildEndoscopyTaskUpdate, endoscopyTasksByOrderId, endoscopyTaskStatus, endoscopyTaskStatusDisplay } from "./endoscopyTaskHelpers";
import {
  buildInjectionTaskUpdate,
  canCancelInjection,
  injectionTasksByOrderId,
  injectionTaskStatus,
  injectionTaskStatusDisplay,
  type InjectionTaskStatus,
} from "./injectionTaskHelpers";
import { orderKindOf } from "./karteTimeline";
import { isOrderSetOrderType, type OrderSetOrderType } from "./orderSetHelpers";
import { buildLabTaskUpdate, labTasksByOrderId, labTaskStatus, labTaskStatusDisplay } from "./labTaskHelpers";
import {
  buildMealOrderCloseEntry,
  DEFAULT_MEAL_TIMING,
  MEAL_ORDER_END_EXT_URL,
  mealOrderEnd,
  mealOrderEndCause,
  mealPointKey,
  mealPointKeyOf,
  parseMealPoint,
  previousMealPoint,
  type MealPoint,
} from "./mealOrderHelpers";
import {
  buildMedicationGuidanceTaskUpdate,
  medicationGuidanceTasksByOrderId,
  medicationGuidanceTaskStatus,
  medicationGuidanceTaskStatusDisplay,
} from "./medicationGuidanceTaskHelpers";
import { buildMedicationGuidanceOrderStopEntries, medicationGuidanceOrderNeedsStop } from "./medicationGuidanceOrderHelpers";
import { buildMicroTaskUpdate, microTasksByOrderId, microTaskStatus, microTaskStatusDisplay } from "./microTaskHelpers";
import {
  buildNursingOrderCloseEntry,
  buildNursingOrderRevokeEntry,
  buildNursingOrderStopEntries,
  NURSING_ORDER_END_EXT_URL,
  nursingOrderEnd,
  nursingOrderNeedsStop,
} from "./nursingOrderHelpers";
import { buildNursingTaskUpdate, nursingTasksByOrderId, nursingTaskStatus, nursingTaskStatusDisplay } from "./nursingTaskHelpers";
import {
  buildNutritionGuidanceTaskUpdate,
  nutritionGuidanceTasksByOrderId,
  nutritionGuidanceTaskStatus,
  nutritionGuidanceTaskStatusDisplay,
} from "./nutritionGuidanceTaskHelpers";
import { buildNutritionGuidanceOrderStopEntries, nutritionGuidanceOrderNeedsStop } from "./nutritionGuidanceOrderHelpers";
import { orderHasPerformed, type OrderProgress } from "./orderProgressHelpers";
import type { PathwayApplicationRecord } from "./pathwayApplyHelpers";
import { orderStartDate } from "./pathwayScheduleHelpers";
import { buildPathoTaskUpdate, pathoTasksByOrderId, pathoTaskStatus, pathoTaskStatusDisplay } from "./pathoTaskHelpers";
import { buildPhysioTaskUpdate, physioTasksByOrderId, physioTaskStatus, physioTaskStatusDisplay } from "./physioTaskHelpers";
import { prescriptionCategoryOf } from "./prescriptionHelpers";
import { buildRadTaskUpdate, radTasksByOrderId, radTaskStatus, radTaskStatusDisplay } from "./radTaskHelpers";
import { buildRehabTaskUpdate, rehabTasksByOrderId, rehabTaskStatus, rehabTaskStatusDisplay } from "./rehabTaskHelpers";
import { buildRehabOrderStopEntries, rehabOrderNeedsStop } from "./rehabOrderHelpers";
import { buildRxTaskUpdate, rxOrderCancelEntries, rxTasksByOrderId, rxTaskStatus, rxTaskStatusDisplay } from "./rxTaskHelpers";
import { careSettingOf, referenceId } from "./shared";
import { buildSurgeryTaskUpdate, surgeryTasksByOrderId, surgeryTaskStatus, surgeryTaskStatusDisplay } from "./surgeryTaskHelpers";
import { orderCancelEntries } from "./taskHelpers";
import {
  buildTransfusionTaskUpdate,
  transfusionTasksByOrderId,
  transfusionTaskStatus,
  transfusionTaskStatusDisplay,
} from "./transfusionTaskHelpers";
import { buildTreatmentTaskUpdate, treatmentTasksByOrderId, treatmentTaskStatus, treatmentTaskStatusDisplay } from "./treatmentTaskHelpers";
import { addDays } from "../lib/dates";

// パスの終了・中止と退院で、パスから出したまま残っているオーダーを止める。React に依存しない。
// 設計は docs/clinical-pathway-design.md §7.17。
//
// 止め方は種別ごとに、カルテ・部門の一覧の「中止」と同じ書き込みにする。
//   中止(cancel) … 進捗の Task を cancelled、ヘッダ(処方・注射は薬剤行も)を revoked。予約があれば取り消す
//   終了(end)    … 続いている看護指示・リハビリ・栄養指導・服薬指導・透析に終了日を書く(退院と同じ)

/** 種別ごとの進捗の Task の読み書き。 */
interface StopKind {
  byOrderId: (tasks: fhir4.Task[]) => Map<string, fhir4.Task>;
  status: (task: fhir4.Task | undefined) => string;
  display: (status: string) => string;
  cancel: (task: fhir4.Task | undefined, order: fhir4.ServiceRequest) => fhir4.Task;
  /** 中止できる状態か。部門が作業を始めた後は部門の画面で止める。 */
  cancellable: (status: string) => boolean;
}

const beforeWork = (status: string) => status === "requested" || status === "accepted";

function stopKind<S extends string>(
  byOrderId: StopKind["byOrderId"],
  status: (task: fhir4.Task | undefined) => S,
  display: (status: S) => string,
  build: (task: fhir4.Task | undefined, order: fhir4.ServiceRequest, status: S) => fhir4.Task,
  cancellable: (status: string) => boolean = beforeWork,
): StopKind {
  return {
    byOrderId,
    status,
    display: (s) => display(s as S),
    cancel: (task, order) => build(task, order, "cancelled" as S),
    cancellable,
  };
}

const STOP_KINDS: Partial<Record<string, StopKind>> = {
  prescription: stopKind(rxTasksByOrderId, rxTaskStatus, rxTaskStatusDisplay, buildRxTaskUpdate),
  injection: stopKind(
    injectionTasksByOrderId,
    injectionTaskStatus,
    injectionTaskStatusDisplay,
    buildInjectionTaskUpdate,
    (status) => canCancelInjection(status as InjectionTaskStatus),
  ),
  "lab-order": stopKind(labTasksByOrderId, labTaskStatus, labTaskStatusDisplay, buildLabTaskUpdate),
  "micro-order": stopKind(microTasksByOrderId, microTaskStatus, microTaskStatusDisplay, buildMicroTaskUpdate),
  "patho-order": stopKind(pathoTasksByOrderId, pathoTaskStatus, pathoTaskStatusDisplay, buildPathoTaskUpdate),
  "rad-order": stopKind(radTasksByOrderId, radTaskStatus, radTaskStatusDisplay, buildRadTaskUpdate),
  "physio-order": stopKind(physioTasksByOrderId, physioTaskStatus, physioTaskStatusDisplay, buildPhysioTaskUpdate),
  "endoscopy-order": stopKind(endoscopyTasksByOrderId, endoscopyTaskStatus, endoscopyTaskStatusDisplay, buildEndoscopyTaskUpdate),
  "treatment-order": stopKind(treatmentTasksByOrderId, treatmentTaskStatus, treatmentTaskStatusDisplay, buildTreatmentTaskUpdate),
  "surgery-order": stopKind(surgeryTasksByOrderId, surgeryTaskStatus, surgeryTaskStatusDisplay, buildSurgeryTaskUpdate),
  "transfusion-order": stopKind(transfusionTasksByOrderId, transfusionTaskStatus, transfusionTaskStatusDisplay, buildTransfusionTaskUpdate),
  "rehab-order": stopKind(rehabTasksByOrderId, rehabTaskStatus, rehabTaskStatusDisplay, buildRehabTaskUpdate),
  "dialysis-order": stopKind(
    dialysisTasksByOrderId,
    dialysisTaskStatus,
    dialysisTaskStatusDisplay,
    (task, order, status) => buildDialysisTaskUpdate(task, order, status),
    (status) => beforeWork(status) || status === "on-hold",
  ),
  "nutrition-guidance-order": stopKind(
    nutritionGuidanceTasksByOrderId,
    nutritionGuidanceTaskStatus,
    nutritionGuidanceTaskStatusDisplay,
    buildNutritionGuidanceTaskUpdate,
  ),
  "medication-guidance-order": stopKind(
    medicationGuidanceTasksByOrderId,
    medicationGuidanceTaskStatus,
    medicationGuidanceTaskStatusDisplay,
    buildMedicationGuidanceTaskUpdate,
  ),
  "consult-order": stopKind(consultTasksByOrderId, consultTaskStatus, consultTaskStatusDisplay, buildConsultTaskUpdate),
  "nursing-order": stopKind(nursingTasksByOrderId, nursingTaskStatus, nursingTaskStatusDisplay, buildNursingTaskUpdate, () => true),
};

/** 期間で続くオーダー。始まっていれば中止ではなく終了日を書く。 */
const PERIOD_KINDS: Record<
  string,
  {
    needsStop: (order: fhir4.ServiceRequest, endDate: string) => boolean;
    entries: (orders: fhir4.ServiceRequest[], endDate: string) => fhir4.BundleEntry[];
  }
> = {
  "nursing-order": { needsStop: nursingOrderNeedsStop, entries: buildNursingOrderStopEntries },
  "rehab-order": { needsStop: rehabOrderNeedsStop, entries: buildRehabOrderStopEntries },
  "dialysis-order": { needsStop: dialysisOrderNeedsStop, entries: buildDialysisOrderStopEntries },
  "nutrition-guidance-order": { needsStop: nutritionGuidanceOrderNeedsStop, entries: buildNutritionGuidanceOrderStopEntries },
  "medication-guidance-order": { needsStop: medicationGuidanceOrderNeedsStop, entries: buildMedicationGuidanceOrderStopEntries },
};

/** 予約(Appointment)を持つことがある種別。止めるときに予約も取り消す。 */
const APPOINTMENT_KINDS = new Set([
  "rad-order",
  "physio-order",
  "endoscopy-order",
  "treatment-order",
  "transfusion-order",
  "rehab-order",
  "dialysis-order",
  "nutrition-guidance-order",
]);

/** 退院の画面が種別ごとに止めるオーダー。パスのぶんとして重ねて出さない。 */
const DISCHARGE_HANDLED_KINDS = new Set(["injection", "meal-order", ...Object.keys(PERIOD_KINDS)]);

const SETTLED_ORDER_STATUSES = new Set(["completed", "revoked", "entered-in-error"]);
const SETTLED_TASK_STATUSES = new Set(["completed", "cancelled"]);

/** 残っているオーダー 1 件と、止め方。 */
export interface PathwayOrderStop {
  order: fhir4.ServiceRequest;
  kind: OrderSetOrderType;
  taskName: string;
  /** オーダーの開始日。日付未定なら空。 */
  date: string;
  action: "cancel" | "end";
  /** 部門が作業を始めていて、ここからは止められない。 */
  blocked: boolean;
  /** 進み具合(「依頼済」など)。Task を持たない種別は空。 */
  progressLabel: string;
  /** 初めからチェックを入れるか。 */
  checked: boolean;
  task: fhir4.Task | undefined;
}

export interface PathwayOrderStopSource {
  application: PathwayApplicationRecord;
  orders: Map<string, fhir4.ServiceRequest>;
  orderProgress: Map<string, OrderProgress>;
  /** オーダーを指す進捗の Task。 */
  tasks: fhir4.Task[];
}

/** パスのタスクが指すオーダーを、病日の順に 1 件ずつ(続きは最初の病日だけ)。 */
function pathwayOrders({ application, orders }: Pick<PathwayOrderStopSource, "application" | "orders">) {
  const events = [...application.events].sort((a, b) => a.elapsedDays - b.elapsedDays || a.pathStep - b.pathStep);
  const seen = new Set<string>();
  return events.flatMap((event) =>
    event.units.flatMap((unit) =>
      unit.assessments.flatMap((assessment) =>
        assessment.tasks.flatMap((task) =>
          task.orderIds.flatMap((id) => {
            const order = orders.get(id);
            if (!order || seen.has(id)) return [];
            seen.add(id);
            return [{ id, order, task }];
          }),
        ),
      ),
    ),
  );
}

/**
 * パスから出して、まだ済んでいないオーダー。終了日より後に残るものは初めから止める側にし、当日までの未実施と、
 * 続いている指示は選んでもらう(当日のぶんはこれから行うことがあり、パスをやめても患者は入院を続ける)。
 *
 * - 食事は終了日より後に始まるものだけ(出ている食事を止めると食事が無くなる)。
 * - 処方は終了日の前に始まったものを出さない(服用の終わりは処方の側で決める)。退院処方と外来のオーダーは
 *   退院の後に使うものなので、先の日付でも初めからは止めない。
 * - 指導・管理料は算定の記録なので出さない。
 */
export function planPathwayOrderStops(
  source: PathwayOrderStopSource,
  endDate: string,
  { discharged }: { discharged: boolean },
): PathwayOrderStop[] {
  if (!endDate) return [];
  const stops: PathwayOrderStop[] = [];
  for (const { id, order, task: pathwayTask } of pathwayOrders(source)) {
    if (SETTLED_ORDER_STATUSES.has(order.status)) continue;
    const kind = orderKindOf(order);
    if (!kind || !isOrderSetOrderType(kind)) continue;
    const date = orderStartDate(order);
    // 日付未定のオーダーは、いつまでも残るので先のものとして扱う。
    const later = !date || date > endDate;
    const base = { order, kind, taskName: pathwayTask.name, date };
    if (kind === "meal-order") {
      if (later) stops.push({ ...base, action: "cancel", blocked: false, progressLabel: "", checked: true, task: undefined });
      continue;
    }
    if (kind === "radiotherapy-order") {
      const progress = source.orderProgress.get(id);
      if (progress?.completed) continue;
      // 中止日と理由を聞く種別なので、放射線治療の画面で止めてもらう。
      stops.push({ ...base, action: "cancel", blocked: true, progressLabel: progress?.label ?? "", checked: false, task: undefined });
      continue;
    }
    const stopKindOf = STOP_KINDS[kind];
    if (!stopKindOf) continue;
    const task = stopKindOf.byOrderId(source.tasks).get(id);
    const status = stopKindOf.status(task);
    if (SETTLED_TASK_STATUSES.has(status)) continue;
    const progress = source.orderProgress.get(id);
    const performed = Boolean(progress && orderHasPerformed(progress));
    const row = { ...base, task, progressLabel: stopKindOf.display(status) };

    const period = PERIOD_KINDS[kind];
    if (period && (!later || performed)) {
      if (period.needsStop(order, endDate)) stops.push({ ...row, action: "end", blocked: false, checked: discharged });
      continue;
    }
    if (kind === "prescription" && !later && date < endDate) continue;
    const blocked = !stopKindOf.cancellable(status);
    const afterDischarge =
      careSettingOf(order) === "outpatient" || (kind === "prescription" && prescriptionCategoryOf(order) === "discharge");
    stops.push({ ...row, action: "cancel", blocked, checked: later && !blocked && !afterDischarge });
  }
  return stops;
}

/** 退院の後に残るパスのオーダー(退院の画面が種別ごとに止めるものを除く)。初めから止める側のものだけ。 */
export function pathwayStopsAtDischarge(source: PathwayOrderStopSource, dischargeDate: string): PathwayOrderStop[] {
  return planPathwayOrderStops(source, dischargeDate, { discharged: true }).filter(
    (stop) => stop.checked && !DISCHARGE_HANDLED_KINDS.has(stop.kind),
  );
}

/** 先の食事・安静度を中止することで、終わりを延ばす今の食事・安静度。 */
export interface PathwayContinuation {
  order: fhir4.ServiceRequest;
  kind: "meal-order" | "nursing-order";
  taskName: string;
  /** 新しい終わり。無ければ終わりを決めない。 */
  end: MealPoint | string | null;
}

/**
 * パスの食事・安静度は「次の食事・安静度の直前まで」で終わる(§5.1)。先のものを中止すると、その後に何も
 * 出ていない日ができるので、今のものを続ける。残す先のものがあれば、その直前まで。退院(予定)で止めた食事は触らない。
 * 後から始まった指示に置き換わったもの(病棟内フリー → ベッド上安静)は続けない。
 */
export function planPathwayContinuations(
  source: Pick<PathwayOrderStopSource, "application" | "orders">,
  selected: PathwayOrderStop[],
  endDate: string,
): PathwayContinuation[] {
  const cancelled = new Set(selected.filter((s) => s.action === "cancel").map((s) => s.order.id));
  const ended = new Set(selected.filter((s) => s.action === "end").map((s) => s.order.id));
  const active = pathwayOrders(source).filter(({ order }) => order.status === "active");
  const result: PathwayContinuation[] = [];
  /** 終了日までに後から始まり、終わりが同じかそれより後(または終わりなし)の指示があるか。 */
  const replaced = (
    rows: { id: string; order: fhir4.ServiceRequest; start: string }[],
    start: string,
    end: string,
    endOf: (order: fhir4.ServiceRequest) => string,
  ) =>
    rows.some((row) => {
      if (cancelled.has(row.id) || row.start <= start || row.start.slice(0, 10) > endDate) return false;
      const rowEnd = endOf(row.order);
      return !rowEnd || rowEnd >= end;
    });

  const meals = active
    .filter(({ order }) => orderKindOf(order) === "meal-order")
    .map((row) => ({ ...row, start: row.order.occurrenceDateTime ?? "" }));
  const beforeStart = (start: string) =>
    previousMealPoint(start.slice(0, 10), parseMealPoint(start)?.timing ?? DEFAULT_MEAL_TIMING);
  for (const { id, order, task, start } of meals) {
    const end = mealOrderEnd(order);
    if (cancelled.has(id) || !end || mealOrderEndCause(order) || start.slice(0, 10) > endDate) continue;
    const next = meals.some((m) => {
      if (!cancelled.has(m.id)) return false;
      const point = beforeStart(m.start);
      return mealPointKey(point.date, point.timing) === mealPointKeyOf(end);
    });
    if (!next || replaced(meals, start, end, mealOrderEnd)) continue;
    const kept = meals.filter((m) => !cancelled.has(m.id) && m.start > end).sort((a, b) => a.start.localeCompare(b.start))[0];
    result.push({ order, kind: "meal-order", taskName: task.name, end: kept ? beforeStart(kept.start) : null });
  }

  const activities = active
    .filter(({ order, task }) => task.categoryLv1 === "AL" && orderKindOf(order) === "nursing-order")
    .map((row) => ({ ...row, start: orderStartDate(row.order) }));
  for (const { id, order, task, start } of activities) {
    const end = nursingOrderEnd(order);
    if (cancelled.has(id) || ended.has(id) || !end || start > endDate) continue;
    // 次が同じ日の途中のステップから始まるときは、その日まで続く。
    const next = activities.some((a) => cancelled.has(a.id) && (addDays(a.start, -1) === end || a.start === end));
    if (!next || replaced(activities, start, end, nursingOrderEnd)) continue;
    const kept = activities.filter((a) => !cancelled.has(a.id) && a.start > end).sort((a, b) => a.start.localeCompare(b.start))[0];
    result.push({ order, kind: "nursing-order", taskName: task.name, end: kept ? addDays(kept.start, -1) : null });
  }
  return result;
}

function withoutExtension(order: fhir4.ServiceRequest, url: string): fhir4.BundleEntry {
  const extension = (order.extension ?? []).filter((e) => e.url !== url);
  const next: fhir4.ServiceRequest = { ...order, extension: extension.length > 0 ? extension : undefined };
  return { resource: next, request: { method: "PUT", url: `ServiceRequest/${order.id}` } };
}

/** 今の食事・安静度を続けるエントリ。 */
export function pathwayContinuationEntries(continuations: PathwayContinuation[]): fhir4.BundleEntry[] {
  return continuations.map(({ order, kind, end }) => {
    if (kind === "meal-order") {
      return end && typeof end !== "string"
        ? buildMealOrderCloseEntry(order, end.date, end.timing)
        : withoutExtension(order, MEAL_ORDER_END_EXT_URL);
    }
    return typeof end === "string"
      ? buildNursingOrderCloseEntry(order, end)
      : withoutExtension(order, NURSING_ORDER_END_EXT_URL);
  });
}

/** 薬剤行(MedicationRequest)も一緒に中止する種別か。 */
export function stopNeedsMedicationRequests(stop: PathwayOrderStop): boolean {
  return stop.action === "cancel" && (stop.kind === "injection" || stop.kind === "prescription");
}

/** 予約も取り消す種別か。 */
export function stopReleasesAppointments(stop: PathwayOrderStop): boolean {
  return APPOINTMENT_KINDS.has(stop.kind);
}

/** オーダーを中止するエントリ(予約の取り消しは含まない)。medicationRequests は注射・処方の薬剤行。 */
export function pathwayOrderCancelEntries(
  stops: PathwayOrderStop[],
  medicationRequests: fhir4.MedicationRequest[],
): fhir4.BundleEntry[] {
  return stops
    .filter((stop) => stop.action === "cancel" && !stop.blocked)
    .flatMap((stop) => {
      const { order, kind, task } = stop;
      if (kind === "meal-order") return orderCancelEntries(order, true);
      const cancelledTask = STOP_KINDS[kind]?.cancel(task, order);
      if (!cancelledTask) return [];
      const taskEntry: fhir4.BundleEntry = {
        resource: cancelledTask,
        request: task?.id ? { method: "PUT", url: `Task/${task.id}` } : { method: "POST", url: "Task" },
      };
      if (stopNeedsMedicationRequests(stop)) {
        const lines = medicationRequests.filter((mr) => mr.basedOn?.some((ref) => referenceId(ref.reference) === order.id));
        return [taskEntry, ...rxOrderCancelEntries(order, lines, true)];
      }
      if (kind === "nursing-order") return [taskEntry, buildNursingOrderRevokeEntry(order)];
      if (kind === "consult-order") return [taskEntry, buildConsultOrderStatusEntry(order, "revoked")];
      return [taskEntry, ...orderCancelEntries(order, true)];
    });
}

/** 続いているオーダーに終了日を書くエントリ(予約の取り消しは含まない)。 */
export function pathwayOrderEndEntries(stops: PathwayOrderStop[], endDate: string): fhir4.BundleEntry[] {
  return stops
    .filter((stop) => stop.action === "end")
    .flatMap((stop) => PERIOD_KINDS[stop.kind]?.entries([stop.order], endDate) ?? []);
}
