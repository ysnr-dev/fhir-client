import { addDays, dateTimeLabel } from "../lib/dates";
import {
  injectionMedicineLabel,
  injectionRowKeyOf,
  type FlowsheetInjectionData,
} from "./flowsheetInjectionHelpers";
import {
  groupInjectionByRp,
  injectionDayOf,
  injectionSeriesOf,
  injectionTimeLabel,
  injectionUsageSummary,
  isInjectionServiceRequest,
  scheduleLabel,
  type InjectionRpDisplay,
  type InjectionTimeValues,
} from "./injectionHelpers";
import {
  injectionPerformsByOrderId,
  isInjectionProcedure,
  type InjectionPerformDisplay,
} from "./injectionPerformHelpers";
import {
  allSlotsFilled,
  assignInjectionSlots,
  injectionPerformRecordOf,
  performedRpNumbers,
  type InjectionSlotAssignment,
} from "./injectionSlotHelpers";
import { insulinScaleOf, insulinScaleSummary } from "./insulinScaleHelpers";
import {
  ORDER_IN_RP_SYSTEM,
  RP_NUMBER_SYSTEM,
  identifierValue,
  type MedicineLineDisplay,
} from "./prescriptionHelpers";
import { injectionTaskStatus, injectionTasksByOrderId } from "./injectionTaskHelpers";
import { regimenOrderLabel, regimenOrderOf } from "./regimenOrderHelpers";
import { referenceId } from "./shared";

// 注射カレンダー(カルテ左ペイン「注射カレンダー」タブ)。docs/injection-order-design.md §9。
//
// 「RP × 日付」の表にする。行は経過表の注射欄と同じ行キー(薬剤の組・用法種別・経路)で、
// 別の束ねで出した同じ内容の注射も同じ行に並ぶ。1 マスはその日のその RP で、予定時刻と
// 進捗、実施の時刻、指示と違う量で入れた印、前の日から内容が変わった印を持つ。
//
// 「この日以降すべて」の変更は束ね(requisition)を保ったまま後続日の薬剤を差し替えるので、
// 内容が変わると行が分かれる。同じ束ねから分かれた行は上下に並べ、後の行を字下げして
// 1 本の指示の流れとして読めるようにする。

/** オーダー(その日)全体の進捗。Task の進捗に、実施記録から分かる「一部」「途中中止」「実施せず」を足したもの。 */
export type InjectionCalendarStatus =
  | "requested"
  | "accepted"
  | "in-progress"
  | "running"
  | "partial"
  | "completed"
  | "stopped"
  | "not-done"
  | "cancelled";

/**
 * 施用 1 回ぶんの状態。マスでは予定時刻ごとに記号を 1 つ置く(1 日 2 回なら 2 つ)。
 * 「一部」は記号の並び(● と ○ が混ざる)で読めるので、施用単位には持たない。
 */
export type InjectionSlotStatus = Exclude<InjectionCalendarStatus, "partial">;

/**
 * 記号と凡例の並び。予定側は白抜き(依頼 → 受付 → 払出で形が詰まる)、実施側は塗り、
 * 実施できなかったものは △・×、中止は横線。経過表の注射欄(予定=空丸、実施=塗り丸)と揃える。
 */
export const INJECTION_SLOT_SYMBOLS: { status: InjectionSlotStatus; symbol: string; label: string }[] = [
  { status: "requested", symbol: "○", label: "依頼" },
  { status: "accepted", symbol: "◎", label: "受付" },
  { status: "in-progress", symbol: "◇", label: "払出" },
  { status: "running", symbol: "▶", label: "投与中" },
  { status: "completed", symbol: "●", label: "実施" },
  { status: "stopped", symbol: "△", label: "途中中止" },
  { status: "not-done", symbol: "×", label: "実施せず" },
  { status: "cancelled", symbol: "―", label: "中止" },
];

export function injectionSlotSymbol(status: InjectionSlotStatus): string {
  return INJECTION_SLOT_SYMBOLS.find((item) => item.status === status)?.symbol ?? "";
}

/** マスの施用 1 回。time は予定の開始時刻(時刻の無いオーダーは空)。 */
export interface InjectionCalendarSlot {
  /** 予定の開始時刻。予定を超えた施用・時刻の無いオーダーは空。 */
  time: string;
  status: InjectionSlotStatus;
  /** 実施の開始時刻(HH:mm)。実施記録が付いた回だけ(実施せず は空)。 */
  performedStart: string;
  /** 実施の時間帯(「10:05〜11:30」)。title に出す。 */
  performed: string;
  /** どの予定の枠にも当たらない施用。 */
  extra: boolean;
}

