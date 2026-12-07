import {
  conceptLabel,
  materialLabel,
  MEDICAL_MATERIAL_SYSTEM,
  quantityLabel,
  referenceIdOfType,
} from "./shared";
import { toDateTimeInput, toFhirDateTime } from "./clinicalNoteHelpers";
import { ROUTE_SYSTEM, type CodeOption } from "./injectionHelpers";
import type { ImplantType } from "../api/masterClient/implant";
import {
  buildImplantCreateEntries,
  implantProductPayloads,
  validateImplantDevices,
  type ImplantDeviceValues,
  type ImplantRecord,
} from "./implantHelpers";
import { departmentOf, ORDER_TYPE_SYSTEM } from "./orderHeader";
import { MEDICINE_CODE_SYSTEM, YJ_CODE_SYSTEM } from "./prescriptionHelpers";
import {
  STAFF_ROLE_SYSTEM,
  SURGERY_ORDER_TYPE,
  surgeryStaffRoleDisplay,
  type SurgeryStaffLine,
} from "./surgeryOrderHelpers";
import { buildSurgeryTaskUpdate } from "./surgeryTaskHelpers";
import { lotNumberLabel, withLotNumber } from "./lotNumberHelpers";

// 手術の実施記録。処置(docs/treatment-order-design.md)と同じ「ハブ Procedure に
// 子をぶら下げる」形を骨格にし、手術に固有の記録を足したもの。
//
//   ServiceRequest(申込)
//    └ basedOn ← Procedure (実施記録。オーダー単位で1件 = ハブ)
//         │  code            = 実施した術式の1件目(レセ電算 K/L コード)
//         │  performedPeriod = 入室〜退室
//         │  performer[]     = 役割つきの複数人(function に surgery-staff-role)
//         │  usedCode        = 使用した材料(数量は拡張)
//         │  complication / outcome = 合併症・転帰
//         │  note            = 実施コメント
//         │  extension       = 中間時刻4点・創分類・カウント
//         ├ partOf ← Procedure               (2件目以降の術式・麻酔の手技料)
//         ├ partOf ← MedicationAdministration (薬剤)
//         └ partOf ← Observation              (出血量・尿量・輸血量)
//
// 使用材料のうち体内に植え込んだものは、同じ transaction で植込み機器の台帳(植込みの Procedure と
// Device。docs/implant-device-design.md §4.2)にも登録する。台帳の Procedure は拡張でハブを指し、
// partOf は使わない(術式の子と混ざる)。算定は usedCode から行い、台帳は算定に使わない。
//
// 処置との違いは3つ。
//
// 1. **実施者が複数いる**。処置は performer[0] の1人だけだが、手術は執刀医・助手・
//    麻酔科医・器械出し・外回り・ME が誰だったかが記録の要件になる(算定でも
//    「執刀医が誰か」を問われる)。FHIR の performer は 0..* で function に役割を
//    持てるので、申込のスタッフ拡張と同じ CodeSystem を function に使う。
// 2. **時間が幅を持つ**。処置は performedDateTime の一点だが、手術は入室〜退室の
//    幅が麻酔管理料などの算定根拠になるので performedPeriod にする。
//    途中の4点(麻酔開始・執刀開始・執刀終了・麻酔終了)は Period に入れる場所が
//    ないのでローカル拡張にした(標準要素に該当が無い)。
// 3. **測定値を持つ**。出血量・尿量・輸血量は放射線の被曝線量と同じ流儀で、
//    ハブに partOf でぶら下げる Observation にする(docs/rad-result-design.md)。
//    バイタルと違い category は持たせない。手術の実施記録の一部であって、
//    経過表に並ぶ測定値ではないため。

/** JP Core の Procedure プロファイル。上流の登録先。 */
const PROCEDURE_PROFILE = "http://jpfhir.jp/fhir/core/StructureDefinition/JP_Procedure";

/**
 * Procedure.code。申込明細の K コードと同じ system を使う(予定と実施を同じ
 * コード体系で突き合わせられるようにするため)。麻酔の手技料(L章)も同じ system。
 */
export const SURGERY_PROCEDURE_CODE_SYSTEM =
  "http://fhir-client.local/CodeSystem/surgery-procedure-code";
/** usedCode。算定に使うレセプト電算の特定器材コード。 */
/** usedCode は CodeableConcept なので数量を持てない。拡張で添える(処置と同型)。 */
const MATERIAL_QUANTITY_EXT_URL =
  "http://fhir-client.local/StructureDefinition/surgery-material-quantity";

/**
 * 入室・退室以外の時刻。performedPeriod は start/end しか持てないので、途中の4点を
 * 複合拡張にまとめる。sub-url は下の SURGERY_TIME_FIELDS の key と対。
 */
const PERFORM_TIMES_EXT_URL = "http://fhir-client.local/StructureDefinition/surgery-perform-times";

