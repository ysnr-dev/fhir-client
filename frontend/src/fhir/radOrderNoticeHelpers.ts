import {
  buildNotificationTask,
  hasTaskCode,
  notificationTaskEntry,
  taskInputOf,
  taskOwnerName,
  taskPatientId,
  type NotificationRowBase,
} from "./notificationHelpers";
import { entryLabel, isRadServiceRequest, orderEntries, radOrderItems, summarizeRadOrder } from "./radOrderHelpers";
import { orderDay } from "./shared";

// 放射線部への連絡の通知(docs/rad-result-design.md §10.3)。
//
// 宛先は個人ではなく放射線部のチーム(CareTeam、種別 radiology)。メンバーの通知に並び、誰か 1 人が
// 確認すれば全員の一覧から消える。出すのは、放射線検査一覧を見ているだけでは気づきにくい 2 つ:
//   - 至急オーダーの登録
//   - 受付済のオーダーの変更(受け付けたあとで撮影内容が変わった)
// チームが登録されていない施設では通知を作らない。

export const RAD_ORDER_NOTICE_TASK_CODE = {
  code: "rad-order-notice",
  display: "放射線オーダー連絡",
};

/** 対応済みにしたときに通知へ残す文。 */
export const RAD_ORDER_NOTICE_NOTE = "放射線オーダーの連絡を確認しました。";

export type RadOrderNoticeReason = "urgent" | "changed";

const REASON_LABELS: Record<RadOrderNoticeReason, string> = {
  urgent: "至急オーダー",
  changed: "受付後の変更",
};

const REASON_INPUT = "連絡の種類";
const CONTENT_INPUT = "撮影内容";
const DAY_INPUT = "撮影日";

export function isRadOrderNoticeTask(task: fhir4.Task): boolean {
  return hasTaskCode(task, RAD_ORDER_NOTICE_TASK_CODE.code);
}

interface NoticeSource {
  reason: RadOrderNoticeReason;
  order: fhir4.ServiceRequest;
  /** オーダーの明細(撮影内容の表示に使う)。 */
  itemRequests: fhir4.ServiceRequest[];
  /** オーダーの参照。同じ transaction で作るなら urn:uuid(上流が解決する)。 */
  orderReference: string;
  /** 宛先の放射線部のチーム。 */
  team: fhir4.Reference;
  /** 通知を発生させた人(登録・変更した人)。 */
  requester?: { practitionerId: string; display: string };
  /** このオーダーの未対応の連絡。あれば出し直す(同じオーダーの連絡を積み重ねない)。 */
  existing?: fhir4.Task;
}

export function radOrderNoticeEntry(source: NoticeSource): fhir4.BundleEntry | null {
  const patientId = source.order.subject?.reference?.split("/").pop() ?? "";
  if (!patientId || !source.team.reference) return null;
  const content = orderEntries(radOrderItems(source.order, source.itemRequests))
    .map(entryLabel)
    .join("、");
  const day = source.order.occurrenceDateTime ? orderDay(source.order) : "";
  // 至急の連絡が未対応のまま変更されたときは、至急であることを消さない。
  const stillUrgent =
    source.reason === "changed" &&
    source.existing !== undefined &&
    taskInputOf(source.existing, REASON_INPUT)?.valueString?.startsWith(REASON_LABELS.urgent) === true;
  const reasonLabel = stillUrgent ? `${REASON_LABELS.urgent}(${REASON_LABELS.changed})` : REASON_LABELS[source.reason];
  const task = buildNotificationTask(
    {
      code: RAD_ORDER_NOTICE_TASK_CODE,
      // 至急は撮影の段取りが要るので順番を上げる。変更は一覧で内容を見直せば足りる。
      severity: source.reason === "urgent" || stillUrgent ? "caution" : "info",
      focusReference: source.orderReference,
      patientId,
      owner: source.team,
      requester: source.requester
        ? { reference: `Practitioner/${source.requester.practitionerId}`, display: source.requester.display }
        : undefined,
      basedOn: [{ reference: source.orderReference }],
      description: `${reasonLabel}: ${content || "放射線検査"}`,
      input: [
        { type: { text: REASON_INPUT }, valueString: reasonLabel },
        { type: { text: CONTENT_INPUT }, valueString: content },
        ...(day ? [{ type: { text: DAY_INPUT }, valueDate: day }] : []),
      ],
    },
    source.existing,
  );
  if (source.order.encounter) task.encounter = source.order.encounter;
  return notificationTaskEntry(task, source.existing?.id);
}

/**
 * 登録の Bundle に、至急の放射線検査オーダーの連絡を足す。即実施のオーダー(同じ Bundle に
 * 実施済の進捗がある)は、撮り終えているので連絡しない。
 */
export function withRadUrgentNotices(
  bundle: fhir4.Bundle,
  team: fhir4.Reference | undefined,
  requester: NoticeSource["requester"],
): fhir4.Bundle {
  if (!team) return bundle;
  const entries = bundle.entry ?? [];
  const requests = entries
    .map((entry) => entry.resource)
    .filter((resource): resource is fhir4.ServiceRequest => resource?.resourceType === "ServiceRequest");
  const performed = new Set(
    entries.flatMap((entry) =>
      entry.resource?.resourceType === "Task" && (entry.resource as fhir4.Task).status === "completed"
        ? [(entry.resource as fhir4.Task).focus?.reference ?? ""]
        : [],
    ),
  );
  const notices = entries.flatMap((entry) => {
    const order = entry.resource as fhir4.ServiceRequest | undefined;
    if (!entry.fullUrl || order?.resourceType !== "ServiceRequest") return [];
    if (!isRadServiceRequest(order) || order.basedOn?.length) return [];
    if (!summarizeRadOrder(order).urgent || performed.has(entry.fullUrl)) return [];
    // 明細は親を fullUrl で指している。
    const itemRequests = requests.filter((request) =>
      request.basedOn?.some((reference) => reference.reference === entry.fullUrl),
    );
    const notice = radOrderNoticeEntry({
      reason: "urgent",
      // 明細の親の突き合わせは参照の末尾で行うので、採番前は fullUrl を id として渡す。
      order: { ...order, id: entry.fullUrl },
      itemRequests,
      orderReference: entry.fullUrl,
      team,
      requester,
    });
    return notice ? [notice] : [];
  });
  return notices.length > 0 ? { ...bundle, entry: [...entries, ...notices] } : bundle;
}

export interface RadOrderNoticeRow extends NotificationRowBase {
  orderId: string;
  reason: string;
  content: string;
  day: string;
}

export function radOrderNoticeRowOf(task: fhir4.Task, patient: fhir4.Patient | undefined): RadOrderNoticeRow {
  return {
    task,
    patient,
    patientId: taskPatientId(task),
    authoredOn: task.authoredOn ?? "",
    ownerName: taskOwnerName(task),
    orderId: task.focus?.reference?.match(/^ServiceRequest\/(.+)$/)?.[1] ?? "",
    reason: taskInputOf(task, REASON_INPUT)?.valueString ?? "",
    content: taskInputOf(task, CONTENT_INPUT)?.valueString ?? "",
    day: taskInputOf(task, DAY_INPUT)?.valueDate ?? "",
  };
}
