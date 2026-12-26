// デモ用のサンプル患者を作る生成器の土台。アプリの画面が使う組み立て関数(fhir/*Helpers)で
// リソースを作り、画面と同じ経路(/fhir・/master)に書き込むので、画面で登録したものと同じ形になる。
//
// アプリからは import しない(本番ビルドに入らない)。開発環境ではブラウザの開発者ツールから
// `await import("/src/demo-seed/index.ts")`、本番は esbuild で 1 ファイルにまとめてログイン済みの
// タブで実行する(docs/demo-seed.md)。
//
// 日付はすべて実行日からの相対で決める(いつ流しても「直近 N 年の経過」になる)。

import { fetchAuthSession } from "../api/authClient";
import { emptyAdmissionRoute } from "../fhir/admissionRouteHelpers";
import { createResource, postBundle, searchResource, typeOperation } from "../api/fhirClient";
import {
  createChartDefinition,
  fetchChartDefinitions,
  fetchLabResultItem,
  fetchMedicinesByCodes,
  radiotherapyDeviceClient,
  radiotherapyModalityClient,
  radiotherapyProtocolClient,
  radiotherapyTechniqueClient,
  searchDiseases,
  searchMedicineUsages,
  type LabResultItem,
  type Medicine,
  type MedicineUsage,
} from "../api/masterClient";
import fhirpath from "fhirpath";
import fhirpathR4Model from "fhirpath/fhir-context/r4";
import { addDays, today } from "../lib/dates";
import type { OrderContext } from "../orderContext";
import { buildCondition, emptyConditionForm, type OutcomeCode, type ProblemRef } from "../fhir/conditionHelpers";
import { buildPatient, emptyPatientForm, DEFAULT_IDENTIFIER_SYSTEM, type PatientFormValues } from "../fhir/patientHelpers";
import {
  buildLabResultBundle,
  emptyLabResultForm,
  judgeInterpretation,
  labResultSubjectOf,
  matchReferenceRange,
  type LabResultLineValues,
} from "../fhir/labResultHelpers";
import { buildPrescriptionBundle, CATEGORY_OPTIONS, type PrescriptionSetting } from "../fhir/prescriptionHelpers";
import { buildInjectionSingleDayEntries, emptyInjectionForm, emptyInjectionRp } from "../fhir/injectionHelpers";
import { buildInjectionPerformBundle, emptyInjectionPerformForm } from "../fhir/injectionPerformHelpers";
import {
  ADMISSION_CLASS_CODE,
  ADMISSION_STATUS,
  buildAdmissionEncounter,
  buildDischargedEncounter,
} from "../fhir/encounterHelpers";
import {
  applyRadiotherapyProtocol,
  buildRadiotherapyOrderBundle,
  emptyRadiotherapyOrderForm,
  summarizeRadiotherapyOrder,
} from "../fhir/radiotherapyOrderHelpers";
import { buildRadiotherapyFractionBundle } from "../fhir/radiotherapyResultHelpers";
import { buildAdverseEvent } from "../fhir/adverseEventHelpers";
import { responseSaveBundle } from "../fhir/observationExtract";
import { buildQuestionnaireResponse, DEFAULT_INSTITUTION_NUMBER } from "../fhir/questionnaireResponseHelpers";
import { BED_PHYSICAL_TYPE } from "../fhir/wardHelpers";
import { DIALYSIS_LOCATION_TYPE, LOCATION_TYPE_SYSTEM } from "../fhir/dialysisUnitHelpers";
import type { Disease } from "../api/masterClient";
import {
  chartDrugOf,
  labChartItem,
  vitalChartItems,
  type ChartDefinitionBody,
  type ChartDrug,
  type ChartItem,
} from "../fhir/chartDefinitionHelpers";
import { buildVitalObservations, emptyVitalFormValues } from "../fhir/vitalHelpers";
import { buildWalkInAppointment } from "../fhir/appointmentHelpers";
import { departmentCode } from "../fhir/departmentHelpers";
import { buildFinishedOutpatientEncounter, buildOutpatientEncounter } from "../fhir/outpatientEncounterHelpers";
import { isDoctorRoleCode } from "../fhir/practitionerRoleHelpers";

const PHYSICAL_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/location-physical-type";

/** 操作マニュアルの撮影用の病棟(manualShots が作る)。 */
export const SHOOTING_WARD_NAME = "見本病棟";

// ---- 実行環境 ----

export interface Named {
  id: string;
  name: string;
}

export interface Department extends Named {
  /** SS-MIX2 統一診療科コード。院内独自の科は空。 */
  code: string;
}

