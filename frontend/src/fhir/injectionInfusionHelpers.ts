import { epochOf } from "../lib/dates";
import { toDateTimeInput, toFhirDateTime } from "./clinicalNoteHelpers";
import { UNITS_OF_MEASURE_SYSTEM } from "./prescriptionHelpers";
import { referenceIdOfType } from "./shared";

// 持続点滴の経過(docs/injection-order-design.md §6.8)。
//
// 投与中の速度変更・中断・再開は、実施 1 回(ハブの Procedure)に拡張で 1 件ずつ持つ。開始の速度は
// 薬剤の記録(MedicationAdministration.dosage.rateQuantity)、開始と終了は performedPeriod にある。
//
// MedicationAdministration を区間ごとに分けないのは、速度が RP(混注した 1 本)の値で薬剤ごとの値ではないことと、
// 会計・SS-MIX2・DPC・水分出納が「薬剤の記録 1 件 = その施用で入れた総量」として読むため。
//
// 時刻は分までのローカル時刻(datetime-local の入力形式)で扱う。

export const INFUSION_EVENT_EXT_URL = "http://fhir-client.local/StructureDefinition/injection-infusion-event";

export type InfusionEventKind = "rate" | "pause" | "resume";

export const INFUSION_EVENT_OPTIONS: { code: InfusionEventKind; display: string }[] = [
  { code: "rate", display: "速度変更" },
  { code: "pause", display: "中断" },
  { code: "resume", display: "再開" },
];

export interface InfusionEvent {
  at: string;
  kind: InfusionEventKind;
  /** 投与速度(mL/h)。中断では null。 */
  rate: number | null;
  note: string;
  performerId: string;
  performerName: string;
}

// ---- FHIR ----

export function infusionRateQuantity(rate: number): fhir4.Quantity {
  return { value: rate, unit: "mL/h", system: UNITS_OF_MEASURE_SYSTEM, code: "mL/h" };
}

function eventExtension(event: InfusionEvent): fhir4.Extension {
  return {
    url: INFUSION_EVENT_EXT_URL,
    extension: [
      { url: "type", valueCode: event.kind },
      { url: "at", valueDateTime: toFhirDateTime(event.at) },
      ...(event.rate === null ? [] : [{ url: "rate", valueQuantity: infusionRateQuantity(event.rate) }]),
      ...(event.note.trim() ? [{ url: "note", valueString: event.note.trim() }] : []),
      ...(event.performerId
        ? [
            {
              url: "performer",
              valueReference: {
                reference: `Practitioner/${event.performerId}`,
                display: event.performerName || undefined,
              },
            },
          ]
        : []),
    ],
  };
}

