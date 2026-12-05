import { addDays, localDay } from "../lib/dates";
import {
  adverseEventTreatmentLabel,
  parseAdverseEvent,
  type AdverseEventRecord,
  type TreatmentType,
} from "./adverseEventHelpers";
import { responseAnswer, templateRecordState, type TemplateRecordState } from "./conditionTemplateHelpers";
import { plainAnswerText } from "./questionnaireResponseHelpers";

// 医薬品の安全性情報報告(docs/safety-report-design.md)。報告書はテンプレートの回答 1 件で、有害事象の記録
// (Observation)から書き始めた報告は `partOf` でその記録を指す。薬剤の有害事象の記録は被疑薬を持ち、報告書の被疑薬の欄に入る。記録を持たない副作用の報告は `partOf` 無しで書く。
// ここには報告の状態(一覧の行)と、初期値の変数「有害事象」を置く。

/** 施設設定 safety_report(backend の DEFAULT_SAFETY_REPORT と同じ形)。 */
export interface SafetyReportSettings {
  /** 医薬品安全性情報報告書のテンプレートの url(版を問わない)。 */
  template: string;
}

export const DEFAULT_SAFETY_REPORT: SafetyReportSettings = {
  template: "http://fhir-client.local/Questionnaire/pmda-adr-01",
};

/** 一覧の既定で候補に出す Grade の下限。CTCAE の Grade 3 以上を重篤の目安にする。 */
export const SAFETY_REPORT_SERIOUS_GRADE = 3;

// ---- 回答の linkId ----

export const SAFETY_REPORT_STATUS_LINK_ID = "adr_status";
export const SAFETY_REPORT_STATUS_REPORTED = "reported";
export const SAFETY_REPORT_DATE_LINK_ID = "adr_report-date";
export const SAFETY_REPORT_EVENT_LINK_ID = "adr_event";
export const SAFETY_REPORT_ONSET_LINK_ID = "adr_onset";
export const SAFETY_REPORT_SERIOUSNESS_LINK_ID = "adr_seriousness";

export type SafetyReportState = TemplateRecordState | "written";

export const SAFETY_REPORT_STATE_LABELS: Record<SafetyReportState, string> = {
  missing: "未報告",
  draft: "記入中",
  written: "記入済",
  done: "報告済",
};

/** 回答が指す有害事象の記録(Observation)の id。無ければ空。 */
export function safetyReportObservationIdOf(response: Pick<fhir4.QuestionnaireResponse, "partOf">): string {
  return (
    response.partOf
      ?.map((reference) => reference.reference?.match(/^Observation\/(.+)$/)?.[1] ?? "")
      .find(Boolean) ?? ""
  );
}

/** 報告の状態。回答が確定していても、報告状況が「報告済」でなければ「記入済」。 */
export function safetyReportStateOf(response: fhir4.QuestionnaireResponse | undefined): SafetyReportState {
  const state = templateRecordState(response);
  if (state !== "done") return state;
  return responseAnswer(response, SAFETY_REPORT_STATUS_LINK_ID)?.valueCoding?.code === SAFETY_REPORT_STATUS_REPORTED
    ? "done"
    : "written";
}

/**
 * 報告の候補にする記録。医薬品による有害事象(化学療法、造影剤を使う放射線検査、原因が薬剤の記録)だけ。
 * 放射線治療・部門オーダー(処置・手術・輸血など)・その他を原因にした記録は除く。
 */
const SAFETY_REPORT_TREATMENT_TYPES: readonly TreatmentType[] = ["chemo-regimen", "rad", "medication"];

export function isSafetyReportCandidate(record: AdverseEventRecord): boolean {
  return SAFETY_REPORT_TREATMENT_TYPES.includes(record.treatmentType);
}

export interface SafetyReportRow {
  key: string;
  patientId: string;
  /** 有害事象の記録。記録を持たない報告の行では無い。 */
  event?: AdverseEventRecord;
  /** 副作用の名称(記録の用語、無ければ報告書の副作用名)。 */
  eventName: string;
  grade: number | null;
  /** 発現日。 */
  onset: string;
  /** 原因の治療(「mFOLFOX6 第 2 クール」)。記録を持たない報告では空。 */
  treatment: string;
  /** 報告書の重篤性(「重篤」「非重篤」)。 */
  seriousness: string;
  state: SafetyReportState;
  response?: fhir4.QuestionnaireResponse;
  reportedOn: string;
}

function answerText(response: fhir4.QuestionnaireResponse | undefined, linkId: string): string {
  return plainAnswerText(responseAnswer(response, linkId) ?? {});
}

