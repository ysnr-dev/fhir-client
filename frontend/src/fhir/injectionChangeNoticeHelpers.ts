import { injectionContentDiff } from "./injectionCalendarHelpers";
import { groupInjectionByRp, injectionDayOf, isInjectionServiceRequest } from "./injectionHelpers";
import {
  injectionTasksByOrderId,
  injectionTaskStatus,
  injectionTaskStatusDisplay,
  type InjectionTaskStatus,
} from "./injectionTaskHelpers";
import {
  buildCancelledNotificationTask,
  buildNotificationTask,
  hasTaskCode,
  notificationTaskEntry,
  taskInputOf,
  taskInputsOf,
  taskOwnerName,
  taskPatientId,
  type NotificationRowBase,
} from "./notificationHelpers";
import { referenceId, referenceIdOfType } from "./shared";

// 薬剤部への注射の変更連絡の通知(docs/injection-order-design.md §7.1)。
//
// 薬剤部が受け付けた後(受付済・照会中・払出済)に注射が変更・中止・削除されたら、薬剤部のチーム
// (CareTeam、種別 pharmacy)に知らせ、返品・再払出につなげる。注射は 1 日 1 オーダーなので連絡も
// 1 日 1 件で、未対応のものがあれば出し直す。チームが登録されていない施設では作らない。

export const INJECTION_CHANGE_NOTICE_TASK_CODE = {
  code: "injection-change-notice",
  display: "注射の変更連絡",
};

/** 対応済みにしたときに通知へ残す文。 */
export const INJECTION_CHANGE_NOTICE_NOTE = "注射の変更連絡を確認しました。";

export type InjectionChange = "changed" | "cancelled" | "deleted";

const CHANGE_LABELS: Record<InjectionChange, string> = { changed: "変更", cancelled: "中止", deleted: "削除" };

const CHANGE_INPUT = "連絡の種類";
const STAGE_INPUT = "薬剤部の進捗";
const CONTENT_INPUT = "内容";
const DAY_INPUT = "注射日";

/** 薬剤部が受け付けていて、まだ施用していない進捗。 */
export function isReceivedByPharmacy(status: InjectionTaskStatus): boolean {
  return status === "accepted" || status === "on-hold" || status === "in-progress";
}

/** Bundle が書き換える・消す注射オーダー(id → 書き換えた後のオーダー。消すものは null)。 */
export function injectionWritesOf(bundle: fhir4.Bundle): Map<string, fhir4.ServiceRequest | null> {
  const writes = new Map<string, fhir4.ServiceRequest | null>();
  for (const { resource, request } of bundle.entry ?? []) {
    if (request?.method === "PUT" && resource?.resourceType === "ServiceRequest") {
      const order = resource as fhir4.ServiceRequest;
      if (order.id && isInjectionServiceRequest(order)) writes.set(order.id, order);
    }
    // 消すオーダーの種別は Bundle からは分からない。保存済みのオーダーを読んで見分ける。
    const deleted = request?.method === "DELETE" ? request.url.match(/^ServiceRequest\/([^/?]+)$/)?.[1] : undefined;
    if (deleted) writes.set(deleted, null);
  }
  return writes;
}

/** 書き込む前の、保存済みのオーダーと薬剤・Task。 */
export interface StoredInjections {
  orders: fhir4.ServiceRequest[];
  medicationRequests: fhir4.MedicationRequest[];
  tasks: fhir4.Task[];
}

function openNoticeOf(tasks: fhir4.Task[], orderId: string): fhir4.Task | undefined {
  return tasks.find(
    (task) =>
      hasTaskCode(task, INJECTION_CHANGE_NOTICE_TASK_CODE.code) &&
      task.status === "requested" &&
      task.focus?.reference === `ServiceRequest/${orderId}`,
  );
}

function medicineLines(medicationRequests: fhir4.MedicationRequest[]): string[] {
  return groupInjectionByRp(medicationRequests).flatMap((rp) =>
    rp.medicines.map((m) => (m.dose != null ? `${m.name} ${m.dose}${m.unit ?? ""}` : m.name)),
  );
}

