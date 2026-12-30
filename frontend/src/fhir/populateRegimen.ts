// 様式・テンプレートの変数 %regimen(化学療法レジメンの治療経過)の純粋関数。
// 患者に渡す治療経過の文書(連携充実加算の要件)に、レジメン・実施状況・投与量・副作用をそのまま入れるためのもの。
import { adverseEventsOf, sortAdverseEventsForReview, type AdverseEventRecord } from "./adverseEventHelpers";
import { MEDICINE_CODE_SYSTEM, YJ_CODE_SYSTEM } from "./prescriptionHelpers";
import {
  isDayOrderDone,
  orderedDoseOf,
  parseRegimenApplication,
  regimenDoseOf,
  withheldOnDay,
  withheldText,
  type RegimenApplication,
  type RegimenDayOrder,
} from "./regimenOrderHelpers";
import { codingBySystem } from "./shared";

/** 参照するときだけレジメンの適用・日オーダー・有害事象を読む。 */
export const REGIMEN_POPULATE_VARIABLES = ["regimen"] as const;

/** YJ コード・薬価基準コードの上 2 桁。薬効分類「腫瘍用薬」。 */
const ANTINEOPLASTIC_PREFIX = "42";
/** 投与の経過に並べるクール数(新しい方から)。 */
const PROGRESS_CYCLES = 6;

export interface RegimenPopulateSources {
  headers: fhir4.ServiceRequest[];
  orders: RegimenDayOrder[];
  adverseEvents: AdverseEventRecord[];
  /** 医薬品コード → 薬価基準コード。YJ コードの付いていない薬剤(`medicineCodesWithoutYj`)の分。 */
  yakkaCodes: Map<string, string>;
}

export interface RegimenPopulateValue {
  name: string;
  /** 対象プロブレムの病名(番号を除く)。 */
  problem: string;
  startDate: string;
  plannedCycles: number | undefined;
  /** 今回(今日までで最後の投与日)のクールと相対日・日付。 */
  cycle: number | undefined;
  day: number | undefined;
  date: string;
  /** 「第 3 クール Day 1（予定 12 クール）」。 */
  cycleText: string;
  /** 実施済の投与日を 1 クール 1 行で。 */
  progress: string;
  /** 今回の抗悪性腫瘍剤の投与量を 1 剤 1 行で。 */
  doses: string;
  /** 減量の理由。 */
  reduction: string;
  /** 今回休薬した薬剤と理由。 */
  withheld: string;
  /** 継続中か、今回のクールで記録した有害事象を 1 件 1 行で。 */
  adverseEvents: string;
  /** 今回より後の、登録済みの次の投与日。 */
  nextDate: string;
}

function slash(date: string): string {
  return date.replaceAll("-", "/");
}

/** 適用中・休止中を先に、その中で開始日の新しいもの。今日投与するレジメンがあればそれ。 */
function targetApplication(
  applications: RegimenApplication[],
  orders: RegimenDayOrder[],
  today: string,
): RegimenApplication | undefined {
  const todays = new Set(orders.filter((o) => o.date === today).map((o) => o.ref.regimenSrId));
  const running = (a: RegimenApplication) => a.status === "active" || a.status === "on-hold";
  return [...applications].sort(
    (a, b) =>
      Number(todays.has(b.id)) - Number(todays.has(a.id)) ||
      Number(running(b)) - Number(running(a)) ||
      b.startDate.localeCompare(a.startDate),
  )[0];
}

function codeOf(mr: fhir4.MedicationRequest, system: string): string {
  return codingBySystem(mr.medicationCodeableConcept?.coding, system)?.code ?? "";
}

/** 薬効分類を知るのに医薬品マスタを引く薬剤(YJ コードの付いていないもの)の医薬品コード。 */
export function medicineCodesWithoutYj(orders: RegimenDayOrder[]): string[] {
  return unique(
    orders.flatMap((o) =>
      o.medicationRequests.filter((mr) => !codeOf(mr, YJ_CODE_SYSTEM)).map((mr) => codeOf(mr, MEDICINE_CODE_SYSTEM)),
    ),
  );
}

