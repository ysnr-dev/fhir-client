import type { Medicine } from "../api/masterClient";
import { toDateTimeInput, toFhirDateTime } from "./clinicalNoteHelpers";
import {
  INJECTION_ORDER_TYPE,
  groupInjectionByRp,
  injectionDayOf,
  injectionRoutesByRp,
  type InjectionRpDisplay,
} from "./injectionHelpers";
import {
  infusedMilliliters,
  infusionEventsOf,
  infusionRateQuantity,
  infusionStepLabel,
  infusionSteps,
  isInfusionPaused,
  millilitersLabel,
  withInfusionEvents,
  type InfusionEvent,
  type InfusionPeriod,
} from "./injectionInfusionHelpers";
import {
  allSlotsFilled,
  assignInjectionSlots,
  defaultSlotChoices,
  INJECTION_PERFORM_SLOT_EXT_URL,
  injectionPerformRecordOf,
  injectionSlotExtensions,
  performedRpNumbers,
  slotRefsOfChoices,
  type InjectionPerformRecord,
  type InjectionSlotChoice,
  type InjectionSlotChoices,
} from "./injectionSlotHelpers";
import { buildInjectionTaskUpdate, injectionTaskStatus } from "./injectionTaskHelpers";
import {
  INSULIN_UNIT,
  filledInsulinScaleRows,
  insulinQuantity,
  insulinScaleRowLabel,
  type InsulinScaleKind,
  type InsulinScaleValues,
  type MeasuredInsulinScaleKind,
} from "./insulinScaleHelpers";
import { MEAL_INTAKE_STAPLE_MANAGE_NO } from "./flowsheetMealHelpers";
import { NURSING_OBSERVATION_CODE_SYSTEM } from "./nursingOrderHelpers";
import { NURSING_GLUCOSE_MANAGE_NO, buildGlucoseObservation } from "./nursingPerformHelpers";
import { CAPILLARY_GLUCOSE } from "./vitalHelpers";
import { ORDER_TYPE_SYSTEM } from "./orderHeader";
import {
  MEDICINE_CODE_SYSTEM,
  ORDER_IN_RP_SYSTEM,
  RP_NUMBER_SYSTEM,
  YJ_CODE_SYSTEM,
  identifierValue,
} from "./prescriptionHelpers";
import { LOINC_SYSTEM, codingBySystem, conceptLabel, referenceIdOfType } from "./shared";
import { lotNumberLabel, lotNumberOf, withLotNumber } from "./lotNumberHelpers";
import {
  injectionVerificationLabel,
  injectionVerificationOf,
  withInjectionVerification,
  type InjectionVerificationValues,
} from "./injectionVerificationHelpers";

// 注射の実施記録(施用)。輸血(transfusionResultHelpers)と同じ形で、実施 1 回を
// Procedure のハブにし、薬剤ごとの MedicationAdministration をぶら下げる。
//
//   ServiceRequest(1 日分の注射オーダー)
//    └ basedOn ← Procedure (実施 1 回。施用のたびに 1 件)
//         │  performedPeriod = 施用の開始/終了(ワンショットは開始だけ)
//         │  performer       = 実施者(performer)と、ダブルチェックの確認者(verifier)
//         │  status          = completed(完了) / in-progress(投与中) / stopped(途中で中止) / not-done(実施せず)
//         │  statusReason    = 中止・未実施の理由(text)
//         │  note            = 実施コメント
//         │  extension       = どの枠の分か(injection-perform-slot。施用した RP ごとに 1 つ)
//         │                    3点認証の照合結果(injection-verification。照合を出したときだけ)
//         │                    速度変更・中断・再開(injection-infusion-event。injectionInfusionHelpers)
//         └ partOf ← MedicationAdministration (薬剤 1 件ごと)
//              request = その薬剤の MedicationRequest
//              dosage  = 実施量・開始の速度・経路・部位・手技(オーダーの用法から写す)
//
// **なぜ MedicationAdministration だけで持たないか。** FHIR としては request →
// MedicationRequest の MedicationAdministration だけで足りる。それでも Procedure を
// ハブに置くのは、このコードベースの実施記録がすべて「Procedure(basedOn オーダー)
// + partOf の子」で揃っていて、カルテの読み出し(_revinclude Procedure:based-on →
// MedicationAdministration:part-of)も実施取消もその形に乗っているため。注射だけ
// 別の形にすると読み出しの経路が増える。request は FHIR の意味を保つために併記する。
//
// **1 日に複数回の施用がある**(RP の開始時刻が 10:00 と 20:30 など)ので、ハブは
// オーダー 1 件に複数付く。進捗 Task を実施済にするのは、その日の枠(RP × 開始時刻)が
// すべて埋まったとき(injectionSlotHelpers)。訂正・取消で枠が空けば依頼済に戻す。

/** JP Core の Procedure プロファイル。上流の登録先。 */
const PROCEDURE_PROFILE = "http://jpfhir.jp/fhir/core/StructureDefinition/JP_Procedure";

/** 実施の結果。Procedure.status にそのまま写す。 */
export type InjectionPerformOutcome = "completed" | "in-progress" | "stopped" | "not-done";

export const OUTCOME_OPTIONS: { code: InjectionPerformOutcome; display: string }[] = [
  { code: "completed", display: "実施" },
  { code: "in-progress", display: "投与中" },
  { code: "stopped", display: "途中で中止" },
  { code: "not-done", display: "実施せず" },
];

export function outcomeDisplay(code: string): string {
  return OUTCOME_OPTIONS.find((o) => o.code === code)?.display ?? code;
}

// ---- 実施入力フォームの値 ----

/** 施用した薬剤 1 行。オーダーの薬剤行から作る。 */
export interface InjectionPerformMedicineLine {
  /** 元の MedicationRequest。request 参照と、薬剤コード・用法の写し元。 */
  medicationRequestId: string;
  rpNumber: number;
  orderInRp: number;
  code: string;
  yjCode?: string;
  name: string;
  /** 実施量。オーダーの投与量を初期値にする。 */
  dose: string;
  unit: string;
  /** オーダーの投与量(参考表示)。 */
  orderedDose?: number;
  /** この行は施用しなかった(混注のうち一部だけ入れなかったなど)。 */
  skipped: boolean;
  /** オーダーに無く実施時に足した薬剤。request を持たない MedicationAdministration になる。 */
  added: boolean;
  /** インスリンのスケール。実施量の初期値はスケールの案内量になる。 */
  insulinScale?: InsulinScaleValues | null;
  /** 実施量を手で直したか。直していなければ案内量を実施量にする。 */
  doseTouched?: boolean;
  /** 案内量と違う量にした理由。 */
  doseReason?: string;
  /** ロット番号(薬剤付加情報でロット管理の薬)。docs/lot-number-design.md */
  lotNumber?: string;
  /** フリースケールで選んだ行(記入のある行の並びでの位置)。 */
  scaleRowIndex?: number | null;
  /** 実施時に選んで足した薬剤のマスタの行。アレルギーなどの照合に使う。 */
  medicine?: Medicine;
  /** 訂正で開いたときの、この行の記録(MedicationAdministration)。 */
  administrationId?: string;
}

