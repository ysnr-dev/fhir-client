import type { VaccineProduct, VaccineProgram, VaccineType } from "../api/masterClient/vaccine";
import { csvBlob } from "../lib/csv";
import { addDays, dateTimeLabel, diffDays, isDateOnly, localDay, toFhirDateTime } from "../lib/dates";
import { advisoryKey, severityOf, type Advisory } from "./advisoryHelpers";
import { ROUTE_SYSTEM, SITE_OPTIONS } from "./injectionHelpers";
import { departmentExtension, type DepartmentRef } from "./orderHeader";
import { displayName, patientNumberOf } from "./patientHelpers";
import {
  displayOf,
  referenceIdOfType,
  resourcesOfType,
  transactionBundle,
  withVersionLock,
  type CodeOption,
} from "./shared";

// 予防接種の記録(docs/immunization-design.md)。
//
// 接種 1 件 = Immunization 1 件。同時接種はワクチンごとに分け、1 つの transaction で書く。
//   - vaccineCode.coding[0] = ワクチン種類(施設マスタ)。定期検査の規則は種類で最終接種日を引く
//   - vaccineCode.coding[1] = 製品(HOT9。採用製品を選んだときだけ)
//   - primarySource = false は母子健康手帳・他院の記録などからの転記。接種者を持たない
//   - status = not-done は見合わせ(statusReason.text に理由)。接種歴の回数に数えない

export const VACCINE_TYPE_SYSTEM = "http://fhir-client.local/CodeSystem/vaccine-type";
/** HOT9(JP Core の JP_MedicationCodeHOT9_CS)。 */
export const HOT9_SYSTEM = "urn:oid:1.2.392.200119.4.403.1";
export const IMMUNIZATION_PROGRAM_SYSTEM = "http://fhir-client.local/CodeSystem/immunization-program";
export const IMMUNIZATION_ORIGIN_SYSTEM = "http://fhir-client.local/CodeSystem/immunization-origin";
const SITE_SYSTEM = "urn:oid:1.2.392.200250.2.2.20.32";
const PERFORMER_FUNCTION_SYSTEM = "http://terminology.hl7.org/CodeSystem/v2-0443";
const ADMINISTERING = { code: "AP", display: "Administering Provider" } as const;
const ORDERING = { code: "OP", display: "Ordering Provider" } as const;
const IMMUNIZATION_PROFILE = "http://jpfhir.jp/fhir/core/StructureDefinition/JP_Immunization";
const NEXT_DOSE_EXT_URL = "http://jpfhir.jp/fhir/core/Extension/StructureDefinition/JP_Immunization_DueDateOfNextDose";

export const VACCINE_PROGRAM_OPTIONS: { code: VaccineProgram; display: string }[] = [
  { code: "routine-a", display: "定期 A 類" },
  { code: "routine-b", display: "定期 B 類" },
  { code: "temporary", display: "臨時" },
  { code: "voluntary", display: "任意" },
];

/** 接種の経路。JP Core route-codes のうちワクチンで使うもの。 */
export const VACCINE_ROUTE_OPTIONS: CodeOption[] = [
  { code: "SC", display: "皮下" },
  { code: "IM", display: "筋肉内" },
  { code: "ID", display: "皮内" },
  { code: "TD", display: "経皮" },
  { code: "PO", display: "経口" },
  { code: "NS", display: "経鼻" },
];

export const VACCINE_SITE_OPTIONS = SITE_OPTIONS;

export type ImmunizationOrigin = "record" | "provider" | "recall";

export const IMMUNIZATION_ORIGIN_OPTIONS: { code: ImmunizationOrigin; display: string }[] = [
  { code: "record", display: "母子健康手帳・接種済証" },
  { code: "provider", display: "他院の情報" },
  { code: "recall", display: "本人・家族の申告" },
];