/** 1 マスに入る 1 オーダー(その日のその RP)。 */
export interface InjectionCalendarEntry {
  srId: string;
  date: string;
  /** この RP の予定時刻。 */
  times: InjectionTimeValues[];
  status: InjectionCalendarStatus;
  /** 予定時刻ごとの状態。 */
  slots: InjectionCalendarSlot[];
  /** 実施量が指示と違う・入れなかった薬剤・追加した薬剤がある。 */
  doseDiffers: boolean;
  /** 同じ束ねの前の日から内容が変わった。比べた相手は compareSrId。 */
  changed: boolean;
  compareSrId?: string;
  /** 化学療法レジメンの日オーダー(変更・継続はレジメン側で行う)。 */
  regimen: boolean;
  /** マスの title。 */
  title: string;
}

export interface InjectionCalendarRow {
  key: string;
  label: string;
  /** 行見出しに 1 行ずつ出す薬剤名。 */
  medicines: string[];
  /** 用法の要約(行の中で最後の日のもの)。 */
  usage: string;
  /** 束ねの実施パターン(「毎日(9/29〜)」)、またはレジメンの「mFOLFOX6 C2 Day1」。 */
  note: string;
  /** 同じ束ねの前の行から分かれた行。 */
  indent: boolean;
  cells: Map<string, InjectionCalendarEntry[]>;
  /** 行の中で最後の日の、レジメンでないオーダー。継続・中止の起点。 */
  lastOrderId: string;
}

/** 表示期間の日付(start から days 日)。 */
export function calendarDates(start: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(start, i));
}

function groupBy<T>(items: T[], keyOf: (item: T) => string | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}

/** 実施の時刻。日付は列で分かるので時刻だけ(日をまたぐ終了は日付ごと、投与中は終了を空ける)。 */
function performedTimeLabel(period: fhir4.Period | undefined, running = false): string {
  const start = dateTimeLabel(period?.start);
  if (!start) return "";
  if (running) return `${start.slice(11)}〜`;
  const end = dateTimeLabel(period?.end);
  if (!end) return start.slice(11);
  return start.slice(0, 10) === end.slice(0, 10)
    ? `${start.slice(11)}〜${end.slice(11)}`
    : `${start.slice(11)}〜${end.slice(5).replace("-", "/")}`;
}

/** 内容の比較に使う RP の要約。薬剤・量・用法・時刻が同じなら同じ文字列になる。 */
function rpSignature(rp: InjectionRpDisplay): string {
  return JSON.stringify([
    rp.medicines.map((m) => [m.name, m.dose ?? null, m.unit ?? ""]),
    injectionUsageSummary(rp),
    rp.times.map(injectionTimeLabel),
    rp.usageComment ?? "",
  ]);
}

function orderSignature(rps: InjectionRpDisplay[]): string {
  return rps.map(rpSignature).join("|");
}

/** 束ねの実施パターンの短い表示(「毎日(9/29〜)」)。 */
function seriesNote(sr: fhir4.ServiceRequest): string {
  const series = injectionSeriesOf(sr);
  if (!series) return "";
  const [, m, d] = series.start.split("-");
  return `${scheduleLabel(series.schedule)}(${Number(m)}/${Number(d)}〜)`;
}

/**
 * 実施量が指示と違うか(RP ごと)。完了した実施記録だけを見る(途中で中止した施用は
 * 量が違うのが当然なので数えない)。見るのはその実施が対象にした RP だけ。オーダーに無く
 * 足した薬剤はどの RP か分からないので、対象にした RP すべてに付ける。
 */