export interface InjectionPerformFormValues {
  /** 施用の開始・終了。datetime-local の入力形式(YYYY-MM-DDTHH:mm)。 */
  startedAt: string;
  endedAt: string;
  performerId: string;
  performerName: string;
  /** ダブルチェックの確認者。求めない施用では空。 */
  confirmerId: string;
  confirmerName: string;
  outcome: InjectionPerformOutcome;
  /** 途中で中止・実施せず の理由。そのときは必須。 */
  reason: string;
  comment: string;
  medicines: InjectionPerformMedicineLine[];
  /** RP ごとに、どの予定の枠の分か。施用しない RP は none で、その薬剤はすべて skipped。 */
  slots: InjectionSlotChoices;
  /** RP ごとの開始の速度(mL/h)。点滴の RP だけ使う。 */
  rates: Record<number, string>;
  /** 血糖値(mg/dL)を手で入れた値。null なら直近の記録を使う。 */
  glucose: string | null;
  /** 主食の摂取量(%)を手で入れた値。null なら直近の記録を使う。 */
  mealPercent: string | null;
  /** 3点認証の結果。施設設定で照合を出さないときは null。 */
  verification: InjectionVerificationValues | null;
}

/** インスリンのスケールに使った測定値。記録から採ったものは Observation の id を持つ。 */
export interface InsulinMeasurement {
  value: number;
  observationId?: string;
  /** 訂正する実施入力で書いた血糖値。新しく書かずにこれを書き換える。 */
  own?: fhir4.Observation;
}

/** インスリンの実施で使う測定値と、新しく書く血糖値の basedOn にする血糖測定の看護指示。 */
export interface InsulinPerformContext {
  glucose: InsulinMeasurement | null;
  meal: InsulinMeasurement | null;
  glucoseOrder?: fhir4.ServiceRequest;
}

/** オーダーの薬剤から実施入力の初期行を作る。実施量はオーダーの投与量をそのまま置く。 */
export function medicineLinesFromOrder(
  mrs: fhir4.MedicationRequest[],
): InjectionPerformMedicineLine[] {
  const rps: InjectionRpDisplay[] = groupInjectionByRp(mrs);
  const mrByKey = new Map<string, fhir4.MedicationRequest>();
  for (const mr of mrs) {
    const rp = identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0";
    const order = identifierValue(mr, ORDER_IN_RP_SYSTEM) ?? "0";
    mrByKey.set(`${rp}-${order}`, mr);
  }
  return rps.flatMap((rp) =>
    rp.medicines.map((med) => ({
      medicationRequestId: mrByKey.get(`${rp.rpNumber}-${med.orderInRp}`)?.id ?? "",
      rpNumber: rp.rpNumber,
      orderInRp: med.orderInRp,
      code: med.code,
      yjCode: med.yjCode,
      name: med.name,
      dose: med.dose == null ? "" : String(med.dose),
      unit: med.unit ?? "",
      orderedDose: med.dose,
      skipped: false,
      added: false,
      // スケールのインスリンは実施量を案内量から入れる(InjectionPerformModal)。
      ...(med.insulinScale
        ? { insulinScale: med.insulinScale, dose: "", doseTouched: false, doseReason: "", scaleRowIndex: null }
        : {}),
    })),
  );
}

/** RP ごとの、オーダーの投与速度。 */
function orderedRates(mrs: fhir4.MedicationRequest[]): Record<number, string> {
  return Object.fromEntries(groupInjectionByRp(mrs).map((rp) => [rp.rpNumber, rp.rate == null ? "" : String(rp.rate)]));
}

/**
 * 実施入力の初期値。開始時刻は「今」。オーダーの開始時刻に合わせないのは、
 * 実施入力は施用した直後にその場で入れる想定で、予定時刻を既定にすると
 * 予定どおりでなかったときに直し忘れて予定時刻が実績になってしまうため。
 * 施用にするのは、開始時刻にいちばん近い枠(plannedTime があればその枠)の RP だけ。
 */
export function emptyInjectionPerformForm(
  order: fhir4.ServiceRequest,
  mrs: fhir4.MedicationRequest[],
  performs: InjectionPerformRecord[],
  options: { startedAt?: string; plannedTime?: string } = {},
): InjectionPerformFormValues {
  const startedAt = options.startedAt ?? toDateTimeInput(new Date());
  return withSlotChoices(
    {
      startedAt,
      endedAt: "",
      performerId: "",
      performerName: "",
      confirmerId: "",
      confirmerName: "",
      outcome: "completed",
      reason: "",
      comment: "",
      medicines: medicineLinesFromOrder(mrs),
      slots: {},
      rates: orderedRates(mrs),
      glucose: null,
      mealPercent: null,
      verification: null,
    },
    defaultSlotChoices(assignInjectionSlots(mrs, performs), injectionDayOf(order), startedAt, options.plannedTime),
  );
}

/**
 * RP ごとの枠を選び直す。施用しない にした RP は薬剤をすべて外し、施用しない から戻した RP は
 * 薬剤をすべて戻す。枠だけを変えた RP の薬剤(一部だけ外した・足した)はそのまま。
 */
export function withSlotChoices(
  values: InjectionPerformFormValues,
  choices: InjectionSlotChoices,
): InjectionPerformFormValues {
  return {
    ...values,
    slots: { ...values.slots, ...choices },
    medicines: values.medicines.map((m) => {
      const next = choices[m.rpNumber];
      if (next === undefined) return m;
      if (next === "none") return { ...m, skipped: true };
      return values.slots[m.rpNumber] === "none" ? { ...m, skipped: false } : m;
    }),
  };
}

/**
 * 薬剤 1 行の施用を切り替える。RP の薬剤をすべて外したら RP を 施用しない にし、
 * 施用しない の RP の薬剤を施用にしたら choice の枠にする。
 */
export function withMedicineGiven(
  values: InjectionPerformFormValues,
  index: number,
  given: boolean,
  choice: InjectionSlotChoice,
): InjectionPerformFormValues {
  const rpNumber = values.medicines[index].rpNumber;
  const medicines = values.medicines.map((m, i) => (i === index ? { ...m, skipped: !given } : m));
  const anyGiven = medicines.some((m) => m.rpNumber === rpNumber && !m.skipped);
  const current = values.slots[rpNumber] ?? "none";
  const next = !anyGiven ? "none" : current === "none" ? choice : current;
  return { ...values, medicines, slots: { ...values.slots, [rpNumber]: next } };
}

