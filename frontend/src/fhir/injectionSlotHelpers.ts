import { groupInjectionByRp } from "./injectionHelpers";
import { RP_NUMBER_SYSTEM, identifierValue } from "./prescriptionHelpers";
import { referenceId, referenceIdOfType } from "./shared";

// 注射の施用枠(docs/injection-order-design.md §6.2)。
//
// 1 日の注射は「RP × 開始時刻」の枠の集まり。RP1 が 8・12・18 時、RP2 が 21 時なら 4 枠で、
// 開始時刻の無い RP は 1 枠。実施 1 回(ハブの Procedure)は、施用した RP ごとにどの枠の分かを
// 拡張で持ち、全部の枠が埋まったらその日は実施済になる。投与中の持続点滴は枠を取るが、終わるまでは
// 埋まったことにしない。
//
// 枠の拡張を持たない記録は、投与した薬剤の RP の、時刻の早い空き枠に当てる。

/** 実施 1 回がどの枠の分か。施用した RP ごとに 1 つ、ハブの Procedure に付ける。 */
export const INJECTION_PERFORM_SLOT_EXT_URL =
  "http://fhir-client.local/StructureDefinition/injection-perform-slot";

/** 実施が埋めた枠。time は予定の開始時刻(HH:mm。時刻の無い RP は空)、予定外の施用は null。 */
export interface InjectionSlotRef {
  rpNumber: number;
  time: string | null;
}

/** 枠の割り当てに使う、実施 1 回ぶんの要点。 */
export interface InjectionPerformRecord {
  /** 施用の開始(datetime-local の入力形式か FHIR の dateTime。並べ替えに使う)。 */
  startedAt: string;
  /** 施用したか(投与中を含む)。実施せず は枠を埋めない。 */
  counted: boolean;
  /** 投与中。 */
  running: boolean;
  /** どの枠の分か。拡張を持たない記録は null。 */
  slots: InjectionSlotRef[] | null;
  /** 投与した薬剤の MedicationRequest。 */
  medicationRequestIds: string[];
}

export interface InjectionSlot<P> {
  rpNumber: number;
  time: string;
  /** この枠に当たった実施。実施せず の記録も入る(埋まったかは isSlotFilled で見る)。 */
  perform?: P;
}

export interface InjectionSlotAssignment<P> {
  /** RP の順、その中は開始時刻の並び(オーダーの順)。 */
  slots: InjectionSlot<P>[];
  /** どの枠にも当たらない施用。 */
  extras: { rpNumber: number; perform: P }[];
}

// ---- FHIR ----

/** ハブに付ける枠の拡張。 */
export function injectionSlotExtensions(slots: InjectionSlotRef[]): fhir4.Extension[] {
  return slots.map(({ rpNumber, time }) => ({
    url: INJECTION_PERFORM_SLOT_EXT_URL,
    extension: [
      { url: "rp", valueString: String(rpNumber) },
      ...(time ? [{ url: "time", valueTime: `${time}:00` }] : []),
      ...(time === null ? [{ url: "unscheduled", valueBoolean: true }] : []),
    ],
  }));
}

function slotRefsOf(hub: fhir4.Procedure): InjectionSlotRef[] | null {
  const refs = (hub.extension ?? [])
    .filter((e) => e.url === INJECTION_PERFORM_SLOT_EXT_URL)
    .map((e): InjectionSlotRef => {
      const part = (url: string) => e.extension?.find((child) => child.url === url);
      return {
        rpNumber: Number(part("rp")?.valueString ?? "0"),
        time: part("unscheduled")?.valueBoolean ? null : (part("time")?.valueTime ?? "").slice(0, 5),
      };
    });
  return refs.length > 0 ? refs : null;
}

/** ハブと薬剤の記録から、枠の割り当てに使う要点を取り出す。 */
export function injectionPerformRecordOf(
  hub: fhir4.Procedure,
  administrations: fhir4.MedicationAdministration[],
): InjectionPerformRecord {
  return {
    startedAt: hub.performedPeriod?.start ?? "",
    counted: hub.status !== "not-done",
    running: hub.status === "in-progress",
    slots: slotRefsOf(hub),
    medicationRequestIds: administrations
      .filter((a) => (a.partOf ?? []).some((r) => referenceIdOfType(r.reference, "Procedure") === hub.id))
      .map((a) => referenceId(a.request?.reference))
      .filter((id): id is string => Boolean(id)),
  };
}