function doseDiffersByRp(
  mrs: fhir4.MedicationRequest[],
  performs: InjectionPerformDisplay[],
): Set<number> {
  const result = new Set<number>();
  const completed = performs.filter((perform) => perform.status === "completed");
  if (completed.length === 0) return result;

  const rpOfMr = new Map<string, number>();
  for (const mr of mrs) {
    if (mr.id) rpOfMr.set(mr.id, Number(identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0"));
  }

  for (const perform of completed) {
    const rpNumbers = performedRpNumbers(perform, mrs);
    const children = perform.administrations;
    if (children.some((a) => !a.request)) rpNumbers.forEach((n) => result.add(n));
    for (const mr of mrs) {
      const rpNumber = mr.id ? rpOfMr.get(mr.id) : undefined;
      if (rpNumber === undefined || !rpNumbers.includes(rpNumber)) continue;
      const given = children.find((a) => referenceId(a.request?.reference) === mr.id);
      // スケールのインスリンは施用ごとに量が変わるのが指示どおりなので、量の違いでは印を付けない。
      if (given && insulinScaleOf(mr.dosageInstruction?.[0])) continue;
      const ordered = mr.dosageInstruction?.[0]?.doseAndRate?.[0]?.doseQuantity?.value;
      if (!given || (ordered != null && given.dosage?.dose?.value !== ordered)) result.add(rpNumber);
    }
  }
  return result;
}

/** 実施記録 1 件ぶんの施用。time は当てた予定の時刻。 */
function performedSlot(time: string, perform: InjectionPerformDisplay, extra: boolean): InjectionCalendarSlot {
  const status: InjectionSlotStatus = perform.running
    ? "running"
    : perform.status === "stopped" || perform.status === "not-done"
      ? perform.status
      : "completed";
  return {
    time,
    status,
    performedStart: perform.counted ? dateTimeLabel(perform.period?.start).slice(11) : "",
    performed: perform.counted ? performedTimeLabel(perform.period, perform.running) : "",
    extra,
  };
}

/**
 * カレンダーに出す進捗。照会中(疑義照会の回答待ち)は薬剤部が受け取った後の状態なので、
 * 病棟から見た記号は受付済と同じにする。
 */
function calendarTaskStatus(task: fhir4.Task | undefined) {
  const status = injectionTaskStatus(task);
  return status === "on-hold" ? "accepted" : status;
}

/**
 * その RP の予定時刻ごとの状態。記録の無い枠はオーダーの進捗を出す。実施記録があるのに空いている枠は
 * 打ち残しなので、オーダーが実施済でも依頼の記号にする。枠に当たらない施用は後ろに足す
 * (中止した日でも記録は残す)。
 */
function entrySlots(
  rpNumber: number,
  task: fhir4.Task | undefined,
  assignment: InjectionSlotAssignment<InjectionPerformDisplay>,
  performed: boolean,
): InjectionCalendarSlot[] {
  const taskStatus = calendarTaskStatus(task);
  const openStatus = taskStatus === "completed" && performed ? "requested" : taskStatus;
  const scheduled = assignment.slots
    .filter((slot) => slot.rpNumber === rpNumber)
    .map(({ time, perform }): InjectionCalendarSlot =>
      perform
        ? performedSlot(time, perform, false)
        : { time, status: openStatus, performedStart: "", performed: "", extra: false },
    );
  const extras = assignment.extras
    .filter((extra) => extra.rpNumber === rpNumber)
    .map(({ perform }) => performedSlot("", perform, true));
  return [...scheduled, ...extras];
}

function entryStatus(
  task: fhir4.Task | undefined,
  performs: InjectionPerformDisplay[],
  filled: boolean,
): InjectionCalendarStatus {
  const taskStatus = calendarTaskStatus(task);
  if (taskStatus === "cancelled") return "cancelled";
  const counted = performs.filter((perform) => perform.counted);
  if (counted.some((perform) => perform.running)) return "running";
  if (filled || (taskStatus === "completed" && counted.length === 0)) {
    return counted.some((perform) => perform.status === "stopped") ? "stopped" : "completed";
  }
  if (counted.length > 0) return "partial";
  if (performs.length > 0) return "not-done";
  return taskStatus;
}

/**
 * 行の並び。行は最初に出てくる日の順。そのうえで、ある行と同じ束ねから分かれた行は
 * その行の直後に置き、字下げする(「水曜から変更」の後の内容が前の内容の下に来る)。
 */
function orderRows(
  rows: InjectionCalendarRow[],
  firstDate: Map<string, string>,
  seriesOfRow: Map<string, Set<string>>,
): InjectionCalendarRow[] {
  const sorted = [...rows].sort(
    (a, b) => (firstDate.get(a.key) ?? "").localeCompare(firstDate.get(b.key) ?? "") || a.label.localeCompare(b.label),
  );
  const placed = new Set<string>();
  const result: InjectionCalendarRow[] = [];
  const place = (row: InjectionCalendarRow, indent: boolean) => {
    placed.add(row.key);
    result.push({ ...row, indent });
    const own = seriesOfRow.get(row.key) ?? new Set<string>();
    for (const other of sorted) {
      if (placed.has(other.key)) continue;
      const shares = [...(seriesOfRow.get(other.key) ?? [])].some((id) => own.has(id));
      if (shares) place(other, true);
    }
  };
  for (const row of sorted) if (!placed.has(row.key)) place(row, false);
  return result;
}

/** 注射カレンダーの行を組み立てる。dates は表示する日付(列)。 */
export function buildInjectionCalendar(
  data: FlowsheetInjectionData,
  dates: string[],
): InjectionCalendarRow[] {
  const inRange = new Set(dates);
  const orders = data.orders
    .filter(isInjectionServiceRequest)
    .filter((sr) => sr.id && inRange.has(injectionDayOf(sr)))
    .sort((a, b) => injectionDayOf(a).localeCompare(injectionDayOf(b)));

  const taskByOrderId = injectionTasksByOrderId(data.tasks);
  const mrsByOrderId = groupBy(data.medicationRequests, (mr) => referenceId(mr.basedOn?.[0]?.reference));
  const performsByOrderId = injectionPerformsByOrderId(data.procedures, data.administrations);

  // 同じ束ねの前の日と内容を比べる(レジメンの日オーダーは束ねを持たないので比べない)。
  const rpsByOrderId = new Map(
    orders.map((sr) => [sr.id ?? "", groupInjectionByRp(mrsByOrderId.get(sr.id ?? "") ?? [])]),
  );
  const compareByOrderId = new Map<string, string>();
  const bySeries = groupBy(orders, (sr) => injectionSeriesOf(sr)?.requisition);
  for (const list of bySeries.values()) {
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1].id ?? "";
      const own = list[i].id ?? "";
      if (orderSignature(rpsByOrderId.get(prev) ?? []) !== orderSignature(rpsByOrderId.get(own) ?? [])) {
        compareByOrderId.set(own, prev);
      }
    }
  }

  const rows = new Map<string, InjectionCalendarRow>();
  const firstDate = new Map<string, string>();
  const seriesOfRow = new Map<string, Set<string>>();

  for (const sr of orders) {
    const srId = sr.id ?? "";
    const date = injectionDayOf(sr);
    const mrs = mrsByOrderId.get(srId) ?? [];
    const rps = rpsByOrderId.get(srId) ?? [];
    const performs = performsByOrderId.get(srId) ?? [];
    const assignment = assignInjectionSlots(mrs, performs);
    const status = entryStatus(taskByOrderId.get(srId), performs, allSlotsFilled(assignment));
    const differs = doseDiffersByRp(mrs, performs);
    const regimen = regimenOrderOf(sr) !== null;
    const requisition = injectionSeriesOf(sr)?.requisition;
    const compareSrId = compareByOrderId.get(srId);

    for (const rp of rps) {
      const label = injectionMedicineLabel(rp);
      if (!label) continue;
      const key = injectionRowKeyOf(rp);
      const usage = injectionUsageSummary(rp);
      let row = rows.get(key);
      if (!row) {
        row = {
          key,
          label,
          medicines: rp.medicines.map((medicine) => medicine.name).filter(Boolean),
          usage,
          note: "",
          indent: false,
          cells: new Map(),
          lastOrderId: "",
        };
        rows.set(key, row);
        firstDate.set(key, date);
      }
      // 見出しの用法・パターンは行の中で最後の日のものにする(日の順に回しているので上書きでよい)。
      row.usage = usage;
      row.note = regimen ? regimenOrderLabel(sr) : seriesNote(sr);
      if (!regimen) row.lastOrderId = srId;
      if (requisition) {
        const set = seriesOfRow.get(key) ?? new Set<string>();
        set.add(requisition);
        seriesOfRow.set(key, set);
      }

      const slots = entrySlots(rp.rpNumber, taskByOrderId.get(srId), assignment, performs.length > 0);
      const slotLabel = (status: InjectionSlotStatus) =>
        INJECTION_SLOT_SYMBOLS.find((item) => item.status === status)?.label ?? "";
      const entry: InjectionCalendarEntry = {
        srId,
        date,
        times: rp.times,
        status,
        slots,
        doseDiffers: differs.has(rp.rpNumber),
        changed: Boolean(compareSrId),
        compareSrId,
        regimen,
        title: [
          label,
          usage,
          ...slots.map((slot, index) =>
            [
              slot.extra ? "予定外" : rp.times[index] ? injectionTimeLabel(rp.times[index]) : "",
              slotLabel(slot.status),
              slot.performed ? `(${slot.performed})` : "",
            ]
              .filter(Boolean)
              .join(" "),
          ),
        ]
          .filter(Boolean)
          .join("\n"),
      };
      const list = row.cells.get(date);
      if (list) list.push(entry);
      else row.cells.set(date, [entry]);
    }
  }

  return orderRows([...rows.values()], firstDate, seriesOfRow);
}