/** フォームの内容を、保存した後の実施記録と同じ形の要点にする。 */
export function performRecordOfForm(values: InjectionPerformFormValues): InjectionPerformRecord {
  return {
    startedAt: values.startedAt,
    counted: values.outcome !== "not-done",
    running: values.outcome === "in-progress",
    slots: slotRefsOfChoices(values.slots),
    medicationRequestIds: values.medicines.filter((m) => !m.skipped).map((m) => m.medicationRequestId),
  };
}

/** 登録の前に確かめてもらうこと。注射日と違う日の施用と、まだ来ていない時刻。 */
export function performTimeWarnings(
  day: string,
  values: Pick<InjectionPerformFormValues, "startedAt" | "endedAt" | "outcome">,
  now: string,
): string[] {
  const label = (at: string) => at.replace("T", " ");
  return [
    day && values.startedAt.slice(0, 10) !== day
      ? `注射日は ${day} ですが、開始時刻は ${label(values.startedAt)} です。`
      : "",
    values.startedAt > now ? `開始時刻 ${label(values.startedAt)} は未来の時刻です。` : "",
    values.outcome !== "in-progress" && values.endedAt > now ? `終了時刻 ${label(values.endedAt)} は未来の時刻です。` : "",
  ].filter(Boolean);
}

/**
 * 実施入力を開いたあとにオーダーが動いていれば、登録を止める理由を返す。opened は開いた時点、
 * latest は登録の直前に読み直した内容(削除されていれば order が無い)。
 */
export function injectionPerformConflict(
  opened: { order: fhir4.ServiceRequest; performIds: string[] },
  latest: { order: fhir4.ServiceRequest | undefined; task: fhir4.Task | undefined; performIds: string[] },
): string | null {
  const reopen = "閉じて内容を確認してから入れ直してください。";
  if (!latest.order) return "この注射は削除されています。";
  if (latest.order.status === "revoked" || injectionTaskStatus(latest.task) === "cancelled") {
    return "この注射は中止されています。";
  }
  if (latest.order.meta?.versionId !== opened.order.meta?.versionId) {
    return `この注射の指示が変更されています。${reopen}`;
  }
  if ([...latest.performIds].sort().join() !== [...opened.performIds].sort().join()) {
    return `この注射の実施記録がほかで登録・取消されています。${reopen}`;
  }
  return null;
}

// ---- FHIR リソースの組み立て ----

function performedPeriod(values: InjectionPerformFormValues): fhir4.Period {
  const period: fhir4.Period = { start: toFhirDateTime(values.startedAt) };
  if (values.endedAt && values.outcome !== "in-progress") period.end = toFhirDateTime(values.endedAt);
  return period;
}

const PERFORMER_FUNCTION_SYSTEM = "http://fhir-client.local/CodeSystem/injection-performer";
const PERFORMER_ROLE = { code: "performer", display: "実施者" };
const VERIFIER_ROLE = { code: "verifier", display: "確認者" };

function performerEntry(
  id: string,
  name: string,
  role: { code: string; display: string },
): fhir4.ProcedurePerformer {
  return {
    function: { coding: [{ system: PERFORMER_FUNCTION_SYSTEM, ...role }] },
    actor: { reference: `Practitioner/${id}`, display: name || undefined },
  };
}

/** 確認者。役割を持たない記録では undefined。 */
function verifierOf(hub: fhir4.Procedure): fhir4.Reference | undefined {
  return hub.performer?.find((p) =>
    p.function?.coding?.some((c) => c.system === PERFORMER_FUNCTION_SYSTEM && c.code === VERIFIER_ROLE.code),
  )?.actor;
}

/** 実施者。確認者しか記録に無ければ undefined。 */
function performerOf(hub: fhir4.Procedure): fhir4.Reference | undefined {
  const verifier = verifierOf(hub);
  return hub.performer?.find((p) => p.actor !== verifier)?.actor;
}

function buildHubProcedure(
  values: InjectionPerformFormValues,
  subject: fhir4.Reference,
  orderReference: string,
): fhir4.Procedure {
  const procedure: fhir4.Procedure = {
    resourceType: "Procedure",
    meta: { profile: [PROCEDURE_PROFILE] },
    status: values.outcome,
    // 処置・手術・輸血の Procedure と振り分けるための区分。
    category: { coding: [{ system: ORDER_TYPE_SYSTEM, ...INJECTION_ORDER_TYPE }] },
    // 施用手技のコード表は持っていないので表示名だけ。手技そのものは各薬剤の
    // MedicationAdministration.dosage.method にオーダーから写している。
    code: { text: INJECTION_ORDER_TYPE.display },
    subject,
    basedOn: [{ reference: orderReference }],
    performedPeriod: performedPeriod(values),
  };

  const performer: fhir4.ProcedurePerformer[] = [];
  if (values.performerId) performer.push(performerEntry(values.performerId, values.performerName, PERFORMER_ROLE));
  if (values.confirmerId) performer.push(performerEntry(values.confirmerId, values.confirmerName, VERIFIER_ROLE));
  if (performer.length) procedure.performer = performer;
  if ((values.outcome === "stopped" || values.outcome === "not-done") && values.reason.trim()) {
    procedure.statusReason = { text: values.reason.trim() };
  }
  if (values.comment.trim()) procedure.note = [{ text: values.comment.trim() }];
  const slots = slotRefsOfChoices(values.slots);
  if (slots.length) procedure.extension = injectionSlotExtensions(slots);

  return values.verification ? withInjectionVerification(procedure, values.verification) : procedure;
}