export interface SeedEnv {
  practitioner: Named;
  /** 医師。先頭はログイン中の医療従事者で、ほかの医師は名前の順。 */
  doctors: Named[];
  departments: Department[];
  beds: Named[];
  locations: Named[];
  /** 名(given)の後ろに足す語。試しに流すときに本番の患者と名前がぶつからないようにする。 */
  nameSuffix: string;
  log: (message: string) => void;
}

function nameOf(resource: fhir4.Practitioner | fhir4.Organization | fhir4.Location): string {
  if (resource.resourceType === "Practitioner") {
    const name = resource.name?.[0];
    return name?.text || [name?.family, ...(name?.given ?? [])].filter(Boolean).join(" ");
  }
  return resource.name ?? "";
}

async function searchAll<T extends fhir4.Resource>(type: string, params: Record<string, string>): Promise<T[]> {
  const search = new URLSearchParams({ _count: "500", ...params });
  const { data } = await searchResource<T>(type, search);
  return (data.entry ?? []).map((entry) => entry.resource).filter((r): r is T => r?.resourceType === type);
}

/** ログイン中の医療従事者・診療科・ベッドなど、環境ごとに違うものを引いて揃える。 */
export async function loadEnv(log: (message: string) => void, nameSuffix = ""): Promise<SeedEnv> {
  const session = await fetchAuthSession();
  const practitionerId = session.user?.practitioner_id;
  if (!practitionerId) throw new Error("ログインユーザーに医療従事者が紐付いていません");
  const [practitioner] = await searchAll<fhir4.Practitioner>("Practitioner", { _id: practitionerId });
  const organizations = await searchAll<fhir4.Organization>("Organization", {});
  const roleBundle = await searchResource<fhir4.PractitionerRole | fhir4.Practitioner>(
    "PractitionerRole",
    new URLSearchParams({ role: "doctor,dentist", _include: "PractitionerRole:practitioner", _count: "500" }),
  );
  const resources = (roleBundle.data.entry ?? []).map((entry) => entry.resource);
  const roles = resources.filter((r): r is fhir4.PractitionerRole => r?.resourceType === "PractitionerRole");
  const people = new Map(
    resources
      .filter((r): r is fhir4.Practitioner => r?.resourceType === "Practitioner")
      .map((p) => [p.id ?? "", nameOf(p)]),
  );
  // 上流は未対応の検索条件を黙って無視することがあるので、医師の役割はここでも確かめる。
  const doctorIds = new Set(
    roles
      .filter((role) => role.code?.some((c) => c.coding?.some((coding) => isDoctorRoleCode(coding.code))))
      .map((role) => role.practitioner?.reference?.split("/").pop() ?? ""),
  );
  const otherDoctors = [...doctorIds]
    .filter((id) => id && id !== practitionerId && people.get(id))
    .map((id) => ({ id, name: people.get(id) ?? "" }))
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));
  const locations = await searchAll<fhir4.Location>("Location", {});
  // 撮影用の病棟のベッドには、ほかのシナリオの患者を入れない(病棟の画面写真に写り込む)。
  const byId = new Map(locations.map((location) => [location.id ?? "", location]));
  const parentOf = (location: fhir4.Location | undefined) =>
    byId.get(location?.partOf?.reference?.split("/").pop() ?? "");
  const inShootingWard = (bed: fhir4.Location) => parentOf(parentOf(bed))?.name === SHOOTING_WARD_NAME;
  // 入院に使う病棟のベッド。透析室のベッドも同じ physicalType なので種別で外す。
  const beds = locations.filter(
    (location) =>
      location.physicalType?.coding?.some(
        (coding) => coding.system === PHYSICAL_TYPE_SYSTEM && coding.code === BED_PHYSICAL_TYPE.code,
      ) &&
      !location.type?.some((type) =>
        type.coding?.some((c) => c.system === LOCATION_TYPE_SYSTEM && c.code === DIALYSIS_LOCATION_TYPE.code),
      ) &&
      !inShootingWard(location),
  );
  const self = { id: practitionerId, name: practitioner ? nameOf(practitioner) : "" };
  return {
    practitioner: self,
    doctors: [self, ...otherDoctors],
    departments: organizations.map((o) => ({ id: o.id ?? "", name: nameOf(o), code: departmentCode(o) })),
    beds: beds.map((b) => ({ id: b.id ?? "", name: nameOf(b) })),
    locations: locations.map((l) => ({ id: l.id ?? "", name: nameOf(l) })),
    nameSuffix,
    log,
  };
}

