// 様式文書の「転記」モーダルに出す行。カルテのカードと同じ単位(KarteTimelineItem)・病名・検査結果を、
// 項目へ追記する文字列(複数行)にする。
import { cardTitle } from "../components/karteCardLabels";
import { problemLabel, summarizeCondition } from "./conditionHelpers";
import { localDay, clockTime } from "../lib/dates";
import type { TransferKind } from "./documentFormLayout";
import { groupInjectionByRp, injectionUsageSummary } from "./injectionHelpers";
import {
  KARTE_KIND_LABELS,
  isKarteRecordItem,
  isOrderItem,
  karteDayLabel,
  type KarteTimelineItem,
} from "./karteTimeline";
import { observationIdsFromReport, observationLineDisplay } from "./labResultHelpers";
import { orderTransferLines } from "./orderTransferLines";
import { prescriptionRpLines } from "./populateContext";

export interface TransferRow {
  id: string;
  kind: TransferKind;
  /** 並べる日(YYYY-MM-DD)。日付の無いもの・日付で並べないもの(病名)は空。 */
  day: string;
  /** 一覧での位置。同じ日の中はこの順に転記する。 */
  position: number;
  /** 一覧に出す 1 行。 */
  label: string;
  /** 転記する文字列(行ごと)。 */
  lines: string[];
  /** 続けて転記する同じ見出しの行の上に、1 回だけ書く見出し(検査結果の採血日)。 */
  heading?: string;
  /** 検査名(略称を含む)。一覧の絞り込みに使う。 */
  testName?: string;
  /** 基準範囲を外れた検査結果か。 */
  abnormal?: boolean;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function slashDay(day: string): string {
  return DAY.test(day) ? day.replaceAll("-", "/") : karteDayLabel(day);
}

function injectionRpLines(medicationRequests: fhir4.MedicationRequest[]): string[] {
  const lines: string[] = [];
  for (const rp of groupInjectionByRp(medicationRequests)) {
    lines.push(`Rp${rp.rpNumber}`);
    for (const medicine of rp.medicines) {
      const dose =
        medicine.dose !== undefined
          ? ` ${medicine.dose}${medicine.unit ?? ""}${medicine.potency ? "(力価)" : ""}`
          : "";
      const comment = medicine.comment ? `（${medicine.comment}）` : "";
      lines.push(`　${medicine.name}${dose}${comment}`);
    }
    const usage = injectionUsageSummary(rp);
    const usageComment = rp.usageComment ? `（${rp.usageComment}）` : "";
    if (usage || usageComment) lines.push(`　用法: ${usage}${usageComment}`);
  }
  return lines;
}

/** オーダー(カード)を転記の種別で振り分ける。 */
export function transferKindOfItem(item: KarteTimelineItem): TransferKind | null {
  if (item.kind === "prescription") return "prescription";
  if (item.kind === "injection") return "injection";
  return isKarteRecordItem(item) ? null : "order";
}

export function transferRowsOfItems(items: { day: string; item: KarteTimelineItem }[], kind: TransferKind): TransferRow[] {
  return items.flatMap(({ day, item }, position) =>
    transferKindOfItem(item) === kind
      ? [{ ...transferTextOfItem(day, item), id: item.id, kind, day: DAY.test(day) ? day : "", position }]
      : [],
  );
}

function transferTextOfItem(day: string, item: KarteTimelineItem): Pick<TransferRow, "label" | "lines"> {
  const date = slashDay(day);
  const title = cardTitle(item);
  const kindLabel = KARTE_KIND_LABELS[item.kind];
  if (item.kind === "prescription") {
    return {
      label: `${date} ${kindLabel} ${title}`.trim(),
      lines: [`【処方 ${date}】`, ...prescriptionRpLines(item.medicationRequests)],
    };
  }
  if (item.kind === "injection") {
    return {
      label: `${date} ${kindLabel} ${title}`.trim(),
      lines: [`【注射 ${date}】`, ...injectionRpLines(item.medicationRequests)],
    };
  }
  const label = [date, kindLabel, title].filter(Boolean).join(" ");
  if (!isOrderItem(item)) return { label, lines: [label] };
  // 部門オーダーは処方・注射と同じく見出しの下に内容(項目・検体・指示)を字下げして並べる。
  const header = `【${kindLabel} ${date}】${title}`.trim();
  return { label, lines: [header, ...orderTransferLines(item)] };
}

export function transferRowsOfConditions(conditions: fhir4.Condition[]): TransferRow[] {
  return conditions
    .map((condition, position): TransferRow | null => {
      const summary = summarizeCondition(condition);
      if (!summary.name) return null;
      const period = summary.startDate
        ? `(${summary.startDate.replaceAll("-", "/")}〜${summary.endDate ? summary.endDate.replaceAll("-", "/") : ""})`
        : "";
      const outcome = summary.outcomeDisplay ? ` ${summary.outcomeDisplay}` : "";
      const line = `${problemLabel(condition)}${period}${outcome}`;
      return { id: summary.id || line, kind: "condition", day: "", position, label: line, lines: [line] };
    })
    .filter((row): row is TransferRow => row !== null);
}

/** 新しい順の検査結果のうち、同じ採血時刻のものを報告書の項目の順にする(上流は同じ時刻の中の順を決めない)。 */
export function sortByReportOrder(
  observations: fhir4.Observation[],
  reports: fhir4.DiagnosticReport[],
): fhir4.Observation[] {
  const rank = new Map(
    [...reports]
      .sort((a, b) => (a.id ?? "").localeCompare(b.id ?? ""))
      .flatMap(observationIdsFromReport)
      .map((id, index) => [id, index]),
  );
  const times = [...new Set(observations.map((obs) => obs.effectiveDateTime))];
  const timeRank = new Map(times.map((time, index) => [time, index]));
  const rankOf = (obs: fhir4.Observation) => rank.get(obs.id ?? "") ?? rank.size;
  return [...observations].sort(
    (a, b) =>
      timeRank.get(a.effectiveDateTime)! - timeRank.get(b.effectiveDateTime)! || rankOf(a) - rankOf(b),
  );
}

/**
 * 件数の上限で打ち切られた検査結果(新しい順)から、途中で切れたいちばん古い日を外す。
 * 日ごとに選ぶので、一部の項目しか無い日をその日の全項目に見せない。1 日ぶんしか無ければそのまま返す。
 */
export function withoutPartialDay(observations: fhir4.Observation[]): fhir4.Observation[] {
  const dayOf = (obs: fhir4.Observation) => localDay(obs.effectiveDateTime ?? obs.issued);
  const last = observations.at(-1);
  if (!last) return observations;
  const complete = observations.filter((obs) => dayOf(obs) !== dayOf(last));
  return complete.length > 0 ? complete : observations;
}

/** 検査結果を 1 項目 1 行にする。同じ日に同じ項目が 2 回以上あれば、採血の時刻を添えて見分ける。 */
export function transferRowsOfLabResults(observations: fhir4.Observation[]): TransferRow[] {
  const results = observations
    .map((obs, position) => {
      const at = obs.effectiveDateTime ?? obs.issued ?? "";
      return { line: observationLineDisplay(obs), day: localDay(at), time: clockTime(at), position };
    })
    .filter(({ line }) => line.name);
  const counts = new Map<string, number>();
  for (const { day, line } of results) {
    const key = `${day}\n${line.name}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return results.map(({ line, day, time, position }) => {
    const repeated = (counts.get(`${day}\n${line.name}`) ?? 0) > 1;
    const name = repeated && time ? `${line.name}(${time})` : line.name;
    const value = [line.value, line.unit].filter(Boolean).join(" ");
    const flag = line.interpretation ? ` (${line.interpretation})` : "";
    const text = `${name}: ${value}${flag}`;
    return {
      id: line.id || `${day} ${text}`,
      kind: "lab",
      day,
      position,
      label: text,
      lines: [text],
      heading: day ? `【検査結果 ${slashDay(day)}】` : "【検査結果】",
      testName: `${line.name}\n${line.abbreviation}`,
      abnormal: Boolean(line.interpretation),
    };
  });
}

/** 検査結果を採血日ごとに、一覧の並び(新しい日が先)で束ねる。 */
export function groupTransferRowsByDay(rows: TransferRow[]): { day: string; label: string; rows: TransferRow[] }[] {
  const groups = new Map<string, TransferRow[]>();
  for (const row of rows) groups.set(row.day, [...(groups.get(row.day) ?? []), row]);
  return [...groups].map(([day, items]) => ({ day, label: day ? slashDay(day) : "日付なし", rows: items }));
}

/**
 * 選んだ行を転記する文字列にする。種別は kinds の順、種別の中は日付の古い順(日付の無いものは最後)で、
 * 同じ日と病名は一覧の順。
 */
export function transferLines(rows: TransferRow[], kinds: TransferKind[]): string[] {
  const sorted = [...rows].sort(
    (a, b) =>
      kinds.indexOf(a.kind) - kinds.indexOf(b.kind) ||
      Number(!a.day) - Number(!b.day) ||
      a.day.localeCompare(b.day) ||
      a.position - b.position,
  );
  return sorted.flatMap((row, index) =>
    row.heading && row.heading !== sorted[index - 1]?.heading ? [row.heading, ...row.lines] : row.lines,
  );
}

/** 項目のいまの値に、転記する文字列を足す。1 行の項目は「、」でつなぎ、見出しの直後には入れない。 */
export function appendTransferLines(current: string, lines: string[], multiline: boolean): string {
  return [current, ...lines]
    .filter(Boolean)
    .reduce((text, line) => {
      if (!text) return line;
      if (multiline) return `${text}\n${line}`;
      return text.endsWith("】") ? `${text}${line}` : `${text}、${line}`;
    }, "");
}