/** 創分類(SSI サーベイランスの軸)。 */
const WOUND_CLASS_EXT_URL = "http://fhir-client.local/StructureDefinition/surgery-wound-class";
const WOUND_CLASS_SYSTEM = "http://fhir-client.local/CodeSystem/surgery-wound-class";
/** ガーゼ・器械カウントの確認結果。 */
const COUNT_CHECK_EXT_URL = "http://fhir-client.local/StructureDefinition/surgery-count-check";
const COUNT_CHECK_SYSTEM = "http://fhir-client.local/CodeSystem/surgery-count-check";
/** Procedure.outcome の coding。 */
const OUTCOME_SYSTEM = "http://fhir-client.local/CodeSystem/surgery-outcome";
/** 測定値 Observation の code。 */
const OBSERVATION_SYSTEM = "http://fhir-client.local/CodeSystem/surgery-observation";
const UCUM_SYSTEM = "http://unitsofmeasure.org";

/**
 * 薬剤の投与経路。手術では麻酔・鎮痛の静注が主役なので IV を先頭に置き、硬膜外・
 * くも膜下は route-codes に対応するコードが無いので局所(TOP)・皮下で代替せず、
 * 該当するものだけを並べる。コード表は注射・処置と同じ JP Core route-codes。
 */
export const SURGERY_ROUTE_OPTIONS: CodeOption[] = [
  { code: "IV", display: "静脈内" },
  { code: "IM", display: "筋肉内" },
  { code: "SC", display: "皮下" },
  { code: "TOP", display: "外用(局所)" },
  { code: "IH", display: "吸入" },
  { code: "PO", display: "経口" },
  { code: "PR", display: "直腸内" },
];

export function surgeryRouteDisplay(code: string): string {
  return SURGERY_ROUTE_OPTIONS.find((o) => o.code === code)?.display ?? code;
}

/** 入室・退室のあいだに記録する時刻。並び順がそのまま前後関係の検証順になる。 */
export const SURGERY_TIME_FIELDS = [
  { key: "anesthesiaStart", url: "anesthesia-start", label: "麻酔開始" },
  { key: "incisionStart", url: "incision-start", label: "執刀開始" },
  { key: "incisionEnd", url: "incision-end", label: "執刀終了" },
  { key: "anesthesiaEnd", url: "anesthesia-end", label: "麻酔終了" },
] as const;

export type SurgeryTimeKey = (typeof SURGERY_TIME_FIELDS)[number]["key"];

export const SURGERY_WOUND_CLASS_OPTIONS = [
  { code: "clean", display: "清潔" },
  { code: "clean-contaminated", display: "準清潔" },
  { code: "contaminated", display: "汚染" },
  { code: "dirty", display: "感染・不潔" },
] as const;

export const SURGERY_COUNT_CHECK_OPTIONS = [
  { code: "verified", display: "合致" },
  { code: "discrepancy", display: "不一致" },
] as const;

export const SURGERY_OUTCOME_OPTIONS = [
  { code: "good", display: "良好" },
  { code: "complicated", display: "合併症あり" },
  { code: "death", display: "死亡" },
] as const;

/** 測定値。すべて mL(UCUM も mL)。入力があるものだけ Observation を作る。 */
export const SURGERY_OBSERVATION_FIELDS = [
  { key: "bloodLoss", code: "blood-loss", label: "出血量" },
  { key: "urineOutput", code: "urine-output", label: "尿量" },
  { key: "transfusionVolume", code: "transfusion-volume", label: "輸血量" },
] as const;

export type SurgeryObservationKey = (typeof SURGERY_OBSERVATION_FIELDS)[number]["key"];

function optionDisplay(
  options: readonly { code: string; display: string }[],
  code: string,
): string {
  return options.find((o) => o.code === code)?.display ?? code;
}

export const surgeryWoundClassDisplay = (code: string) =>
  optionDisplay(SURGERY_WOUND_CLASS_OPTIONS, code);
export const surgeryCountCheckDisplay = (code: string) =>
  optionDisplay(SURGERY_COUNT_CHECK_OPTIONS, code);
export const surgeryOutcomeDisplay = (code: string) =>
  optionDisplay(SURGERY_OUTCOME_OPTIONS, code);

// ---- 実施入力フォームの値 ----

/** 実施した術式・麻酔の手技料。K章・L章のどちらもここに並ぶ。 */
export interface SurgeryProcedureLine {
  code: string;
  name: string;
}

/** 薬剤の行。使用量が薬剤料の算定根拠になる(処置と同じ)。 */
export interface SurgeryMedicineLine {
  medicineCode: string;
  name: string;
  yjCode: string;
  dose: string;
  unitName: string;
  routeCode: string;
  /** ロット番号(薬剤付加情報でロット管理の薬)。docs/lot-number-design.md */
  lotNumber?: string;
}