export interface ImmunizationRecord {
  id: string;
  immunization: fhir4.Immunization;
  status: "completed" | "not-done";
  typeCode: string;
  typeName: string;
  productCode: string;
  productName: string;
  /** 接種日時(FHIR の値。転記は日付だけのことがある)。 */
  occurredAt: string;
  manufacturer: string;
  lotNumber: string;
  expirationDate: string;
  siteCode: string;
  siteName: string;
  routeCode: string;
  routeName: string;
  doseMl: string;
  doseNumber: number | null;
  program: string;
  performer?: fhir4.Reference;
  screener?: fhir4.Reference;
  transcribed: boolean;
  origin: string;
  /** 未接種の理由。 */
  reason: string;
  note: string;
  nextDue: string;
}

/** 入力 1 行(ワクチン 1 つ)。 */
export interface ImmunizationRowValues {
  key: string;
  typeCode: string;
  /** 採用製品の id(文字列)。製品を選ばないときは空。 */
  productId: string;
  productCode: string;
  productName: string;
  manufacturer: string;
  lotNumber: string;
  expirationDate: string;
  siteCode: string;
  routeCode: string;
  doseMl: string;
  doseNumber: string;
  program: string;
  nextDue: string;
  note: string;
  notDone: boolean;
  reason: string;
}

export interface ImmunizationFormValues {
  /** 接種日時(datetime-local)。転記は日付(date)。 */
  occurredAt: string;
  performerId: string;
  performerName: string;
  screenerId: string;
  screenerName: string;
  transcribed: boolean;
  origin: ImmunizationOrigin;
  rows: ImmunizationRowValues[];
}

export function emptyImmunizationRow(): ImmunizationRowValues {
  return {
    key: crypto.randomUUID(),
    typeCode: "",
    productId: "",
    productCode: "",
    productName: "",
    manufacturer: "",
    lotNumber: "",
    expirationDate: "",
    siteCode: "",
    routeCode: "",
    doseMl: "",
    doseNumber: "",
    program: "",
    nextDue: "",
    note: "",
    notDone: false,
    reason: "",
  };
}

export function emptyImmunizationForm(now: string): ImmunizationFormValues {
  return {
    occurredAt: now,
    performerId: "",
    performerName: "",
    screenerId: "",
    screenerName: "",
    transcribed: false,
    origin: "record",
    rows: [emptyImmunizationRow()],
  };
}

function codingOf(concept: fhir4.CodeableConcept | undefined, system: string): fhir4.Coding | undefined {
  return concept?.coding?.find((c) => c.system === system);
}

function performerOf(immunization: fhir4.Immunization, code: string): fhir4.Reference | undefined {
  return immunization.performer?.find((p) => codingOf(p.function, PERFORMER_FUNCTION_SYSTEM)?.code === code)?.actor;
}

export function parseImmunization(immunization: fhir4.Immunization): ImmunizationRecord | null {
  if (!immunization.id || !immunization.occurrenceDateTime) return null;
  if (immunization.status !== "completed" && immunization.status !== "not-done") return null;
  const type = codingOf(immunization.vaccineCode, VACCINE_TYPE_SYSTEM);
  const product = codingOf(immunization.vaccineCode, HOT9_SYSTEM);
  const site = codingOf(immunization.site, SITE_SYSTEM);
  const route = codingOf(immunization.route, ROUTE_SYSTEM);
  return {
    id: immunization.id,
    immunization,
    status: immunization.status,
    typeCode: type?.code ?? "",
    typeName: type?.display ?? immunization.vaccineCode?.text ?? "",
    productCode: product?.code ?? "",
    productName: product?.display ?? "",
    occurredAt: immunization.occurrenceDateTime,
    manufacturer: immunization.manufacturer?.display ?? "",
    lotNumber: immunization.lotNumber ?? "",
    expirationDate: immunization.expirationDate ?? "",
    siteCode: site?.code ?? "",
    siteName: site?.display ?? immunization.site?.text ?? "",
    routeCode: route?.code ?? "",
    routeName: route?.display ?? immunization.route?.text ?? "",
    doseMl: immunization.doseQuantity?.value !== undefined ? String(immunization.doseQuantity.value) : "",
    doseNumber: immunization.protocolApplied?.[0]?.doseNumberPositiveInt ?? null,
    program: codingOf(immunization.programEligibility?.[0], IMMUNIZATION_PROGRAM_SYSTEM)?.code ?? "",
    performer: performerOf(immunization, ADMINISTERING.code),
    screener: performerOf(immunization, ORDERING.code),
    transcribed: immunization.primarySource === false,
    origin: codingOf(immunization.reportOrigin, IMMUNIZATION_ORIGIN_SYSTEM)?.code ?? "",
    reason: immunization.statusReason?.text ?? "",
    note: immunization.note?.[0]?.text ?? "",
    nextDue: immunization.extension?.find((e) => e.url === NEXT_DOSE_EXT_URL)?.valueDate ?? "",
  };
}

