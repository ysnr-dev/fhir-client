import type { ImplantKind, ImplantProductLookup, ImplantProductPayload, ImplantType, MriSafety } from "../api/masterClient/implant";
import type { Gs1Fields } from "../lib/gs1";
import { isValidGtin } from "../lib/gs1";
import { clockTime, localDay, toFhirDateTime } from "../lib/dates";
import { csvBlob } from "../lib/csv";
import { displayName, patientNumberOf } from "./patientHelpers";
import { departmentExtension, departmentOf, type DepartmentRef } from "./orderHeader";
import { transactionBundle, withVersionLock } from "./shared";

/**
 * 植込み機器の台帳(docs/implant-device-design.md)。
 *
 * 植込み 1 件 = 植込みの Procedure 1 件。performedPeriod.start が植込み、end が取り出しで、体内にある間は
 * end を持たない。製品(GTIN・ロット・シリアル・MRI 対応)は Device に持ち、focalDevice で指す。
 * カードと患者帯が Device を読まずに済むよう、製品名は manipulated.display にも写す。
 *
 * - category: procedure-category 体系の `implant`(留置物・輸血の出庫と同じ体系)
 * - 取り出しの区分: 標準要素 outcome
 * - 他院で植え込んだもの・申告: 拡張 implant-performed-elsewhere(R4 の Procedure は reported[x] を持たない)
 * - 手術実施から登録したもの: 拡張 implant-source-procedure で手術のハブを指す(partOf は術式の子と混ざるので使わない)
 */

export const IMPLANT_CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/procedure-category";
export const IMPLANT_CATEGORY = { code: "implant", display: "植込み機器" } as const;
export const IMPLANT_TYPE_SYSTEM = "http://fhir-client.local/CodeSystem/implant-type";
export const IMPLANT_KIND_SYSTEM = "http://fhir-client.local/CodeSystem/implant-kind";
export const IMPLANT_REMOVAL_SYSTEM = "http://fhir-client.local/CodeSystem/implant-removal";
export const IMPLANT_MRI_SAFETY_SYSTEM = "http://fhir-client.local/CodeSystem/implant-mri-safety";
export const IMPLANT_SOURCE_EXTENSION = "http://fhir-client.local/StructureDefinition/implant-source-procedure";
export const IMPLANT_ELSEWHERE_EXTENSION = "http://fhir-client.local/StructureDefinition/implant-performed-elsewhere";
const GS1_DI_ISSUER = "http://hl7.org/fhir/NamingSystem/gs1-di";
const DEVICE_ACTION_SYSTEM = "http://hl7.org/fhir/CodeSystem/device-action";
const PROCEDURE_PROFILE = "http://jpfhir.jp/fhir/core/StructureDefinition/JP_Procedure";
const DEVICE_PROFILE = "http://jpfhir.jp/fhir/core/StructureDefinition/JP_Device";

export const IMPLANT_KIND_LABELS: Record<ImplantKind, string> = {
  "cardiac-rhythm": "心臓律動管理",
  cardiovascular: "心血管",
  orthopedic: "整形外科",
  neuro: "神経",
  sensory: "感覚器",
  other: "その他",
};

export const IMPLANT_KIND_OPTIONS = (Object.keys(IMPLANT_KIND_LABELS) as ImplantKind[]).map((code) => ({
  code,
  display: IMPLANT_KIND_LABELS[code],
}));

export const MRI_SAFETY_LABELS: Record<MriSafety, string> = {
  safe: "MRI 可",
  conditional: "MRI 条件付き",
  unsafe: "MRI 不可",
  unknown: "MRI 不明",
};

export const MRI_SAFETY_OPTIONS = (Object.keys(MRI_SAFETY_LABELS) as MriSafety[]).map((code) => ({
  code,
  display: MRI_SAFETY_LABELS[code],
}));

/** 撮影を止めて確かめるべき MRI 対応(不可・不明)。 */
export function isMriBlocking(safety: MriSafety): boolean {
  return safety === "unsafe" || safety === "unknown";
}

export type ImplantRemovalReason = "replacement" | "infection" | "malfunction" | "planned" | "death" | "other";

export const IMPLANT_REMOVAL_OPTIONS: { code: ImplantRemovalReason; display: string }[] = [
  { code: "replacement", display: "交換" },
  { code: "infection", display: "感染" },
  { code: "malfunction", display: "不具合" },
  { code: "planned", display: "予定どおり" },
  { code: "death", display: "死亡時" },
  { code: "other", display: "その他" },
];