/** 材料の行。コードを持たない手入力の行も許す(処置と同じ)。 */
export interface SurgeryMaterialLine {
  code: string;
  name: string;
  quantity: string;
  unitName: string;
  /** 体内に植え込んだ材料の機器(植込みの印を付けた行だけ)。植込み機器の台帳に登録する。 */
  implant?: ImplantDeviceValues;
}

export interface SurgeryPerformFormValues {
  /** 入室・退室。datetime-local の入力形式(YYYY-MM-DDTHH:mm)。どちらも必須。 */
  enteredAt: string;
  exitedAt: string;
  /** 途中の時刻。入力があるものだけ拡張に載せる。 */
  times: Partial<Record<SurgeryTimeKey, string>>;
  /** 実施したスタッフ。役割つきで複数。執刀医は必須。 */
  staff: SurgeryStaffLine[];
  procedures: SurgeryProcedureLine[];
  medicines: SurgeryMedicineLine[];
  materials: SurgeryMaterialLine[];
  /** 測定値(mL)。入力があるものだけ Observation にする。 */
  observations: Partial<Record<SurgeryObservationKey, string>>;
  woundClass: string;
  countCheck: string;
  /** 合併症(自由記載)。 */
  complication: string;
  outcome: string;
  comment: string;
}

export function emptySurgeryPerformForm(): SurgeryPerformFormValues {
  return {
    enteredAt: "",
    exitedAt: "",
    times: {},
    staff: [],
    procedures: [],
    medicines: [],
    materials: [],
    observations: {},
    woundClass: "",
    countCheck: "",
    complication: "",
    outcome: "",
    comment: "",
  };
}

/**
 * 時刻の前後関係。入力のあるものだけを並び順どおりに比べる。
 * 破れている最初の 1 つのメッセージを返し、問題なければ null。
 */
export function validateSurgeryTimes(values: SurgeryPerformFormValues): string | null {
  const sequence: { label: string; value: string }[] = [
    { label: "入室", value: values.enteredAt },
    ...SURGERY_TIME_FIELDS.map((field) => ({
      label: field.label,
      value: values.times[field.key] ?? "",
    })),
    { label: "退室", value: values.exitedAt },
  ].filter((entry) => Boolean(entry.value));

  for (let i = 1; i < sequence.length; i += 1) {
    const previous = sequence[i - 1];
    const current = sequence[i];
    if (current.value < previous.value) {
      return `${current.label}は${previous.label}以降の時刻にしてください。`;
    }
  }
  return null;
}

// ---- 使用材料の植込み ----

/** 植込みの印が付いた材料の機器。 */
export function surgeryImplantDevices(values: SurgeryPerformFormValues): ImplantDeviceValues[] {
  return values.materials.flatMap((line) => (line.implant ? [line.implant] : []));
}

/** 植込みの印が付いた材料の検証。existing は患者の植込み機器の台帳。 */
export function validateSurgeryImplants(values: SurgeryPerformFormValues, existing: ImplantRecord[]): string | null {
  return validateImplantDevices(
    values.materials.flatMap((line) => (line.implant ? [{ values: line.implant, label: `${line.name}: ` }] : [])),
    existing,
    { requireUdi: true },
  );
}

/** 製品台帳に覚えさせる製品。材料の特定器材コードも添え、次に同じ GTIN を読んだときの材料の初期値にする。 */
export function surgeryImplantProductPayloads(values: SurgeryPerformFormValues) {
  const materialCodes = new Map(
    values.materials.flatMap((line): [string, string][] =>
      line.implant?.gtin && line.code ? [[line.implant.gtin, line.code]] : [],
    ),
  );
  return implantProductPayloads(surgeryImplantDevices(values), materialCodes);
}

/** 植込みの登録に要る申込の情報。植え込んだ医師は執刀医にする。 */
interface SurgeryImplantSource {
  order: fhir4.ServiceRequest;
  types: ImplantType[];
}

function implantEntries(
  values: SurgeryPerformFormValues,
  source: SurgeryImplantSource,
  hubReference: string,
): fhir4.BundleEntry[] {
  const devices = surgeryImplantDevices(values);
  if (devices.length === 0) return [];
  const surgeon = values.staff.find((line) => line.role === "surgeon" && line.practitionerId);
  return buildImplantCreateEntries(
    {
      // 植込みの時刻は入室に揃える(ほかの子リソースと同じ)。
      implantedAt: values.enteredAt,
      reported: false,
      performerId: surgeon?.practitionerId ?? "",
      performerName: surgeon?.practitionerName ?? "",
      note: "",
      devices,
    },
    source.types,
    {
      patientId: referenceIdOfType(source.order.subject?.reference, "Patient"),
      department: departmentOf(source.order),
      encounterId: referenceIdOfType(source.order.encounter?.reference, "Encounter") || undefined,
      sourceProcedureRef: hubReference,
    },
  );
}

// ---- FHIR リソースの組み立て ----

