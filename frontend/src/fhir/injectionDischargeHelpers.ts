import { groupInjectionByRp, injectionDayOf } from "./injectionHelpers";
import {
  assignInjectionSlots,
  injectionPerformRecordOf,
} from "./injectionSlotHelpers";
import { isInjectionProcedure } from "./injectionPerformHelpers";
import {
  buildInjectionTaskUpdate,
  canCancelInjection,
  injectionTasksByOrderId,
  injectionTaskStatus,
} from "./injectionTaskHelpers";
import { regimenOrderOf } from "./regimenOrderHelpers";
import { rxOrderCancelEntries } from "./rxTaskHelpers";
import { careSettingOf, referenceId } from "./shared";

// 退院で止める注射(docs/injection-order-design.md §4.4)。注射は 1 日 1 オーダーなので、リハビリの
// ように終了日を入れるのではなく、退院の後に残る日を 1 件ずつ中止にする。

/** 退院で止める注射 1 日分。 */
export interface DischargeInjection {
  serviceRequest: fhir4.ServiceRequest;
  medicationRequests: fhir4.MedicationRequest[];
  task?: fhir4.Task;
}

export interface DischargeInjections {
  injections: DischargeInjection[];
  /** 化学療法の投与日。外来で続けることがあるので、ふつうの注射と分けて選ばせる。 */
  regimenDays: DischargeInjection[];
}

/**
 * 退院の後に残る入院の注射。退院日より後の日と、退院日のうち開始時刻がすべて退院時刻より後の日。
 * 外来の注射と、実施記録のある日・実施済・中止の日は止めない。退院日で開始時刻の無い注射は、
 * 退院までに施用したかが分からないので止めない。
 */
export function injectionsAfterDischarge(
  data: {
    orders: fhir4.ServiceRequest[];
    medicationRequests: fhir4.MedicationRequest[];
    tasks: fhir4.Task[];
    procedures: fhir4.Procedure[];
  },
  /** 退院日時(YYYY-MM-DDTHH:mm)。 */
  dischargeAt: string,
): DischargeInjections {
  const [date, time] = [dischargeAt.slice(0, 10), dischargeAt.slice(11, 16)];
  const tasks = injectionTasksByOrderId(data.tasks);
  const performed = new Set(
    data.procedures
      .filter((p) => isInjectionProcedure(p) && injectionPerformRecordOf(p, []).counted && p.status !== "entered-in-error")
      .flatMap((p) => (p.basedOn ?? []).map((ref) => referenceId(ref.reference))),
  );

  const result: DischargeInjections = { injections: [], regimenDays: [] };
  if (!date) return result;
  const orders = [...data.orders].sort((a, b) => injectionDayOf(a).localeCompare(injectionDayOf(b)));
  for (const serviceRequest of orders) {
    const task = tasks.get(serviceRequest.id ?? "");
    if (careSettingOf(serviceRequest) !== "inpatient" || serviceRequest.status !== "active") continue;
    if (!canCancelInjection(injectionTaskStatus(task)) || performed.has(serviceRequest.id)) continue;
    const medicationRequests = data.medicationRequests.filter(
      (mr) => referenceId(mr.basedOn?.[0]?.reference) === serviceRequest.id,
    );
    const day = injectionDayOf(serviceRequest);
    const { slots } = assignInjectionSlots(medicationRequests, []);
    const later = day > date || (day === date && slots.length > 0 && slots.every((slot) => slot.time > time));
    if (!later) continue;
    const target = { serviceRequest, medicationRequests, task };
    (regimenOrderOf(serviceRequest) ? result.regimenDays : result.injections).push(target);
  }
  return result;
}

/** 注射を中止にするエントリ(カルテの「中止」と同じ書き込み)。 */
export function injectionStopEntries(targets: DischargeInjection[]): fhir4.BundleEntry[] {
  return targets.flatMap(({ serviceRequest, medicationRequests, task }) => [
    {
      resource: buildInjectionTaskUpdate(task, serviceRequest, "cancelled"),
      request: task?.id
        ? { method: "PUT" as const, url: `Task/${task.id}` }
        : { method: "POST" as const, url: "Task" },
    },
    ...rxOrderCancelEntries(serviceRequest, medicationRequests, true),
  ]);
}

/** 退院の画面に出す 1 行。同じ束ね・同じ内容の日をまとめる(「12/27〜12/30(4日分) セファゾリン」)。 */
export function dischargeInjectionLines(targets: DischargeInjection[]): string[] {
  const groups = new Map<string, string[]>();
  for (const { serviceRequest, medicationRequests } of targets) {
    const medicines = groupInjectionByRp(medicationRequests)
      .flatMap((rp) => rp.medicines.map((medicine) => medicine.name))
      .filter(Boolean)
      .join("、");
    const regimen = regimenOrderOf(serviceRequest);
    const key = `${serviceRequest.requisition?.value ?? serviceRequest.id}\n${[regimen?.name, medicines].filter(Boolean).join(" ")}`;
    groups.set(key, [...(groups.get(key) ?? []), injectionDayOf(serviceRequest)]);
  }
  const label = (day: string) => day.slice(5).replace("-", "/");
  return [...groups].map(([key, days]) => {
    const period = days.length > 1 ? `${label(days[0])}〜${label(days[days.length - 1])}(${days.length}日分)` : label(days[0]);
    return `${period} ${key.slice(key.indexOf("\n") + 1)}`;
  });
}