export function implantRemovalLabel(reason: ImplantRemovalReason | ""): string {
  return IMPLANT_REMOVAL_OPTIONS.find((o) => o.code === reason)?.display ?? "";
}

export type ImplantStatus = "in-progress" | "completed" | "entered-in-error";

export interface ImplantRecord {
  id: string;
  status: ImplantStatus;
  typeCode: string;
  typeName: string;
  kind: ImplantKind;
  bodySite: string;
  deviceId: string;
  /** 「製品名 型式」の 1 行(Device の内容の写し)。 */
  deviceLabel: string;
  implantedAt: string;
  removedAt: string;
  removalReason: ImplantRemovalReason | "";
  performer?: fhir4.Reference;
  /** 他院で植え込んだもの・申告。 */
  reported: boolean;
  note: string;
  removalNote: string;
  encounterId: string;
  /** 手術実施から登録したときの手術のハブ Procedure の id。 */
  sourceProcedureId: string;
  procedure: fhir4.Procedure;
  /** `_include=Procedure:focal-device` で届いた機器(無ければ undefined)。 */
  device?: fhir4.Device;
  gtin: string;
  lotNumber: string;
  serialNumber: string;
  expirationDate: string;
  productName: string;
  manufacturer: string;
  modelNumber: string;
  mriSafety: MriSafety;
  mriCondition: string;
}

const IMPLANT_KIND_FALLBACK: ImplantKind = "other";

export function isImplantProcedure(procedure: fhir4.Procedure): boolean {
  return Boolean(
    procedure.category?.coding?.some((c) => c.system === IMPLANT_CATEGORY_SYSTEM && c.code === IMPLANT_CATEGORY.code),
  );
}

function codingOf(concept: fhir4.CodeableConcept | undefined, system: string): fhir4.Coding | undefined {
  return concept?.coding?.find((c) => c.system === system);
}

function isImplantKind(value: string | undefined): value is ImplantKind {
  return Boolean(value && value in IMPLANT_KIND_LABELS);
}

function isMriSafety(value: string | undefined): value is MriSafety {
  return Boolean(value && value in MRI_SAFETY_LABELS);
}

/** Device の MRI 対応。記録が無ければ不明。 */
export function mriSafetyOfDevice(device: fhir4.Device | undefined): MriSafety {
  const code = device?.safety?.flatMap((s) => s.coding ?? []).find((c) => c.system === IMPLANT_MRI_SAFETY_SYSTEM)?.code;
  return isMriSafety(code) ? code : "unknown";
}

export function parseImplant(procedure: fhir4.Procedure, devices: fhir4.Device[]): ImplantRecord | null {
  if (!procedure.id || !isImplantProcedure(procedure)) return null;
  const status = procedure.status;
  if (status !== "in-progress" && status !== "completed" && status !== "entered-in-error") return null;
  const type = codingOf(procedure.code, IMPLANT_TYPE_SYSTEM);
  const kind = codingOf(procedure.code, IMPLANT_KIND_SYSTEM)?.code;
  const manipulated = procedure.focalDevice?.[0]?.manipulated;
  const deviceId = manipulated?.reference?.split("/").pop() ?? "";
  const device = deviceId ? devices.find((d) => d.id === deviceId) : undefined;
  const removal = codingOf(procedure.outcome, IMPLANT_REMOVAL_SYSTEM)?.code as ImplantRemovalReason | undefined;
  const source = procedure.extension?.find((e) => e.url === IMPLANT_SOURCE_EXTENSION)?.valueReference?.reference;
  return {
    id: procedure.id,
    status,
    typeCode: type?.code ?? "",
    typeName: type?.display ?? procedure.code?.text ?? "",
    kind: isImplantKind(kind) ? kind : IMPLANT_KIND_FALLBACK,
    bodySite: procedure.bodySite?.[0]?.text ?? "",
    deviceId,
    deviceLabel: manipulated?.display ?? "",
    implantedAt: procedure.performedPeriod?.start ?? "",
    removedAt: procedure.performedPeriod?.end ?? "",
    removalReason: removal ?? "",
    performer: procedure.performer?.[0]?.actor,
    reported: procedure.extension?.some((e) => e.url === IMPLANT_ELSEWHERE_EXTENSION && e.valueBoolean === true) ?? false,
    note: procedure.note?.[0]?.text ?? "",
    removalNote: procedure.note?.[1]?.text ?? "",
    encounterId: procedure.encounter?.reference?.split("/").pop() ?? "",
    sourceProcedureId: source?.split("/").pop() ?? "",
    procedure,
    device,
    gtin: device?.udiCarrier?.[0]?.deviceIdentifier ?? "",
    lotNumber: device?.lotNumber ?? "",
    serialNumber: device?.serialNumber ?? "",
    expirationDate: device?.expirationDate ?? "",
    productName: device?.deviceName?.[0]?.name ?? "",
    manufacturer: device?.manufacturer ?? "",
    modelNumber: device?.modelNumber ?? "",
    mriSafety: mriSafetyOfDevice(device),
    mriCondition: device?.note?.[0]?.text ?? "",
  };
}