function usedCodeOf(line: SurgeryMaterialLine): fhir4.CodeableConcept {
  const coding: fhir4.Coding[] = line.code
    ? [{ system: MEDICAL_MATERIAL_SYSTEM, code: line.code, display: line.name }]
    : [];

  const quantity = Number(line.quantity);
  return {
    ...(coding.length > 0 ? { coding } : {}),
    text: line.name,
    ...(Number.isFinite(quantity) && quantity > 0
      ? {
          extension: [
            {
              url: MATERIAL_QUANTITY_EXT_URL,
              valueQuantity: { value: quantity, unit: line.unitName || undefined },
            },
          ],
        }
      : {}),
  };
}

function procedureCode(line: SurgeryProcedureLine): fhir4.CodeableConcept {
  return {
    coding: [{ system: SURGERY_PROCEDURE_CODE_SYSTEM, code: line.code, display: line.name }],
    text: line.name,
  };
}

/**
 * ハブ・子で共通の骨格。実施者(performer)はハブだけが持つ。子は「同じ手術の
 * 別の手技料」でしかなく、術者を二重に持たせても読み手に足す情報が無いため。
 */
function baseProcedure(
  subject: fhir4.Reference,
  orderReference: string,
  period: fhir4.Period,
): fhir4.Procedure {
  return {
    resourceType: "Procedure",
    meta: { profile: [PROCEDURE_PROFILE] },
    status: "completed",
    // 他部門の Procedure と振り分けるための区分。
    category: { coding: [{ system: ORDER_TYPE_SYSTEM, ...SURGERY_ORDER_TYPE }] },
    subject,
    basedOn: [{ reference: orderReference }],
    performedPeriod: period,
  };
}

/** 役割つきの実施者。申込のスタッフ拡張と同じコード表を function に使う。 */
function performerOf(line: SurgeryStaffLine): fhir4.ProcedurePerformer {
  return {
    function: {
      coding: [
        {
          system: STAFF_ROLE_SYSTEM,
          code: line.role,
          display: surgeryStaffRoleDisplay(line.role),
        },
      ],
    },
    actor: {
      reference: `Practitioner/${line.practitionerId}`,
      ...(line.practitionerName ? { display: line.practitionerName } : {}),
    },
  };
}

function buildMedicationAdministration(
  line: SurgeryMedicineLine,
  subject: fhir4.Reference,
  hubReference: string,
  effectiveDateTime: string,
): fhir4.MedicationAdministration {
  const coding: fhir4.Coding[] = [
    { system: MEDICINE_CODE_SYSTEM, code: line.medicineCode, display: line.name },
  ];
  if (line.yjCode) coding.push({ system: YJ_CODE_SYSTEM, code: line.yjCode });

  const dose = Number(line.dose);
  const dosage: fhir4.MedicationAdministrationDosage = {};
  if (Number.isFinite(dose) && dose > 0) {
    // 単位は製剤単位。UCUM には無いので system/code は載せない(処置・注射と同じ)。
    dosage.dose = { value: dose, ...(line.unitName ? { unit: line.unitName } : {}) };
  }
  if (line.routeCode) {
    dosage.route = {
      coding: [
        {
          system: ROUTE_SYSTEM,
          code: line.routeCode,
          display: surgeryRouteDisplay(line.routeCode),
        },
      ],
    };
  }

  const administration: fhir4.MedicationAdministration = {
    resourceType: "MedicationAdministration",
    status: "completed",
    medicationCodeableConcept: { coding, text: line.name },
    subject,
    effectiveDateTime,
    partOf: [{ reference: hubReference }],
    ...(dosage.dose || dosage.route ? { dosage } : {}),
  };
  return withLotNumber(administration, line.lotNumber ?? "");
}

/** 測定値 1 件。放射線の被曝線量と同じく category を持たず partOf でハブに紐づく。 */
function buildObservation(
  field: (typeof SURGERY_OBSERVATION_FIELDS)[number],
  value: number,
  subject: fhir4.Reference,
  hubReference: string,
  effectiveDateTime: string,
): fhir4.Observation {
  return {
    resourceType: "Observation",
    status: "final",
    code: {
      coding: [{ system: OBSERVATION_SYSTEM, code: field.code, display: field.label }],
      text: field.label,
    },
    subject,
    effectiveDateTime,
    valueQuantity: { value, unit: "mL", system: UCUM_SYSTEM, code: "mL" },
    partOf: [{ reference: hubReference }],
  };
}

