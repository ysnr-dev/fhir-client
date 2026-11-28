import {
  conceptLabel,
  materialLabel,
  MEDICAL_MATERIAL_SYSTEM,
  performedLabel,
  quantityLabel,
  referenceIdOfType,
} from "./shared";
import type { OrderContext } from "../orderContext";
import { toFhirDateTime } from "./clinicalNoteHelpers";
import { ROUTE_SYSTEM, type CodeOption } from "./injectionHelpers";
import { ORDER_TYPE_SYSTEM } from "./orderHeader";
import { MEDICINE_CODE_SYSTEM, YJ_CODE_SYSTEM } from "./prescriptionHelpers";
import {
  RAD_ORDER_TYPE,
  buildRadOrderSplitEntries,
  splitRadOrderValues,
  type RadOrderBooking,
  type RadOrderFormValues,
} from "./radOrderHelpers";
import { buildRadTaskUpdate } from "./radTaskHelpers";
import { lotNumberLabel, withLotNumber } from "./lotNumberHelpers";

// 放射線検査の実施記録。設計は docs/rad-result-design.md を参照。
//
//   ServiceRequest(オーダー)
//    └ basedOn ← Procedure (実施記録。オーダー単位で1件)
//         │  code     = 主たる手技(レセ電算 診療行為コード)
//         │  usedCode = 使用した器材
//         │  note     = 実施コメント
//         ├ partOf ← Procedure               (2件目以降の手技)
//         ├ partOf ← MedicationAdministration (造影剤)
//         └ partOf ← Observation              (被曝線量)
//
// 造影剤を usedCode に混ぜないのは、usedCode(CodeableConcept)が数量を持てないため。
// 造影剤は使用量(製剤単位)が薬剤料の算定根拠になるので MedicationAdministration にする。

/** JP Core の Procedure プロファイル。上流の登録先。 */
const PROCEDURE_PROFILE = "http://jpfhir.jp/fhir/core/StructureDefinition/JP_Procedure";

/** Procedure.code。撮影項目マスタの receipt_code と同じレセ電算の診療行為コード。 */
const RAD_PROCEDURE_CODE_SYSTEM = "http://fhir-client.local/CodeSystem/rad-procedure-code";
/** usedCode。施設内の器材コード(放射線器材マスタ)。 */
const RAD_MATERIAL_SYSTEM = "http://fhir-client.local/CodeSystem/rad-material";
/** 被曝線量の測定項目。DICOM RDSR を取り込む段階で標準コードを追加する。 */
export const RAD_DOSE_SYSTEM = "http://fhir-client.local/CodeSystem/rad-dose";

// 再撮影。撮り直した事実と理由を実施記録(ハブ)に残す。理由はコードで持ち、
// 線量集計で再撮影の割合と内訳を出せるようにする。
const RETAKE_EXT_URL = "http://fhir-client.local/StructureDefinition/rad-retake";
const RETAKE_REASON_SYSTEM = "http://fhir-client.local/CodeSystem/rad-retake-reason";

export const RAD_RETAKE_REASONS: CodeOption[] = [
  { code: "motion", display: "体動" },
  { code: "positioning", display: "ポジショニング不良" },
  { code: "exposure", display: "撮影条件不良" },
  { code: "artifact", display: "アーチファクト" },
  { code: "equipment", display: "装置不良" },
  { code: "other", display: "その他" },
];

function retakeReasonDisplay(code: string): string {
  return RAD_RETAKE_REASONS.find((o) => o.code === code)?.display ?? code;
}

// usedCode は CodeableConcept なので数量を持てない。器材は「造影剤注入用チューブ 2本」の
// ように数量で算定するため、拡張で数量を添える(行を数量ぶん繰り返す形にはしない)。
const MATERIAL_QUANTITY_EXT_URL =
  "http://fhir-client.local/StructureDefinition/rad-material-quantity";

const UCUM_SYSTEM = "http://unitsofmeasure.org";

/**
 * 造影剤の投与経路。注射の ROUTE_OPTIONS(静注・動注)に、放射線検査で使う
 * 経口(バリウム等)・注腸・膀胱内を足したもの。コード表は注射と同じ JP Core route-codes。
 */