/** 名前に語を含む最初の診療科。無ければ最初の候補語、それも無ければ一覧の先頭。 */
export function departmentOf(env: SeedEnv, ...words: string[]): Department {
  for (const word of words) {
    const found = env.departments.find((d) => d.name === word) ?? env.departments.find((d) => d.name.includes(word));
    if (found) return found;
  }
  const fallback = env.departments[0];
  if (!fallback) throw new Error("診療科(Organization)がありません");
  return fallback;
}

export function requesterOf(env: SeedEnv, department: Named, doctor: Named = env.practitioner): OrderContext {
  return {
    departmentId: department.id,
    departmentName: department.name,
    practitionerId: doctor.id,
    practitionerName: doctor.name,
  };
}

// ---- 日付 ----

/** 実行日から days 日前(負で未来)。 */
export function daysAgo(days: number): string {
  return addDays(today(), -days);
}

export function at(date: string, time = "09:00"): string {
  return `${date}T${time}:00+09:00`;
}

/** date 以降の最初の平日。 */
export function weekday(date: string): string {
  let d = date;
  while ([0, 6].includes(new Date(`${d}T00:00:00`).getDay())) d = addDays(d, 1);
  return d;
}

// ---- 書き込み ----

/** transaction を送り、応答の location から作られた id を順に返す。 */
export async function post(bundle: fhir4.Bundle): Promise<{ type: string; id: string }[]> {
  const { data } = await postBundle(bundle);
  return (data.entry ?? []).map((entry) => {
    const parts = (entry.response?.location ?? "").split("/");
    const historyAt = parts.indexOf("_history");
    const [type, id] = historyAt > 1 ? parts.slice(historyAt - 2, historyAt) : parts.slice(-2);
    return { type, id };
  });
}

/** オーダーの登録日時を開始日に合わせる(組み立て関数は保存時刻を入れるため)。 */
export function stampAuthoredOn(bundle: fhir4.Bundle, dateTime: string): fhir4.Bundle {
  for (const entry of bundle.entry ?? []) {
    const resource = entry.resource as fhir4.ServiceRequest | fhir4.MedicationRequest | undefined;
    if (resource?.resourceType === "ServiceRequest" || resource?.resourceType === "MedicationRequest") {
      resource.authoredOn = dateTime;
    }
  }
  return bundle;
}

/** 通知(未確認の Task)を作らない。デモ患者の結果で通知のベルが埋まらないように。 */
export function withoutTasks(bundle: fhir4.Bundle): fhir4.Bundle {
  return { ...bundle, entry: (bundle.entry ?? []).filter((entry) => entry.resource?.resourceType !== "Task") };
}

/** post の結果のうち、指定した型のリソースを読み直す。 */
export async function createdOf(ids: { type: string; id: string }[], type: string): Promise<fhir4.Resource[]> {
  const wanted = ids.filter((entry) => entry.type === type).map((entry) => entry.id);
  if (wanted.length === 0) return [];
  const { data } = await searchResource<fhir4.Resource>(type, new URLSearchParams({ _id: wanted.join(",") }));
  return (data.entry ?? []).map((e) => e.resource).filter((r): r is fhir4.Resource => Boolean(r));
}

/** オーダーを post した結果から、ヘッダ(basedOn を持たない ServiceRequest)を読み直す。 */
export async function headerOf(ids: { type: string; id: string }[]): Promise<fhir4.ServiceRequest> {
  const requests = (await createdOf(ids, "ServiceRequest")) as fhir4.ServiceRequest[];
  const header = requests.find((sr) => !sr.basedOn?.length) ?? requests[0];
  if (!header) throw new Error("オーダーのヘッダが見つかりません");
  return header;
}

// ---- 患者 ----

export interface PatientSpec {
  familyKanji: string;
  givenKanji: string;
  familyKana: string;
  givenKana: string;
  gender: "male" | "female";
  birthDate: string;
}