/** 中間時刻・創分類・カウントの拡張。入力があるものだけ。 */
function performExtensions(values: SurgeryPerformFormValues): fhir4.Extension[] {
  const extension: fhir4.Extension[] = [];

  const times = SURGERY_TIME_FIELDS.filter((field) => values.times[field.key]).map((field) => ({
    url: field.url,
    valueDateTime: toFhirDateTime(values.times[field.key] as string),
  }));
  if (times.length > 0) extension.push({ url: PERFORM_TIMES_EXT_URL, extension: times });

  if (values.woundClass) {
    extension.push({
      url: WOUND_CLASS_EXT_URL,
      valueCoding: {
        system: WOUND_CLASS_SYSTEM,
        code: values.woundClass,
        display: surgeryWoundClassDisplay(values.woundClass),
      },
    });
  }
  if (values.countCheck) {
    extension.push({
      url: COUNT_CHECK_EXT_URL,
      valueCoding: {
        system: COUNT_CHECK_SYSTEM,
        code: values.countCheck,
        display: surgeryCountCheckDisplay(values.countCheck),
      },
    });
  }
  return extension;
}

/**
 * 実施記録一式(ハブ・2件目以降の手技・薬剤・測定値・植え込んだ機器)の POST エントリ。
 *
 * 手技が複数あるときに1件目をハブの code に置き、2件目以降を partOf でぶら下げるのは
 * 処置と同じ理由(Procedure.code は 0..1 で、異なる手技を1つの CodeableConcept の
 * 複数 coding に混ぜるのは意味が違う)。
 */
function performEntries(
  values: SurgeryPerformFormValues,
  subject: fhir4.Reference,
  orderReference: string,
  implantSource: SurgeryImplantSource,
): fhir4.BundleEntry[] {
  const period: fhir4.Period = {
    start: toFhirDateTime(values.enteredAt),
    end: toFhirDateTime(values.exitedAt),
  };
  // 子リソースの時刻は入室に揃える(手術中のどの時点かは記録していないので、
  // 幅の先頭を代表値にする)。
  const effectiveDateTime = period.start as string;
  const hubReference = `urn:uuid:${crypto.randomUUID()}`;

  const hub = baseProcedure(subject, orderReference, period);
  if (values.procedures[0]) hub.code = procedureCode(values.procedures[0]);

  const performers = values.staff.filter((line) => line.practitionerId).map(performerOf);
  if (performers.length > 0) hub.performer = performers;

  if (values.materials.length > 0) hub.usedCode = values.materials.map(usedCodeOf);
  if (values.complication.trim()) hub.complication = [{ text: values.complication.trim() }];
  if (values.outcome) {
    hub.outcome = {
      coding: [
        {
          system: OUTCOME_SYSTEM,
          code: values.outcome,
          display: surgeryOutcomeDisplay(values.outcome),
        },
      ],
      text: surgeryOutcomeDisplay(values.outcome),
    };
  }
  if (values.comment.trim()) hub.note = [{ text: values.comment.trim() }];

  const extension = performExtensions(values);
  if (extension.length > 0) hub.extension = extension;

  const entries: fhir4.BundleEntry[] = [
    { fullUrl: hubReference, resource: hub, request: { method: "POST", url: "Procedure" } },
  ];

  // 2件目以降の手技。オーダーからも引けるよう basedOn も張る(処置と同じ)。
  for (const line of values.procedures.slice(1)) {
    const child = baseProcedure(subject, orderReference, period);
    child.code = procedureCode(line);
    child.partOf = [{ reference: hubReference }];
    entries.push({
      fullUrl: `urn:uuid:${crypto.randomUUID()}`,
      resource: child,
      request: { method: "POST", url: "Procedure" },
    });
  }

  for (const line of values.medicines) {
    entries.push({
      fullUrl: `urn:uuid:${crypto.randomUUID()}`,
      resource: buildMedicationAdministration(line, subject, hubReference, effectiveDateTime),
      request: { method: "POST", url: "MedicationAdministration" },
    });
  }

  for (const field of SURGERY_OBSERVATION_FIELDS) {
    const raw = values.observations[field.key];
    if (!raw?.trim()) continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) continue;
    entries.push({
      fullUrl: `urn:uuid:${crypto.randomUUID()}`,
      resource: buildObservation(field, value, subject, hubReference, effectiveDateTime),
      request: { method: "POST", url: "Observation" },
    });
  }

  entries.push(...implantEntries(values, implantSource, hubReference));

  return entries;
}

/**
 * 実施登録の transaction Bundle。実施記録一式と Task の実施済を 1 つにまとめ、
 * 実施情報だけ保存されて進捗が入室中のまま止まる状態を作らない。
 * implantTypes は植込みの印が付いた材料があるときに要る(植込み機器の種別マスタ)。
 */
export function buildSurgeryPerformBundle(
  values: SurgeryPerformFormValues,
  order: fhir4.ServiceRequest,
  task: fhir4.Task | undefined,
  implantTypes: ImplantType[] = [],
): fhir4.Bundle {
  const entries = performEntries(values, order.subject ?? {}, `ServiceRequest/${order.id ?? ""}`, {
    order,
    types: implantTypes,
  });

  entries.push({
    resource: buildSurgeryTaskUpdate(task, order, "completed"),
    request: task?.id ? { method: "PUT", url: `Task/${task.id}` } : { method: "POST", url: "Task" },
  });

  return { resourceType: "Bundle", type: "transaction", entry: entries };
}