/** 接種日。年・年月だけの転記は月初・年初に寄せる(並べ替えとカルテの日付に使う)。 */
export function immunizationDay(record: Pick<ImmunizationRecord, "occurredAt">): string {
  const value = record.occurredAt;
  if (/^\d{4}$/.test(value)) return `${value}-01-01`;
  if (/^\d{4}-\d{2}$/.test(value)) return `${value}-01`;
  return isDateOnly(value) ? value : localDay(value);
}

/** カードの見出し(「インフルエンザ」「麻しん風しん混合 2 回目」)。 */
export function immunizationLabel(record: Pick<ImmunizationRecord, "typeName" | "doseNumber" | "status">): string {
  if (record.status === "not-done") return `${record.typeName} 未接種`;
  return record.doseNumber ? `${record.typeName} ${record.doseNumber} 回目` : record.typeName;
}

export function programLabel(code: string): string {
  return VACCINE_PROGRAM_OPTIONS.find((o) => o.code === code)?.display ?? "";
}

export function originLabel(code: string): string {
  return IMMUNIZATION_ORIGIN_OPTIONS.find((o) => o.code === code)?.display ?? "";
}

/** 同じ種類の接種済みの件数 + 1。年ごとに打つ種類は通し番号にしない(空)。 */
export function nextDoseNumber(records: ImmunizationRecord[], type: VaccineType): string {
  if (type.seasonal) return "";
  return String(records.filter((r) => r.status === "completed" && r.typeCode === type.code).length + 1);
}

/** 種類を選んだ行。マスタの既定(接種区分・経路・接種量)と回数、製品が 1 つならその製品を入れる。 */
export function rowWithType(
  row: ImmunizationRowValues,
  type: VaccineType | undefined,
  records: ImmunizationRecord[],
  /** 接種日。次回接種予定日の初期値に使う(転記では渡さない)。 */
  day?: string,
): ImmunizationRowValues {
  const cleared = { ...row, typeCode: type?.code ?? "", productId: "", productCode: "", productName: "", manufacturer: "" };
  if (!type) return cleared;
  const products = type.products.filter((p) => p.enabled);
  const doseNumber = nextDoseNumber(records, type);
  // 標準の回数を打ち終える回には次回を入れない。年ごとの種類・回数を決めていない種類は毎回入れる。
  const hasNext = type.seasonal || type.doses === null || Number(doseNumber) < type.doses;
  const withDefaults = {
    ...cleared,
    program: type.program ?? "",
    routeCode: type.route ?? "",
    doseMl: type.dose_ml !== null ? String(type.dose_ml) : "",
    doseNumber,
    nextDue: day && type.interval_days && hasNext ? addDays(day, type.interval_days) : "",
  };
  return products.length === 1 ? rowWithProduct(withDefaults, products[0]) : withDefaults;
}

export function rowWithProduct(row: ImmunizationRowValues, product: VaccineProduct | undefined): ImmunizationRowValues {
  return {
    ...row,
    productId: product ? String(product.id) : "",
    productCode: product?.hot_code ?? "",
    productName: product?.name ?? "",
    manufacturer: product?.manufacturer ?? "",
  };
}

/** 注射の生ワクチン同士であける日数(接種した日の翌日から数えて 27 日以上 = 日付の差が 28 日以上)。 */
export const LIVE_VACCINE_MIN_GAP_DAYS = 28;

export interface LiveIntervalConflict {
  /** 入力中の行の種類。 */
  typeName: string;
  /** 近すぎる接種記録の種類と接種日。 */
  otherTypeName: string;
  otherDay: string;
  /** 接種できるようになる日(入力中の接種が後のとき)。前の日付への登録なら空。 */
  allowedFrom: string;
}