/** 体内にあるものを先に、植込みの新しい順。 */
export function sortImplants(records: ImplantRecord[]): ImplantRecord[] {
  return [...records].sort((a, b) => {
    if ((a.status === "in-progress") !== (b.status === "in-progress")) return a.status === "in-progress" ? -1 : 1;
    return a.implantedAt < b.implantedAt ? 1 : -1;
  });
}

/** 「種別 部位」。 */
export function implantLabel(record: Pick<ImplantRecord, "typeName" | "bodySite">): string {
  return [record.typeName, record.bodySite].filter(Boolean).join(" ");
}

/** 「ロット ○○ / シリアル ○○」。 */
export function implantLotLabel(record: Pick<ImplantRecord, "lotNumber" | "serialNumber">): string {
  return [record.lotNumber && `ロット ${record.lotNumber}`, record.serialNumber && `シリアル ${record.serialNumber}`]
    .filter(Boolean)
    .join(" / ");
}

// ---- 登録・編集のフォーム ----

/** 1 個分の機器の入力。 */
export interface ImplantDeviceValues {
  /** React の key(保存しない)。 */
  key: string;
  typeCode: string;
  bodySite: string;
  gtin: string;
  lotNumber: string;
  serialNumber: string;
  expirationDate: string;
  manufactureDate: string;
  /** 括弧付きの読める形(読み取ったときだけ)。 */
  hri: string;
  productName: string;
  manufacturer: string;
  modelNumber: string;
  mriSafety: MriSafety | "";
  mriCondition: string;
  /** 区切りが届かず、ロット・シリアルの境目が確かでない(目で直させる)。 */
  ambiguous: boolean;
}

export interface ImplantFormValues {
  /** 自院: datetime-local の値(YYYY-MM-DDTHH:mm)。他院: 日付(YYYY-MM-DD)。 */
  implantedAt: string;
  reported: boolean;
  performerId: string;
  performerName: string;
  note: string;
  devices: ImplantDeviceValues[];
}

export interface ImplantRemovalValues {
  removedAt: string;
  reason: ImplantRemovalReason | "";
  note: string;
}

export function emptyImplantDevice(): ImplantDeviceValues {
  return {
    key: crypto.randomUUID(),
    typeCode: "",
    bodySite: "",
    gtin: "",
    lotNumber: "",
    serialNumber: "",
    expirationDate: "",
    manufactureDate: "",
    hri: "",
    productName: "",
    manufacturer: "",
    modelNumber: "",
    mriSafety: "",
    mriCondition: "",
    ambiguous: false,
  };
}

export function emptyImplantForm(now: string): ImplantFormValues {
  return { implantedAt: now, reported: false, performerId: "", performerName: "", note: "", devices: [emptyImplantDevice()] };
}

/** 入力が何も無い機器の行(読み取りで埋める先)。 */
export function isBlankImplantDevice(values: ImplantDeviceValues): boolean {
  return !values.typeCode && !values.gtin && !values.productName && !values.lotNumber && !values.serialNumber;
}

/**
 * 読み取った GS1 を機器の行に入れる。製品台帳にある GTIN なら製品名・種別・MRI 対応も埋める。
 * 医療機器標準コードマスタだけにある製品は、製品名・製造販売業者と、空なら種別を埋める。MRI 対応は添付文書で
 * 確かめて選ばせるため、自動で決まった種別の初期値は入れない。どちらにも無ければ、種別だけ入っている行に
 * 種別の MRI 対応の初期値を入れる。別の製品を読み直したときは、前の製品の値を残さない。
 */