/**
 * 実施の取消で実施記録を片付ける DELETE エントリ。Task を入室中へ戻す更新と
 * 同じ transaction に積む。
 *
 * 消す(entered-in-error で残さない)のは処置と同じ理由 —— 実施しなかったものに
 * 実施記録を残すと会計連携で除外条件が増えるため。取り消した内容は上流の
 * バージョン履歴(_history)から追える。
 *
 * 子(測定値・薬剤・2件目以降の手技)を先に消す。上流は 1 つの Bundle 内では配列順に
 * 処理するので、参照先が先に消えた状態を作らない。
 *
 * 測定値・薬剤は「手術の実施記録の Procedure にぶら下がるもの」だけに絞る。
 * 同じオーダーには麻酔チャート(category = anesthesia-chart。
 * docs/anesthesia-chart-design.md)のツリーもぶら下がり、based-on + _revinclude の
 * 検索結果にはその子も混ざるため、無条件に消すとチャートの記録を巻き添えにする。
 */
export function buildSurgeryPerformDeleteEntries(
  procedures: fhir4.Procedure[],
  administrations: fhir4.MedicationAdministration[],
  observations: fhir4.Observation[],
): fhir4.BundleEntry[] {
  const surgeryProcedures = procedures.filter(isSurgeryProcedure);
  const children = surgeryProcedures.filter((procedure) => procedure.partOf?.length);
  const hubs = surgeryProcedures.filter((procedure) => !procedure.partOf?.length);

  const surgeryIds = new Set(surgeryProcedures.map((procedure) => procedure.id).filter(Boolean));
  const belongsToSurgery = (resource: { partOf?: fhir4.Reference[] }) =>
    (resource.partOf ?? []).some((reference) =>
      surgeryIds.has(referenceIdOfType(reference.reference, "Procedure")),
    );

  const deleteEntry = (resourceType: string, id: string | undefined): fhir4.BundleEntry[] =>
    id ? [{ request: { method: "DELETE" as const, url: `${resourceType}/${id}` } }] : [];

  return [
    ...observations
      .filter(belongsToSurgery)
      .flatMap((observation) => deleteEntry("Observation", observation.id)),
    ...administrations
      .filter(belongsToSurgery)
      .flatMap((administration) => deleteEntry("MedicationAdministration", administration.id)),
    ...children.flatMap((procedure) => deleteEntry("Procedure", procedure.id)),
    ...hubs.flatMap((procedure) => deleteEntry("Procedure", procedure.id)),
  ];
}

// ---- 実施情報の表示 ----

/** 実施記録 1 件(1 回の手術)ぶんの表示内容。 */
export interface SurgeryPerformDisplay {
  /** ハブの Procedure id。表示のキー。 */
  id: string;
  /** 「2026-08-28 09:05 〜 11:20」。退室が無ければ入室だけ。 */
  periodLabel: string;
  /** 中間時刻のうち入力があるもの。「麻酔開始 09:15」の形。 */
  times: string[];
  /** 「執刀医: 医師 一郎」の形。役割の定義順に並ぶ。 */
  staff: string[];
  /** 実施した術式・麻酔。ハブの code と partOf の子。 */
  procedures: string[];
  medicines: string[];
  materials: string[];
  /** 「出血量 350mL」の形。 */
  observations: string[];
  /** 創分類・カウント・合併症・転帰のうち入力があるもの。 */
  records: string[];
  comment: string;
  statusNote: string;
}

// completed 以外の実施記録に添える注記(処置と同じ)。
const PROCEDURE_STATUS_NOTES: Record<string, string> = {
  "not-done": "実施せず",
  stopped: "途中で中止",
  "in-progress": "実施中",
  preparation: "準備中",
  "on-hold": "保留中",
  unknown: "状態不明",
};

/** 手術の実施記録のハブ(オーダー単位の 1 件)の id。 */
export function surgeryHubIds(procedures: fhir4.Procedure[]): string[] {
  return procedures
    .filter((procedure) => isSurgeryProcedure(procedure) && !procedure.partOf?.length)
    .flatMap((procedure) => (procedure.id ? [procedure.id] : []));
}

/** 手術の実施記録か。他部門の Procedure と振り分ける唯一の軸。 */
export function isSurgeryProcedure(procedure: fhir4.Procedure): boolean {
  return Boolean(
    procedure.category?.coding?.some(
      (c) => c.system === ORDER_TYPE_SYSTEM && c.code === SURGERY_ORDER_TYPE.code,
    ),
  );
}