/**
 * 入力中の注射の生ワクチンと、患者の別の日の注射の生ワクチンの接種が近すぎる組。
 * 同じ日の同時接種は対象外。records は接種済みの記録(編集中の 1 件は除いて渡す)。
 */
export function liveIntervalConflicts(
  values: ImmunizationFormValues,
  types: VaccineType[],
  records: ImmunizationRecord[],
): LiveIntervalConflict[] {
  const day = values.occurredAt.slice(0, 10);
  if (!day) return [];
  const liveCodes = new Set(types.filter((t) => t.live).map((t) => t.code));
  const conflicts: LiveIntervalConflict[] = [];
  for (const row of values.rows) {
    if (row.notDone || !liveCodes.has(row.typeCode)) continue;
    const typeName = types.find((t) => t.code === row.typeCode)?.name ?? row.typeCode;
    for (const record of records) {
      if (record.status !== "completed" || !liveCodes.has(record.typeCode)) continue;
      // 年・年月だけの転記は日が分からないので比べない。
      if (record.occurredAt.length < 10) continue;
      const otherDay = immunizationDay(record);
      if (otherDay === day) continue;
      if (Math.abs(diffDays(otherDay, day)) >= LIVE_VACCINE_MIN_GAP_DAYS) continue;
      conflicts.push({
        typeName,
        otherTypeName: record.typeName,
        otherDay,
        allowedFrom: otherDay < day ? addDays(otherDay, LIVE_VACCINE_MIN_GAP_DAYS) : "",
      });
    }
  }
  return conflicts;
}

/** 生ワクチンの間隔の確認を警告の共通の器に載せる形(docs/advisory-design.md §2.1)。 */
export function liveIntervalAdvisories(conflicts: LiveIntervalConflict[]): Advisory[] {
  return conflicts.map((conflict) => ({
    key: advisoryKey("immunization-live-interval", conflict.typeName, conflict.otherTypeName, conflict.otherDay),
    kind: "immunization-live-interval",
    severity: severityOf("immunization-live-interval", true),
    message: `${conflict.typeName}: ${conflict.otherDay} の ${conflict.otherTypeName} から 27 日以上あいていません`,
    ...(conflict.allowedFrom ? { detail: `${conflict.allowedFrom} から接種できます` } : {}),
  }));
}

export function validateImmunization(values: ImmunizationFormValues): string | null {
  if (!values.occurredAt) return "接種日時を入力してください";
  const day = values.occurredAt.slice(0, 10);
  for (const row of values.rows) {
    if (!row.typeCode) return "種類を選んでください";
    if (row.notDone) continue;
    if (row.doseNumber && !/^[1-9]\d*$/.test(row.doseNumber.trim())) return "回数は 1 以上の整数で入力してください";
    if (row.doseMl && !(Number(row.doseMl) > 0)) return "接種量は 0 より大きい数で入力してください";
    if (row.expirationDate && row.expirationDate < day) return "有効期限が接種日より前です";
    if (row.nextDue && row.nextDue <= day) return "次回接種予定日は接種日より後にしてください";
  }
  return null;
}

export interface ImmunizationBuildContext {
  patientId: string;
  department: DepartmentRef;
  encounterId?: string;
  /** 記録した日時(FHIR の値)。 */
  recorded: string;
}

function practitionerRef(id: string, name: string): fhir4.Reference {
  return { reference: `Practitioner/${id}`, ...(name.trim() ? { display: name.trim() } : {}) };
}