/** 同じ氏名・生年月日の患者がいれば null(二重に作らない)。いなければ番号を採って作る。 */
export async function createPatient(env: SeedEnv, specWithoutSuffix: PatientSpec): Promise<fhir4.Patient | null> {
  const spec = { ...specWithoutSuffix, givenKanji: `${specWithoutSuffix.givenKanji}${env.nameSuffix}` };
  const existing = await searchAll<fhir4.Patient>("Patient", {
    family: spec.familyKanji,
    given: spec.givenKanji,
    birthdate: spec.birthDate,
  });
  // 上流は未対応の検索条件を黙って無視することがあるので、氏名と生年月日はここでも確かめる。
  const same = existing.some(
    (p) =>
      p.birthDate === spec.birthDate &&
      p.name?.some((n) => n.family === spec.familyKanji && n.given?.includes(spec.givenKanji)),
  );
  if (same) {
    env.log(`${spec.familyKanji} ${spec.givenKanji} は登録済みなので作りません`);
    return null;
  }
  const { data } = await typeOperation<fhir4.Parameters>(
    "Patient",
    "next-identifier",
    new URLSearchParams({ system: DEFAULT_IDENTIFIER_SYSTEM }),
  );
  const number = data.parameter?.find((p) => p.name === "value")?.valueString ?? "";
  const values: PatientFormValues = { ...emptyPatientForm, ...spec, identifierValue: number };
  const { data: patient } = await createResource(buildPatient(values));
  env.log(`患者 ${spec.familyKanji} ${spec.givenKanji}(${number || "番号なし"})を作成`);
  return patient;
}

// ---- 病名 ----

export interface ConditionSpec {
  disease: Disease;
  start: string;
  end?: string;
  outcome?: OutcomeCode;
  suspected?: boolean;
  parentId?: string;
  succeededByIds?: string[];
}

export function disease(
  management_number: string,
  name: string,
  exchange_code: string,
  icd10_2013: string,
  receipt_code: string,
): Disease {
  return {
    id: 0,
    management_number,
    name,
    name_kana: null,
    adoption_category: null,
    exchange_code,
    icd10_2013,
    receipt_code,
    single_use_prohibited_category: null,
  };
}

export async function createProblem(
  patientId: string,
  number: number,
  spec: ConditionSpec,
): Promise<ProblemRef> {
  const values = {
    ...emptyConditionForm(),
    category: "problem" as const,
    diseaseMode: "master" as const,
    disease: spec.disease,
    startDate: spec.start,
    endDate: spec.end ?? "",
    outcome: spec.outcome ?? "active",
    parentId: spec.parentId ?? "",
    succeededByIds: spec.succeededByIds ?? [],
    postfixModifiers: spec.suspected
      ? [{ id: 0, management_number: "27000001", name: "の疑い", name_kana: null, exchange_code: "5395", connection_position_category: null, modifier_category: null, receipt_code: "8002" }]
      : [],
  };
  const { data } = await createResource(buildCondition(values, patientId, undefined, number));
  const name = `${spec.disease.name}${spec.suspected ? "の疑い" : ""}`;
  return { conditionId: data.id ?? "", display: `#${number} ${name}` };
}

// ---- 検査結果 ----

export class LabMaster {
  private items = new Map<string, LabResultItem>();

  async load(codes: string[]): Promise<void> {
    for (const code of codes) {
      if (this.items.has(code)) continue;
      const item = await fetchLabResultItem(code).catch(() => null);
      if (item) this.items.set(code, item);
    }
  }

  get(code: string): LabResultItem | undefined {
    return this.items.get(code);
  }
}

/** 検体検査の結果 1 回ぶん(報告書 + 結果)。H/L は基準値マスタから判定する。 */
export function labResultBundle(
  env: SeedEnv,
  master: LabMaster,
  patient: fhir4.Patient,
  department: Named,
  date: string,
  /** 数値、またはコード型(CD / CO)の項目なら選択肢のコード。 */
  values: [code: string, value: number | string][],
  setting: "outpatient" | "inpatient" = "outpatient",
): fhir4.Bundle | null {
  const subject = labResultSubjectOf(patient);
  const lines: LabResultLineValues[] = values.flatMap(([code, value]) => {
    const item = master.get(code);
    if (!item) return [];
    const text = String(value);
    return [{ item, value: text, interpretation: judgeInterpretation(text, matchReferenceRange(item, subject, date)), note: "" }];
  });
  if (lines.length === 0) return null;
  const form = {
    ...emptyLabResultForm(setting),
    specimenDate: date,
    departmentId: department.id,
    departmentName: department.name,
    performer: { organizationId: "", organizationName: "", practitionerId: env.practitioner.id, practitionerName: env.practitioner.name },
    lines,
  };
  const bundle = withoutTasks(buildLabResultBundle(form, patient.id ?? "", [], subject));
  for (const entry of bundle.entry ?? []) {
    const resource = entry.resource as fhir4.DiagnosticReport | undefined;
    if (resource?.resourceType === "DiagnosticReport") resource.issued = at(date, "11:00");
  }
  return bundle;
}

// ---- バイタル ----