// ---- 枠の割り当て ----

/** その実施が対象にした RP。拡張も薬剤の参照も無い記録は、すべての RP を対象にしたものとして扱う。 */
export function performedRpNumbers(record: InjectionPerformRecord, mrs: fhir4.MedicationRequest[]): number[] {
  if (record.slots) return record.slots.map((slot) => slot.rpNumber);
  const rpNumberOf = (mr: fhir4.MedicationRequest) => Number(identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0");
  const given = mrs.filter((mr) => mr.id && record.medicationRequestIds.includes(mr.id));
  return [...new Set((given.length > 0 ? given : mrs).map(rpNumberOf))].sort((a, b) => a - b);
}

/** 施用した枠か(投与中を含む)。実施せず の記録だけの枠はまだ施用していない。 */
export function isSlotFilled(slot: InjectionSlot<InjectionPerformRecord>): boolean {
  return Boolean(slot.perform?.counted);
}

/** 投与中の枠か。 */
export function isSlotRunning(slot: InjectionSlot<InjectionPerformRecord>): boolean {
  return Boolean(slot.perform?.running);
}

/** その日の枠に実施を割り当てる。 */
export function assignInjectionSlots<P extends InjectionPerformRecord>(
  mrs: fhir4.MedicationRequest[],
  performs: P[],
): InjectionSlotAssignment<P> {
  const slots = groupInjectionByRp(mrs).flatMap((rp): InjectionSlot<P>[] =>
    (rp.times.length > 0 ? rp.times.map((t) => t.start) : [""]).map((time) => ({ rpNumber: rp.rpNumber, time })),
  );
  const extras: InjectionSlotAssignment<P>["extras"] = [];

  // 枠の決まっている施用から先に置く。実施せず は、施用の残した枠に置く。
  const rank = (p: P) => (p.counted ? 0 : 2) + (p.slots ? 0 : 1);
  const ordered = [...performs].sort(
    (a, b) => rank(a) - rank(b) || a.startedAt.localeCompare(b.startedAt),
  );
  for (const perform of ordered) {
    for (const rpNumber of performedRpNumbers(perform, mrs)) {
      const time = perform.slots?.find((ref) => ref.rpNumber === rpNumber)?.time;
      const own = slots.filter((slot) => slot.rpNumber === rpNumber);
      const open = own.filter((slot) => !slot.perform);
      const target =
        time === null
          ? undefined
          : time !== undefined && own.some((slot) => slot.time === time)
            ? open.find((slot) => slot.time === time)
            : [...open].sort((a, b) => a.time.localeCompare(b.time))[0];
      if (target) target.perform = perform;
      else if (perform.counted) extras.push({ rpNumber, perform });
    }
  }
  return { slots, extras };
}

/** その日の枠がすべて埋まったか。投与中の枠があるあいだは埋まっていない。 */
export function allSlotsFilled(assignment: InjectionSlotAssignment<InjectionPerformRecord>): boolean {
  return assignment.slots.length > 0 && assignment.slots.every((slot) => isSlotFilled(slot) && !isSlotRunning(slot));
}

/** 同じ時刻の枠をまとめたもの(一覧の 1 行)。 */
export interface InjectionTimeSlots {
  time: string;
  rpNumbers: number[];
  done: boolean;
  /** 一部の RP だけ施用した。 */
  partial: boolean;
  /** 投与中の枠をまとめた行。 */
  running: boolean;
}

/** 枠を時刻ごとにまとめる。時刻の早い順で、時刻の無い枠は先頭。投与中の枠は、同じ時刻のほかの枠と分ける。 */
export function slotsByTime(assignment: InjectionSlotAssignment<InjectionPerformRecord>): InjectionTimeSlots[] {
  const times = [...new Set(assignment.slots.map((slot) => slot.time))].sort();
  return times.flatMap((time) =>
    [true, false].flatMap((running): InjectionTimeSlots[] => {
      const own = assignment.slots.filter((slot) => slot.time === time && isSlotRunning(slot) === running);
      if (own.length === 0) return [];
      const filled = own.filter(isSlotFilled).length;
      return [
        {
          time,
          rpNumbers: [...new Set(own.map((slot) => slot.rpNumber))],
          done: !running && filled === own.length,
          partial: filled > 0 && filled < own.length,
          running,
        },
      ];
    }),
  );
}

// ---- 実施入力の枠の選択 ----

/** RP ごとの選択。`at:HH:mm` は予定の枠(時刻の無い RP は `at:`)、extra は予定外、none は施用しない。 */
export type InjectionSlotChoice = `at:${string}` | "extra" | "none";

export type InjectionSlotChoices = Record<number, InjectionSlotChoice>;

export function slotRefsOfChoices(choices: InjectionSlotChoices): InjectionSlotRef[] {
  return Object.entries(choices)
    .filter(([, choice]) => choice !== "none")
    .map(([rpNumber, choice]) => ({
      rpNumber: Number(rpNumber),
      time: choice === "extra" ? null : choice.slice("at:".length),
    }));
}

/** 施用の開始(at)にいちばん近い枠。同じ近さなら早い方、時刻の無い枠は後。 */
function nearestSlot<P>(slots: InjectionSlot<P>[], day: string, at: string): InjectionSlot<P> | undefined {
  const base = new Date(at).getTime();
  const distance = (slot: InjectionSlot<P>) => {
    if (!slot.time) return Infinity;
    const diff = Math.abs(new Date(`${day}T${slot.time}`).getTime() - base);
    return Number.isFinite(diff) ? diff : 0;
  };
  return [...slots].sort((a, b) => {
    const [da, db] = [distance(a), distance(b)];
    return da === db ? a.time.localeCompare(b.time) : da - db;
  })[0];
}

/** まだ埋まっていない枠。実施せず の記録がある枠は、ほかに空きが無いときだけ候補にする。 */
function openSlots<P extends InjectionPerformRecord>(slots: InjectionSlot<P>[]): InjectionSlot<P>[] {
  const open = slots.filter((slot) => !isSlotFilled(slot));
  const untouched = open.filter((slot) => !slot.perform);
  return untouched.length > 0 ? untouched : open;
}

/** 1 つの RP を施用にするときの初期値。空き枠が無ければ予定外。 */
export function defaultSlotChoice(
  assignment: InjectionSlotAssignment<InjectionPerformRecord>,
  rpNumber: number,
  day: string,
  at: string,
): InjectionSlotChoice {
  const slot = nearestSlot(openSlots(assignment.slots.filter((s) => s.rpNumber === rpNumber)), day, at);
  return slot ? `at:${slot.time}` : "extra";
}

/**
 * 実施入力を開いたときの選択。施用の開始にいちばん近い時刻を 1 つ選び、その時刻に枠が残っている
 * RP だけを施用にする。plannedTime(一覧で押した行の時刻)があればその時刻を選ぶ。
 * 枠がすべて埋まっていれば、すべての RP を予定外の施用にする。
 */
export function defaultSlotChoices(
  assignment: InjectionSlotAssignment<InjectionPerformRecord>,
  day: string,
  at: string,
  plannedTime?: string,
): InjectionSlotChoices {
  const rpNumbers = [...new Set(assignment.slots.map((slot) => slot.rpNumber))];
  const open = assignment.slots.filter((slot) => !isSlotFilled(slot));
  const target = open.some((slot) => slot.time === plannedTime)
    ? plannedTime
    : nearestSlot(openSlots(assignment.slots), day, at)?.time;
  return Object.fromEntries(
    rpNumbers.map((rpNumber): [number, InjectionSlotChoice] => {
      if (target === undefined) return [rpNumber, "extra"];
      const matches = open.some((slot) => slot.rpNumber === rpNumber && slot.time === target);
      return [rpNumber, matches ? `at:${target}` : "none"];
    }),
  );
}