function buildImmunization(
  values: ImmunizationFormValues,
  row: ImmunizationRowValues,
  type: VaccineType,
  context: ImmunizationBuildContext,
): fhir4.Immunization {
  const given = !row.notDone;
  const productCode = given ? row.productCode.trim() : "";
  const productName = given ? row.productName.trim() : "";
  const manufacturer = given ? row.manufacturer.trim() : "";
  const lot = given ? row.lotNumber.trim() : "";
  const note = row.note.trim();
  const reason = row.reason.trim();
  const dose = given && row.doseMl ? Number(row.doseMl) : null;
  const doseNumber = given && row.doseNumber.trim() ? Number(row.doseNumber.trim()) : null;
  const performers: fhir4.ImmunizationPerformer[] = values.transcribed
    ? []
    : [
        ...(given && values.performerId
          ? [
              {
                function: { coding: [{ system: PERFORMER_FUNCTION_SYSTEM, ...ADMINISTERING }] },
                actor: practitionerRef(values.performerId, values.performerName),
              },
            ]
          : []),
        ...(values.screenerId
          ? [
              {
                function: { coding: [{ system: PERFORMER_FUNCTION_SYSTEM, ...ORDERING }] },
                actor: practitionerRef(values.screenerId, values.screenerName),
              },
            ]
          : []),
      ];
  const extension: fhir4.Extension[] = [
    ...(given && row.nextDue ? [{ url: NEXT_DOSE_EXT_URL, valueDate: row.nextDue }] : []),
    ...(context.department.departmentId
      ? [departmentExtension(context.department.departmentId, context.department.departmentName)]
      : []),
  ];
  return {
    resourceType: "Immunization",
    meta: { profile: [IMMUNIZATION_PROFILE] },
    ...(extension.length ? { extension } : {}),
    status: given ? "completed" : "not-done",
    ...(!given && reason ? { statusReason: { text: reason } } : {}),
    vaccineCode: {
      coding: [
        { system: VACCINE_TYPE_SYSTEM, code: type.code, display: type.name },
        ...(productCode ? [{ system: HOT9_SYSTEM, code: productCode, display: productName }] : []),
      ],
      text: productName || type.name,
    },
    patient: { reference: `Patient/${context.patientId}` },
    ...(context.encounterId ? { encounter: { reference: `Encounter/${context.encounterId}` } } : {}),
    // 転記は日付だけ(時刻は分からない)。
    occurrenceDateTime: values.transcribed ? values.occurredAt.slice(0, 10) : toFhirDateTime(values.occurredAt),
    recorded: context.recorded,
    primarySource: !values.transcribed,
    ...(values.transcribed
      ? {
          reportOrigin: {
            coding: [
              {
                system: IMMUNIZATION_ORIGIN_SYSTEM,
                code: values.origin,
                display: originLabel(values.origin),
              },
            ],
          },
        }
      : {}),
    ...(manufacturer ? { manufacturer: { display: manufacturer } } : {}),
    ...(lot ? { lotNumber: lot } : {}),
    ...(given && row.expirationDate ? { expirationDate: row.expirationDate } : {}),
    ...(given && row.siteCode
      ? {
          site: {
            coding: [{ system: SITE_SYSTEM, code: row.siteCode, display: displayOf(VACCINE_SITE_OPTIONS, row.siteCode) }],
          },
        }
      : {}),
    ...(given && row.routeCode
      ? {
          route: {
            coding: [
              { system: ROUTE_SYSTEM, code: row.routeCode, display: displayOf(VACCINE_ROUTE_OPTIONS, row.routeCode) },
            ],
          },
        }
      : {}),
    ...(dose !== null
      ? { doseQuantity: { value: dose, unit: "mL", system: "http://unitsofmeasure.org", code: "mL" } }
      : {}),
    ...(performers.length ? { performer: performers } : {}),
    ...(note ? { note: [{ text: note }] } : {}),
    ...(row.program
      ? {
          programEligibility: [
            {
              coding: [
                { system: IMMUNIZATION_PROGRAM_SYSTEM, code: row.program, display: programLabel(row.program) },
              ],
            },
          ],
        }
      : {}),
    ...(doseNumber !== null ? { protocolApplied: [{ doseNumberPositiveInt: doseNumber }] } : {}),
  };
}

/** 新規登録の transaction。同時接種はワクチンごとに 1 件。types は行と同じ順。 */
export function buildImmunizationCreateBundle(
  values: ImmunizationFormValues,
  types: VaccineType[],
  context: ImmunizationBuildContext,
): fhir4.Bundle {
  return transactionBundle(
    values.rows.map((row, index) => ({
      fullUrl: `urn:uuid:${crypto.randomUUID()}`,
      resource: buildImmunization(values, row, types[index], context),
      request: { method: "POST" as const, url: "Immunization" },
    })),
  );
}