/** 画面のバイタル入力と同じ形(1 回の測定を束ねる identifier 付き)で Observation を作る。 */
export function vitalEntries(
  patientId: string,
  department: Named,
  dateTime: string,
  values: {
    height?: number;
    weight?: number;
    systolic?: number;
    diastolic?: number;
    pulse?: number;
    temperature?: number;
    spo2?: number;
  },
): fhir4.BundleEntry[] {
  const text = (value: number | undefined) => (value == null ? "" : String(value));
  const observations = buildVitalObservations({
    patientId,
    entryId: crypto.randomUUID(),
    problem: null,
    department: { departmentId: department.id, departmentName: department.name },
    values: {
      ...emptyVitalFormValues(),
      measuredAt: dateTime,
      height: text(values.height),
      weight: text(values.weight),
      systolic: text(values.systolic),
      diastolic: text(values.diastolic),
      pulse: text(values.pulse),
      temperature: text(values.temperature),
      spo2: text(values.spo2),
    },
  });
  return observations.map((resource) => ({
    fullUrl: `urn:uuid:${crypto.randomUUID()}`,
    request: { method: "POST", url: "Observation" },
    resource,
  }));
}

// ---- 外来受診 ----

/**
 * 診察の済んだ外来受診 1 回(当日受付の予約 + 診察の Encounter)。外来一覧で受付・診察開始・終了まで
 * 進めたときと同じ形にし、予約は終了(fulfilled)、診察は担当医(ATND)つきで閉じる。
 */
export function outpatientVisitEntries(
  patient: fhir4.Patient,
  department: Department,
  doctor: Named,
  date: string,
  first: boolean,
): fhir4.BundleEntry[] {
  const appointmentUrl = `urn:uuid:${crypto.randomUUID()}`;
  const appointment: fhir4.Appointment = {
    ...buildWalkInAppointment(
      patient,
      {
        departmentCode: department.code,
        departmentName: department.name,
        practitionerId: doctor.id,
        practitionerName: doctor.name,
        locationId: "",
        locationName: "",
        visitKind: first ? "first" : "revisit",
      },
      new Date(at(date, "09:00")),
    ),
    status: "fulfilled",
  };
  const started = buildOutpatientEncounter(appointment, patient, at(date, "09:40"));
  const encounter = buildFinishedOutpatientEncounter({ ...started, appointment: [{ reference: appointmentUrl }] }, at(date, "09:55"));
  return [
    { fullUrl: appointmentUrl, resource: appointment, request: { method: "POST", url: "Appointment" } },
    { fullUrl: `urn:uuid:${crypto.randomUUID()}`, resource: encounter, request: { method: "POST", url: "Encounter" } },
  ];
}

// ---- 処方 ----

export class DrugMaster {
  private medicines = new Map<string, Medicine>();
  private usages = new Map<string, MedicineUsage>();

  async load(medicineCodes: string[], usageNames: string[]): Promise<void> {
    const missing = medicineCodes.filter((code) => !this.medicines.has(code));
    if (missing.length) {
      const result = await fetchMedicinesByCodes(missing);
      for (const medicine of result.items) this.medicines.set(medicine.medicine_code, medicine);
    }
    for (const name of usageNames) {
      if (this.usages.has(name)) continue;
      const result = await searchMedicineUsages({ usage_name: name, per: 20 });
      const usage = result.items.find((u) => u.usage_name === name) ?? result.items[0];
      if (usage) this.usages.set(name, usage);
    }
  }

  medicine(code: string): Medicine {
    const medicine = this.medicines.get(code);
    if (!medicine) throw new Error(`薬剤マスタに ${code} がありません`);
    return medicine;
  }

  usage(name: string): MedicineUsage {
    const usage = this.usages.get(name);
    if (!usage) throw new Error(`用法マスタに「${name}」がありません`);
    return usage;
  }
}

export interface RpSpec {
  usage: string;
  days?: number;
  medicines: [code: string, dose: number][];
}

/** 処方 1 件(Rp は複数可)。登録日時は開始日にそろえる。 */
export function prescriptionBundle(
  drugs: DrugMaster,
  patientId: string,
  requester: OrderContext,
  start: string,
  rps: RpSpec[],
  problem: ProblemRef | null,
  setting: PrescriptionSetting = "outpatient",
): fhir4.Bundle {
  const category = setting ? (CATEGORY_OPTIONS[setting].find((c) => c.code === "external") ?? CATEGORY_OPTIONS[setting][0]).code : "";
  const bundle = buildPrescriptionBundle(
    {
      setting,
      category,
      startDate: start,
      comment: "",
      problem,
      rps: rps.map((rp) => ({
        usage: drugs.usage(rp.usage),
        doseDays: rp.days ? String(rp.days) : "",
        doseCount: "",
        usageComment: "",
        medicines: rp.medicines.map(([code, dose]) => ({ medicine: drugs.medicine(code), dose: String(dose), comment: "" })),
      })),
    },
    patientId,
    requester,
  );
  return stampAuthoredOn(bundle, at(start));
}