export function applyGs1(
  values: ImplantDeviceValues,
  fields: Gs1Fields,
  product: ImplantProductLookup | null,
  types: ImplantType[],
): ImplantDeviceValues {
  const next: ImplantDeviceValues = {
    ...values,
    ...(values.gtin && values.gtin !== fields.gtin
      ? { productName: "", manufacturer: "", modelNumber: "", mriSafety: "" as const, mriCondition: "" }
      : {}),
    gtin: fields.gtin,
    lotNumber: fields.lot,
    serialNumber: fields.serial,
    expirationDate: fields.expirationDate,
    manufactureDate: fields.manufactureDate,
    hri: fields.hri,
    ambiguous: fields.ambiguous,
  };
  if (product && !product.in_ledger) {
    return {
      ...next,
      productName: product.name,
      manufacturer: product.manufacturer ?? "",
      typeCode: next.typeCode || (product.implant_type_code ?? ""),
    };
  }
  if (product) {
    return {
      ...next,
      productName: product.name,
      manufacturer: product.manufacturer ?? "",
      modelNumber: product.model_number ?? "",
      typeCode: product.implant_type_code ?? next.typeCode,
      mriSafety: product.mri_safety ?? next.mriSafety,
      mriCondition: product.mri_condition ?? "",
    };
  }
  return withTypeDefaults(next, types);
}

/** 種別を選んだとき、MRI 対応が空なら種別の初期値を入れる。 */
export function withTypeDefaults(values: ImplantDeviceValues, types: ImplantType[]): ImplantDeviceValues {
  if (values.mriSafety) return values;
  const type = types.find((t) => t.code === values.typeCode);
  return type?.default_mri_safety ? { ...values, mriSafety: type.default_mri_safety } : values;
}

/** 同じ機器の取り違えを見分ける組(GTIN とロットかシリアル)。どちらも無ければ見分けない。 */
function identityOf(values: { gtin: string; lotNumber: string; serialNumber: string }): string | null {
  if (!values.gtin || (!values.lotNumber && !values.serialNumber)) return null;
  return [values.gtin, values.lotNumber, values.serialNumber].join("|");
}

/**
 * 機器の行の検証。existing は患者の台帳(編集中の 1 件は除いて渡す)。同じ GTIN・ロット・シリアルの組が
 * 行どうしや台帳と重なったら、同じ箱を 2 回読んだ取り違えとして止める。
 * requireUdi は手術実施からの登録用で、回収のときに引けるよう GTIN とロットかシリアルを必須にする。
 */
export function validateImplantDevices(
  devices: { values: ImplantDeviceValues; label: string }[],
  existing: ImplantRecord[],
  options: { requireUdi?: boolean } = {},
): string | null {
  const seen = new Set(
    existing.filter((r) => r.status !== "entered-in-error").flatMap((r) => identityOf(r) ?? []),
  );
  for (const { values: device, label } of devices) {
    if (options.requireUdi && !device.gtin.trim()) return `${label}バーコードを読み取ってください`;
    if (!device.typeCode) return `${label}種別を選んでください`;
    if (!device.mriSafety) return `${label}MRI 対応を選んでください`;
    if (device.gtin && !isValidGtin(device.gtin)) return `${label}GTIN が正しくありません`;
    if (options.requireUdi && !device.lotNumber.trim() && !device.serialNumber.trim()) {
      return `${label}ロットかシリアルを入力してください`;
    }
    const identity = identityOf(device);
    if (identity) {
      if (seen.has(identity)) return `${label}同じ製品・ロット・シリアルの機器がすでに登録されています`;
      seen.add(identity);
    }
  }
  return null;
}

export function validateImplantForm(values: ImplantFormValues, existing: ImplantRecord[]): string | null {
  if (!values.implantedAt) return "植込み日を入力してください";
  if (values.devices.length === 0) return "機器を 1 つ以上入れてください";
  return validateImplantDevices(
    values.devices.map((device, index) => ({
      values: device,
      label: values.devices.length > 1 ? `${index + 1} 行目: ` : "",
    })),
    existing,
  );
}

export function validateImplantRemoval(values: ImplantRemovalValues, record: ImplantRecord): string | null {
  if (!values.removedAt) return "取り出し日時を入力してください";
  if (!values.reason) return "区分を選んでください";
  if (localDay(toFhirDateTime(values.removedAt)) < localDay(record.implantedAt)) {
    return "取り出し日時は植込み日より後にしてください";
  }
  return null;
}