/**
 * 編集の transaction。フォームから組み直すので、読んだ時点の版を ifMatch に添える。
 * 入院・診療科・記録日時は元のまま引き継ぐ。
 */
export function buildImmunizationUpdateBundle(
  values: ImmunizationFormValues,
  type: VaccineType,
  record: ImmunizationRecord,
): fhir4.Bundle {
  const original = record.immunization;
  const built = buildImmunization(values, values.rows[0], type, {
    patientId: original.patient.reference?.split("/").pop() ?? "",
    department: { departmentId: "", departmentName: "" },
    recorded: original.recorded ?? "",
  });
  const nextDue = built.extension ?? [];
  const kept = (original.extension ?? []).filter((e) => e.url !== NEXT_DOSE_EXT_URL);
  const extension = [...nextDue, ...kept];
  const { recorded: _recorded, extension: _extension, ...rest } = built;
  const resource: fhir4.Immunization = {
    ...rest,
    id: record.id,
    patient: original.patient,
    ...(original.encounter ? { encounter: original.encounter } : {}),
    ...(original.recorded ? { recorded: original.recorded } : {}),
    ...(extension.length ? { extension } : {}),
  };
  return withVersionLock(
    transactionBundle([
      {
        fullUrl: `Immunization/${record.id}`,
        resource,
        request: { method: "PUT", url: `Immunization/${record.id}` },
      },
    ]),
    original,
  );
}

/** 編集フォームの初期値。製品は採用製品の中から HOT9 と販売名で探し、無ければ記録の写しをそのまま持つ。 */
export function formValuesOf(record: ImmunizationRecord, types: VaccineType[]): ImmunizationFormValues {
  const type = types.find((t) => t.code === record.typeCode);
  const product = type?.products.find((p) => p.hot_code === record.productCode && p.name === record.productName);
  const idOf = (reference: fhir4.Reference | undefined) => reference?.reference?.split("/").pop() ?? "";
  return {
    occurredAt: record.occurredAt,
    performerId: idOf(record.performer),
    performerName: record.performer?.display ?? "",
    screenerId: idOf(record.screener),
    screenerName: record.screener?.display ?? "",
    transcribed: record.transcribed,
    origin: IMMUNIZATION_ORIGIN_OPTIONS.find((o) => o.code === record.origin)?.code ?? "record",
    rows: [
      {
        key: record.id,
        typeCode: record.typeCode,
        productId: product ? String(product.id) : "",
        productCode: record.productCode,
        productName: record.productName,
        manufacturer: record.manufacturer,
        lotNumber: record.lotNumber,
        expirationDate: record.expirationDate,
        siteCode: record.siteCode,
        routeCode: record.routeCode,
        doseMl: record.doseMl,
        doseNumber: record.doseNumber !== null ? String(record.doseNumber) : "",
        program: record.program,
        nextDue: record.nextDue,
        note: record.note,
        notDone: record.status === "not-done",
        reason: record.reason,
      },
    ],
  };
}

export interface ImmunizationHistoryRow {
  typeCode: string;
  typeName: string;
  seasonal: boolean;
  /** 接種済み(古い順。年ごとの種類は新しい順)。 */
  doses: ImmunizationRecord[];
  /** 次回接種予定日(いちばん新しい接種の値)。 */
  nextDue: string;
}

/** 接種歴の表の行。種類マスタの並び順で、接種の無い種類は出さない。マスタに無い種類は末尾に足す。 */
export function immunizationHistoryRows(records: ImmunizationRecord[], types: VaccineType[]): ImmunizationHistoryRow[] {
  const completed = records.filter((r) => r.status === "completed");
  const byType = new Map<string, ImmunizationRecord[]>();
  for (const record of completed) {
    const key = record.typeCode || record.typeName;
    byType.set(key, [...(byType.get(key) ?? []), record]);
  }
  const order = [...types.map((t) => t.code), ...[...byType.keys()].filter((key) => !types.some((t) => t.code === key))];
  return order.flatMap((key) => {
    const list = byType.get(key);
    if (!list) return [];
    const type = types.find((t) => t.code === key);
    const seasonal = Boolean(type?.seasonal);
    const asc = [...list].sort((a, b) => immunizationDay(a).localeCompare(immunizationDay(b)));
    const latest = asc[asc.length - 1];
    return [
      {
        typeCode: key,
        typeName: type?.name ?? list[0].typeName,
        seasonal,
        doses: seasonal ? asc.reverse() : asc,
        nextDue: latest.nextDue,
      },
    ];
  });
}