// ---- 注射 ----

/** 外来の皮下注射 1 回(1 剤のオーダーと実施記録)。 */
export async function subcutaneousInjection(
  env: SeedEnv,
  patientId: string,
  requester: OrderContext,
  problem: ProblemRef,
  date: string,
  medicine: Medicine,
): Promise<void> {
  const values = {
    ...emptyInjectionForm(problem, "outpatient"),
    startDate: date,
    endDate: date,
    rps: [
      {
        ...emptyInjectionRp,
        usageType: "one-shot" as const,
        routeCode: "SC",
        methodCode: "32",
        times: [{ start: "10:30", end: "" }],
        medicines: [{ medicine, dose: "1", comment: "" }],
      },
    ],
  };
  const entries = buildInjectionSingleDayEntries(values, patientId, requester, at(date));
  const ids = await post({ resourceType: "Bundle", type: "transaction", entry: entries });
  const [order] = (await createdOf(ids, "ServiceRequest")) as fhir4.ServiceRequest[];
  const mrs = (await createdOf(ids, "MedicationRequest")) as fhir4.MedicationRequest[];
  if (!order) throw new Error("注射オーダーのヘッダが見つかりません");
  const perform = {
    ...emptyInjectionPerformForm(order, mrs, [], { startedAt: `${date}T10:40` }),
    performerId: env.practitioner.id,
    performerName: env.practitioner.name,
  };
  await post(buildInjectionPerformBundle(perform, order, mrs, undefined, []));
}

// ---- 入院 ----

/** 退院済みの入院 1 件。ベッドが無い環境では作らない。 */
export async function createStay(
  env: SeedEnv,
  patient: fhir4.Patient,
  department: Named,
  admitted: string,
  discharged: string,
  bedIndex = 0,
): Promise<string | null> {
  const bed = env.beds[bedIndex % Math.max(1, env.beds.length)];
  if (!bed) {
    env.log("ベッド(Location)が無いので入院は作りません");
    return null;
  }
  const encounter = buildAdmissionEncounter(
    patient,
    { bedId: bed.id, bedLabel: bed.name, departmentName: department.name, practitionerName: env.practitioner.name, nurses: [] },
    { departmentId: department.id, practitionerId: env.practitioner.id, nurseIds: [], admissionDate: `${admitted}T10:00`, note: "", route: emptyAdmissionRoute() },
  );
  const { data } = await createResource(buildDischargedEncounter(encounter, `${discharged}T10:00`));
  return data.id ?? null;
}

/** 入院中の入院 1 件。いま空いているベッドに入れ、空きが無ければ作らない。 */
export async function createCurrentStay(
  env: SeedEnv,
  patient: fhir4.Patient,
  department: Named,
  admitted: string,
): Promise<string | null> {
  const current = await searchAll<fhir4.Encounter>("Encounter", {
    class: ADMISSION_CLASS_CODE,
    status: ADMISSION_STATUS,
    _elements: "location",
  });
  const occupied = new Set(
    current.flatMap((encounter) =>
      (encounter.location ?? [])
        .filter((entry) => entry.status === "active")
        .map((entry) => entry.location.reference?.split("/").pop() ?? ""),
    ),
  );
  const bed = env.beds.find((b) => !occupied.has(b.id));
  if (!bed) {
    env.log("空いているベッドが無いので入院中の患者は作りません");
    return null;
  }
  const encounter = buildAdmissionEncounter(
    patient,
    { bedId: bed.id, bedLabel: bed.name, departmentName: department.name, practitionerName: env.practitioner.name, nurses: [] },
    { departmentId: department.id, practitionerId: env.practitioner.id, nurseIds: [], admissionDate: `${admitted}T10:00`, note: "", route: emptyAdmissionRoute() },
  );
  const { data } = await createResource(encounter);
  return data.id ?? null;
}

// ---- 放射線治療 ----

export interface RadiotherapyCourse {
  order: fhir4.ServiceRequest;
  /** 有害事象の treatment-context に写す名前(画面と同じ「第1コース 咽頭」)。 */
  name: string;
}

/**
 * 治療プロトコルどおりの治療処方と、start から平日に 1 回ずつの照射記録(全回実施)。
 * プロトコルがマスタに無ければ作らずに null を返す。
 */
