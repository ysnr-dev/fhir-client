import { addDays, localDay, nowDateTimeInput } from "../lib/dates";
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
import { infusionStepDisplay, infusionSteps, type InfusionStep } from "./injectionInfusionHelpers";
import { infusionPeriodOf, injectionPerformsByOrderId, type InjectionPerformDisplay } from "./injectionPerformHelpers";
import { performedRpNumbers } from "./injectionSlotHelpers";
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

/** 投与中の施用の印の名前。 */
export const INJECTION_RUNNING_LABEL = "投与中";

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
  name: string,
  at: string,
  end: string | undefined,
  label: string,
  srId: string,
): FlowsheetMark["event"] {
  return {
    at,
    kind: "injection",
    label: name,
    name,
    detail: [label, end ? `〜${flowsheetTimeLabel(end)}` : ""].filter(Boolean).join(" "),
    target: { kind: "injection", id: srId },
  };
}

/** 実施 1 回の印。 */
interface PerformMark {
  at: string;
  end: string | undefined;
  /** 帯を描くか。中断は時刻だけを印にし、帯を切る。 */
  bar: boolean;
  /** いまも続いているか。帯は now まで伸ばすが、終わりの時刻は出さない。 */
  ongoing: boolean;
  kind: FlowsheetMarkKind;
  name: string;
  /** 投与速度・理由。 */
  note: string;
}

/**
 * 実施 1 回の印。速度変更などの記録があれば区間ごとに分け、中断のあいだは帯を切る。投与中の帯は now まで。
 */
function performMarks(perform: InjectionPerformDisplay, now: string): PerformMark[] {
  const kind = markKindOfProcedure(perform.status);
  const name = perform.running ? INJECTION_RUNNING_LABEL : MARK_LABELS[kind];
  const start = perform.hub.performedPeriod?.start ?? perform.hub.performedDateTime;
  if (!start) return [];
  if (perform.infusionEvents.length === 0) {
    const end = perform.running ? now : perform.hub.performedPeriod?.end;
    return [{ at: start, end, bar: true, ongoing: perform.running, kind, name, note: "" }];
  }
  const rateLabel = (step: InfusionStep) => (step.kind !== "pause" && step.rate !== null ? `${step.rate}mL/h` : "");
  return infusionSteps(infusionPeriodOf(perform), now).map((step, index, steps) => ({
    at: step.at,
    end: step.end,
    bar: step.kind !== "pause",
    ongoing: perform.running && index === steps.length - 1,
    kind: step.kind === "pause" ? "stopped" : kind,
    name: step.kind === "start" ? name : infusionStepDisplay(step.kind),
    note: [rateLabel(step), step.event?.note].filter(Boolean).join(" "),
  }));
}

/**
 * 「薬剤の組 × 時系列」の行を組み立てる。now は投与中の帯を伸ばす時刻。
 *
 * 予定は RP の開始〜終了(無ければその日)、実施はハブ Procedure の期間で、その実施が
 * 対象にした RP の行に付ける(RP の中のどの薬剤を入れたかまでは経過表では分けない)。
 */
export function buildInjectionRows(data: FlowsheetInjectionData, now = nowDateTimeInput()): FlowsheetMarkRow[] {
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

  const performsByOrderId = injectionPerformsByOrderId(data.procedures, data.administrations);

  // 古い日から並べる(列と同じ向き)。同じ行キーは初出の順で上から。
  const sorted = [...orders].sort((a, b) => injectionDayOf(a).localeCompare(injectionDayOf(b)));
  const rows = new Map<string, FlowsheetMarkRow>();

  for (const order of sorted) {
    const srId = order.id ?? "";
    const day = injectionDayOf(order);
    if (!srId || !day) continue;
    const status = injectionTaskStatus(taskByOrderId.get(srId));
    const cancelled = status === "cancelled";
    const performs = performsByOrderId.get(srId) ?? [];
    // 化学療法の日オーダーは、行にレジメン名、印にクールと Day を添える(chemo-regimen-design.md §7.6 E-10)。
    const regimen = regimenOrderOf(order);
    const regimenLabel = regimen ? `${regimen.name} ${cycleDayLabel(regimen)}` : "";

    const mrs = mrsByOrderId.get(srId) ?? [];
    const performedRps = performs.map((perform) => performedRpNumbers(perform, mrs));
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
          event: markEvent(MARK_LABELS[kind], at, end, [regimenLabel, label].filter(Boolean).join(" "), srId),
        });
      }

      // 実施。終了が記録されていれば(投与中ならいままで)バーになる。
      for (const [index, perform] of performs.entries()) {
        if (!performedRps[index].includes(rp.rpNumber)) continue;
        for (const { at, end, bar, ongoing, kind, name, note } of performMarks(perform, now)) {
          row.marks.push({
            at,
            end: bar ? end : undefined,
            kind,
            groupId: srId,
            title: [
              `${name} ${flowsheetTimeLabel(at)}${ongoing ? "〜" : end ? `〜${flowsheetTimeLabel(end)}` : ""}`,
              note,
              regimenLabel,
              label,
            ]
              .filter(Boolean)
              .join(" "),
            event: markEvent(name, at, ongoing ? undefined : end, [note, regimenLabel, label].filter(Boolean).join(" "), srId),
          });
        }
      }
    }
  }

  return [...rows.values()].filter((row) => row.marks.length > 0);
}

/** 印の日時を「MM/DD HH:mm」にする。日付だけの値は日付のみ。 */
export function flowsheetTimeLabel(at: string): string {
  return flowsheetEventAtLabel(at) || localDay(at);
}