/** 同じ記録に当たる回答のうち採るもの。確定を優先し、同じ状態なら新しい方。 */
function pickResponse(responses: fhir4.QuestionnaireResponse[]): fhir4.QuestionnaireResponse | undefined {
  return [...responses].sort((a, b) => {
    const rank = (r: fhir4.QuestionnaireResponse) => (templateRecordState(r) === "done" ? 0 : 1);
    return rank(a) - rank(b) || (b.authored ?? "").localeCompare(a.authored ?? "");
  })[0];
}

/**
 * 有害事象の記録と報告書を `partOf` で突き合わせて行にする。記録に当たらない報告書(記録を持たない副作用の報告と、
 * 期間の外の記録を指す報告)は、発現日(無ければ記入日)が from〜to のものを報告書だけの行にする。行は発現日の新しい順。
 */
export function safetyReportRows(
  events: AdverseEventRecord[],
  responses: fhir4.QuestionnaireResponse[],
  from: string,
  to: string,
): SafetyReportRow[] {
  const candidates = events.filter(isSafetyReportCandidate);
  const live = responses.filter((r) => r.status !== "entered-in-error" && r.status !== "stopped");
  const eventIds = new Set(candidates.map((event) => event.id));
  const byEvent = new Map<string, fhir4.QuestionnaireResponse[]>();
  const standalone: fhir4.QuestionnaireResponse[] = [];
  for (const response of live) {
    const id = safetyReportObservationIdOf(response);
    if (id && eventIds.has(id)) byEvent.set(id, [...(byEvent.get(id) ?? []), response]);
    else standalone.push(response);
  }

  const eventRows = candidates.map((event): SafetyReportRow => {
    const response = pickResponse(byEvent.get(event.id) ?? []);
    return {
      key: `Observation/${event.id}`,
      patientId: event.observation.subject?.reference?.split("/").pop() ?? "",
      event,
      eventName: event.term,
      grade: event.grade,
      onset: event.onset,
      treatment: adverseEventTreatmentLabel(event),
      seriousness: answerText(response, SAFETY_REPORT_SERIOUSNESS_LINK_ID),
      state: safetyReportStateOf(response),
      response,
      reportedOn: answerText(response, SAFETY_REPORT_DATE_LINK_ID),
    };
  });
  const standaloneRows = standalone
    .map((response): SafetyReportRow => ({
      key: `QuestionnaireResponse/${response.id}`,
      patientId: response.subject?.reference?.split("/").pop() ?? "",
      eventName: answerText(response, SAFETY_REPORT_EVENT_LINK_ID),
      grade: null,
      onset: answerText(response, SAFETY_REPORT_ONSET_LINK_ID) || localDay(response.authored ?? ""),
      treatment: "",
      seriousness: answerText(response, SAFETY_REPORT_SERIOUSNESS_LINK_ID),
      state: safetyReportStateOf(response),
      response,
      reportedOn: answerText(response, SAFETY_REPORT_DATE_LINK_ID),
    }))
    .filter((row) => (!from || row.onset >= from) && (!to || row.onset <= to));
  return [...eventRows, ...standaloneRows].sort((a, b) => b.onset.localeCompare(a.onset));
}

/** 一覧の既定の期間(今日までの 90 日)。 */
export function defaultSafetyReportFrom(today: string): string {
  return addDays(today, -90);
}

// ---- 初期値の変数「有害事象」 ----

/** 元データを読む必要がある変数名(% なし)。 */
export const ADVERSE_EVENT_POPULATE_VARIABLES = [
  "adverseEventTerm",
  "adverseEventGrade",
  "adverseEventOnset",
  "adverseEventResolved",
  "adverseEventTreatment",
  "adverseEventNote",
  "adverseEventDrugs",
] as const;

/** 変数 `%adverseEventDrugs` の 1 要素(被疑薬 1 剤)。 */
export interface AdverseEventDrugPopulateValue {
  name: string;
  route: string;
  dose: string;
  start: string;
  end: string;
  reason: string;
}

/**
 * 記入の対象の有害事象(回答の partOf が指す Observation)の値。対象が無ければ空
 * (記録を持たない副作用の報告に、関係の無い記録を写さない)。
 */
export function adverseEventPopulateValues(observation: fhir4.Observation | undefined): Record<string, unknown> {
  const record = observation ? parseAdverseEvent(observation) : null;
  return {
    adverseEventTerm: record?.term ?? "",
    adverseEventGrade: record?.grade,
    adverseEventOnset: record?.onset ?? "",
    adverseEventResolved: record?.resolved ?? "",
    adverseEventTreatment: record ? adverseEventTreatmentLabel(record) : "",
    adverseEventNote: record?.note ?? "",
    adverseEventDrugs: (record?.suspectDrugs ?? []).map(
      ({ name, route, dose, start, end, reason }): AdverseEventDrugPopulateValue => ({
        name,
        route,
        dose,
        start,
        end,
        reason,
      }),
    ),
  };
}