export async function radiotherapyCourse(
  env: SeedEnv,
  patientId: string,
  requester: OrderContext,
  problem: ProblemRef,
  start: string,
  protocolCode: string,
  concurrentTherapy = "",
): Promise<RadiotherapyCourse | null> {
  const protocols = await radiotherapyProtocolClient.search({ code: protocolCode, per: 5 }).catch(() => ({ items: [] }));
  const protocol = protocols.items.find((p) => p.code === protocolCode);
  if (!protocol) {
    env.log(`放射線治療のプロトコル ${protocolCode} が無いので飛ばします`);
    return null;
  }
  const [modalities, techniques, devices] = await Promise.all([
    radiotherapyModalityClient.search({ per: 100 }),
    radiotherapyTechniqueClient.search({ per: 100 }),
    radiotherapyDeviceClient.search({ per: 100 }),
  ]);
  const values = applyRadiotherapyProtocol(
    {
      ...emptyRadiotherapyOrderForm("outpatient"),
      startDate: start,
      problem,
      practitionerId: env.practitioner.id,
      practitionerName: env.practitioner.name,
      concurrentTherapy,
    },
    protocol,
    { modalities: modalities.items, techniques: techniques.items, devices: devices.items },
  );
  const device = devices.items[0];
  if (device) values.phases = values.phases.map((phase) => (phase.device.code ? phase : { ...phase, device: { code: device.code, name: device.name } }));
  const order = await headerOf(await post(stampAuthoredOn(buildRadiotherapyOrderBundle(values, patientId, requester), at(start))));
  const summary = summarizeRadiotherapyOrder(order);
  const entries: fhir4.BundleEntry[] = [];
  let date = weekday(start);
  for (const phase of summary.phases) {
    for (let n = 1; n <= phase.fractions; n += 1) {
      const bundle = buildRadiotherapyFractionBundle(
        {
          performedDate: date,
          startTime: "10:00",
          endTime: "10:12",
          phaseId: phase.phaseId,
          fractionNumber: String(n),
          doses: Object.fromEntries(phase.doses.map((dose) => [dose.volumeId, String(dose.fractionDose)])),
          device: { code: phase.deviceCode, name: phase.deviceName },
          imageGuidance: "",
          performerId: env.practitioner.id,
          performerName: env.practitioner.name,
          note: "",
        },
        order,
      );
      entries.push(...(bundle.entry ?? []));
      date = weekday(addDays(date, 1));
    }
  }
  await post({ resourceType: "Bundle", type: "transaction", entry: entries });
  return { order, name: `第${summary.courseNumber}コース ${summary.siteLabel}`.trim() };
}

/** 有害事象(CTCAE)1 件。onset / resolved は日付。resolved が空なら継続中。 */
export interface AdverseEventSpec {
  term: string;
  grade: number;
  onset: string;
  resolved?: string;
}

/** 放射線治療のコースに紐付く有害事象。今日より後に発現するものは作らず、回復日が未来なら継続中にする。 */
export async function radiotherapyAdverseEvents(
  env: SeedEnv,
  patientId: string,
  course: RadiotherapyCourse,
  specs: AdverseEventSpec[],
): Promise<void> {
  const now = daysAgo(0);
  const entries: fhir4.BundleEntry[] = specs
    .filter((spec) => spec.onset <= now)
    .map((spec) => {
      const resolved = spec.resolved && spec.resolved <= now ? spec.resolved : "";
      const observation = buildAdverseEvent(
        { term: spec.term, grade: String(spec.grade), onset: spec.onset, resolved, note: "" },
        patientId,
        { treatmentSrId: course.order.id ?? "", treatmentType: "radiotherapy", name: course.name },
        undefined,
        { reference: `Practitioner/${env.practitioner.id}`, display: env.practitioner.name },
      );
      return { fullUrl: `urn:uuid:${crypto.randomUUID()}`, resource: observation, request: { method: "POST", url: "Observation" } };
    });
  if (entries.length === 0) return;
  await post({ resourceType: "Bundle", type: "transaction", entry: entries });
  env.log(`${course.name}: 有害事象 ${entries.length} 件を登録`);
}

// ---- テンプレート ----

/** 取り込み済みのテンプレートを canonical URL で引く。無ければ null(デモ投入では作らない)。 */
export async function findTemplate(url: string): Promise<fhir4.Questionnaire | null> {
  const { data } = await searchResource<fhir4.Questionnaire>("Questionnaire", new URLSearchParams({ url }));
  return data.entry?.map((e) => e.resource).find((q): q is fhir4.Questionnaire => q?.url === url) ?? null;
}