function medicineLabel(administration: fhir4.MedicationAdministration): string {
  const dosage = administration.dosage;
  const route = dosage?.route?.coding?.find((c) => c.system === ROUTE_SYSTEM)?.code;
  return [
    conceptLabel(administration.medicationCodeableConcept),
    quantityLabel(dosage?.dose),
    route ? surgeryRouteDisplay(route) : conceptLabel(dosage?.route),
    lotNumberLabel(administration),
  ]
    .filter(Boolean)
    .join(" ");
}

/** 「HH:mm」。日付は periodLabel が持つので時刻だけにする。 */
function timeOnly(dateTime: string | undefined): string {
  const input = toDateTimeInput(dateTime);
  return input.length > 10 ? input.slice(11, 16) : "";
}

function periodLabelOf(period: fhir4.Period | undefined): string {
  if (!period?.start) return "";
  const start = toDateTimeInput(period.start).replace("T", " ");
  const end = timeOnly(period.end);
  return end ? `${start} 〜 ${end}` : start;
}

function timesOf(procedure: fhir4.Procedure): string[] {
  const times = procedure.extension?.find((e) => e.url === PERFORM_TIMES_EXT_URL)?.extension ?? [];
  return SURGERY_TIME_FIELDS.flatMap((field) => {
    const value = times.find((t) => t.url === field.url)?.valueDateTime;
    const label = timeOnly(value);
    return label ? [`${field.label} ${label}`] : [];
  });
}

function recordsOf(procedure: fhir4.Procedure): string[] {
  const codingOf = (url: string) =>
    procedure.extension?.find((e) => e.url === url)?.valueCoding?.display ?? "";

  const woundClass = codingOf(WOUND_CLASS_EXT_URL);
  const countCheck = codingOf(COUNT_CHECK_EXT_URL);
  const complication = procedure.complication?.map(conceptLabel).filter(Boolean).join("・") ?? "";
  const outcome = conceptLabel(procedure.outcome);

  return [
    woundClass && `創分類 ${woundClass}`,
    countCheck && `カウント ${countCheck}`,
    complication && `合併症 ${complication}`,
    outcome && `転帰 ${outcome}`,
  ].filter((label): label is string => Boolean(label));
}

/** performer を役割の定義順に「執刀医: 医師 一郎」で並べる。 */
function staffOf(procedure: fhir4.Procedure): string[] {
  const roleOrder = (code: string) => {
    const index = SURGERY_PERFORM_STAFF_ROLE_INDEX.get(code);
    return index === undefined ? SURGERY_PERFORM_STAFF_ROLE_INDEX.size : index;
  };
  return (procedure.performer ?? [])
    .map((performer) => ({
      role: performer.function?.coding?.find((c) => c.system === STAFF_ROLE_SYSTEM)?.code ?? "",
      name: performer.actor?.display ?? "",
    }))
    .filter((entry) => entry.name)
    .sort((a, b) => roleOrder(a.role) - roleOrder(b.role))
    .map((entry) => (entry.role ? `${surgeryStaffRoleDisplay(entry.role)}: ${entry.name}` : entry.name));
}

const SURGERY_PERFORM_STAFF_ROLE_INDEX = new Map<string, number>(
  ["surgeon", "assistant", "anesthetist", "scrub-nurse", "circulating-nurse", "ce"].map(
    (code, index) => [code, index],
  ),
);

/** 実施記録 1 件の値(データ抽出の表に使う)。日時は FHIR の dateTime のまま持つ。 */
export interface SurgeryPerformRecord {
  /** 入室・退室。 */
  start: string;
  end: string;
  times: Record<SurgeryTimeKey, string>;
  /** 役割の定義順。 */
  staff: { role: string; name: string }[];
  /** ハブの術式が先頭、続いて partOf の子(2 件目以降の術式・麻酔の手技料)。 */
  procedures: { code: string; name: string }[];
  /** 出血量・尿量・輸血量(mL)。 */
  measures: Partial<Record<SurgeryObservationKey, number>>;
  woundClass: string;
  countCheck: string;
  complication: string;
  outcome: string;
  status: string;
}