/** 「製品名 型式」。 */
export function implantDeviceLabelOf(values: Pick<ImplantDeviceValues, "productName" | "modelNumber">): string {
  return [values.productName.trim(), values.modelNumber.trim()].filter(Boolean).join(" ");
}

export function implantFormValuesOf(record: ImplantRecord): ImplantFormValues {
  return {
    implantedAt: record.implantedAt,
    reported: record.reported,
    performerId: record.performer?.reference?.split("/").pop() ?? "",
    performerName: record.performer?.display ?? "",
    note: record.note,
    devices: [
      {
        ...emptyImplantDevice(),
        typeCode: record.typeCode,
        bodySite: record.bodySite,
        gtin: record.gtin,
        lotNumber: record.lotNumber,
        serialNumber: record.serialNumber,
        expirationDate: record.expirationDate,
        manufactureDate: record.device?.manufactureDate ?? "",
        hri: record.device?.udiCarrier?.[0]?.carrierHRF ?? "",
        productName: record.productName,
        manufacturer: record.manufacturer,
        modelNumber: record.modelNumber,
        mriSafety: record.mriSafety,
        mriCondition: record.mriCondition,
      },
    ],
  };
}

/** 植込み日時を FHIR の値にする。他院・申告は日付だけ。 */
function implantedAtOf(values: ImplantFormValues): string {
  return values.reported ? values.implantedAt.slice(0, 10) : toFhirDateTime(values.implantedAt);
}

export interface ImplantBuildContext {
  patientId: string;
  department: DepartmentRef;
  encounterId?: string;
  /** 手術実施から登録したときの手術のハブ Procedure への参照(同じ transaction で作るなら urn)。 */
  sourceProcedureRef?: string;
}

function buildDevice(values: ImplantDeviceValues, type: ImplantType, patientId: string): fhir4.Device {
  const text = (value: string) => value.trim();
  const gtin = text(values.gtin);
  const productName = text(values.productName);
  const condition = text(values.mriCondition);
  const safety = values.mriSafety || "unknown";
  return {
    resourceType: "Device",
    meta: { profile: [DEVICE_PROFILE] },
    status: "active",
    type: { coding: [{ system: IMPLANT_TYPE_SYSTEM, code: type.code, display: type.name }] },
    ...(gtin
      ? {
          udiCarrier: [
            {
              deviceIdentifier: gtin,
              issuer: GS1_DI_ISSUER,
              ...(values.hri ? { carrierHRF: values.hri } : {}),
              entryType: values.hri ? "barcode" : "manual",
            },
          ],
        }
      : {}),
    ...(text(values.lotNumber) ? { lotNumber: text(values.lotNumber) } : {}),
    ...(text(values.serialNumber) ? { serialNumber: text(values.serialNumber) } : {}),
    ...(values.expirationDate ? { expirationDate: values.expirationDate } : {}),
    ...(values.manufactureDate ? { manufactureDate: values.manufactureDate } : {}),
    ...(productName ? { deviceName: [{ name: productName, type: "user-friendly-name" }] } : {}),
    ...(text(values.manufacturer) ? { manufacturer: text(values.manufacturer) } : {}),
    ...(text(values.modelNumber) ? { modelNumber: text(values.modelNumber) } : {}),
    safety: [{ coding: [{ system: IMPLANT_MRI_SAFETY_SYSTEM, code: safety, display: MRI_SAFETY_LABELS[safety] }] }],
    ...(condition ? { note: [{ text: condition }] } : {}),
    patient: { reference: `Patient/${patientId}` },
  };
}

