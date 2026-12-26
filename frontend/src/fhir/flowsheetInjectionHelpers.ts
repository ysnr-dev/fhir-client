import { addDays, localDay } from "../lib/dates";
import {
  flowsheetEventAtLabel,
  type FlowsheetMark,
  type FlowsheetMarkKind,
  type FlowsheetMarkRow,
} from "./flowsheetEventHelpers";
import {
  groupInjectionByRp,
  injectionDayOf,
  injectionUsageSummary,
  isInjectionServiceRequest,
  type InjectionRpDisplay,
} from "./injectionHelpers";
import { injectionTaskStatus, injectionTasksByOrderId } from "./injectionTaskHelpers";
import { isInjectionProcedure } from "./injectionPerformHelpers";
import { injectionPerformRecordOf, performedRpNumbers } from "./injectionSlotHelpers";
import { cycleDayLabel, regimenOrderOf } from "./regimenOrderHelpers";
import { referenceId } from "./shared";

// 経過表(温度板)の注射欄。docs/injection-order-design.md §8-D のバックログ。
//
// 紙の温度板は折れ線の下に Rp ごとの行があり、点滴は開始〜終了の横線、ワンショットは
// 点で書く。同じ形を経過表の列に載せる。
//
// 注射のデータの形(調査済み):
//   ServiceRequest  … 1 施行(= 1 日) = 1 件。occurrenceDateTime は**日付のみ**
//    ├ basedOn ← MedicationRequest … 薬剤。RP(混注のまとまり)ごとに用法・投与速度を持ち、
//    │                                開始時刻は dosageInstruction[0].timing.event(複数可)、
//    │                                終了予定はローカル拡張(docs §2.2)
//    ├ focus  ← Task              … 進捗(依頼済/受付済/払出済/実施済/中止)。SR.status を動かすのは中止だけ
//    └ basedOn ← Procedure(ハブ)  … 実施記録。performedPeriod の start/end(end は任意)
//                └ partOf ← MedicationAdministration … 薬剤ごとの実施

/** 経過表が注射を組み立てるのに要るリソース一式。 */
export interface FlowsheetInjectionData {
  orders: fhir4.ServiceRequest[];
  medicationRequests: fhir4.MedicationRequest[];
  tasks: fhir4.Task[];
  procedures: fhir4.Procedure[];
  administrations: fhir4.MedicationAdministration[];
}

const MARK_LABELS: Record<FlowsheetMarkKind, string> = {
  planned: "予定",
  performed: "実施",
  stopped: "途中で中止",
  "not-done": "実施せず",
  cancelled: "中止",
};

/** 薬剤名を「・」で連結。長さは表示側(CSS の省略)に任せる。 */
export function injectionMedicineLabel(rp: InjectionRpDisplay): string {
  return rp.medicines.map((medicine) => medicine.name).filter(Boolean).join("・");
}

/** 行のキー。薬剤の組が同じでも、用法種別・経路が違えば別の行にする。注射カレンダーと共用。 */
export function injectionRowKeyOf(rp: InjectionRpDisplay): string {
  return [injectionMedicineLabel(rp), rp.usageTypeDisplay ?? "", rp.routeDisplay ?? ""].join("/");
}

/** 実施記録の状態 → 印の種類。 */
function markKindOfProcedure(status: string | undefined): FlowsheetMarkKind {
  if (status === "stopped") return "stopped";
  if (status === "not-done") return "not-done";
  return "performed";
}

/** 印の 1 行(一覧モーダル用)。 */
function markEvent(
  kind: FlowsheetMarkKind,
  at: string,
  end: string | undefined,
  label: string,
  srId: string,
): FlowsheetMark["event"] {
  return {
    at,
    kind: "injection",
    label: MARK_LABELS[kind],
    name: MARK_LABELS[kind],
    detail: [label, end ? `〜${flowsheetTimeLabel(end)}` : ""].filter(Boolean).join(" "),
    target: { kind: "injection", id: srId },
  };
}

/**
 * 「薬剤の組 × 時系列」の行を組み立てる。
 *
 * 予定は RP の開始〜終了(無ければその日)、実施はハブ Procedure の期間で、その実施が
 * 対象にした RP の行に付ける(RP の中のどの薬剤を入れたかまでは経過表では分けない)。
 */