/** ハブに記録した経過。時刻の順。 */
export function infusionEventsOf(hub: fhir4.Procedure): InfusionEvent[] {
  return (hub.extension ?? [])
    .filter((e) => e.url === INFUSION_EVENT_EXT_URL)
    .map((e): InfusionEvent => {
      const part = (url: string) => e.extension?.find((child) => child.url === url);
      const performer = part("performer")?.valueReference;
      return {
        at: toDateTimeInput(part("at")?.valueDateTime),
        kind: (part("type")?.valueCode ?? "rate") as InfusionEventKind,
        rate: part("rate")?.valueQuantity?.value ?? null,
        note: part("note")?.valueString ?? "",
        performerId: referenceIdOfType(performer?.reference, "Practitioner") ?? "",
        performerName: performer?.display ?? "",
      };
    })
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** 経過を入れ替えたハブ。 */
export function withInfusionEvents(hub: fhir4.Procedure, events: InfusionEvent[]): fhir4.Procedure {
  const { extension, ...rest } = hub;
  const next = [
    ...(extension ?? []).filter((e) => e.url !== INFUSION_EVENT_EXT_URL),
    ...[...events].sort((a, b) => a.at.localeCompare(b.at)).map(eventExtension),
  ];
  return next.length > 0 ? { ...rest, extension: next } : rest;
}

// ---- 経過の読み取り ----

export interface InfusionPeriod {
  startedAt: string;
  /** 終了。投与中は空。 */
  endedAt: string;
  /** 開始の速度(mL/h)。記録が無ければ null。 */
  startRate: number | null;
  events: InfusionEvent[];
}

/** 次の変化までの 1 区間。 */
export interface InfusionStep {
  kind: "start" | InfusionEventKind;
  at: string;
  /** 次の変化か終了。投与中の最後の区間は until(いま)まで。 */
  end: string;
  /** この区間の速度(mL/h)。中断は 0、分からなければ null。 */
  rate: number | null;
  /** 元の記録。開始は null。 */
  event: InfusionEvent | null;
}

const hoursBetween = (from: string, to: string) => Math.max(0, epochOf(to) - epochOf(from)) / 3_600_000;

/** 開始・速度変更・中断・再開を区間に並べる。until は投与中のときに区切る時刻(いま)。 */
export function infusionSteps(infusion: InfusionPeriod, until: string): InfusionStep[] {
  const last = infusion.endedAt || until;
  const starts: Omit<InfusionStep, "end">[] = [
    { kind: "start", at: infusion.startedAt, rate: infusion.startRate, event: null },
    ...infusion.events.map((event) => ({
      kind: event.kind,
      at: event.at,
      rate: event.kind === "pause" ? 0 : event.rate,
      event,
    })),
  ];
  return starts.map((step, index) => {
    const end = starts[index + 1]?.at ?? last;
    return { ...step, end: end > step.at ? end : step.at };
  });
}

/** 区間に入った量(mL)。速度が分からなければ null。 */
export function stepMilliliters(step: InfusionStep): number | null {
  return step.rate === null ? null : step.rate * hoursBetween(step.at, step.end);
}

/** 区間の合計の量(mL)。速度の分からない区間があれば null。 */
export function infusedMilliliters(steps: InfusionStep[]): number | null {
  return steps.reduce<number | null>((sum, step) => {
    const ml = stepMilliliters(step);
    return sum === null || ml === null ? null : sum + ml;
  }, 0);
}

/** 量の表示(mL)。小数 1 桁まで。 */
export function millilitersLabel(ml: number): string {
  return `${Math.round(ml * 10) / 10}mL`;
}

/** いま中断しているか。 */
export function isInfusionPaused(events: InfusionEvent[]): boolean {
  return events.at(-1)?.kind === "pause";
}

/** 残りの量をいまの速度で入れ終える時刻。中断中・速度や総量が分からないとき・入れ終えているときは空。 */
export function infusionFinishAt(steps: InfusionStep[], totalMl: number | null, now: string): string {
  const rate = steps.at(-1)?.rate;
  const infused = infusedMilliliters(steps);
  if (!rate || infused === null || totalMl === null || totalMl <= infused) return "";
  return toDateTimeInput(new Date(epochOf(now) + ((totalMl - infused) / rate) * 3_600_000));
}

export function infusionStepDisplay(kind: InfusionStep["kind"]): string {
  return kind === "start" ? "開始" : (INFUSION_EVENT_OPTIONS.find((o) => o.code === kind)?.display ?? kind);
}

/** 「14:30 速度変更 5mL/h」。開始と違う日は日付を添える。 */
export function infusionStepLabel(step: InfusionStep, startedAt: string): string {
  const sameDay = step.at.slice(0, 10) === startedAt.slice(0, 10);
  return [
    sameDay ? step.at.slice(11, 16) : step.at.slice(5, 16).replace("-", "/").replace("T", " "),
    infusionStepDisplay(step.kind),
    step.kind !== "pause" && step.rate !== null ? `${step.rate}mL/h` : "",
    step.event?.note ?? "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** 記録できない経過の理由。問題が無ければ null。 */
export function infusionProblem({ startedAt, endedAt, events }: Omit<InfusionPeriod, "startRate">): string | null {
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  const label = (at: string) => at.slice(5, 16).replace("-", "/").replace("T", " ");
  let paused = false;
  let previous = startedAt;
  for (const event of sorted) {
    const name = `${label(event.at)} の${infusionStepDisplay(event.kind)}`;
    if (event.at < startedAt) return `${name}が、開始(${label(startedAt)})より前です。`;
    if (event.at === previous) {
      return event.at === startedAt ? `${name}が、開始と同じ時刻です。` : `${label(event.at)} の記録が重なっています。`;
    }
    if (endedAt && event.at >= endedAt) return `${name}が、終了(${label(endedAt)})より後です。`;
    if (event.kind === "resume" && !paused) return `${name}の前に中断がありません。`;
    if (event.kind !== "resume" && paused) return `${name}が、中断のあいだにあります。`;
    paused = event.kind === "pause";
    previous = event.at;
  }
  return null;
}

/**
 * 区間を 1 時間ごとの枠で切った量の配分。amount を渡すとその量を区間の量の比で分け、渡さなければ
 * 速度から出した量をそのまま使う。速度の分からない記録は、中断を除いた時間の比で分ける。
 */
export function spreadInfusion(steps: InfusionStep[], amount?: number): { at: string; ml: number }[] {
  const known = steps.every((step) => step.rate !== null);
  if (!known && amount === undefined) return [];
  const chunks = steps.flatMap((step) => {
    const perHour = known ? step.rate! : step.kind === "pause" ? 0 : 1;
    if (perHour === 0) return [];
    const result: { at: string; ml: number }[] = [];
    let at = step.at;
    while (at < step.end) {
      const hourEnd = new Date(epochOf(`${at.slice(0, 13)}:00`) + 3_600_000);
      const next = toDateTimeInput(hourEnd);
      const end = next < step.end ? next : step.end;
      result.push({ at, ml: perHour * hoursBetween(at, end) });
      at = end;
    }
    return result;
  });
  if (amount === undefined) return chunks;
  const total = chunks.reduce((sum, chunk) => sum + chunk.ml, 0);
  if (total === 0) return steps[0] ? [{ at: steps[0].at, ml: amount }] : [];
  return chunks.map((chunk) => ({ ...chunk, ml: (chunk.ml / total) * amount }));
}
