import { addDays, localDay } from "../lib/dates";
import {
  adverseEventTreatmentLabel,
  parseAdverseEvent,
  type AdverseEventRecord,
  type TreatmentType,
} from "./adverseEventHelpers";
import { summarizeAllergy } from "./allergyHelpers";
import { responseAnswer, templateRecordState, type TemplateRecordState } from "./conditionTemplateHelpers";
import { parseImplantBundle, type ImplantRecord } from "./implantHelpers";
import { plainAnswerText, questionnaireResponseFocus } from "./questionnaireResponseHelpers";
import { conceptLabel, referenceIdOfType } from "./shared";
import { isReactionObservation, isReactionPresent, reactionSymptomsLabel } from "./transfusionResultHelpers";

// 医薬品の安全性情報報告(docs/safety-report-design.md)。報告書はテンプレートの回答 1 件で、報告の候補の記録から書き始めた
// 報告はその記録を指す。候補は有害事象の記録(Observation)・輸血副作用(Observation)・薬剤アレルギー(AllergyIntolerance)・
// 不具合で取り出した植込み機器(Procedure)で、Observation と Procedure は `partOf`、AllergyIntolerance は `partOf` で指せないので回答の拡張(QR_FOCUS_EXT_URL)で指す。
// 記録を持たない副作用の報告はどちらも無しで書く。ここには報告の状態(一覧の行)と、初期値の変数「有害事象」を置く。

/** 施設設定 safety_report(backend の DEFAULT_SAFETY_REPORT と同じ形)。 */
export interface SafetyReportSettings {
  /** 医薬品安全性情報報告書のテンプレートの url(版を問わない)。 */
  template: string;
  /** 予防接種後副反応疑い報告書のテンプレートの url(版を問わない)。原因が予防接種の有害事象の報告に使う。 */
  vaccine_template: string;
  /** 医療機器安全性情報報告書のテンプレートの url(版を問わない)。植込み機器の不具合の報告に使う。 */
  device_template: string;
}

export const DEFAULT_SAFETY_REPORT: SafetyReportSettings = {
  template: "http://fhir-client.local/Questionnaire/pmda-adr-01",
  vaccine_template: "http://fhir-client.local/Questionnaire/vaccine-aefi-01",
  device_template: "http://fhir-client.local/Questionnaire/pmda-device-01",
};

/** 報告書の様式。医薬品安全性情報報告書・予防接種後副反応疑い報告書・医療機器安全性情報報告書。 */
export type SafetyReportForm = "drug" | "vaccine" | "device";

const SAFETY_REPORT_TEMPLATE_KEYS: Record<SafetyReportForm, keyof SafetyReportSettings> = {
  drug: "template",
  vaccine: "vaccine_template",
  device: "device_template",
};

export function safetyReportTemplateUrl(settings: SafetyReportSettings, form: SafetyReportForm): string {
  return settings[SAFETY_REPORT_TEMPLATE_KEYS[form]];
}

/** 回答の様式。回答の canonical(版つき)の url で見分け、どれでもなければ医薬品。 */
export function safetyReportFormOfResponse(response: fhir4.QuestionnaireResponse, settings: SafetyReportSettings): SafetyReportForm {
  const url = (response.questionnaire ?? "").split("|")[0];
  if (url === settings.vaccine_template) return "vaccine";
  return url === settings.device_template ? "device" : "drug";
}

/** 一覧の既定で候補に出す Grade の下限。CTCAE の Grade 3 以上を重篤の目安にする。 */
export const SAFETY_REPORT_SERIOUS_GRADE = 3;

// ---- 回答の linkId ----