function buildAdministration(
  line: InjectionPerformMedicineLine,
  mr: fhir4.MedicationRequest | undefined,
  values: InjectionPerformFormValues,
  subject: fhir4.Reference,
  hubReference: string,
  /** スケールの測定値の参照(記録の Observation か、同じ transaction で書く血糖値)。 */
  measurementReference: string | null,
  /** 記録の無い主食の摂取量を手で入れたときの値(%)。 */
  manualMealPercent: number | null,
): fhir4.MedicationAdministration {
  const period = performedPeriod(values);
  const instruction = mr?.dosageInstruction?.[0];

  const dosage: fhir4.MedicationAdministrationDosage = {};
  const dose = Number(line.dose);
  // スケールで 0 単位と判断した施用も量として残す。
  if (Number.isFinite(dose) && (dose > 0 || (line.insulinScale && line.dose !== ""))) {
    dosage.dose =
      line.unit === INSULIN_UNIT ? insulinQuantity(dose) : { value: dose, unit: line.unit || undefined };
  }
  // 経路・部位・手技はオーダーの用法をそのまま写す(施用時に変えることはまず無く、
  // 変えたなら別のオーダーになる)。
  if (instruction?.route) dosage.route = instruction.route;
  if (instruction?.site) dosage.site = instruction.site;
  if (instruction?.method) dosage.method = instruction.method;
  const rate = Number(values.rates[line.rpNumber]);
  if (rate > 0) dosage.rateQuantity = infusionRateQuantity(rate);

  let administration: fhir4.MedicationAdministration = {
    resourceType: "MedicationAdministration",
    // 途中で中止した施用は、入った量を記録したうえで stopped にする。投与中の量は、つないだ量。
    status: values.outcome === "not-done" ? "completed" : values.outcome,
    medicationCodeableConcept: mr?.medicationCodeableConcept ?? {
      coding: [
        { system: MEDICINE_CODE_SYSTEM, code: line.code, display: line.name },
        ...(line.yjCode ? [{ system: YJ_CODE_SYSTEM, code: line.yjCode, display: line.name }] : []),
      ],
      text: line.name,
    },
    subject,
    effectivePeriod: period,
    partOf: [{ reference: hubReference }],
    ...(line.medicationRequestId
      ? { request: { reference: `MedicationRequest/${line.medicationRequestId}` } }
      : {}),
    ...(Object.keys(dosage).length ? { dosage } : {}),
  };

  if (line.lotNumber?.trim()) administration = withLotNumber(administration, line.lotNumber);
  if (values.performerId) {
    administration.performer = [
      {
        actor: {
          reference: `Practitioner/${values.performerId}`,
          display: values.performerName || undefined,
        },
      },
    ];
  }
  if (line.insulinScale) {
    if (measurementReference) administration.supportingInformation = [{ reference: measurementReference }];
    const notes = [
      manualMealPercent !== null && line.insulinScale.kind === "meal" ? `主食 ${manualMealPercent}%` : "",
      freeScaleChoiceNote(line),
      line.doseReason?.trim() ?? "",
    ].filter(Boolean);
    if (notes.length) administration.note = notes.map((text) => ({ text }));
  }

  return administration;
}

/** フリースケールで選んだ行(「スケール: BS 200 以上かつ食事 5 割以上」)。測定値の参照の代わりに残す。 */
function freeScaleChoiceNote(line: InjectionPerformMedicineLine): string {
  if (line.insulinScale?.kind !== "free" || line.scaleRowIndex == null) return "";
  const row = filledInsulinScaleRows(line.insulinScale)[line.scaleRowIndex];
  return row ? `スケール: ${insulinScaleRowLabel(row)}` : "";
}

/** 投与中は RP ごとに速度と終わる時刻が違うので、RP ごとの実施に分ける。ほかの結果は 1 回の実施のまま。 */
function splitRunningByRp(values: InjectionPerformFormValues): InjectionPerformFormValues[] {
  const rpNumbers = slotRefsOfChoices(values.slots).map((slot) => slot.rpNumber);
  if (values.outcome !== "in-progress" || rpNumbers.length < 2) return [values];
  return rpNumbers.map((rpNumber) => ({
    ...values,
    slots: { [rpNumber]: values.slots[rpNumber] },
    medicines: values.medicines.filter((m) => m.rpNumber === rpNumber),
    verification: values.verification && {
      ...values.verification,
      rpNumbers: values.verification.rpNumbers.filter((n) => n === rpNumber),
    },
  }));
}

/** 実施記録一式(ハブの Procedure・薬剤)の POST エントリ。 */
function performEntries(
  values: InjectionPerformFormValues,
  order: fhir4.ServiceRequest,
  mrs: fhir4.MedicationRequest[],
  insulin: InsulinPerformContext | undefined,
): fhir4.BundleEntry[] {
  const hubReference = `urn:uuid:${crypto.randomUUID()}`;
  return [
    {
      fullUrl: hubReference,
      resource: buildHubProcedure(values, order.subject ?? {}, `ServiceRequest/${order.id ?? ""}`),
      request: { method: "POST", url: "Procedure" },
    },
    ...administrationEntries(values, order, mrs, insulin, hubReference),
  ];
}

/** 施用した薬剤の記録と、スケールに使った血糖値のエントリ。original は訂正する記録の薬剤。 */
function administrationEntries(
  values: InjectionPerformFormValues,
  order: fhir4.ServiceRequest,
  mrs: fhir4.MedicationRequest[],
  insulin: InsulinPerformContext | undefined,
  hubReference: string,
  original: fhir4.MedicationAdministration[] = [],
): fhir4.BundleEntry[] {
  const subject = order.subject ?? {};
  const mrById = new Map(mrs.map((mr) => [mr.id ?? "", mr]));
  const entries: fhir4.BundleEntry[] = [];

  // 実施せず のときは薬剤の記録を作らない(入れていない薬剤に投与記録があると嘘になる)。
  if (values.outcome === "not-done") return [];

  const given = values.medicines.filter((l) => !l.skipped);
  const usesScale = (kind: InsulinScaleKind) => given.some((l) => l.insulinScale?.kind === kind);

  // 手で入れた血糖値は看護指示から記録したものと同じ形の Observation にする。
  let glucoseReference: string | null = insulin?.glucose?.observationId
    ? `Observation/${insulin.glucose.observationId}`
    : null;
  const patientId = referenceIdOfType(subject.reference, "Patient");
  const own = insulin?.glucose?.own;
  if (insulin?.glucose && own?.id && usesScale("glucose")) {
    glucoseReference = `Observation/${own.id}`;
    const effectiveDateTime = toFhirDateTime(values.startedAt);
    if (own.valueQuantity?.value !== insulin.glucose.value || !sameMinute(own.effectiveDateTime, effectiveDateTime)) {
      const corrected: fhir4.Observation = {
        ...own,
        valueQuantity: { ...own.valueQuantity, value: insulin.glucose.value },
        effectiveDateTime,
      };
      entries.push({ resource: corrected, request: { method: "PUT", url: `Observation/${own.id}` } });
    }
  } else if (insulin?.glucose && !insulin.glucose.observationId && usesScale("glucose") && patientId) {
    glucoseReference = `urn:uuid:${crypto.randomUUID()}`;
    entries.push({
      fullUrl: glucoseReference,
      resource: buildGlucoseObservation({
        patientId,
        encounter: order.encounter,
        value: insulin.glucose.value,
        effectiveDateTime: toFhirDateTime(values.startedAt),
        performer: values.performerId ? { id: values.performerId, name: values.performerName } : null,
        order: insulin.glucoseOrder,
      }),
      request: { method: "POST", url: "Observation" },
    });
  }
  const mealReference = insulin?.meal?.observationId ? `Observation/${insulin.meal.observationId}` : null;
  const manualMeal = insulin?.meal && !insulin.meal.observationId ? insulin.meal.value : null;

  for (const line of given) {
    const reference =
      line.insulinScale?.kind === "meal" ? mealReference : line.insulinScale ? glucoseReference : null;
    const built = buildAdministration(
      line,
      mrById.get(line.medicationRequestId),
      values,
      subject,
      hubReference,
      reference,
      manualMeal,
    );
    const saved = original.find((a) => a.id && a.id === line.administrationId);
    if (saved) {
      const { id, meta, medicationCodeableConcept } = saved;
      const corrected: fhir4.MedicationAdministration = { ...built, id, meta, medicationCodeableConcept };
      entries.push({ resource: corrected, request: { method: "PUT", url: `MedicationAdministration/${id}` } });
    } else {
      entries.push({
        fullUrl: `urn:uuid:${crypto.randomUUID()}`,
        resource: built,
        request: { method: "POST", url: "MedicationAdministration" },
      });
    }
  }

  return entries;
}