const CALCULATED_EXPRESSION_EXT_URL = "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression";

/**
 * テンプレートへの記入 1 回ぶん(回答 + 抽出した Observation)。answers は linkId → 値で、
 * 数値項目は値そのもの、選択肢項目は選択肢の添字(0 始まり)。計算式を持つ項目は、ほかの回答から
 * 画面と同じ FHIRPath で求める。
 */
export function templateEntries(
  env: SeedEnv,
  questionnaire: fhir4.Questionnaire,
  patient: fhir4.Patient,
  department: Named,
  dateTime: string,
  answers: Record<string, number>,
): fhir4.BundleEntry[] {
  const values: Record<string, number> = { ...answers };
  const itemsOf = (items: fhir4.QuestionnaireItem[] | undefined): fhir4.QuestionnaireResponseItem[] =>
    (items ?? []).flatMap((item): fhir4.QuestionnaireResponseItem[] => {
      if (item.type === "group") {
        const children = itemsOf(item.item);
        return children.length ? [{ linkId: item.linkId, text: item.text, item: children }] : [];
      }
      const value = values[item.linkId];
      if (value == null) return [];
      const answer: fhir4.QuestionnaireResponseItemAnswer =
        item.type === "choice"
          ? { valueCoding: item.answerOption?.[value]?.valueCoding }
          : item.type === "integer"
            ? { valueInteger: value }
            : { valueDecimal: value };
      return [{ linkId: item.linkId, text: item.text, answer: [answer] }];
    });
  const calculate = (items: fhir4.QuestionnaireItem[] | undefined): void => {
    for (const item of items ?? []) {
      const expression = item.extension?.find((e) => e.url === CALCULATED_EXPRESSION_EXT_URL)?.valueExpression?.expression;
      if (expression && values[item.linkId] == null) {
        const response = { resourceType: "QuestionnaireResponse", status: "in-progress", item: itemsOf(questionnaire.item) };
        const [value] = fhirpath.evaluate(response, expression, {}, fhirpathR4Model) as unknown[];
        if (typeof value === "number") values[item.linkId] = value;
      }
      calculate(item.item);
    }
  };
  calculate(questionnaire.item);
  const response = buildQuestionnaireResponse({
    questionnaire,
    patient,
    items: itemsOf(questionnaire.item),
    meta: { status: "completed", authorName: env.practitioner.name, institutionNumber: DEFAULT_INSTITUTION_NUMBER },
    department: { departmentId: department.id, departmentName: department.name },
  });
  response.authored = dateTime;
  return responseSaveBundle({ questionnaire, response }).entry ?? [];
}

// ---- マスタ引き ----

/** 病名マスタから名称の完全一致で引く。見つからなければ例外(コードの無い病名は作らない)。 */
export async function findDisease(name: string): Promise<Disease> {
  const result = await searchDiseases({ name, per: 50 });
  const found = result.items.find((d) => d.name === name);
  if (!found) throw new Error(`病名マスタに「${name}」がありません`);
  return found;
}

// ---- チャート定義 ----

/** 院内共通のチャート定義。同じ名前があれば作らない(施設で直した内容を戻さない)。 */
export async function ensureFacilityChart(
  env: SeedEnv,
  name: string,
  body: Omit<ChartDefinitionBody, "schema_version">,
): Promise<void> {
  const { items } = await fetchChartDefinitions({});
  if (items.some((d) => d.scope === "facility" && d.name === name)) {
    env.log(`チャート「${name}」は登録済み`);
    return;
  }
  await createChartDefinition({
    scope: "facility",
    owner_id: null,
    owner_name: null,
    name,
    definition: { schema_version: 1, ...body },
  });
  env.log(`チャート「${name}」を作成`);
}

/** 検査結果項目マスタ → チャートの項目。マスタに無いものは落とす。 */
export function labItemsOf(master: LabMaster, codes: string[]): ChartItem[] {
  return codes.flatMap((code) => {
    const item = master.get(code);
    return item ? [labChartItem(item)] : [];
  });
}

/** 薬剤マスタ → 追う薬剤。 */
export function drugsOf(drugs: DrugMaster, entries: [code: string, name: string][]): ChartDrug[] {
  return entries.map(([code, name]) => ({ ...chartDrugOf(drugs.medicine(code)), name }));
}

export function vitalItem(code: string): ChartItem {
  const item = vitalChartItems().find((entry) => entry.key === `vital:${code}`);
  if (!item) throw new Error(`バイタルの項目 ${code} がありません`);
  return item;
}