/** ハブの Procedure と、その子の Procedure・測定値 Observation から実施記録の値を取り出す。 */
export function surgeryPerformRecord(
  hub: fhir4.Procedure,
  children: fhir4.Procedure[],
  observations: fhir4.Observation[],
): SurgeryPerformRecord {
  const timeExtensions = hub.extension?.find((e) => e.url === PERFORM_TIMES_EXT_URL)?.extension ?? [];
  const times = Object.fromEntries(
    SURGERY_TIME_FIELDS.map((field) => [
      field.key,
      timeExtensions.find((t) => t.url === field.url)?.valueDateTime ?? "",
    ]),
  ) as Record<SurgeryTimeKey, string>;
  const roleOrder = (code: string) =>
    SURGERY_PERFORM_STAFF_ROLE_INDEX.get(code) ?? SURGERY_PERFORM_STAFF_ROLE_INDEX.size;
  const staff = (hub.performer ?? [])
    .map((performer) => ({
      role: performer.function?.coding?.find((c) => c.system === STAFF_ROLE_SYSTEM)?.code ?? "",
      name: performer.actor?.display ?? "",
    }))
    .filter((entry) => entry.name)
    .sort((a, b) => roleOrder(a.role) - roleOrder(b.role));
  const measures: Partial<Record<SurgeryObservationKey, number>> = {};
  for (const observation of observations) {
    const code = observation.code.coding?.find((c) => c.system === OBSERVATION_SYSTEM)?.code;
    const field = SURGERY_OBSERVATION_FIELDS.find((f) => f.code === code);
    const value = observation.valueQuantity?.value;
    if (field && typeof value === "number") measures[field.key] = value;
  }
  const codingOf = (url: string) => hub.extension?.find((e) => e.url === url)?.valueCoding;
  const woundClass = codingOf(WOUND_CLASS_EXT_URL);
  const countCheck = codingOf(COUNT_CHECK_EXT_URL);
  return {
    start: hub.performedPeriod?.start ?? "",
    end: hub.performedPeriod?.end ?? "",
    times,
    staff,
    procedures: [hub, ...children]
      .map((procedure) => ({
        code: procedure.code?.coding?.find((c) => c.system === SURGERY_PROCEDURE_CODE_SYSTEM)?.code ?? "",
        name: conceptLabel(procedure.code),
      }))
      .filter((procedure) => procedure.code || procedure.name),
    measures,
    woundClass: woundClass ? (woundClass.display ?? surgeryWoundClassDisplay(woundClass.code ?? "")) : "",
    countCheck: countCheck ? (countCheck.display ?? surgeryCountCheckDisplay(countCheck.code ?? "")) : "",
    complication: hub.complication?.map(conceptLabel).filter(Boolean).join("・") ?? "",
    outcome: conceptLabel(hub.outcome),
    status: hub.status,
  };
}

/**
 * 実施記録をオーダー id ごとの表示内容にまとめる。
 *
 * ハブ(partOf を持たない Procedure)1 件が 1 回の実施。取消 → 再実施でハブが複数
 * 残ることは無い(手術は取消で記録ごと消す)が、他部門と同じく配列で返して
 * 入室時刻の順に並べる。
 */
export function surgeryPerformsByOrderId(
  procedures: fhir4.Procedure[],
  administrations: fhir4.MedicationAdministration[],
  observations: fhir4.Observation[],
): Map<string, SurgeryPerformDisplay[]> {
  const surgeryProcedures = procedures.filter(
    (procedure) => isSurgeryProcedure(procedure) && procedure.status !== "entered-in-error",
  );

  const childrenByHub = new Map<string, fhir4.Procedure[]>();
  const hubs: fhir4.Procedure[] = [];
  for (const procedure of surgeryProcedures) {
    const hubId = referenceIdOfType(procedure.partOf?.[0]?.reference, "Procedure");
    if (!hubId) {
      hubs.push(procedure);
      continue;
    }
    const list = childrenByHub.get(hubId);
    if (list) list.push(procedure);
    else childrenByHub.set(hubId, [procedure]);
  }

  const byOrderId = new Map<string, SurgeryPerformDisplay[]>();
  for (const hub of hubs) {
    const hubId = hub.id ?? "";
    const children = childrenByHub.get(hubId) ?? [];
    // 薬剤・測定値はハブにぶら下げるが、子に付いていても拾えるようにする。
    const partIds = new Set([hubId, ...children.map((child) => child.id ?? "")].filter(Boolean));
    const partOf = (resource: { partOf?: fhir4.Reference[] }) =>
      (resource.partOf ?? []).some((reference) =>
        partIds.has(referenceIdOfType(reference.reference, "Procedure")),
      );

    const display: SurgeryPerformDisplay = {
      id: hubId,
      periodLabel: periodLabelOf(hub.performedPeriod),
      times: timesOf(hub),
      staff: staffOf(hub),
      procedures: [hub, ...children].map((p) => conceptLabel(p.code)).filter(Boolean),
      medicines: administrations.filter(partOf).map(medicineLabel).filter(Boolean),
      materials: (hub.usedCode ?? [])
        .map((usedCode) => materialLabel(usedCode, MATERIAL_QUANTITY_EXT_URL))
        .filter(Boolean),
      observations: observations
        .filter(partOf)
        .map((observation) =>
          [conceptLabel(observation.code), quantityLabel(observation.valueQuantity)]
            .filter(Boolean)
            .join(" "),
        )
        .filter(Boolean),
      records: recordsOf(hub),
      comment: hub.note?.map((note) => note.text).filter(Boolean).join("\n") ?? "",
      statusNote: PROCEDURE_STATUS_NOTES[hub.status] ?? "",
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
    list.sort((a, b) => a.periodLabel.localeCompare(b.periodLabel));
  }
  return byOrderId;
}