function buildProcedure(
  form: ImplantFormValues,
  values: ImplantDeviceValues,
  type: ImplantType,
  context: ImplantBuildContext,
  deviceRef: string,
): fhir4.Procedure {
  const performerId = form.reported ? "" : form.performerId.trim();
  const note = form.note.trim();
  const label = implantDeviceLabelOf(values);
  const extensions: fhir4.Extension[] = [
    ...(form.reported ? [{ url: IMPLANT_ELSEWHERE_EXTENSION, valueBoolean: true }] : []),
    ...(context.sourceProcedureRef
      ? [{ url: IMPLANT_SOURCE_EXTENSION, valueReference: { reference: context.sourceProcedureRef } }]
      : []),
    ...(context.department.departmentId
      ? [departmentExtension(context.department.departmentId, context.department.departmentName)]
      : []),
  ];
  return {
    resourceType: "Procedure",
    meta: { profile: [PROCEDURE_PROFILE] },
    status: "in-progress",
    category: { coding: [{ system: IMPLANT_CATEGORY_SYSTEM, ...IMPLANT_CATEGORY }] },
    code: {
      coding: [
        { system: IMPLANT_TYPE_SYSTEM, code: type.code, display: type.name },
        { system: IMPLANT_KIND_SYSTEM, code: type.kind, display: IMPLANT_KIND_LABELS[type.kind] },
      ],
      text: type.name,
    },
    subject: { reference: `Patient/${context.patientId}` },
    ...(context.encounterId && !form.reported ? { encounter: { reference: `Encounter/${context.encounterId}` } } : {}),
    performedPeriod: { start: implantedAtOf(form) },
    ...(values.bodySite.trim() ? { bodySite: [{ text: values.bodySite.trim() }] } : {}),
    focalDevice: [
      {
        action: { coding: [{ system: DEVICE_ACTION_SYSTEM, code: "implanted" }] },
        manipulated: { reference: deviceRef, ...(label ? { display: label } : {}) },
      },
    ],
    ...(performerId
      ? {
          performer: [
            {
              actor: {
                reference: `Practitioner/${performerId}`,
                ...(form.performerName.trim() ? { display: form.performerName.trim() } : {}),
              },
            },
          ],
        }
      : {}),
    ...(note ? { note: [{ text: note }] } : {}),
    ...(extensions.length ? { extension: extensions } : {}),
  };
}

function typeOf(values: ImplantDeviceValues, types: ImplantType[]): ImplantType {
  const type = types.find((t) => t.code === values.typeCode);
  if (!type) throw new Error("種別を選んでください");
  return type;
}

/**
 * 新規登録のエントリ(機器ごとに Device を POST し、植込みの Procedure がその urn で指す)。
 * 手術の実施登録は、これを実施記録と同じ transaction に載せる。
 */
export function buildImplantCreateEntries(
  form: ImplantFormValues,
  types: ImplantType[],
  context: ImplantBuildContext,
): fhir4.BundleEntry[] {
  return form.devices.flatMap((values): fhir4.BundleEntry[] => {
    const type = typeOf(values, types);
    const deviceUrl = `urn:uuid:${crypto.randomUUID()}`;
    return [
      { fullUrl: deviceUrl, resource: buildDevice(values, type, context.patientId), request: { method: "POST", url: "Device" } },
      {
        fullUrl: `urn:uuid:${crypto.randomUUID()}`,
        resource: buildProcedure(form, values, type, context, deviceUrl),
        request: { method: "POST", url: "Procedure" },
      },
    ];
  });
}

export function buildImplantCreateBundle(
  form: ImplantFormValues,
  types: ImplantType[],
  context: ImplantBuildContext,
): fhir4.Bundle {
  return transactionBundle(buildImplantCreateEntries(form, types, context));
}

/**
 * 編集の transaction(1 件)。フォームから組み直すので、読んだ時点の Procedure と Device の版を ifMatch に添える。
 * 状態・取り出し・診療科・入院・手術との結び付きは元のまま引き継ぐ。
 */
export function buildImplantUpdateBundle(form: ImplantFormValues, types: ImplantType[], record: ImplantRecord): fhir4.Bundle {
  const values = form.devices[0];
  const type = typeOf(values, types);
  const original = record.procedure;
  const patientId = original.subject.reference?.split("/").pop() ?? "";
  const deviceRef = `Device/${record.deviceId}`;
  const rebuilt = buildProcedure(
    form,
    values,
    type,
    {
      patientId,
      department: departmentOf(original),
      encounterId: record.encounterId,
      sourceProcedureRef: record.sourceProcedureId ? `Procedure/${record.sourceProcedureId}` : undefined,
    },
    deviceRef,
  );
  const procedure: fhir4.Procedure = {
    ...rebuilt,
    id: original.id,
    status: original.status,
    ...(original.performedPeriod?.end ? { performedPeriod: { ...rebuilt.performedPeriod, end: original.performedPeriod.end } } : {}),
    ...(original.outcome ? { outcome: original.outcome } : {}),
    ...(record.removalNote ? { note: [{ text: form.note.trim() }, { text: record.removalNote }] } : {}),
  };
  const entries: fhir4.BundleEntry[] = [
    { fullUrl: `Procedure/${original.id}`, resource: procedure, request: { method: "PUT", url: `Procedure/${original.id}` } },
  ];
  if (record.deviceId) {
    entries.unshift({
      fullUrl: deviceRef,
      resource: { ...buildDevice(values, type, patientId), id: record.deviceId },
      request: { method: "PUT", url: deviceRef },
    });
  }
  return withVersionLock(transactionBundle(entries), original, record.device);
}