// ---- その日の注射(InjectionDayModal) ----

/** 予定と実施の見比べの 1 行(薬剤 1 件)。 */
export interface InjectionComparisonLine {
  name: string;
  /** 指示量(「1g」)。実施時に足した薬剤は空。 */
  ordered: string;
  /** 実施ごとの量。入れなかった施用は空。列は performs と同じ順。 */
  performed: string[];
  /** スケールのインスリン。施用ごとに量が変わるのが指示どおりなので、量の違いは見ない。 */
  scaled?: boolean;
}

export interface InjectionComparisonRp {
  rpNumber: number;
  usage: string;
  times: string;
  /** この RP を対象にした実施。kind は Procedure.status(量の食い違いは完了した実施だけで見る)。 */
  performs: { label: string; kind: string }[];
  lines: InjectionComparisonLine[];
}

export interface InjectionComparison {
  rps: InjectionComparisonRp[];
}

/** 実施量が指示と違うか(カレンダーの「量」の印と同じ見方)。完了した実施だけを見る。 */
export function comparedAmountDiffers(rp: InjectionComparisonRp, line: InjectionComparisonLine, column: number): boolean {
  if (rp.performs[column]?.kind !== "completed") return false;
  const amount = line.performed[column];
  return line.scaled ? !amount : amount !== line.ordered;
}

