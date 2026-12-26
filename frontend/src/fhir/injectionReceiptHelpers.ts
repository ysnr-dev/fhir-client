import {
  groupInjectionByRp,
  injectionDayOf,
  injectionTimesLabel,
  injectionUsageSummary,
  isInjectionServiceRequest,
} from "./injectionHelpers";
import { injectionTasksByOrderId, injectionTaskStatus } from "./injectionTaskHelpers";
import { withTaskOwner } from "./nursingTaskHelpers";
import { orderRequester } from "./orderHeader";
import { regimenOrderLabel, regimenOrderOf } from "./regimenOrderHelpers";
import { referenceId } from "./shared";
import { createTaskHelpers } from "./taskHelpers";

// 注射の指示受け(docs/injection-order-design.md §7.2)。
//
//   ServiceRequest(1 日 1 オーダー) ← focus ── Task(指示受け)  owner = 受けた看護師
//
// 薬剤部の進捗(task-code|injection)とは別の Task。受けたときに作り、受けたオーダーの版
// (meta.versionId)を input に残す。変更・中止・投与日の移動でオーダーの版が進むと版が合わなくなり、
// 書き込む側が何もしなくても未受けに戻る。

export const INJECTION_RECEIPT_TASK_CODE = { code: "injection-receipt", display: "注射の指示受け" };

const VERSION_INPUT = "オーダーの版";

const helpers = createTaskHelpers<"accepted">({
  taskCode: INJECTION_RECEIPT_TASK_CODE,
  statusOptions: [{ code: "accepted", display: "指示受け済" }],
});

export const injectionReceiptsByOrderId = helpers.tasksByOrderId;

/** 今のオーダーを受けたことを残す Task。前に受けていれば書き直す。 */
export function injectionReceiptEntry(
  order: fhir4.ServiceRequest,
  existing: fhir4.Task | undefined,
  owner: { practitionerId: string; display: string },
): fhir4.BundleEntry {
  const task: fhir4.Task = {
    ...withTaskOwner(helpers.buildTaskUpdate(existing, order, "accepted"), owner),
    input: [{ type: { text: VERSION_INPUT }, valueString: order.meta?.versionId ?? "" }],
  };
  return {
    resource: task,
    request: existing?.id ? { method: "PUT", url: `Task/${existing.id}` } : { method: "POST", url: "Task" },
  };
}

/**
 * pending   … まだ誰も受けていない
 * changed   … 受けた後に変更された
 * cancelled … 受けた後に中止された
 * accepted  … 今の指示を受けている
 */
export type InjectionReceiptState = "pending" | "changed" | "cancelled" | "accepted";

export const INJECTION_RECEIPT_LABELS: Record<InjectionReceiptState, string> = {
  pending: "未指示受け",
  changed: "変更あり",
  cancelled: "中止あり",
  accepted: "指示受け済",
};

/**
 * 指示受けの状態。受ける必要が無いもの(受けないまま中止された・受けないまま施用が済んだ・
 * 誤登録)は null。
 */
export function injectionReceiptState(
  order: fhir4.ServiceRequest,
  receipt: fhir4.Task | undefined,
  progress: fhir4.Task | undefined,
): InjectionReceiptState | null {
  if (order.status === "entered-in-error") return null;
  const received = receipt?.input?.find((input) => input.type?.text === VERSION_INPUT)?.valueString;
  if (receipt && received === order.meta?.versionId) return "accepted";
  if (injectionTaskStatus(progress) === "completed") return null;
  if (order.status === "revoked") return receipt ? "cancelled" : null;
  return receipt ? "changed" : "pending";
}

export function needsInjectionReceipt(state: InjectionReceiptState | null): boolean {
  return state !== null && state !== "accepted";
}

/** 指示受けの一覧の 1 行。同じ束ねで内容と状態が同じ日をまとめる(連日の注射を 1 回で受けるため)。 */
export interface InjectionReceiptRow {
  key: string;
  patientId: string;
  state: InjectionReceiptState;
  /** 中止した注射か。 */
  revoked: boolean;
  orders: { order: fhir4.ServiceRequest; receipt: fhir4.Task | undefined }[];
  /** 「12/26〜12/29(4日分)」。 */
  days: string;
  rps: { medicines: string[]; usage: string }[];
  /** 化学療法の投与日なら「mFOLFOX6 C1 Day1」。 */
  regimen: string;
  departmentId: string;
  requesterName: string;
  /** 受けた人。受けていなければ空。 */
  ownerName: string;
}

function shortDay(day: string): string {
  const [, month, date] = day.split("-");
  return `${Number(month)}/${Number(date)}`;
}

function daysLabel(days: string[]): string {
  const [first, last] = [days[0], days[days.length - 1]];
  return first === last ? shortDay(first) : `${shortDay(first)}〜${shortDay(last)}(${days.length}日分)`;
}

export function injectionReceiptRows(data: {
  orders: fhir4.ServiceRequest[];
  medicationRequests: fhir4.MedicationRequest[];
  tasks: fhir4.Task[];
}): InjectionReceiptRow[] {
  const receipts = injectionReceiptsByOrderId(data.tasks);
  const progress = injectionTasksByOrderId(data.tasks);
  const mrsByOrderId = new Map<string, fhir4.MedicationRequest[]>();
  for (const mr of data.medicationRequests) {
    const id = referenceId(mr.basedOn?.[0]?.reference) ?? "";
    mrsByOrderId.set(id, [...(mrsByOrderId.get(id) ?? []), mr]);
  }

  const rows = new Map<string, InjectionReceiptRow>();
  const orders = data.orders
    .filter(isInjectionServiceRequest)
    .sort((a, b) => injectionDayOf(a).localeCompare(injectionDayOf(b)));
  for (const order of orders) {
    const id = order.id ?? "";
    const receipt = receipts.get(id);
    const state = injectionReceiptState(order, receipt, progress.get(id));
    if (!state) continue;
    const patientId = referenceId(order.subject?.reference) ?? "";
    const rps = groupInjectionByRp(mrsByOrderId.get(id) ?? []).map((rp) => ({
      medicines: rp.medicines.map((m) => (m.dose != null ? `${m.name} ${m.dose}${m.unit ?? ""}` : m.name)),
      usage: [injectionUsageSummary(rp), injectionTimesLabel(rp.times), rp.usageComment].filter(Boolean).join(" "),
    }));
    const ownerName = state === "accepted" ? (receipt?.owner?.display ?? "") : "";
    const revoked = order.status === "revoked";
    const regimen = regimenOrderOf(order) ? regimenOrderLabel(order) : "";
    const key = JSON.stringify([patientId, order.requisition?.value ?? id, state, revoked, ownerName, regimen, rps]);
    const row = rows.get(key);
    if (row) {
      row.orders.push({ order, receipt });
      continue;
    }
    const requester = orderRequester(order);
    rows.set(key, {
      key,
      patientId,
      state,
      revoked,
      orders: [{ order, receipt }],
      days: "",
      rps,
      regimen,
      departmentId: requester.departmentId,
      requesterName: requester.practitionerName,
      ownerName,
    });
  }
  return [...rows.values()].map((row) => ({
    ...row,
    days: daysLabel(row.orders.map(({ order }) => injectionDayOf(order))),
  }));
}

/** 患者 id → 指示受けが要る行の数。 */
export function injectionReceiptPendingCounts(rows: InjectionReceiptRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (needsInjectionReceipt(row.state)) counts.set(row.patientId, (counts.get(row.patientId) ?? 0) + 1);
  }
  return counts;
}