/**
 * 実施登録の transaction Bundle。実施記録一式と、必要なら Task の実施済を 1 つに
 * まとめる(実施情報だけ保存されて進捗が止まる状態を作らない)。
 *
 * Task を実施済にするのは、この登録でその日の枠がすべて「実施」または「途中で中止」の記録で
 * 埋まったとき。「実施せず」は枠を埋めない(その日の施用が済んだわけではない)。
 */
export function buildInjectionPerformBundle(
  values: InjectionPerformFormValues,
  order: fhir4.ServiceRequest,
  mrs: fhir4.MedicationRequest[],
  task: fhir4.Task | undefined,
  /** 既にあるこのオーダーの実施記録。 */
  performs: InjectionPerformRecord[],
  /** スケールのインスリンを含むときの測定値。 */
  insulin?: InsulinPerformContext,
): fhir4.Bundle {
  const entries = splitRunningByRp(values).flatMap((own) => performEntries(own, order, mrs, insulin));

  const filled = allSlotsFilled(assignInjectionSlots(mrs, [...performs, performRecordOfForm(values)]));
  if (values.outcome !== "not-done" && filled && task?.status !== "completed") {
    entries.push({
      resource: buildInjectionTaskUpdate(task, order, "completed"),
      request: task?.id
        ? { method: "PUT", url: `Task/${task.id}` }
        : { method: "POST", url: "Task" },
    });
  }

  return { resourceType: "Bundle", type: "transaction", entry: entries };
}

// ---- 実施記録 1 件の訂正・取消 ----

/** 分の単位で同じ時刻か(入力欄は分まで)。 */
function sameMinute(a: string | undefined, b: string | undefined): boolean {
  return Boolean(a && b) && toDateTimeInput(a) === toDateTimeInput(b);
}

const MEAL_NOTE = /^主食 (\d+(?:\.\d+)?)%$/;

/** 薬剤の記録から、実施入力で入れた項目(量・ロット・スケールの選択・理由)を戻す。 */
function recordedLine(
  line: InjectionPerformMedicineLine,
  administration: fhir4.MedicationAdministration,
): InjectionPerformMedicineLine {
  const dose = administration.dosage?.dose;
  const recorded: InjectionPerformMedicineLine = {
    ...line,
    administrationId: administration.id,
    dose: dose?.value == null ? "" : String(dose.value),
    unit: dose?.unit ?? line.unit,
    skipped: false,
    lotNumber: lotNumberOf(administration),
  };
  if (!line.insulinScale) return recorded;
  const notes = (administration.note ?? []).map((note) => note.text ?? "").filter((text) => !MEAL_NOTE.test(text));
  const rowIndex = filledInsulinScaleRows(line.insulinScale).findIndex((_row, index) =>
    notes.includes(freeScaleChoiceNote({ ...line, scaleRowIndex: index })),
  );
  const choice = rowIndex < 0 ? "" : freeScaleChoiceNote({ ...line, scaleRowIndex: rowIndex });
  return {
    ...recorded,
    // 記録した量が事実なので、測定値を直しても案内量で書き換えない。
    doseTouched: true,
    doseReason: notes.filter((text) => !choice || text !== choice).join(" "),
    scaleRowIndex: rowIndex < 0 ? null : rowIndex,
  };
}

/** 訂正で開いたときの、RP ごとの枠。performs はこのオーダーの実施記録すべて。 */
function recordedSlotChoices(
  perform: InjectionPerformDisplay,
  mrs: fhir4.MedicationRequest[],
  performs: InjectionPerformDisplay[],
): InjectionSlotChoices {
  const { slots } = assignInjectionSlots(mrs, performs);
  const targets = performedRpNumbers(perform, mrs);
  return Object.fromEntries(
    [...new Set(slots.map((slot) => slot.rpNumber))].map((rpNumber): [number, InjectionSlotChoice] => {
      if (!targets.includes(rpNumber)) return [rpNumber, "none"];
      const own = slots.filter((slot) => slot.rpNumber === rpNumber);
      const time = perform.slots?.find((ref) => ref.rpNumber === rpNumber)?.time;
      const slot =
        own.find((candidate) => time != null && candidate.time === time) ??
        own.find((candidate) => candidate.perform?.id === perform.id);
      return [rpNumber, slot ? `at:${slot.time}` : "extra"];
    }),
  );
}

/** 実施記録を実施入力の値に戻す。performs はこのオーダーの実施記録すべて(perform を含む)。 */
export function injectionPerformFormOf(
  perform: InjectionPerformDisplay,
  mrs: fhir4.MedicationRequest[],
  performs: InjectionPerformDisplay[],
): InjectionPerformFormValues {
  const { hub, administrations } = perform;
  const slots = recordedSlotChoices(perform, mrs, performs);
  const requestIdOf = (a: fhir4.MedicationAdministration) =>
    referenceIdOfType(a.request?.reference, "MedicationRequest") ?? "";

  const ordered = medicineLinesFromOrder(mrs);
  const orderedIds = new Set(ordered.map((line) => line.medicationRequestId));
  const lines = ordered.map((line) => {
    const recorded = administrations.find((a) => requestIdOf(a) === line.medicationRequestId);
    if (recorded) return recordedLine(line, recorded);
    // 実施せず の記録は薬剤を持たない。結果を直したときに施用になるよう、対象の RP は外さない。
    return { ...line, skipped: hub.status !== "not-done" || slots[line.rpNumber] === "none" };
  });
  // 実施で足した薬はどの RP に足したかを記録に持たないので、対象にした最初の RP に置く。
  const addedRp = performedRpNumbers(perform, mrs)[0] ?? ordered[0]?.rpNumber ?? 0;
  const added = administrations
    .filter((a) => !orderedIds.has(requestIdOf(a)))
    .map((a, index) => {
      const codings = a.medicationCodeableConcept?.coding;
      return recordedLine(
        {
          medicationRequestId: requestIdOf(a),
          rpNumber: addedRp,
          orderInRp: ordered.filter((line) => line.rpNumber === addedRp).length + index + 1,
          code: codingBySystem(codings, MEDICINE_CODE_SYSTEM)?.code ?? "",
          yjCode: codingBySystem(codings, YJ_CODE_SYSTEM)?.code,
          name: conceptLabel(a.medicationCodeableConcept),
          dose: "",
          unit: "",
          skipped: false,
          added: true,
        },
        a,
      );
    });

  const mealNote = administrations
    .flatMap((a) => a.note ?? [])
    .map((note) => MEAL_NOTE.exec(note.text)?.[1])
    .find((value) => value !== undefined);
  const actor = performerOf(hub);
  const verifier = verifierOf(hub);
  return {
    startedAt: toDateTimeInput(hub.performedPeriod?.start),
    endedAt: toDateTimeInput(hub.performedPeriod?.end),
    // 訂正しても、施用した人は変わらない。
    performerId: referenceIdOfType(actor?.reference, "Practitioner") ?? "",
    performerName: actor?.display ?? "",
    confirmerId: referenceIdOfType(verifier?.reference, "Practitioner") ?? "",
    confirmerName: verifier?.display ?? "",
    outcome: OUTCOME_OPTIONS.find((o) => o.code === hub.status)?.code ?? "completed",
    reason: perform.reason,
    comment: perform.comment,
    medicines: [...lines, ...added].sort((a, b) => a.rpNumber - b.rpNumber || a.orderInRp - b.orderInRp),
    slots,
    rates: {
      ...orderedRates(mrs),
      ...Object.fromEntries(
        performedRpNumbers(perform, mrs).map((rpNumber) => {
          const ids = lines.filter((line) => line.rpNumber === rpNumber).map((line) => line.administrationId);
          const rate = administrations.find((a) => ids.includes(a.id) && a.dosage?.rateQuantity)?.dosage?.rateQuantity;
          return [rpNumber, rate?.value == null ? "" : String(rate.value)];
        }),
      ),
    },
    glucose: null,
    mealPercent: mealNote ?? null,
    verification: null,
  };
}