function amountLabel(value: number | undefined, unit: string | undefined): string {
  return value == null ? "" : `${value}${unit ?? ""}`;
}

/** 指示量。スケールのインスリンは量が決まっていないので「スケール」(基本量があれば添える)。 */
function orderedAmountLabel(med: MedicineLineDisplay): string {
  if (!med.insulinScale) return amountLabel(med.dose, med.unit);
  return med.dose != null ? `${amountLabel(med.dose, med.unit)}+スケール` : "スケール";
}

/** その日の注射の予定(指示量)と実施(実施量)を薬剤ごとに並べる。 */
export function injectionComparison(
  mrs: fhir4.MedicationRequest[],
  procedures: fhir4.Procedure[],
  administrations: fhir4.MedicationAdministration[],
): InjectionComparison {
  const rps = groupInjectionByRp(mrs);
  const hubs = procedures
    .filter((p) => isInjectionProcedure(p) && p.status !== "entered-in-error")
    .sort((a, b) => (a.performedPeriod?.start ?? "").localeCompare(b.performedPeriod?.start ?? ""));
  const childrenOf = (hub: fhir4.Procedure) =>
    administrations.filter((a) => (a.partOf ?? []).some((r) => referenceId(r.reference) === hub.id));
  const mrIdOf = (rpNumber: number, orderInRp: number) =>
    mrs.find(
      (mr) =>
        Number(identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0") === rpNumber &&
        Number(identifierValue(mr, ORDER_IN_RP_SYSTEM) ?? "0") === orderInRp,
    )?.id;

  const rpNumbersOf = (hub: fhir4.Procedure) =>
    performedRpNumbers(injectionPerformRecordOf(hub, administrations), mrs);
  const hubsOf = (rpNumber: number) => hubs.filter((hub) => rpNumbersOf(hub).includes(rpNumber));
  const performLabel = (hub: fhir4.Procedure) => {
    const time = performedTimeLabel(hub.performedPeriod, hub.status === "in-progress");
    if (hub.status === "in-progress") return `投与中 ${time}`;
    if (hub.status === "stopped") return `途中中止 ${time}`;
    return hub.status === "not-done" ? "実施せず" : time;
  };

  const comparisonRps = rps.map((rp): InjectionComparisonRp => {
    const rpHubs = hubsOf(rp.rpNumber);
    return {
      rpNumber: rp.rpNumber,
      usage: injectionUsageSummary(rp),
      times: rp.times.map(injectionTimeLabel).join("、"),
      performs: rpHubs.map((hub) => ({ label: performLabel(hub), kind: hub.status })),
      lines: rp.medicines.map((med) => {
        const mrId = mrIdOf(rp.rpNumber, med.orderInRp);
        return {
          name: med.name,
          ordered: orderedAmountLabel(med),
          ...(med.insulinScale ? { scaled: true } : {}),
          performed: rpHubs.map((hub) => {
            const given = childrenOf(hub).find((a) => mrId && referenceId(a.request?.reference) === mrId);
            return given ? amountLabel(given.dosage?.dose?.value, given.dosage?.dose?.unit) : "";
          }),
        };
      }),
    };
  });

  // 実施時に足した薬剤(request を持たない)は、その実施が対象にした最後の RP の下に「追加」として並べる。
  const addedLines = new Map<string, InjectionComparisonLine>();
  for (const hub of hubs) {
    const rpNumber = rpNumbersOf(hub).at(-1);
    const rp = comparisonRps.find((r) => r.rpNumber === rpNumber);
    if (!rp) continue;
    const column = hubsOf(rp.rpNumber).indexOf(hub);
    for (const a of childrenOf(hub)) {
      if (a.request) continue;
      const name = a.medicationCodeableConcept?.coding?.[0]?.display ?? a.medicationCodeableConcept?.text ?? "";
      const key = `${rp.rpNumber}/${name}`;
      let line = addedLines.get(key);
      if (!line) {
        line = { name: `${name}(追加)`, ordered: "", performed: rp.performs.map(() => "") };
        addedLines.set(key, line);
        rp.lines.push(line);
      }
      line.performed[column] = amountLabel(a.dosage?.dose?.value, a.dosage?.dose?.unit);
    }
  }

  return { rps: comparisonRps };
}

/**
 * 前の日からの変更点(「量: セファゾリン 1g → 2g」の形)。薬剤は名前で突き合わせ、
 * 用法と時刻は RP の番号で突き合わせる。
 */
export function injectionContentDiff(
  previous: fhir4.MedicationRequest[],
  current: fhir4.MedicationRequest[],
): string[] {
  const before = groupInjectionByRp(previous);
  const after = groupInjectionByRp(current);
  const medsOf = (rps: InjectionRpDisplay[]) =>
    new Map(
      rps.flatMap((rp) =>
        rp.medicines.map(
          (m) =>
            [m.name, m.insulinScale ? insulinScaleSummary(m.insulinScale, m.dose) : amountLabel(m.dose, m.unit)] as const,
        ),
      ),
    );
  const beforeMeds = medsOf(before);
  const afterMeds = medsOf(after);
  const lines: string[] = [];

  for (const [name, amount] of afterMeds) {
    if (!beforeMeds.has(name)) lines.push(`追加: ${name} ${amount}`.trim());
    else if (beforeMeds.get(name) !== amount) lines.push(`量: ${name} ${beforeMeds.get(name)} → ${amount}`);
  }
  for (const [name, amount] of beforeMeds) {
    if (!afterMeds.has(name)) lines.push(`削除: ${name} ${amount}`.trim());
  }
  for (const rp of after) {
    const old = before.find((b) => b.rpNumber === rp.rpNumber);
    if (!old) continue;
    const prefix = after.length > 1 ? `RP${rp.rpNumber} ` : "";
    const oldUsage = injectionUsageSummary(old);
    const newUsage = injectionUsageSummary(rp);
    if (oldUsage !== newUsage) lines.push(`${prefix}用法: ${oldUsage || "なし"} → ${newUsage || "なし"}`);
    const oldTimes = old.times.map(injectionTimeLabel).join("、");
    const newTimes = rp.times.map(injectionTimeLabel).join("、");
    if (oldTimes !== newTimes) lines.push(`${prefix}時刻: ${oldTimes || "なし"} → ${newTimes || "なし"}`);
    if ((old.usageComment ?? "") !== (rp.usageComment ?? "")) {
      lines.push(`${prefix}用法コメント: ${old.usageComment || "なし"} → ${rp.usageComment || "なし"}`);
    }
  }
  return lines;
}