/** Bundle に添える連絡。team が無ければ、連絡の取り下げだけを返す。 */
export function injectionChangeNoticeEntries(
  bundle: fhir4.Bundle,
  stored: StoredInjections,
  team: fhir4.Reference | undefined,
  requester: { practitionerId: string; display: string } | undefined,
): fhir4.BundleEntry[] {
  const writes = injectionWritesOf(bundle);
  const progress = injectionTasksByOrderId(stored.tasks);
  const nextLines = (bundle.entry ?? [])
    .map((entry) => entry.resource)
    .filter((r): r is fhir4.MedicationRequest => r?.resourceType === "MedicationRequest");

  return stored.orders.flatMap((order): fhir4.BundleEntry[] => {
    const id = order.id ?? "";
    if (!writes.has(id) || !isInjectionServiceRequest(order)) return [];
    const next = writes.get(id) ?? null;
    const existing = openNoticeOf(stored.tasks, id);

    // 中止取消。中止の連絡がまだ見られていなければ取り下げる。
    if (order.status === "revoked" && next?.status === "active") {
      return existing ? [notificationTaskEntry(buildCancelledNotificationTask(existing), existing.id)] : [];
    }
    const status = injectionTaskStatus(progress.get(id));
    const patientId = referenceIdOfType(order.subject?.reference, "Patient");
    if (!team?.reference || !patientId || !isReceivedByPharmacy(status)) return [];

    const change: InjectionChange = !next ? "deleted" : next.status === "revoked" ? "cancelled" : "changed";
    const before = stored.medicationRequests.filter((mr) => referenceId(mr.basedOn?.[0]?.reference) === id);
    const day = injectionDayOf(order);
    let content = medicineLines(before);
    if (change === "changed" && next) {
      const after = nextLines.filter((mr) => referenceId(mr.basedOn?.[0]?.reference) === id);
      const nextDay = injectionDayOf(next);
      const diff = [
        ...(nextDay !== day ? [`注射日: ${day} → ${nextDay}`] : []),
        ...(after.length > 0 ? injectionContentDiff(before, after) : []),
      ];
      // 見られていない変更が続いたときは、前の変更も残す。
      const earlier =
        existing && taskInputOf(existing, CHANGE_INPUT)?.valueString === CHANGE_LABELS.changed
          ? taskInputsOf(existing, CONTENT_INPUT).map((input) => input.valueString ?? "")
          : [];
      if (diff.length + earlier.length > 0) content = [...new Set([...earlier, ...diff])];
    }

    const stage = injectionTaskStatusDisplay(status);
    // 消えるオーダーは指せないので患者を指す(このオーダーあての未対応の連絡は、オーダーと一緒に消える)。
    const reissued = change === "deleted" ? undefined : existing;
    const orderReference = change === "deleted" ? undefined : { reference: `ServiceRequest/${id}` };
    const task = buildNotificationTask(
      {
        code: INJECTION_CHANGE_NOTICE_TASK_CODE,
        // 払い出した薬は病棟にあるので、施用される前に引き取りと再払出が要る。
        severity: status === "in-progress" ? "caution" : "info",
        focusReference: orderReference?.reference ?? `Patient/${patientId}`,
        patientId,
        owner: team,
        requester: requester
          ? { reference: `Practitioner/${requester.practitionerId}`, display: requester.display }
          : undefined,
        basedOn: orderReference ? [orderReference] : undefined,
        description: `${stage}の注射の${CHANGE_LABELS[change]}(${day}): ${content.join("、")}`,
        input: [
          { type: { text: CHANGE_INPUT }, valueString: CHANGE_LABELS[change] },
          { type: { text: STAGE_INPUT }, valueString: stage },
          ...content.map((line) => ({ type: { text: CONTENT_INPUT }, valueString: line })),
          { type: { text: DAY_INPUT }, valueDate: day },
        ],
      },
      reissued,
    );
    if (order.encounter) task.encounter = order.encounter;
    return [notificationTaskEntry(task, reissued?.id)];
  });
}

export interface InjectionChangeNoticeRow extends NotificationRowBase {
  /** 削除されたオーダーの連絡では空。 */
  orderId: string;
  /** 「払出済の中止」。 */
  reason: string;
  content: string;
  day: string;
}

export function injectionChangeNoticeRowOf(
  task: fhir4.Task,
  patient: fhir4.Patient | undefined,
): InjectionChangeNoticeRow {
  const change = taskInputOf(task, CHANGE_INPUT)?.valueString ?? "";
  const stage = taskInputOf(task, STAGE_INPUT)?.valueString ?? "";
  return {
    task,
    patient,
    patientId: taskPatientId(task),
    authoredOn: task.authoredOn ?? "",
    ownerName: taskOwnerName(task),
    orderId: referenceIdOfType(task.focus?.reference, "ServiceRequest") ?? "",
    reason: [stage, change].filter(Boolean).join("の"),
    content: taskInputsOf(task, CONTENT_INPUT)
      .map((input) => input.valueString ?? "")
      .join("、"),
    day: taskInputOf(task, DAY_INPUT)?.valueDate ?? "",
  };
}