/** 薬効分類の分からない薬剤は、投与量の欄から黙って落とさないよう抗悪性腫瘍剤とみなす。 */
function isAntineoplastic(mr: fhir4.MedicationRequest, yakkaCodes: Map<string, string>): boolean {
  const code = codeOf(mr, YJ_CODE_SYSTEM) || yakkaCodes.get(codeOf(mr, MEDICINE_CODE_SYSTEM)) || "";
  return code === "" || code.startsWith(ANTINEOPLASTIC_PREFIX);
}

function doseLine(mr: fhir4.MedicationRequest, kind: RegimenDayOrder["kind"]): string {
  const dose = orderedDoseOf(mr);
  const ratio = regimenDoseOf(mr)?.ratio ?? 100;
  return [
    mr.medicationCodeableConcept?.text ?? "",
    dose ? `${kind === "prescription" ? "1日 " : ""}${dose.value} ${dose.unit}`.trim() : "",
    ratio !== 100 ? `（標準量の ${ratio}%）` : "",
    mr.dosageInstruction?.[0]?.text ?? "",
  ]
    .filter(Boolean)
    .join(" ");
}

function progressText(orders: RegimenDayOrder[], today: string): string {
  const byCycle = new Map<number, Set<string>>();
  for (const order of orders) {
    if (!isDayOrderDone(order, today)) continue;
    byCycle.set(order.ref.cycle, (byCycle.get(order.ref.cycle) ?? new Set()).add(order.date));
  }
  return [...byCycle]
    .sort(([a], [b]) => a - b)
    .slice(-PROGRESS_CYCLES)
    .map(([cycle, dates]) => `第 ${cycle} クール: ${[...dates].sort().map(slash).join("、")}`)
    .join("\n");
}

function adverseEventText(record: AdverseEventRecord): string {
  const period = record.resolved ? `${slash(record.onset)}〜${slash(record.resolved)} 回復` : `${slash(record.onset)}〜`;
  return `${record.term} Grade ${record.grade}（${period}）`;
}

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

/** %regimen。レジメンの適用が無ければ undefined。 */
export function regimenPopulateValue(
  sources: RegimenPopulateSources | undefined,
  today: string,
): RegimenPopulateValue | undefined {
  const applications = (sources?.headers ?? [])
    .map(parseRegimenApplication)
    .filter((a): a is RegimenApplication => a !== null);
  const live = (sources?.orders ?? []).filter((o) => o.status !== "cancelled");
  const application = targetApplication(applications, live, today);
  if (!sources || !application) return undefined;

  const orders = live.filter((o) => o.ref.regimenSrId === application.id);
  const date = orders.reduce((max, o) => (o.date <= today && o.date > max ? o.date : max), "");
  const current = orders.filter((o) => o.date === date);
  const ref = current[0]?.ref;
  const nextDate = orders.map((o) => o.date).filter((d) => d > (date || today)).sort()[0] ?? "";
  const cycleStart = orders
    .filter((o) => o.ref.cycle === ref?.cycle)
    .reduce((min, o) => (min === "" || o.date < min ? o.date : min), "");
  const events = adverseEventsOf(sources.adverseEvents, application.id).filter(
    (r) => !r.resolved || (cycleStart !== "" && r.resolved >= cycleStart),
  );
  const planned = application.plannedCycles;

  return {
    name: application.name,
    problem: (application.problem?.display ?? "").replace(/^#\S+\s+/, ""),
    startDate: application.startDate,
    plannedCycles: planned ?? undefined,
    cycle: ref?.cycle,
    day: ref?.day,
    date,
    cycleText: ref ? `第 ${ref.cycle} クール Day ${ref.day}${planned ? `（予定 ${planned} クール）` : ""}` : "",
    progress: progressText(orders, today),
    doses: current
      .flatMap((o) => o.medicationRequests.filter((mr) => isAntineoplastic(mr, sources.yakkaCodes)).map((mr) => doseLine(mr, o.kind)))
      .join("\n"),
    reduction: unique(current.map((o) => o.ref.reduction)).join("、"),
    withheld: unique(current.map((o) => withheldText(withheldOnDay(o.ref), o.ref.withheldReason))).join("、"),
    adverseEvents: sortAdverseEventsForReview(events).map(adverseEventText).join("\n"),
    nextDate,
  };
}