export const RAD_ROUTE_OPTIONS: CodeOption[] = [
  { code: "IV", display: "静脈内" },
  { code: "IA", display: "動脈内" },
  { code: "PO", display: "経口" },
  { code: "PR", display: "直腸内(注腸)" },
  { code: "IB", display: "膀胱内" },
  { code: "IT", display: "髄腔内" },
  { code: "IJ", display: "関節腔内" },
];

export function radRouteDisplay(code: string): string {
  return RAD_ROUTE_OPTIONS.find((o) => o.code === code)?.display ?? code;
}

/** 被曝線量の測定項目。モダリティごとに出す欄が変わる。 */
export type DoseKey = "ctdivol" | "dlp" | "dap" | "fluoroscopy-time" | "activity";

export interface DoseField {
  key: DoseKey;
  display: string;
  /** 入力欄に出す単位表記。 */
  unit: string;
  /** UCUM コード。valueQuantity に載せる。 */
  ucum: string;
}

const DOSE_FIELDS: Record<DoseKey, DoseField> = {
  ctdivol: { key: "ctdivol", display: "CTDIvol", unit: "mGy", ucum: "mGy" },
  dlp: { key: "dlp", display: "DLP", unit: "mGy·cm", ucum: "mGy.cm" },
  dap: { key: "dap", display: "DAP(面積線量)", unit: "Gy·cm²", ucum: "Gy.cm2" },
  "fluoroscopy-time": { key: "fluoroscopy-time", display: "透視時間", unit: "秒", ucum: "s" },
  activity: { key: "activity", display: "実投与量", unit: "MBq", ucum: "MBq" },
};

/** 線量項目の一覧(定義順)。線量履歴・集計の列に使う。 */
export const DOSE_FIELD_LIST: DoseField[] = Object.values(DOSE_FIELDS);

// JJ1017 の種別(モダリティ)コード → 実測が出る線量項目。
// 6=Ｘ線CT検査 / 3=Ｘ線血管撮影 / 2=Ｘ線透視・造影 / 8=核医学検査(放射性医薬品の実投与量)。
// 単純撮影(1・G など)は装置から実測値が出ないため線量欄を出さない。空欄を毎回
// 飛ばすことになると入力自体が形骸化する。
const DOSE_KEYS_BY_MODALITY: Record<string, DoseKey[]> = {
  "6": ["ctdivol", "dlp"],
  "3": ["dap", "fluoroscopy-time"],
  "2": ["dap", "fluoroscopy-time"],
  "8": ["activity"],
};

/**
 * オーダーに載っているモダリティで出す線量欄。複数モダリティが同居する場合は和集合。
 * 該当が無ければ空(線量セクションごと出さない)。
 */
export function doseFieldsForModalities(modalityCodes: string[]): DoseField[] {
  const keys = new Set<DoseKey>();
  for (const code of modalityCodes) {
    for (const key of DOSE_KEYS_BY_MODALITY[code] ?? []) keys.add(key);
  }
  // 表示順は DOSE_FIELDS の定義順に揃える(モダリティの並びで前後させない)。
  return (Object.keys(DOSE_FIELDS) as DoseKey[]).filter((k) => keys.has(k)).map((k) => DOSE_FIELDS[k]);
}

// ---- 実施入力フォームの値 ----

/** 手技料の行。オーダー時点で確定していない追加の手技を入れる。 */
export interface RadProcedureLine {
  code: string;
  name: string;
}

/** 造影剤の行。使用量が薬剤料の算定根拠になる。 */
export interface RadContrastLine {
  medicineCode: string;
  name: string;
  /** YJ コード。処方・注射と同じ coding を載せるために持つ(無ければ空)。 */
  yjCode: string;
  /** 使用量。単位は製剤単位(unitName)で、処方・注射と同じ数え方。 */
  dose: string;
  /** 医薬品マスタの単位名(本・筒・g など)。未取込の医薬品では空。 */
  unitName: string;
  routeCode: string;
  /** ロット番号(薬剤付加情報でロット管理の薬)。docs/lot-number-design.md */
  lotNumber?: string;
}

/** 器材の行。算定は receiptMaterialCode(特定器材コード)で行う。 */
export interface RadMaterialLine {
  /** 施設内の器材コード。 */
  code: string;
  name: string;
  receiptMaterialCode: string;
  quantity: string;
  unitName: string;
}