/**
 * 製品台帳に覚えさせる製品(GTIN が正しく製品名がある行だけ)。materialCodes は GTIN → 特定器材コードで、
 * 手術実施の使用材料から登録したときに渡す(次に同じ GTIN を読んだときの材料の初期値になる)。
 */
export function implantProductPayloads(
  devices: ImplantDeviceValues[],
  materialCodes: Map<string, string> = new Map(),
): ImplantProductPayload[] {
  const byGtin = new Map<string, ImplantProductPayload>();
  for (const values of devices) {
    if (!isValidGtin(values.gtin) || !values.productName.trim()) continue;
    byGtin.set(values.gtin, {
      gtin: values.gtin,
      name: values.productName.trim(),
      manufacturer: values.manufacturer.trim() || null,
      model_number: values.modelNumber.trim() || null,
      implant_type_code: values.typeCode || null,
      mri_safety: values.mriSafety || null,
      mri_condition: values.mriCondition.trim() || null,
      ...(materialCodes.get(values.gtin) ? { material_code: materialCodes.get(values.gtin) } : {}),
    });
  }
  return [...byGtin.values()];
}

/** 取り出し。読んだ Procedure を書き換えて返す(版は postBundle が添える)。 */
export function removeImplant(procedure: fhir4.Procedure, values: ImplantRemovalValues): fhir4.Procedure {
  const note = values.note.trim();
  const implantNote = procedure.note?.[0]?.text ?? "";
  return {
    ...procedure,
    status: "completed",
    performedPeriod: { ...procedure.performedPeriod, end: toFhirDateTime(values.removedAt) },
    outcome: {
      coding: [{ system: IMPLANT_REMOVAL_SYSTEM, code: values.reason, display: implantRemovalLabel(values.reason) }],
    },
    ...(note || implantNote ? { note: [{ text: implantNote }, ...(note ? [{ text: note }] : [])] } : {}),
  };
}

/** 取り出しの取消(取り出し済 → 体内にある)。 */
export function reopenImplant(procedure: fhir4.Procedure): fhir4.Procedure {
  const { outcome: _outcome, ...rest } = procedure;
  const implantNote = procedure.note?.[0]?.text ?? "";
  const { end: _end, ...period } = procedure.performedPeriod ?? {};
  return {
    ...rest,
    status: "in-progress",
    performedPeriod: period,
    ...(implantNote ? { note: [{ text: implantNote }] } : { note: undefined }),
  };
}

/** 患者の台帳の応答(Procedure と _include の Device)を読む。 */
/**
 * 手術の実施を取り消すときに一緒に消す、その手術から登録した植込みの DELETE エントリ(Procedure と Device)。
 * 手術のハブを指しているので、ハブより先に消す。
 */
export function implantDeleteEntriesForSource(records: ImplantRecord[], hubIds: string[]): fhir4.BundleEntry[] {
  const hubs = new Set(hubIds);
  return records
    .filter((record) => record.sourceProcedureId && hubs.has(record.sourceProcedureId))
    .flatMap((record) =>
      [`Procedure/${record.id}`, ...(record.deviceId ? [`Device/${record.deviceId}`] : [])].map((url) => ({
        request: { method: "DELETE" as const, url },
      })),
    );
}

export function parseImplantBundle(resources: fhir4.Resource[]): ImplantRecord[] {
  const devices = resources.filter((r): r is fhir4.Device => r.resourceType === "Device");
  return resources
    .filter((r): r is fhir4.Procedure => r.resourceType === "Procedure")
    .map((p) => parseImplant(p, devices))
    .filter((r): r is ImplantRecord => r !== null);
}

// ---- MRI の注意・初期値の変数 %implants ----