/** 記録したときにスケールに使った測定値。observations から見つからなければ null。 */
export function recordedScaleMeasurement(
  perform: InjectionPerformDisplay,
  observations: fhir4.Observation[],
  kind: MeasuredInsulinScaleKind,
): ScaleMeasurementRecord | null {
  const ids = perform.administrations
    .flatMap((a) => a.supportingInformation ?? [])
    .map((ref) => referenceIdOfType(ref.reference, "Observation"));
  const matches = kind === "meal" ? isStapleIntakeObservation : isCapillaryGlucoseObservation;
  const found = observations.find((o) => o.id && ids.includes(o.id) && matches(o));
  if (!found?.id || found.valueQuantity?.value == null) return null;
  return { value: found.valueQuantity.value, observationId: found.id, at: found.effectiveDateTime ?? "" };
}

/**
 * その実施入力で書いた血糖値。看護指示の記録から採ったものと違い、時刻が施用の開始と同じになる。
 * 訂正ではこれを書き換える(新しく書くと誤った値が残る)。
 */
export function ownGlucoseObservation(
  perform: InjectionPerformDisplay,
  observations: fhir4.Observation[],
): fhir4.Observation | undefined {
  const id = recordedScaleMeasurement(perform, observations, "glucose")?.observationId;
  return observations.find((o) => o.id === id && sameMinute(o.effectiveDateTime, perform.hub.performedPeriod?.start));
}

/**
 * 実施済の Task を依頼済に戻すエントリ。戻すのは、訂正・取消でその日の枠が空いたとき
 * (払出済だったかは分からないので、いちばん手前に戻す)。
 */
function reopenTaskEntries(
  order: fhir4.ServiceRequest,
  mrs: fhir4.MedicationRequest[],
  task: fhir4.Task | undefined,
  before: InjectionPerformRecord[],
  after: InjectionPerformRecord[],
): fhir4.BundleEntry[] {
  if (!task?.id || task.status !== "completed" || allSlotsFilled(assignInjectionSlots(mrs, after))) return [];
  const counted = (records: InjectionPerformRecord[]) => records.filter((record) => record.counted).length;
  // 枠が揃う前から実施済だった日は、施用が減ったときだけ戻す(コメントなどの訂正では動かさない)。
  const lost = allSlotsFilled(assignInjectionSlots(mrs, before)) || counted(after) < counted(before);
  if (!lost) return [];
  return [
    {
      resource: buildInjectionTaskUpdate(task, order, "requested"),
      request: { method: "PUT", url: `Task/${task.id}` },
    },
  ];
}

/**
 * 実施記録 1 件の訂正。ハブと薬剤の記録を書き換え、施用から外した薬剤の記録は消す。
 * 照合の結果と施用した人は元の記録のまま残す。performs はこのオーダーの実施記録すべて。
 */
export function buildInjectionPerformCorrectionBundle(
  values: InjectionPerformFormValues,
  order: fhir4.ServiceRequest,
  mrs: fhir4.MedicationRequest[],
  task: fhir4.Task | undefined,
  performs: InjectionPerformDisplay[],
  target: InjectionPerformDisplay,
  insulin?: InsulinPerformContext,
): fhir4.Bundle {
  const { hub: original, administrations } = target;
  const hub: fhir4.Procedure = {
    ...buildHubProcedure(values, order.subject ?? {}, `ServiceRequest/${order.id ?? ""}`),
    id: original.id,
    meta: original.meta,
  };
  const extension = [
    ...(hub.extension ?? []),
    ...(original.extension ?? []).filter((e) => e.url !== INJECTION_PERFORM_SLOT_EXT_URL),
  ];
  if (extension.length) hub.extension = extension;

  const entries: fhir4.BundleEntry[] = [
    { resource: hub, request: { method: "PUT", url: `Procedure/${original.id}` } },
    ...administrationEntries(values, order, mrs, insulin, `Procedure/${original.id}`, administrations),
  ];
  const kept = new Set(entries.map((entry) => entry.request?.url));
  for (const { id } of administrations) {
    const url = `MedicationAdministration/${id}`;
    if (!kept.has(url)) entries.push({ request: { method: "DELETE", url } });
  }

  const others = performs.filter((perform) => perform.id !== target.id);
  const after = [...others, performRecordOfForm(values)];
  const filled = allSlotsFilled(assignInjectionSlots(mrs, after));
  // 中止した注射は、済んだ施用の記録を直しても中止のまま。
  if (values.outcome !== "not-done" && filled && task?.status !== "completed" && task?.status !== "cancelled") {
    entries.push({
      resource: buildInjectionTaskUpdate(task, order, "completed"),
      request: task?.id ? { method: "PUT", url: `Task/${task.id}` } : { method: "POST", url: "Task" },
    });
  }
  entries.push(...reopenTaskEntries(order, mrs, task, performs, after));
  return { resourceType: "Bundle", type: "transaction", entry: entries };
}

/** 実施記録の取消。選んだ記録を消し、その日の枠が空けば Task を依頼済に戻す。 */
export function buildInjectionPerformCancelEntries(
  order: fhir4.ServiceRequest,
  mrs: fhir4.MedicationRequest[],
  task: fhir4.Task | undefined,
  performs: InjectionPerformDisplay[],
  cancelledIds: string[],
): fhir4.BundleEntry[] {
  const remaining = performs.filter((perform) => !cancelledIds.includes(perform.id));
  return [
    ...buildInjectionPerformDeleteEntries(performs.filter((perform) => cancelledIds.includes(perform.id))),
    ...reopenTaskEntries(order, mrs, task, performs, remaining),
  ];
}