export interface RadPerformFormValues {
  /** 実施時刻。datetime-local の入力形式(YYYY-MM-DDTHH:mm)。 */
  performedAt: string;
  performerId: string;
  performerName: string;
  /** 撮影室(Location)。撮影した装置のある部屋で、照射録と線量集計の軸になる。未選択は空。 */
  locationId: string;
  locationName: string;
  /** 再撮影の理由(RAD_RETAKE_REASONS のコード)。再撮影が無ければ空。 */
  retakeReasonCode: string;
  procedures: RadProcedureLine[];
  contrasts: RadContrastLine[];
  materials: RadMaterialLine[];
  /** 被曝線量。入力された項目だけ Observation にする。 */
  doses: Partial<Record<DoseKey, string>>;
  comment: string;
}

function usedCodeOf(line: RadMaterialLine): fhir4.CodeableConcept {
  const coding: fhir4.Coding[] = [
    { system: RAD_MATERIAL_SYSTEM, code: line.code, display: line.name },
  ];
  // 算定用のコード。施設マスタで未紐付けの器材(算定対象外)では載らない。
  if (line.receiptMaterialCode) {
    coding.push({ system: MEDICAL_MATERIAL_SYSTEM, code: line.receiptMaterialCode });
  }

  const quantity = Number(line.quantity);
  return {
    coding,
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

function baseProcedure(
  values: RadPerformFormValues,
  subject: fhir4.Reference,
  // オーダー(ヘッダ)を指す参照。即実施では同じ Bundle 内の fullUrl(urn:uuid)。
  orderReference: string,
  performedDateTime: string,
): fhir4.Procedure {
  const procedure: fhir4.Procedure = {
    resourceType: "Procedure",
    meta: { profile: [PROCEDURE_PROFILE] },
    status: "completed",
    // 処方・検体検査の Procedure と振り分けるための区分。
    category: { coding: [{ system: ORDER_TYPE_SYSTEM, ...RAD_ORDER_TYPE }] },
    subject,
    basedOn: [{ reference: orderReference }],
    performedDateTime,
  };

  if (values.performerId) {
    procedure.performer = [
      {
        actor: {
          reference: `Practitioner/${values.performerId}`,
          display: values.performerName || undefined,
        },
      },
    ];
  }
  return procedure;
}

function procedureCode(line: RadProcedureLine): fhir4.CodeableConcept {
  return {
    coding: [{ system: RAD_PROCEDURE_CODE_SYSTEM, code: line.code, display: line.name }],
    text: line.name,
  };
}

function buildContrast(
  line: RadContrastLine,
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
    // 単位は医薬品マスタの製剤単位(本・筒・g など)。処方・注射の doseQuantity と
    // 同じ数え方にして、薬剤料の算定根拠を揃える。UCUM には無い単位なので
    // system/code は載せず、表示名だけを持たせる。
    dosage.dose = { value: dose, ...(line.unitName ? { unit: line.unitName } : {}) };
  }
  if (line.routeCode) {
    dosage.route = {
      coding: [
        { system: ROUTE_SYSTEM, code: line.routeCode, display: radRouteDisplay(line.routeCode) },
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

function buildDoseObservation(
  field: DoseField,
  value: number,
  subject: fhir4.Reference,
  hubReference: string,
  effectiveDateTime: string,
): fhir4.Observation {
  return {
    resourceType: "Observation",
    status: "final",
    code: {
      coding: [{ system: RAD_DOSE_SYSTEM, code: field.key, display: field.display }],
      text: field.display,
    },
    subject,
    effectiveDateTime,
    valueQuantity: { value, unit: field.unit, system: UCUM_SYSTEM, code: field.ucum },
    partOf: [{ reference: hubReference }],
  };
}

/**
 * 実施記録一式(ハブの Procedure・2 件目以降の手技・造影剤・被曝線量)の POST エントリ。
 *
 * 手技が複数あるときは、1件目を Procedure.code に置き、2件目以降を partOf で
 * ぶら下げる。Procedure.code は 0..1 で複数手技を1リソースには載せられず、
 * 異なる手技を1つの CodeableConcept の複数 coding に混ぜるのは(coding は同一概念の
 * 別表現を並べるもの)意味が違うため。
 */
function performEntries(
  values: RadPerformFormValues,
  subject: fhir4.Reference,
  orderReference: string,
): fhir4.BundleEntry[] {
  const performedDateTime = toFhirDateTime(values.performedAt);
  const hubReference = `urn:uuid:${crypto.randomUUID()}`;

  const hub = baseProcedure(values, subject, orderReference, performedDateTime);
  if (values.procedures[0]) hub.code = procedureCode(values.procedures[0]);
  if (values.materials.length > 0) hub.usedCode = values.materials.map(usedCodeOf);
  if (values.locationId) {
    hub.location = {
      reference: `Location/${values.locationId}`,
      display: values.locationName || undefined,
    };
  }
  if (values.retakeReasonCode) {
    hub.extension = [
      {
        url: RETAKE_EXT_URL,
        valueCodeableConcept: {
          coding: [
            {
              system: RETAKE_REASON_SYSTEM,
              code: values.retakeReasonCode,
              display: retakeReasonDisplay(values.retakeReasonCode),
            },
          ],
        },
      },
    ];
  }
  if (values.comment.trim()) hub.note = [{ text: values.comment.trim() }];

  const entries: fhir4.BundleEntry[] = [
    { fullUrl: hubReference, resource: hub, request: { method: "POST", url: "Procedure" } },
  ];

  // 2件目以降の手技。オーダーからも引けるよう basedOn も張る。
  for (const line of values.procedures.slice(1)) {
    const child = baseProcedure(values, subject, orderReference, performedDateTime);
    child.code = procedureCode(line);
    child.partOf = [{ reference: hubReference }];
    entries.push({
      fullUrl: `urn:uuid:${crypto.randomUUID()}`,
      resource: child,
      request: { method: "POST", url: "Procedure" },
    });
  }

  for (const line of values.contrasts) {
    entries.push({
      fullUrl: `urn:uuid:${crypto.randomUUID()}`,
      resource: buildContrast(line, subject, hubReference, performedDateTime),
      request: { method: "POST", url: "MedicationAdministration" },
    });
  }

  for (const [key, raw] of Object.entries(values.doses)) {
    const value = Number(raw);
    if (!raw || !Number.isFinite(value)) continue;
    entries.push({
      fullUrl: `urn:uuid:${crypto.randomUUID()}`,
      resource: buildDoseObservation(
        DOSE_FIELDS[key as DoseKey],
        value,
        subject,
        hubReference,
        performedDateTime,
      ),
      request: { method: "POST", url: "Observation" },
    });
  }

  return entries;
}

/**
 * 実施登録の transaction Bundle。実施記録一式と Task の完了を 1 つにまとめ、
 * 実施情報だけ保存されて進捗が止まる状態を作らない。
 */
export function buildRadPerformBundle(
  values: RadPerformFormValues,
  order: fhir4.ServiceRequest,
  task: fhir4.Task | undefined,
): fhir4.Bundle {
  const entries = performEntries(values, order.subject ?? {}, `ServiceRequest/${order.id ?? ""}`);

  // 進捗の完了。Task はステータスを最初に変えたときに作られるので、まだ無ければ作る。
  entries.push({
    resource: buildRadTaskUpdate(task, order, "completed"),
    request: task?.id
      ? { method: "PUT", url: `Task/${task.id}` }
      : { method: "POST", url: "Task" },
  });

  return { resourceType: "Bundle", type: "transaction", entry: entries };
}

// ---- 即実施(オーダー登録と同時の実施) ----
//
// 診察室でその場で撮る運用のために、オーダー画面から実施まで一度に登録する。
// 作るリソースは放射線検査一覧の「実施」と同じ(実施記録一式 + 実施済の Task)で、
// 違うのは参照先のオーダーがまだ採番されていない点だけ。同じ Bundle 内の
// fullUrl(urn:uuid)を指しておけば、上流が transaction 内で実 id に解決する。

/**
 * 即実施の実施入力。キーは `splitRadOrderValues` のキー(どのオーダーぶんか)。
 * 値が null のオーダーは実施記録を作らず Task の完了だけにする(撮影項目マスタで
 * 実施入力をしないことにしてある項目。放射線検査一覧の「実施」と同じ扱い)。
 */
export type RadImmediatePerforms = Map<string, RadPerformFormValues | null>;

function immediatePerformEntries(
  values: RadPerformFormValues | null,
  header: fhir4.ServiceRequest,
  headerReference: string,
): fhir4.BundleEntry[] {
  const entries = values ? performEntries(values, header.subject ?? {}, headerReference) : [];
  entries.push({
    resource: buildRadTaskUpdate(undefined, header, "completed", headerReference),
    request: { method: "POST", url: "Task" },
  });
  return entries;
}

/**
 * 即実施でのオーダー登録。オーダー(ヘッダ + 明細)・実施記録・実施済の Task を
 * 1 つの transaction にまとめ、オーダーだけ登録されて実施が落ちる状態を作らない。
 *
 * 単独オーダーの項目を混ぜて選んだ場合はオーダーが分かれるので、実施記録も
 * オーダーごとに作る(造影剤・器材・手技料が複数のオーダーに二重に載らないように)。
 */
export function buildRadOrderWithPerformBundle(
  values: RadOrderFormValues,
  patientId: string,
  requester: OrderContext,
  performs: RadImmediatePerforms,
  booking: RadOrderBooking | undefined,
): fhir4.Bundle {
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: splitRadOrderValues(values).flatMap((split) => {
      const { header, headerReference, entries } = buildRadOrderSplitEntries(
        split,
        patientId,
        requester,
        booking,
      );
      // 即実施は登録するオーダーごとに選べる。選んでいないオーダーは通常の登録の
      // まま(実施記録も Task も作らない)。
      if (!performs.has(split.key)) return entries;

      return [
        ...entries,
        ...immediatePerformEntries(performs.get(split.key) ?? null, header, headerReference),
      ];
    }),
  };
}

/** 実施入力の要約。オーダー画面の「選択中」に、入れた内容の確認として出す。 */
export function radPerformSummary(values: RadPerformFormValues): string {
  const doses = Object.values(values.doses).filter(Boolean).length;
  return [
    values.performedAt.replace("T", " "),
    values.locationName,
    values.retakeReasonCode ? "再撮影あり" : "",
    values.procedures.length > 0 ? `手技 ${values.procedures.length}` : "",
    values.contrasts.length > 0 ? `造影剤 ${values.contrasts.length}` : "",
    values.materials.length > 0 ? `器材 ${values.materials.length}` : "",
    doses > 0 ? `線量 ${doses}` : "",
    values.comment.trim() ? "コメントあり" : "",
  ]
    .filter(Boolean)
    .join(" / ");
}

/**
 * 実施の取消で実施記録を片付ける DELETE エントリ。Task を受付済へ戻す更新と
 * 同じ transaction に積む。
 *
 * 消す(status = entered-in-error で残さない)のは、撮らなかったものに実施記録を
 * 残すと会計連携・線量集計の双方で除外条件が増えるため。中止で Procedure を作らない
 * 判断(docs/rad-result-design.md §2)と同じ理由で、生きている実施記録だけが
 * 残るようにする。取り消した内容は上流のバージョン履歴(_history)から追える。
 *
 * 子(造影剤・被曝線量・2 件目以降の手技)を先に消す。上流は 1 つの Bundle 内では
 * 配列順に処理するので、参照先が先に消えた状態を作らない。
 */
export function buildRadPerformDeleteEntries(
  procedures: fhir4.Procedure[],
  administrations: fhir4.MedicationAdministration[],
  observations: fhir4.Observation[],
): fhir4.BundleEntry[] {
  // 他部門の Procedure を巻き込まないよう、放射線検査の実施記録だけを対象にする。
  const radProcedures = procedures.filter(isRadProcedure);
  const children = radProcedures.filter((procedure) => procedure.partOf?.length);
  const hubs = radProcedures.filter((procedure) => !procedure.partOf?.length);

  const deleteEntry = (resourceType: string, id: string | undefined): fhir4.BundleEntry[] =>
    id ? [{ request: { method: "DELETE" as const, url: `${resourceType}/${id}` } }] : [];

  return [
    ...observations.flatMap((observation) => deleteEntry("Observation", observation.id)),
    ...administrations.flatMap((administration) =>
      deleteEntry("MedicationAdministration", administration.id),
    ),
    ...children.flatMap((procedure) => deleteEntry("Procedure", procedure.id)),
    ...hubs.flatMap((procedure) => deleteEntry("Procedure", procedure.id)),
  ];
}

// ---- 実施情報の表示 ----
//
// 登録の逆をたどって、Procedure(ハブ)+ 子の手技 + 造影剤 + 被曝線量を
// 1 回の実施として読み解く。カルテのオーダーカードが使う。

/** 実施記録 1 件(1 回の実施)ぶんの表示内容。 */
export interface RadPerformDisplay {
  /** ハブの Procedure id。表示のキー。 */
  id: string;
  /** 実施日時 "YYYY-MM-DD HH:mm"。持たない実施記録では空。 */
  performedAt: string;
  performerName: string;
  /** 撮影室。記録していない実施では空。 */
  locationName: string;
  /** 再撮影の理由の表示。再撮影が無ければ空。 */
  retakeReason: string;
  /** 実施した手技。ハブの code と、partOf でぶら下がる 2 件目以降。 */
  procedures: string[];
  /** 造影剤。「イオパミロン注300 100mL 静脈内」の形。 */
  contrasts: string[];
  /** 使用した器材。「造影剤注入用チューブ 2本」の形。 */
  materials: string[];
  /** 被曝線量。「CTDIvol 12.4mGy」の形。 */
  doses: string[];
  comment: string;
  /**
   * 撮影まで至らなかった実施の注記(status が completed 以外)。
   * 通常は空で、造影剤だけ入れて中止したときなどに入る。
   */
  statusNote: string;
}

// completed 以外の実施記録に添える注記。実施記録があるのに撮っていない、という
// 例外的な状態を黙って隠さないために出す。
const PROCEDURE_STATUS_NOTES: Record<string, string> = {
  "not-done": "実施せず",
  stopped: "途中で中止",
  "in-progress": "実施中",
  preparation: "準備中",
  "on-hold": "保留中",
  unknown: "状態不明",
};

/** 実施記録の検索(Procedure + 造影剤・被曝線量の _revinclude)の応答を種類ごとに分ける。 */
export function splitPerformBundle(bundle: fhir4.Bundle | undefined): {
  procedures: fhir4.Procedure[];
  administrations: fhir4.MedicationAdministration[];
  observations: fhir4.Observation[];
  /** 出庫記録のバッグ(輸血)。実施記録と同じ検索で届く。 */
  dispenses: fhir4.MedicationDispense[];
} {
  const procedures: fhir4.Procedure[] = [];
  const administrations: fhir4.MedicationAdministration[] = [];
  const observations: fhir4.Observation[] = [];
  const dispenses: fhir4.MedicationDispense[] = [];
  for (const entry of bundle?.entry ?? []) {
    const resource = entry.resource;
    if (resource?.resourceType === "Procedure") procedures.push(resource as fhir4.Procedure);
    else if (resource?.resourceType === "MedicationAdministration") {
      administrations.push(resource as fhir4.MedicationAdministration);
    } else if (resource?.resourceType === "Observation") {
      observations.push(resource as fhir4.Observation);
    } else if (resource?.resourceType === "MedicationDispense") {
      dispenses.push(resource as fhir4.MedicationDispense);
    }
  }
  return { procedures, administrations, observations, dispenses };
}

/** 放射線検査の実施記録か。処方・検体検査の Procedure と振り分ける。 */
export function isRadProcedure(procedure: fhir4.Procedure): boolean {
  return Boolean(
    procedure.category?.coding?.some(
      (c) => c.system === ORDER_TYPE_SYSTEM && c.code === RAD_ORDER_TYPE.code,
    ),
  );
}

function contrastLabel(administration: fhir4.MedicationAdministration): string {
  const dosage = administration.dosage;
  const route = dosage?.route?.coding?.find((c) => c.system === ROUTE_SYSTEM)?.code;
  return [
    conceptLabel(administration.medicationCodeableConcept),
    quantityLabel(dosage?.dose),
    route ? radRouteDisplay(route) : conceptLabel(dosage?.route),
    lotNumberLabel(administration),
  ]
    .filter(Boolean)
    .join(" ");
}

/** 実施記録(ハブ)の再撮影の理由コード。再撮影が無ければ空。 */
export function radRetakeReasonCode(procedure: fhir4.Procedure): string {
  return (
    procedure.extension
      ?.find((e) => e.url === RETAKE_EXT_URL)
      ?.valueCodeableConcept?.coding?.find((c) => c.system === RETAKE_REASON_SYSTEM)?.code ?? ""
  );
}

/** 被曝線量の Observation の線量項目。線量以外の Observation は undefined。 */
export function doseKeyOf(observation: fhir4.Observation): DoseKey | undefined {
  const code = observation.code?.coding?.find((c) => c.system === RAD_DOSE_SYSTEM)?.code;
  return code && code in DOSE_FIELDS ? (code as DoseKey) : undefined;
}

/** 実施で使った造影剤。副作用の記録からアレルギーに登録するときの材料。 */
export interface RadContrastAgent {
  key: string;
  name: string;
  /** YJ コード。持たない実施記録では空。 */
  yjCode: string;
  /** 「イオパミロン注300 100mL 静脈内」の形。 */
  label: string;
}

export function radContrastAgents(administrations: fhir4.MedicationAdministration[]): RadContrastAgent[] {
  return administrations
    .filter((administration) => administration.status !== "entered-in-error")
    .map((administration, index) => ({
      key: administration.id ?? String(index),
      name: conceptLabel(administration.medicationCodeableConcept),
      yjCode:
        administration.medicationCodeableConcept?.coding?.find((c) => c.system === YJ_CODE_SYSTEM)?.code ?? "",
      label: contrastLabel(administration),
    }));
}

function doseLabel(observation: fhir4.Observation): string {
  return [conceptLabel(observation.code), quantityLabel(observation.valueQuantity)]
    .filter(Boolean)
    .join(" ");
}

/**
 * 実施記録をオーダー id ごとの表示内容にまとめる。
 *
 * ハブ(partOf を持たない Procedure)1 件が 1 回の実施。取消 → 再実施でハブが複数
 * 残ることがある(docs/rad-result-design.md §7-6)ため、オーダー 1 件に対して
 * 配列を返し、古い実施も落とさずに実施時刻の順で並べる。
 */
export function radPerformsByOrderId(
  procedures: fhir4.Procedure[],
  administrations: fhir4.MedicationAdministration[],
  observations: fhir4.Observation[],
): Map<string, RadPerformDisplay[]> {
  // 誤登録として取り消されたものは実施していないのと同じなので出さない。
  const radProcedures = procedures.filter(
    (procedure) => isRadProcedure(procedure) && procedure.status !== "entered-in-error",
  );

  const childrenByHub = new Map<string, fhir4.Procedure[]>();
  const hubs: fhir4.Procedure[] = [];
  for (const procedure of radProcedures) {
    const hubId = referenceIdOfType(procedure.partOf?.[0]?.reference, "Procedure");
    if (!hubId) {
      hubs.push(procedure);
      continue;
    }
    const list = childrenByHub.get(hubId);
    if (list) list.push(procedure);
    else childrenByHub.set(hubId, [procedure]);
  }

  const byOrderId = new Map<string, RadPerformDisplay[]>();
  for (const hub of hubs) {
    const hubId = hub.id ?? "";
    const children = childrenByHub.get(hubId) ?? [];
    // 造影剤・線量はハブにぶら下げるが、子の手技に付いていても拾えるようにする。
    const partIds = new Set([hubId, ...children.map((child) => child.id ?? "")].filter(Boolean));
    const partOf = (resource: { partOf?: fhir4.Reference[] }) =>
      (resource.partOf ?? []).some((reference) =>
        partIds.has(referenceIdOfType(reference.reference, "Procedure")),
      );

    const display: RadPerformDisplay = {
      id: hubId,
      performedAt: performedLabel(hub),
      performerName: hub.performer?.[0]?.actor?.display ?? "",
      locationName: hub.location?.display ?? "",
      retakeReason: retakeReasonDisplay(radRetakeReasonCode(hub)),
      procedures: [hub, ...children].map((p) => conceptLabel(p.code)).filter(Boolean),
      contrasts: administrations.filter(partOf).map(contrastLabel).filter(Boolean),
      materials: (hub.usedCode ?? [])
        .map((usedCode) => materialLabel(usedCode, MATERIAL_QUANTITY_EXT_URL))
        .filter(Boolean),
      doses: observations.filter(partOf).map(doseLabel).filter(Boolean),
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
    list.sort((a, b) => a.performedAt.localeCompare(b.performedAt));
  }
  return byOrderId;
}