export function buildInjectionRows(data: FlowsheetInjectionData): FlowsheetMarkRow[] {
  const orders = data.orders.filter(isInjectionServiceRequest);
  if (orders.length === 0) return [];

  const taskByOrderId = injectionTasksByOrderId(data.tasks);
  const mrsByOrderId = new Map<string, fhir4.MedicationRequest[]>();
  for (const mr of data.medicationRequests) {
    const orderId = referenceId(mr.basedOn?.[0]?.reference);
    if (!orderId) continue;
    const list = mrsByOrderId.get(orderId);
    if (list) list.push(mr);
    else mrsByOrderId.set(orderId, [mr]);
  }

  // 実施記録(ハブ)をオーダーごとに。取消済み(誤登録)は出さない。
  const proceduresByOrderId = new Map<string, fhir4.Procedure[]>();
  for (const procedure of data.procedures) {
    if (!isInjectionProcedure(procedure) || procedure.status === "entered-in-error") continue;
    const orderId = referenceId(procedure.basedOn?.[0]?.reference);
    if (!orderId) continue;
    const list = proceduresByOrderId.get(orderId);
    if (list) list.push(procedure);
    else proceduresByOrderId.set(orderId, [procedure]);
  }

  // 古い日から並べる(列と同じ向き)。同じ行キーは初出の順で上から。
  const sorted = [...orders].sort((a, b) => injectionDayOf(a).localeCompare(injectionDayOf(b)));
  const rows = new Map<string, FlowsheetMarkRow>();

  for (const order of sorted) {
    const srId = order.id ?? "";
    const day = injectionDayOf(order);
    if (!srId || !day) continue;
    const status = injectionTaskStatus(taskByOrderId.get(srId));
    const cancelled = status === "cancelled";
    const performs = proceduresByOrderId.get(srId) ?? [];
    // 化学療法の日オーダーは、行にレジメン名、印にクールと Day を添える(chemo-regimen-design.md §7.6 E-10)。
    const regimen = regimenOrderOf(order);
    const regimenLabel = regimen ? `${regimen.name} ${cycleDayLabel(regimen)}` : "";

    const mrs = mrsByOrderId.get(srId) ?? [];
    const performedRps = performs.map(
      (procedure) => performedRpNumbers(injectionPerformRecordOf(procedure, data.administrations), mrs),
    );
    for (const rp of groupInjectionByRp(mrs)) {
      const key = injectionRowKeyOf(rp);
      const label = injectionMedicineLabel(rp);
      if (!label) continue;
      const usage = injectionUsageSummary(rp);
      let row = rows.get(key);
      if (!row) {
        row = { key, label, title: [label, usage].filter(Boolean).join("\n"), marks: [] };
        rows.set(key, row);
      }
      if (regimen && !(row.tag ?? "").split("・").includes(regimen.name)) {
        row.tag = [row.tag, regimen.name].filter(Boolean).join("・");
        row.title = [row.tag, label, usage].filter(Boolean).join("\n");
      }

      // 予定。時刻はローカルの HH:mm なので、その日と組んで日時にする。終了が
      // 開始以下なら翌日(夜からの持続点滴)。時刻が無ければその日 1 件だけ置く。
      const planned =
        rp.times.length > 0
          ? rp.times.map((time) => ({
              at: `${day}T${time.start}`,
              end: time.end
                ? `${time.end > time.start ? day : addDays(day, 1)}T${time.end}`
                : undefined,
            }))
          : [{ at: day, end: undefined }];
      for (const { at, end } of planned) {
        const kind: FlowsheetMarkKind = cancelled ? "cancelled" : "planned";
        row.marks.push({
          at,
          end,
          kind,
          groupId: srId,
          title: [
            `${MARK_LABELS[kind]} ${flowsheetTimeLabel(at)}${end ? `〜${flowsheetTimeLabel(end)}` : ""}`,
            regimenLabel,
            label,
            usage,
          ]
            .filter(Boolean)
            .join(" "),
          event: markEvent(kind, at, end, [regimenLabel, label].filter(Boolean).join(" "), srId),
        });
      }

      // 実施。終了が記録されていればバーになる。
      for (const [index, procedure] of performs.entries()) {
        if (!performedRps[index].includes(rp.rpNumber)) continue;
        const start = procedure.performedPeriod?.start ?? procedure.performedDateTime;
        if (!start) continue;
        const kind = markKindOfProcedure(procedure.status);
        const end = procedure.performedPeriod?.end;
        row.marks.push({
          at: start,
          end,
          kind,
          groupId: srId,
          title: [
            `${MARK_LABELS[kind]} ${flowsheetTimeLabel(start)}${end ? `〜${flowsheetTimeLabel(end)}` : ""}`,
            regimenLabel,
            label,
          ]
            .filter(Boolean)
            .join(" "),
          event: markEvent(kind, start, end, [regimenLabel, label].filter(Boolean).join(" "), srId),
        });
      }
    }
  }

  return [...rows.values()].filter((row) => row.marks.length > 0);
}

/** 印の日時を「MM/DD HH:mm」にする。日付だけの値は日付のみ。 */
export function flowsheetTimeLabel(at: string): string {
  return flowsheetEventAtLabel(at) || localDay(at);
}