/** 訂正を開いたあとに実施記録が動いていれば、登録を止める理由を返す。 */
export function injectionCorrectionConflict(
  target: InjectionPerformDisplay,
  opened: InjectionPerformDisplay[],
  latest: InjectionPerformDisplay[],
): string | null {
  const reopen = "閉じて内容を確認してから直してください。";
  const current = latest.find((perform) => perform.id === target.id);
  if (!current) return "この実施記録は取り消されています。";
  const versions = (perform: InjectionPerformDisplay) =>
    [perform.hub, ...perform.administrations]
      .map((resource) => `${resource.id}/${resource.meta?.versionId}`)
      .sort()
      .join();
  if (versions(current) !== versions(target)) return `この実施記録がほかで訂正されています。${reopen}`;
  const ids = (performs: InjectionPerformDisplay[]) => performs.map((perform) => perform.id).sort().join();
  if (ids(latest) !== ids(opened)) return `この注射の実施記録がほかで登録・取消されています。${reopen}`;
  return null;
}

/** 記録がどの予定の分か。「RP1 08:00、RP2 予定外」。 */
export function injectionPerformSlotLabel(perform: InjectionPerformDisplay): string {
  return (perform.slots ?? [])
    .map(({ rpNumber, time }) => [`RP${rpNumber}`, time ?? "予定外"].filter(Boolean).join(" "))
    .join("、");
}

// ---- カルテ・一覧への表示 ----

/** 実施記録のある注射を編集しようとしたときの案内。 */
export const INJECTION_EDIT_LOCKED_MESSAGE =
  "実施記録があるため編集できません。実施を取り消してから編集してください。";

export interface InjectionPerformDisplay extends InjectionPerformRecord {
  /** ハブの Procedure id。表示のキー。 */
  id: string;
  /** ハブの status と施用の時間帯。 */
  status: fhir4.Procedure["status"];
  period: fhir4.Period | undefined;
  /** 施用の時間帯 "2026-08-31 10:00〜11:30"。終了が無ければ開始だけ。 */
  performedAt: string;
  performerName: string;
  /** ダブルチェックの確認者。求めなかった記録は空。 */
  confirmerName: string;
  /** 施用した薬剤。「生理食塩液 1袋」の形。 */
  medicines: string[];
  /** 実施の結果。完了は空、投与中・中断中・途中で中止・実施せず はその表示。 */
  statusNote: string;
  /** 開始の速度(mL/h)。記録が無ければ null。 */
  startRate: number | null;
  /** 投与中の速度変更・中断・再開。 */
  infusionEvents: InfusionEvent[];
  reason: string;
  comment: string;
  /** ハブと薬剤の記録そのもの。訂正と取消で使う。 */
  hub: fhir4.Procedure;
  administrations: fhir4.MedicationAdministration[];
  /** 3点認証の結果「照合済」「照合スキップ(緊急・急変)」。照合を出さなかった記録は空。 */
  verification: string;
}

/** 注射の実施記録か。処置・手術・輸血の Procedure と振り分ける。 */
export function isInjectionProcedure(procedure: fhir4.Procedure): boolean {
  return Boolean(
    procedure.category?.coding?.some(
      (c) => c.system === ORDER_TYPE_SYSTEM && c.code === INJECTION_ORDER_TYPE.code,
    ),
  );
}

/** 「YYYY-MM-DD HH:mm〜HH:mm」。日をまたぐときは終了側も日付ごと、投与中は終了を空けて出す。 */
function periodLabel(period: fhir4.Period | undefined, running: boolean): string {
  if (!period?.start) return "";
  const start = toDateTimeInput(period.start).replace("T", " ");
  if (running) return `${start}〜`;
  if (!period.end) return start;
  const end = toDateTimeInput(period.end).replace("T", " ");
  return start.slice(0, 10) === end.slice(0, 10)
    ? `${start}〜${end.slice(11)}`
    : `${start}〜${end}`;
}

function medicineLabel(administration: fhir4.MedicationAdministration): string {
  const dose = administration.dosage?.dose;
  const amount = dose?.value == null ? "" : `${dose.value}${dose.unit ?? ""}`;
  const name = conceptLabel(administration.medicationCodeableConcept);
  // request が無い = オーダーに無く実施時に足した薬剤。依頼と実施の差が読めるよう印を付ける。
  const added = administration.request ? "" : "(追加)";
  return [name, amount, added, lotNumberLabel(administration)].filter(Boolean).join(" ");
}

/**
 * 実施記録をオーダー id ごとの表示内容にまとめる。1 日に複数回の施用があるので
 * 1 オーダーに複数のハブが付き、施用時刻の順に並べる。
 */
export function injectionPerformsByOrderId(
  procedures: fhir4.Procedure[],
  administrations: fhir4.MedicationAdministration[],
): Map<string, InjectionPerformDisplay[]> {
  const hubs = procedures.filter(
    (procedure) => isInjectionProcedure(procedure) && procedure.status !== "entered-in-error",
  );

  const byOrderId = new Map<string, InjectionPerformDisplay[]>();
  for (const hub of hubs) {
    const hubId = hub.id ?? "";
    const children = administrations.filter((a) =>
      (a.partOf ?? []).some((r) => referenceIdOfType(r.reference, "Procedure") === hubId),
    );

    const verification = injectionVerificationOf(hub);
    const running = hub.status === "in-progress";
    const infusionEvents = infusionEventsOf(hub);
    const display: InjectionPerformDisplay = {
      ...injectionPerformRecordOf(hub, children),
      id: hubId,
      status: hub.status,
      period: hub.performedPeriod,
      performedAt: periodLabel(hub.performedPeriod, running),
      performerName: performerOf(hub)?.display ?? "",
      confirmerName: verifierOf(hub)?.display ?? "",
      medicines: children.map(medicineLabel).filter(Boolean),
      statusNote:
        running && isInfusionPaused(infusionEvents)
          ? "中断中"
          : hub.status === "completed"
            ? ""
            : outcomeDisplay(hub.status),
      startRate: children.find((a) => a.dosage?.rateQuantity)?.dosage?.rateQuantity?.value ?? null,
      infusionEvents,
      reason: hub.statusReason?.text ?? "",
      comment: hub.note?.map((note) => note.text).filter(Boolean).join("\n") ?? "",
      hub,
      administrations: children,
      verification: injectionVerificationLabel(verification),
    };

    for (const basedOn of hub.basedOn ?? []) {
      const orderId = referenceIdOfType(basedOn.reference, "ServiceRequest");
      if (!orderId) continue;
      const list = byOrderId.get(orderId);
      if (list) list.push(display);
      else byOrderId.set(orderId, [display]);
    }
  }

  for (const list of byOrderId.values()) {
    list.sort((a, b) => a.performedAt.localeCompare(b.performedAt));
  }
  return byOrderId;
}