export const SAFETY_REPORT_STATUS_LINK_ID = "adr_status";
export const SAFETY_REPORT_STATUS_REPORTED = "reported";
export const SAFETY_REPORT_DATE_LINK_ID = "adr_report-date";
export const SAFETY_REPORT_EVENT_LINK_ID = "adr_event";
export const SAFETY_REPORT_ONSET_LINK_ID = "adr_onset";
export const SAFETY_REPORT_SERIOUSNESS_LINK_ID = "adr_seriousness";
/** 健康被害の内容(医療機器の報告書)。不具合の内容が無い報告の名称に使う。 */
export const SAFETY_REPORT_HARM_LINK_ID = "adr_harm-detail";

export type SafetyReportState = TemplateRecordState | "written";

export const SAFETY_REPORT_STATE_LABELS: Record<SafetyReportState, string> = {
  missing: "未報告",
  draft: "記入中",
  written: "記入済",
  done: "報告済",
};

/** 回答が指す報告の候補の記録(「Observation/<id>」「Procedure/<id>」「AllergyIntolerance/<id>」)。無ければ空。 */
export function safetyReportFocusOf(response: Pick<fhir4.QuestionnaireResponse, "partOf" | "extension">): string {
  const part = response.partOf?.map((reference) => reference.reference ?? "").find((r) => /^(?:Observation|Procedure)\//.test(r));
  return part ?? questionnaireResponseFocus(response);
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
 * 報告の候補にする有害事象の記録。医薬品による有害事象(化学療法、造影剤を使う放射線検査、原因が薬剤の記録)と、
 * 予防接種を原因にした記録(副反応疑い。docs/immunization-design.md §6)。
 * 放射線治療・部門オーダー(処置・手術・輸血など)・その他を原因にした記録は除く。
 */
const SAFETY_REPORT_TREATMENT_TYPES: readonly TreatmentType[] = ["chemo-regimen", "rad", "medication", "immunization"];

export function isSafetyReportCandidate(record: AdverseEventRecord): boolean {
  return SAFETY_REPORT_TREATMENT_TYPES.includes(record.treatmentType);
}

/** 候補の出どころ。 */
export type SafetyReportSource = "adverse-event" | "allergy" | "transfusion" | "immunization" | "implant";

export const SAFETY_REPORT_SOURCE_LABELS: Record<SafetyReportSource, string> = {
  "adverse-event": "有害事象",
  allergy: "薬剤アレルギー",
  transfusion: "輸血副作用",
  immunization: "予防接種",
  implant: "植込み機器",
};

/** 候補を報告する様式。予防接種の副反応疑いと医療機器の不具合は様式が別。 */
export function safetyReportFormOfSource(source: SafetyReportSource): SafetyReportForm {
  if (source === "immunization") return "vaccine";
  return source === "implant" ? "device" : "drug";
}

/** 記録を持たない報告書の行の区分。医薬品の報告書は空。 */
export const SAFETY_REPORT_FORM_LABELS: Record<SafetyReportForm, string> = {
  drug: "",
  vaccine: SAFETY_REPORT_SOURCE_LABELS.immunization,
  device: "医療機器",
};

/** 報告の候補 1 件。 */
export interface SafetyReportCandidate {
  /** 報告書が指す記録(「Observation/<id>」「AllergyIntolerance/<id>」「Procedure/<id>」)。 */
  reference: string;
  source: SafetyReportSource;
  patientId: string;
  /** 副作用の名称(有害事象の用語、アレルギーの症状、輸血副作用の症状)か、不具合の内容。 */
  eventName: string;
  /** CTCAE の Grade。有害事象の記録だけが持つ。 */
  grade: number | null;
  /** 発現日。植込み機器の不具合は取り出し日。 */
  onset: string;
  resolved: string;
  /** 原因(「mFOLFOX6 第 2 クール」、アレルギーの医薬品、輸血の製剤、植込み機器の種別と製品)。 */
  treatment: string;
  /** 一覧の既定の絞り込み(重篤の目安)に当たるか。 */
  serious: boolean;
}

function referenceDisplayId(reference: fhir4.Reference | undefined): string {
  return reference?.reference?.split("/").pop() ?? "";
}

/** 有害事象の記録の候補。Grade 3 以上を重篤の目安にする(Grade の無い記録も出す)。 */
export function adverseEventCandidate(record: AdverseEventRecord): SafetyReportCandidate {
  return {
    reference: `Observation/${record.id}`,
    source: record.treatmentType === "immunization" ? "immunization" : "adverse-event",
    patientId: referenceDisplayId(record.observation.subject),
    eventName: record.term,
    grade: record.grade,
    onset: record.onset,
    resolved: record.resolved,
    treatment: adverseEventTreatmentLabel(record),
    serious: record.grade === null || record.grade >= SAFETY_REPORT_SERIOUS_GRADE,
  };
}

/** 発現日。無ければ記録日(登録した日に出た副作用として扱う)。 */
function allergyOnset(allergy: fhir4.AllergyIntolerance): string {
  const summary = summarizeAllergy(allergy);
  return summary.onsetDate || summary.recordedDate;
}

/** 薬剤アレルギーの候補。重篤度「高」を重篤の目安にする。 */
export function allergyCandidate(allergy: fhir4.AllergyIntolerance): SafetyReportCandidate {
  const summary = summarizeAllergy(allergy);
  return {
    reference: `AllergyIntolerance/${allergy.id ?? ""}`,
    source: "allergy",
    patientId: referenceDisplayId(allergy.patient),
    eventName: summary.reaction || (allergy.type === "intolerance" ? "不耐症" : "アレルギー"),
    grade: null,
    onset: allergyOnset(allergy),
    resolved: "",
    treatment: summary.name,
    serious: allergy.criticality === "high",
  };
}

/** 輸血副作用の Observation と同じ実施記録(ハブ)にぶら下がる、入れたバッグ。 */
function transfusedBags(
  reaction: fhir4.Observation,
  administrations: fhir4.MedicationAdministration[],
): fhir4.MedicationAdministration[] {
  const hubs = new Set((reaction.partOf ?? []).map((reference) => referenceIdOfType(reference.reference, "Procedure")));
  return administrations.filter(
    (administration) =>
      administration.status === "completed" &&
      (administration.partOf ?? []).some((reference) => hubs.has(referenceIdOfType(reference.reference, "Procedure"))),
  );
}

function uniqueProductNames(bags: fhir4.MedicationAdministration[]): string[] {
  return [...new Set(bags.map((bag) => conceptLabel(bag.medicationCodeableConcept)).filter(Boolean))];
}

/** 原因の表示(「輸血 赤血球液-LR「日赤」2単位」)。 */
function transfusionTreatmentLabel(bags: fhir4.MedicationAdministration[]): string {
  return ["輸血", uniqueProductNames(bags).join("、")].filter(Boolean).join(" ");
}

/** 輸血副作用(あり)の候補。輸血副作用は Grade を持たないので、重篤の目安の絞り込みでも出す。 */
export function transfusionReactionCandidate(
  reaction: fhir4.Observation,
  administrations: fhir4.MedicationAdministration[],
): SafetyReportCandidate {
  return {
    reference: `Observation/${reaction.id ?? ""}`,
    source: "transfusion",
    patientId: referenceDisplayId(reaction.subject),
    eventName: reactionSymptomsLabel(reaction) || "輸血副作用",
    grade: null,
    onset: localDay(reaction.effectiveDateTime),
    resolved: "",
    treatment: transfusionTreatmentLabel(transfusedBags(reaction, administrations)),
    serious: true,
  };
}

/**
 * 不具合で取り出した植込み機器の候補。内容は取り出しのコメント、発現日は取り出し日(不具合が起きた日は台帳に無い)。
 * 医療機器は健康被害のおそれがある不具合も報告の対象なので、重篤の目安の絞り込みでも出す。
 */
export function implantMalfunctionCandidate(record: ImplantRecord): SafetyReportCandidate {
  return {
    reference: `Procedure/${record.id}`,
    source: "implant",
    patientId: referenceDisplayId(record.procedure.subject),
    eventName: record.removalNote || "不具合",
    grade: null,
    onset: localDay(record.removedAt),
    resolved: "",
    treatment: [record.typeName, record.deviceLabel].filter(Boolean).join(" "),
    serious: true,
  };
}

/** 候補の元の記録(一覧で読んだもの)。 */
export interface SafetyReportCandidateSources {
  /** 有害事象の記録(category = adverse-event の Observation)。 */
  adverseEvents: fhir4.Observation[];
  /** 医薬品のアレルギー。 */
  allergies: fhir4.AllergyIntolerance[];
  /** 輸血副作用の Observation と、同じ実施記録のバッグ(MedicationAdministration)。 */
  transfusion: fhir4.Resource[];
  /** 不具合で取り出した植込みの Procedure と機器。 */
  implants: fhir4.Resource[];
}

/**
 * 報告の候補。同じ副作用を有害事象の記録とアレルギーの両方に登録したとき(造影剤の副作用の記録から
 * アレルギーを登録したときなど)は、同じ患者・同じ発現日の有害事象の記録があるアレルギーを候補にしない。
 * 予防接種の有害事象は様式が別(医薬品のアレルギーと同じ副作用ではない)なので、この照らし合わせに使わない。
 */
export function safetyReportCandidates(sources: SafetyReportCandidateSources): SafetyReportCandidate[] {
  const events = sources.adverseEvents
    .map(parseAdverseEvent)
    .filter((record): record is AdverseEventRecord => record !== null && isSafetyReportCandidate(record))
    .map(adverseEventCandidate);
  const eventDays = new Set(
    events
      .filter((event) => safetyReportFormOfSource(event.source) === "drug")
      .map((event) => `${event.patientId}|${event.onset}`),
  );
  const allergies = sources.allergies
    .map(allergyCandidate)
    .filter((candidate) => !eventDays.has(`${candidate.patientId}|${candidate.onset}`));
  const administrations = sources.transfusion.filter(
    (r): r is fhir4.MedicationAdministration => r.resourceType === "MedicationAdministration",
  );
  const reactions = sources.transfusion
    .filter((r): r is fhir4.Observation => r.resourceType === "Observation")
    .filter(isReactionPresent)
    .map((reaction) => transfusionReactionCandidate(reaction, administrations));
  const implants = parseImplantBundle(sources.implants).map(implantMalfunctionCandidate);
  return [...events, ...allergies, ...reactions, ...implants];
}

export interface SafetyReportRow {
  key: string;
  patientId: string;
  /** 報告書の様式(候補の区分、報告書だけの行は回答のテンプレートから)。 */
  form: SafetyReportForm;
  /** 報告の候補。記録を持たない報告の行では無い。 */
  candidate?: SafetyReportCandidate;
  /** 副作用の名称(候補の名称、無ければ報告書の副作用名)。 */
  eventName: string;
  grade: number | null;
  /** 発現日。 */
  onset: string;
  /** 原因(「mFOLFOX6 第 2 クール」)。記録を持たない報告では空。 */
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
 * 報告の候補と報告書を、報告書が指す記録で突き合わせて行にする。候補に当たらない報告書(記録を持たない副作用の報告と、
 * 期間の外の記録を指す報告)は、発現日(無ければ記入日)が from〜to のものを報告書だけの行にする。行は発現日の新しい順。
 */
export function safetyReportRows(
  candidates: SafetyReportCandidate[],
  responses: fhir4.QuestionnaireResponse[],
  from: string,
  to: string,
  settings: SafetyReportSettings = DEFAULT_SAFETY_REPORT,
): SafetyReportRow[] {
  const live = responses.filter((r) => r.status !== "entered-in-error" && r.status !== "stopped");
  const references = new Set(candidates.map((candidate) => candidate.reference));
  const byCandidate = new Map<string, fhir4.QuestionnaireResponse[]>();
  const standalone: fhir4.QuestionnaireResponse[] = [];
  for (const response of live) {
    const reference = safetyReportFocusOf(response);
    if (reference && references.has(reference)) byCandidate.set(reference, [...(byCandidate.get(reference) ?? []), response]);
    else standalone.push(response);
  }

  const candidateRows = candidates.map((candidate): SafetyReportRow => {
    const response = pickResponse(byCandidate.get(candidate.reference) ?? []);
    return {
      key: candidate.reference,
      patientId: candidate.patientId,
      form: safetyReportFormOfSource(candidate.source),
      candidate,
      eventName: candidate.eventName,
      grade: candidate.grade,
      onset: candidate.onset,
      treatment: candidate.treatment,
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
      form: safetyReportFormOfResponse(response, settings),
      eventName:
        answerText(response, SAFETY_REPORT_EVENT_LINK_ID) || answerText(response, SAFETY_REPORT_HARM_LINK_ID),
      grade: null,
      onset: answerText(response, SAFETY_REPORT_ONSET_LINK_ID) || localDay(response.authored ?? ""),
      treatment: "",
      seriousness: answerText(response, SAFETY_REPORT_SERIOUSNESS_LINK_ID),
      state: safetyReportStateOf(response),
      response,
      reportedOn: answerText(response, SAFETY_REPORT_DATE_LINK_ID),
    }))
    .filter((row) => (!from || row.onset >= from) && (!to || row.onset <= to));
  return [...candidateRows, ...standaloneRows].sort((a, b) => b.onset.localeCompare(a.onset));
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
  "adverseEventVaccines",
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

/** 変数 `%adverseEventVaccines` の 1 要素(原因のワクチン 1 件)。 */
export interface AdverseEventVaccinePopulateValue {
  type: string;
  name: string;
  manufacturer: string;
  lot: string;
  doseNumber: string;
  /** 接種日時(日付だけの記録は日付)。 */
  occurredAt: string;
  /** 接種日。 */
  date: string;
  site: string;
}

const EMPTY_POPULATE_VALUES = {
  adverseEventTerm: "",
  adverseEventGrade: undefined,
  adverseEventOnset: "",
  adverseEventResolved: "",
  adverseEventTreatment: "",
  adverseEventNote: "",
  adverseEventDrugs: [] as AdverseEventDrugPopulateValue[],
  adverseEventVaccines: [] as AdverseEventVaccinePopulateValue[],
};

function adverseEventRecordValues(record: AdverseEventRecord): Record<string, unknown> {
  return {
    adverseEventTerm: record.term,
    adverseEventGrade: record.grade,
    adverseEventOnset: record.onset,
    adverseEventResolved: record.resolved,
    adverseEventTreatment: adverseEventTreatmentLabel(record),
    adverseEventNote: record.note,
    adverseEventDrugs: record.suspectDrugs.map(
      ({ name, route, dose, start, end, reason }): AdverseEventDrugPopulateValue => ({
        name,
        route,
        dose,
        start,
        end,
        reason,
      }),
    ),
    adverseEventVaccines: record.vaccines.map(
      ({ type, name, manufacturer, lot, doseNumber, occurredAt, site }): AdverseEventVaccinePopulateValue => ({
        type,
        name,
        manufacturer,
        lot,
        doseNumber,
        occurredAt,
        date: occurredAt.slice(0, 10),
        site,
      }),
    ),
  };
}

/** 薬剤アレルギーの値。被疑薬はアレルゲンの医薬品 1 剤(投与経路・期間は記録に無い)。 */
function allergyValues(allergy: fhir4.AllergyIntolerance): Record<string, unknown> {
  const summary = summarizeAllergy(allergy);
  return {
    ...EMPTY_POPULATE_VALUES,
    adverseEventTerm: summary.reaction,
    adverseEventOnset: allergyOnset(allergy),
    adverseEventTreatment: summary.name,
    adverseEventNote: summary.note,
    adverseEventDrugs: allergy.category?.includes("medication")
      ? [{ name: summary.name, route: "", dose: "", start: "", end: "", reason: "" }]
      : [],
  };
}

/**
 * 輸血副作用の値。被疑薬は入れた製剤(製剤ごとに 1 剤、単位数は足し合わせる)。投与経路は静脈内、
 * 投与期間はバッグの投与日、使用理由はオーダーの使用目的。
 */
function transfusionReactionValues(reaction: fhir4.Observation, included: fhir4.Resource[]): Record<string, unknown> {
  const administrations = included.filter(
    (r): r is fhir4.MedicationAdministration => r.resourceType === "MedicationAdministration",
  );
  const bags = transfusedBags(reaction, administrations);
  const hubs = included.filter((r): r is fhir4.Procedure => r.resourceType === "Procedure");
  const orderIds = new Set(
    hubs.flatMap((hub) => (hub.basedOn ?? []).map((reference) => referenceIdOfType(reference.reference, "ServiceRequest"))),
  );
  const reason =
    included
      .filter((r): r is fhir4.ServiceRequest => r.resourceType === "ServiceRequest" && orderIds.has(r.id ?? ""))
      .map((order) => order.reasonCode?.map(conceptLabel).filter(Boolean).join("、") ?? "")
      .find(Boolean) ?? "";
  const drugs = uniqueProductNames(bags).map((name): AdverseEventDrugPopulateValue => {
    const same = bags.filter((bag) => conceptLabel(bag.medicationCodeableConcept) === name);
    const units = same.reduce((sum, bag) => sum + (bag.dosage?.dose?.value ?? 0), 0);
    const unit = same.find((bag) => bag.dosage?.dose?.unit)?.dosage?.dose?.unit ?? "";
    const days = same
      .flatMap((bag) => [bag.effectivePeriod?.start, bag.effectivePeriod?.end ?? bag.effectivePeriod?.start])
      .map(localDay)
      .filter(Boolean)
      .sort();
    return {
      name,
      route: "静脈内",
      dose: units > 0 ? `${units}${unit}` : "",
      start: days[0] ?? "",
      end: days[days.length - 1] ?? "",
      reason,
    };
  });
  return {
    ...EMPTY_POPULATE_VALUES,
    adverseEventTerm: reactionSymptomsLabel(reaction),
    adverseEventOnset: localDay(reaction.effectiveDateTime),
    adverseEventTreatment: transfusionTreatmentLabel(bags),
    // 症状を選んでいなければ内容が用語に入るので、コメントには症状を選んだときだけ内容を入れる。
    adverseEventNote: reaction.component?.length
      ? (reaction.note?.map((n) => n.text).filter(Boolean).join(" ") ?? "")
      : "",
    adverseEventDrugs: drugs,
  };
}

/**
 * 記入の対象の記録(回答の partOf が指す有害事象の記録・輸血副作用、拡張が指す薬剤アレルギー)の値。
 * resources は対象と、輸血副作用なら同じ実施記録のハブ・バッグ・オーダー。対象が無ければ空
 * (記録を持たない副作用の報告に、関係の無い記録を写さない)。
 */
export function adverseEventPopulateValues(resources: fhir4.Resource[] | undefined): Record<string, unknown> {
  const allergy = resources?.find((r): r is fhir4.AllergyIntolerance => r.resourceType === "AllergyIntolerance");
  if (allergy) return allergyValues(allergy);
  const observation = resources?.find((r): r is fhir4.Observation => r.resourceType === "Observation");
  if (observation && isReactionObservation(observation)) return transfusionReactionValues(observation, resources ?? []);
  const record = observation ? parseAdverseEvent(observation) : null;
  return record ? adverseEventRecordValues(record) : EMPTY_POPULATE_VALUES;
}