/** 体内にある機器の「種別 製品 MRI 対応」の 1 行。 */
export function implantSummary(record: ImplantRecord): string {
  return [record.typeName, record.deviceLabel, MRI_SAFETY_LABELS[record.mriSafety]].filter(Boolean).join(" ");
}

export interface ImplantPopulateValue {
  code: string;
  name: string;
  kind: ImplantKind;
  product: string;
  mriSafety: MriSafety;
  implantedAt: string;
}

/** 体内にある機器を %implants の各要素にする。 */
export function implantPopulateValues(records: ImplantRecord[]): ImplantPopulateValue[] {
  return records
    .filter((r) => r.status === "in-progress")
    .map((r) => ({
      code: r.typeCode,
      name: r.typeName,
      kind: r.kind,
      product: r.deviceLabel,
      mriSafety: r.mriSafety,
      implantedAt: r.implantedAt,
    }));
}

/** 変数 `%suspectDevice`(医療機器安全性情報報告書の被疑機器)。 */
export interface SuspectDevicePopulateValue {
  type: string;
  /** 「製品名 型式」。 */
  product: string;
  manufacturer: string;
  model: string;
  gtin: string;
  lot: string;
  serial: string;
  bodySite: string;
  implantedOn: string;
  /** 植込みの時刻(HH:mm)。日付だけの記録は空。 */
  implantedTime: string;
  removedOn: string;
  removalReason: ImplantRemovalReason | "";
  removalNote: string;
}

/** 記入の対象の植込み(回答の partOf)を %suspectDevice にする。対象が植込みでなければ undefined。 */
export function suspectDevicePopulateValue(record: ImplantRecord | undefined): SuspectDevicePopulateValue | undefined {
  if (!record) return undefined;
  return {
    type: record.typeName,
    product: record.deviceLabel,
    manufacturer: record.manufacturer,
    model: record.modelNumber,
    gtin: record.gtin,
    lot: record.lotNumber,
    serial: record.serialNumber,
    bodySite: record.bodySite,
    implantedOn: localDay(record.implantedAt),
    implantedTime: clockTime(record.implantedAt),
    removedOn: localDay(record.removedAt),
    removalReason: record.removalReason,
    removalNote: record.removalNote,
  };
}

// ---- 回収時の逆引き(ロット管理の「植込み機器」タブ) ----

export interface ImplantRecallRow {
  key: string;
  patientId: string;
  patientNumber: string;
  patientName: string;
  record: ImplantRecord;
}

/**
 * Device の検索に `_revinclude=Procedure:focal-device` と `_include=Device:patient` を添えた応答を行にする。
 * 植込みの記録を持たない機器(留置物の管など)と誤登録は外す。新しい植込みから並べる。
 */
export function implantRecallRows(resources: fhir4.Resource[]): ImplantRecallRow[] {
  const patients = new Map(
    resources.filter((r): r is fhir4.Patient => r.resourceType === "Patient" && Boolean(r.id)).map((p) => [p.id, p]),
  );
  return parseImplantBundle(resources)
    .filter((record) => record.status !== "entered-in-error" && record.device)
    .map((record) => {
      const patientId = record.procedure.subject.reference?.split("/").pop() ?? "";
      const patient = patients.get(patientId);
      return {
        key: record.id,
        patientId,
        patientNumber: patient ? (patientNumberOf(patient) ?? "") : "",
        patientName: patient ? displayName(patient) : "",
        record,
      };
    })
    .sort((a, b) => (a.record.implantedAt < b.record.implantedAt ? 1 : -1));
}

export function implantRecallCsv(rows: ImplantRecallRow[]): Blob {
  const header = [
    "植込み日",
    "患者番号",
    "氏名",
    "状態",
    "実施",
    "種別",
    "製品名",
    "製造販売業者",
    "型式",
    "GTIN",
    "ロット",
    "シリアル",
    "取り出し日",
  ];
  return csvBlob(
    header,
    rows.map(({ record, patientNumber, patientName }) => [
      localDay(record.implantedAt),
      patientNumber,
      patientName,
      record.status === "in-progress" ? "体内" : "取り出し済",
      record.reported ? "他院" : "自院",
      record.typeName,
      record.productName,
      record.manufacturer,
      record.modelNumber,
      record.gtin,
      record.lotNumber,
      record.serialNumber,
      record.removedAt ? localDay(record.removedAt) : "",
    ]),
  );
}