// ---- 持続点滴の経過(injectionInfusionHelpers) ----

/**
 * 速度変更・中断・再開を記録できる RP。1 つの RP の点滴だけを施用した記録に限る(2 つ以上をまとめた記録では、
 * どちらの速度かを持てない)。記録できなければ null。
 */
export function infusionRpOf(perform: InjectionPerformRecord, mrs: fhir4.MedicationRequest[]): number | null {
  if (!perform.counted) return null;
  const rpNumbers = performedRpNumbers(perform, mrs);
  if (rpNumbers.length !== 1) return null;
  const route = injectionRoutesByRp(mrs).get(rpNumbers[0]);
  return route && !route.oneShot ? rpNumbers[0] : null;
}

/** 投与経過を開ける実施記録。開始の時刻・RP の順。 */
export function infusionPerforms(
  performs: InjectionPerformDisplay[],
  mrs: fhir4.MedicationRequest[],
): InjectionPerformDisplay[] {
  return performs
    .flatMap((perform) => {
      const rpNumber = infusionRpOf(perform, mrs);
      return rpNumber === null ? [] : [{ perform, rpNumber }];
    })
    .sort((a, b) => a.perform.startedAt.localeCompare(b.perform.startedAt) || a.rpNumber - b.rpNumber)
    .map(({ perform }) => perform);
}

/** 投与中か、速度変更などを記録した点滴があるか。カードなどに投与経過の入口を出す条件。 */
export function hasInfusionCourse(performs: InjectionPerformDisplay[], mrs: fhir4.MedicationRequest[]): boolean {
  return infusionPerforms(performs, mrs).some((perform) => perform.running || perform.infusionEvents.length > 0);
}

/** 実施記録の、開始から終了までの経過。 */
export function infusionPeriodOf(perform: InjectionPerformDisplay): InfusionPeriod {
  return {
    startedAt: toDateTimeInput(perform.period?.start),
    endedAt: perform.running ? "" : toDateTimeInput(perform.period?.end),
    startRate: perform.startRate,
    events: perform.infusionEvents,
  };
}

/** カード・一覧に出す経過。速度変更などの記録が無く、終わっている施用では空。 */
export function infusionLabels(perform: InjectionPerformDisplay): string[] {
  if (!perform.running && perform.infusionEvents.length === 0) return [];
  const infusion = infusionPeriodOf(perform);
  const steps = infusionSteps(infusion, infusion.startedAt);
  const total = infusion.endedAt ? infusedMilliliters(steps) : null;
  return [
    ...steps.map((step) => infusionStepLabel(step, infusion.startedAt)),
    ...(total === null ? [] : [`積算 ${millilitersLabel(total)}`]),
  ];
}

/** 経過を書き換える transaction Bundle。版は postBundle が添える。 */
export function buildInfusionEventsBundle(perform: InjectionPerformDisplay, events: InfusionEvent[]): fhir4.Bundle {
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: [
      {
        resource: withInfusionEvents(perform.hub, events),
        request: { method: "PUT", url: `Procedure/${perform.id}` },
      },
    ],
  };
}

/**
 * 実施取消で消す実施記録の DELETE エントリ。
 *
 * 輸血と同じく記録ごと消す。注射の実施記録は「この薬をこの量入れた」という事実の
 * 記録そのもので、取り消したのに残っているとその記録が嘘になる(放射線検査などが
 * Task を戻すだけで記録を残すのとは違う)。子(薬剤)を先に消してから親を消す。
 */
export function buildInjectionPerformDeleteEntries(
  performs: InjectionPerformDisplay[],
): fhir4.BundleEntry[] {
  return performs.flatMap((perform) => [
    ...perform.administrations.map(({ id }) => ({
      request: { method: "DELETE" as const, url: `MedicationAdministration/${id}` },
    })),
    { request: { method: "DELETE" as const, url: `Procedure/${perform.id}` } },
  ]);
}

// ---- 実施入力の測定値 ----

/** 施用時刻より前に遡って測定値を探す幅(分)と、施用後に入れた記録を拾う幅(分)。 */
const MEASUREMENT_WINDOWS: Record<MeasuredInsulinScaleKind, { before: number; after: number }> = {
  // 食前の血糖を測ってから打つ。
  glucose: { before: 120, after: 30 },
  // 食後に食べた量を見て打つ。摂取量の記録は食事の時刻(08/12/18)に置かれる。
  meal: { before: 180, after: 60 },
};

export interface ScaleMeasurementRecord {
  value: number;
  observationId: string;
  /** 記録の日時(FHIR の dateTime)。 */
  at: string;
}

function hasCoding(observation: fhir4.Observation, system: string, code: string): boolean {
  return Boolean(observation.code?.coding?.some((c) => c.system === system && c.code === code));
}

/** 簡易血糖の記録か(看護指示から記録したものも、インスリンの実施入力で書いたものも)。 */
export function isCapillaryGlucoseObservation(observation: fhir4.Observation): boolean {
  return (
    hasCoding(observation, LOINC_SYSTEM, CAPILLARY_GLUCOSE.code) ||
    hasCoding(observation, NURSING_OBSERVATION_CODE_SYSTEM, NURSING_GLUCOSE_MANAGE_NO)
  );
}

/** 主食の摂取量(%)の記録か。 */
export function isStapleIntakeObservation(observation: fhir4.Observation): boolean {
  return hasCoding(observation, NURSING_OBSERVATION_CODE_SYSTEM, MEAL_INTAKE_STAPLE_MANAGE_NO);
}

/**
 * 施用時刻(datetime-local の値)の前後で、スケールに使う直近の記録。幅の中でいちばん新しいもの。
 * 見つからなければ null(実施入力でその場で入れてもらう)。
 */
export function latestScaleMeasurement(
  observations: fhir4.Observation[],
  kind: MeasuredInsulinScaleKind,
  at: string,
): ScaleMeasurementRecord | null {
  const base = new Date(at).getTime();
  if (!Number.isFinite(base)) return null;
  const window = MEASUREMENT_WINDOWS[kind];
  const matches = kind === "meal" ? isStapleIntakeObservation : isCapillaryGlucoseObservation;
  let latest: ScaleMeasurementRecord | null = null;
  for (const observation of observations) {
    const value = observation.valueQuantity?.value;
    const effective = observation.effectiveDateTime;
    if (!matches(observation) || value == null || !effective || !observation.id) continue;
    const time = new Date(effective).getTime();
    if (time < base - window.before * 60_000 || time > base + window.after * 60_000) continue;
    if (!latest || time > new Date(latest.at).getTime()) {
      latest = { value, observationId: observation.id, at: effective };
    }
  }
  return latest;
}