// ---- 接種者一覧(期間の接種を患者をまたいで並べる。docs/immunization-design.md §5.4) ----

export interface ImmunizationListRow {
  record: ImmunizationRecord;
  patientId: string;
  patientNumber: string;
  patientName: string;
}

/** 検索の応答(接種記録と _include の患者)から一覧の行を作る。接種日時の古い順。 */
export function immunizationListRows(immunizations: fhir4.Immunization[], bundles: fhir4.Bundle[]): ImmunizationListRow[] {
  const patients = new Map(
    bundles.flatMap((b) => resourcesOfType<fhir4.Patient>(b, "Patient")).map((p) => [p.id ?? "", p]),
  );
  return immunizations
    .flatMap((immunization) => {
      const record = parseImmunization(immunization);
      if (!record) return [];
      const patientId = referenceIdOfType(immunization.patient?.reference, "Patient");
      const patient = patients.get(patientId);
      return [
        {
          record,
          patientId,
          patientNumber: (patient && patientNumberOf(patient)) ?? "",
          patientName: patient ? displayName(patient) : "",
        },
      ];
    })
    .sort((a, b) => a.record.occurredAt.localeCompare(b.record.occurredAt));
}

/** ワクチン(種類・製品・ロット)ごとの本数。 */
export interface ImmunizationLotTotal {
  key: string;
  typeName: string;
  productName: string;
  lotNumber: string;
  count: number;
}

/** 接種済みの行を種類・製品・ロットで数える。並びは種類マスタの順、その中は製品・ロットの順。 */
export function immunizationLotTotals(rows: ImmunizationListRow[], types: VaccineType[]): ImmunizationLotTotal[] {
  const order = new Map(types.map((t, index) => [t.code, index]));
  const totals = new Map<string, ImmunizationLotTotal & { typeOrder: number }>();
  for (const { record } of rows) {
    if (record.status !== "completed") continue;
    const key = [record.typeCode, record.productCode, record.productName, record.lotNumber].join("|");
    const current = totals.get(key);
    if (current) current.count += 1;
    else {
      totals.set(key, {
        key,
        typeName: record.typeName,
        productName: record.productName,
        lotNumber: record.lotNumber,
        count: 1,
        typeOrder: order.get(record.typeCode) ?? Number.MAX_SAFE_INTEGER,
      });
    }
  }
  return [...totals.values()].sort(
    (a, b) =>
      a.typeOrder - b.typeOrder ||
      a.typeName.localeCompare(b.typeName, "ja") ||
      a.productName.localeCompare(b.productName, "ja") ||
      a.lotNumber.localeCompare(b.lotNumber),
  );
}

/** 接種日時の表示(転記は日付だけ)。 */
export function immunizationOccurredLabel(record: Pick<ImmunizationRecord, "occurredAt">): string {
  return record.occurredAt.length > 10 ? dateTimeLabel(record.occurredAt) : record.occurredAt;
}

/** 一覧の CSV(BOM 付き UTF-8)。 */
export function immunizationListCsv(rows: ImmunizationListRow[]): Blob {
  const header = ["接種日時", "患者番号", "氏名", "種類", "回数", "製品", "製造販売業者", "ロット番号", "部位", "経路", "接種量(mL)", "接種者", "区分", "未接種の理由"];
  return csvBlob(
    header,
    rows.map(({ record, patientNumber, patientName }) => [
      immunizationOccurredLabel(record),
      patientNumber,
      patientName,
      record.typeName,
      record.doseNumber,
      record.productName,
      record.manufacturer,
      record.lotNumber,
      record.siteName,
      record.routeName,
      record.doseMl,
      record.performer?.display ?? "",
      record.status === "not-done" ? "未接種" : record.transcribed ? "転記" : "接種",
      record.reason,
    ]),
  );
}
