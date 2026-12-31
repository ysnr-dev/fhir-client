import { type Advisory, advisoryKey, severityOf } from "./advisoryHelpers";
import type { Medicine, MedicineUsage, RegimenDetail, RegimenDrug, RegimenStep } from "../api/masterClient";
import { addDays, diffDays, nowFhirDateTime, today } from "../lib/dates";
import { orderProblem, type ProblemRef } from "./conditionHelpers";
import {
  DAILY_SCHEDULE,
  SERIES_SCHEDULE_EXT_URL,
  SERIES_START_EXT_URL,
  buildInjectionSingleDayEntries,
  buildInjectionUpdateBundle,
  injectionCategoryOf,
  isInjectionServiceRequest,
  parseInjectionForm,
  type InjectionFormValues,
  type InjectionRpValues,
} from "./injectionHelpers";
import { injectionTaskStatusDisplay, type InjectionTaskStatus } from "./injectionTaskHelpers";
import {
  ORDER_TYPE_SYSTEM,
  REGIMEN_INSTANCE_SYSTEM,
  applyOrderContext,
  orderRequester,
  type OrderAttribution,
} from "./orderHeader";
import {
  buildPrescriptionBundle,
  buildPrescriptionUpdateBundle,
  MEDICINE_CODE_SYSTEM,
  ORDER_IN_RP_SYSTEM,
  RP_NUMBER_SYSTEM,
  YJ_CODE_SYSTEM,
  identifierValue,
  orderedDose,
  parsePrescriptionForm,
  prescriptionCategoryOf,
  prescriptionDoseOf,
  prescriptionDoseUnitOf,
  type MedicineLineValues,
  type PrescriptionFormValues,
  type PrescriptionSetting,
  type RpValues,
} from "./prescriptionHelpers";
import { isHeaderEntry } from "./provenanceHelpers";
import { doseUnitKind, isPotencyConversion } from "./doseConversionHelpers";
import { dailyTimesOf, sharesDoseTable, singleDoseAt } from "./regimenDoseTable";
import { doseUnitSuffix } from "./regimenHelpers";
import { rxPrescriptionIssueOf, rxTaskStatusDisplay, type RxTaskStatus } from "./rxTaskHelpers";
import { usageCommentOf } from "./supplementaryUsage";
import {
  categoryCoding,
  codingBySystem,
  orderComment,
  orderDay,
  registrationAuthoredOn,
  careSettingOf,
  isCareSettingCategory,
  careSettingCategory,
} from "./shared";

// 化学療法レジメンオーダー(患者への適用)。docs/chemo-regimen-design.md §7。
//
// 適用 1 件 = ヘッダの ServiceRequest(どのレジメンを、いつから、何クール)+ 相対日を
// 実日付に展開した日ごとのオーダー。日ごとのオーダーは**通常の注射・処方そのもの**
// (ServiceRequest + MedicationRequest)で、注射一覧・払出・実施入力・経過表は
// 何も変えずに動く。どのレジメン適用の何クール目の何日目かは、日オーダーのヘッダに
// 焼く拡張(regimen-order)と requisition(適用 1 件の uuid)で読む。
//
// ヘッダは intent = plan で、カルテのカードにはしない(看護指示と同じく専用タブで見る)。

/** ヘッダ ServiceRequest のオーダー種別。 */
export const REGIMEN_ORDER_TYPE = { code: "chemo-regimen", display: "化学療法" };
/** ヘッダの code。レジメンマスタのコードと名前。 */
export const REGIMEN_CODE_SYSTEM = "http://fhir-client.local/CodeSystem/regimen";
/** ヘッダの拡張(1 クールの日数・予定クール数・投与量の算出に使った体表面積など)。 */
export const REGIMEN_EXT_URL = "http://fhir-client.local/StructureDefinition/regimen";
/** 日オーダーの拡張(どの適用の何クール目の何日目か)。 */
export const REGIMEN_ORDER_EXT_URL = "http://fhir-client.local/StructureDefinition/regimen-order";
/**
 * 薬剤 1 件の投与量の拡張(MedicationRequest に付ける)。減量の投与率と、力価・製剤数を
 * 残す。`doseQuantity` は力価(換算を持たない薬剤は製剤数)なので、次のクールが
 * 「前クールと同じ量で」を再現するには率と、どちらの単位で出したかが要る(§7.6 B-1 / B-2)。
 */
export const REGIMEN_DOSE_EXT_URL = "http://fhir-client.local/StructureDefinition/regimen-dose";
/** ヘッダの instantiatesUri。マスタは backend にあるので FHIR 上は URI で指すだけ。 */
export const REGIMEN_URI_PREFIX = "http://fhir-client.local/regimen/";

/**
 * Calvert 式の定数(非腎排泄クリアランス、mL/分)。投与量 = AUC × (GFR + 25)。
 */
export const CALVERT_ADD = 25;

/** 一度に登録できるクール数の上限(1 クールが長いレジメンで transaction が膨らみすぎないように)。 */
export const MAX_REGIMEN_CYCLES_AT_ONCE = 3;

export function isRegimenServiceRequest(sr: fhir4.ServiceRequest): boolean {
  return categoryCoding(sr, ORDER_TYPE_SYSTEM)?.code === REGIMEN_ORDER_TYPE.code;
}

// ---- ヘッダ(レジメン適用) ----

export interface RegimenApplication {
  id: string;
  /** 適用 1 件の uuid。日オーダーの requisition と突き合わせる。 */
  instanceId: string;
  code: string;
  name: string;
  /** 最初のクールの Day 1。 */
  startDate: string;
  /** 適用を登録した日時(authoredOn)。マスタがその後に変わったかの判定に使う(§8.13 N-2)。 */
  authoredOn: string;
  cycleDays: number;
  treatmentDays: number;
  /** 予定クール数。null は継続。 */
  plannedCycles: number | null;
  /** 直近に登録したクールの投与量の算出に使った値。無ければ null。クールごとの値は日オーダーの印にある。 */
  bsa: number | null;
  height: number | null;
  weight: number | null;
  status: fhir4.ServiceRequest["status"];
  setting: PrescriptionSetting;
  comment: string;
  problem: ProblemRef | null;
  /** 中止したときの理由と日付(§7.6 C-2)。中止していなければ null。 */
  discontinuation: RegimenDiscontinuation | null;
  /** 完了にした日(§7.6 C-1)。完了していなければ null。 */
  completedOn: string | null;
}

export interface RegimenDiscontinuation {
  /** `REGIMEN_DISCONTINUATION_REASON_OPTIONS` のコード。 */
  reason: string;
  note: string;
  date: string;
  /** 理由が病勢進行のときの、根拠にした治療効果の評価(docs/tumor-response-design.md §4.3)。無ければ null。 */
  evidence: RegimenDiscontinuationEvidence | null;
}

export interface RegimenDiscontinuationEvidence {
  /** 治療効果の評価の Observation。 */
  observationId: string;
  /** 「2026-12-10 PD」のような、選んだ時点の写し。 */
  display: string;
}

/** 中止の根拠に評価を選べる理由。 */
export const PROGRESSION_REASON = "progression";

function discontinuationEvidenceOf(ext: fhir4.Extension | undefined): RegimenDiscontinuationEvidence | null {
  const reference = ext?.extension?.find((e) => e.url === "discontinuationEvidence")?.valueReference;
  const observationId = reference?.reference?.match(/^Observation\/(.+)$/)?.[1];
  return observationId ? { observationId, display: reference?.display ?? "" } : null;
}

/** レジメンを中止する理由の区分。完遂は中止ではなく「完了」で扱う。 */
export const REGIMEN_DISCONTINUATION_REASON_OPTIONS = [
  { code: PROGRESSION_REASON, display: "病勢進行" },
  { code: "adverse-event", display: "有害事象" },
  { code: "patient-request", display: "患者希望" },
  { code: "change", display: "治療変更" },
  { code: "other", display: "その他" },
] as const;

export function discontinuationReasonLabel(code: string): string {
  return REGIMEN_DISCONTINUATION_REASON_OPTIONS.find((o) => o.code === code)?.display ?? code;
}

function extString(ext: fhir4.Extension | undefined, url: string): string {
  const e = ext?.extension?.find((x) => x.url === url);
  return e?.valueString ?? e?.valueCode ?? e?.valueDate ?? "";
}

function extInt(ext: fhir4.Extension | undefined, url: string): number | null {
  const value = ext?.extension?.find((e) => e.url === url)?.valueInteger;
  return typeof value === "number" ? value : null;
}

function extDecimal(ext: fhir4.Extension | undefined, url: string): number | null {
  const value = ext?.extension?.find((e) => e.url === url)?.valueDecimal;
  return typeof value === "number" ? value : null;
}

export function parseRegimenApplication(sr: fhir4.ServiceRequest): RegimenApplication | null {
  if (!isRegimenServiceRequest(sr) || !sr.id) return null;
  const coding = sr.code?.coding?.find((c) => c.system === REGIMEN_CODE_SYSTEM);
  const ext = sr.extension?.find((e) => e.url === REGIMEN_EXT_URL);
  return {
    id: sr.id,
    instanceId: sr.identifier?.find((i) => i.system === REGIMEN_INSTANCE_SYSTEM)?.value ?? "",
    code: coding?.code ?? "",
    name: coding?.display ?? sr.code?.text ?? "",
    startDate: orderDay(sr),
    authoredOn: sr.authoredOn ?? "",
    cycleDays: extInt(ext, "cycleDays") ?? 0,
    treatmentDays: extInt(ext, "treatmentDays") ?? 0,
    plannedCycles: extInt(ext, "plannedCycles"),
    bsa: extDecimal(ext, "bsa"),
    height: extDecimal(ext, "height"),
    weight: extDecimal(ext, "weight"),
    status: sr.status,
    setting: careSettingOf(sr),
    comment: orderComment(sr),
    problem: orderProblem(sr),
    discontinuation:
      sr.status === "revoked"
        ? {
            reason: extString(ext, "discontinuationReason"),
            note: extString(ext, "discontinuationNote"),
            date: extString(ext, "discontinuedOn"),
            evidence: discontinuationEvidenceOf(ext),
          }
        : null,
    completedOn: sr.status === "completed" ? extString(ext, "completedOn") || null : null,
  };
}

export const REGIMEN_STATUS_LABELS: Record<string, string> = {
  active: "適用中",
  completed: "完了",
  revoked: "中止",
  "on-hold": "休止",
};

export function regimenStatusLabel(status: string): string {
  return REGIMEN_STATUS_LABELS[status] ?? status;
}

// ---- 日オーダーの印 ----

/** そのクールの投与量の算出に使った体格。 */
export interface RegimenCycleBody {
  bsa: number | null;
  height: number | null;
  weight: number | null;
}

export interface RegimenOrderRef {
  /** ヘッダ ServiceRequest の id。 */
  regimenSrId: string;
  /** 適用 1 件の uuid(requisition)。 */
  instanceId: string;
  cycle: number;
  day: number;
  code: string;
  name: string;
  /** そのクールの減量理由(§7.6 B-1)。減量していなければ空。 */
  reduction: string;
  /** そのクールで休薬した薬剤(§8.32)。この日に投与しない薬剤に限るときは `withheldOnDay`。 */
  withheld: WithheldDrug[];
  /** 休薬の理由。書いていなければ空。 */
  withheldReason: string;
  /** そのクールの体格(§7.6 B-8)。焼いていない日オーダーは null。 */
  body: RegimenCycleBody | null;
}

/**
 * 休薬した薬剤 1 件。投与しない薬剤には MedicationRequest が無いので、日オーダーの印に残す(§8.32)。
 * 量は休薬する前の量で、再開するクールの初期値になる。
 */
export interface WithheldDrug extends RegimenDoseRecord {
  /** レジメンマスタの薬剤 id。 */
  drugId: number;
  medicineCode: string;
  name: string;
  /** 投与しない日(相対日)。 */
  days: number[];
  bsa: number | null;
}

/** 日オーダー(注射・処方のヘッダ)に焼いてあるレジメンの印。無ければ null。 */
export function regimenOrderOf(sr: fhir4.ServiceRequest): RegimenOrderRef | null {
  const ext = sr.extension?.find((e) => e.url === REGIMEN_ORDER_EXT_URL);
  if (!ext) return null;
  const reference = ext.extension?.find((e) => e.url === "regimen")?.valueReference?.reference ?? "";
  const regimenSrId = reference.split("/").pop() ?? "";
  const cycle = extInt(ext, "cycle");
  const day = extInt(ext, "day");
  if (!regimenSrId || cycle === null || day === null) return null;
  return {
    regimenSrId,
    instanceId: sr.requisition?.system === REGIMEN_INSTANCE_SYSTEM ? (sr.requisition.value ?? "") : "",
    cycle,
    day,
    code: ext.extension?.find((e) => e.url === "code")?.valueString ?? "",
    name: ext.extension?.find((e) => e.url === "name")?.valueString ?? "",
    reduction: ext.extension?.find((e) => e.url === "reduction")?.valueString ?? "",
    withheld: withheldDrugsOf(ext),
    withheldReason: extString(ext, "withheldReason"),
    body: cycleBodyOf(ext),
  };
}

/** 休薬の拡張の url。日オーダーの印(`regimen-order`)の中に薬剤ごとに 1 つ並べる。 */
const WITHHELD_URL = "withheld";

function withheldDrugsOf(ext: fhir4.Extension): WithheldDrug[] {
  return (ext.extension ?? []).flatMap((part) => {
    const record = part.url === WITHHELD_URL ? doseRecordOf(part) : null;
    if (!record) return [];
    const days = extString(part, "days").split(",").map(Number).filter((day) => Number.isInteger(day) && day > 0);
    return [{ ...record, medicineCode: extString(part, "code"), name: extString(part, "name"), days }];
  });
}

function withheldExtension(drug: WithheldDrug): fhir4.Extension {
  return {
    url: WITHHELD_URL,
    extension: [
      ...doseRecordParts(drug),
      { url: "code", valueString: drug.medicineCode },
      { url: "name", valueString: drug.name },
      { url: "days", valueString: drug.days.join(",") },
    ],
  };
}

/** その日に投与しない休薬中の薬剤。 */
export function withheldOnDay(ref: Pick<RegimenOrderRef, "day" | "withheld">): WithheldDrug[] {
  return ref.withheld.filter((drug) => drug.days.includes(ref.day));
}

/** 休薬の印に添える「オキサリプラチン（末梢神経障害）」。休薬が無ければ空。 */
export function withheldText(drugs: Pick<WithheldDrug, "name">[], reason: string): string {
  if (drugs.length === 0) return "";
  return `${drugs.map((drug) => drug.name).join("・")}${reason ? `（${reason}）` : ""}`;
}

function cycleBodyOf(ext: fhir4.Extension): RegimenCycleBody | null {
  const body = { bsa: extDecimal(ext, "bsa"), height: extDecimal(ext, "height"), weight: extDecimal(ext, "weight") };
  return body.bsa === null && body.height === null && body.weight === null ? null : body;
}

/** 体格の拡張の部品。値の無いものは焼かない。 */
function bodyExtensionParts(body: RegimenCycleBody): fhir4.Extension[] {
  return [
    ...(body.bsa !== null ? [{ url: "bsa", valueDecimal: body.bsa }] : []),
    ...(body.height !== null ? [{ url: "height", valueDecimal: body.height }] : []),
    ...(body.weight !== null ? [{ url: "weight", valueDecimal: body.weight }] : []),
  ];
}

/** 画面の身長・体重から、投与量の算出に使う体格。 */
function cycleBodyOfValues(values: Pick<RegimenApplyValues, "height" | "weight">): RegimenCycleBody {
  return { bsa: bsaOf(values), height: Number(values.height) || null, weight: Number(values.weight) || null };
}

/**
 * 日オーダーの体格。印に焼いていなければ、薬剤の投与量の拡張の体表面積で補う。ヘッダは直近の
 * クールの値なので、身長・体重は体表面積がヘッダと一致するときだけ借りる(別のクールの体重を出さない)。
 */
export function dayOrderBodyOf(
  ref: RegimenOrderRef,
  medicationRequests: fhir4.MedicationRequest[],
  application: RegimenApplication | null,
): RegimenCycleBody | null {
  if (ref.body) return ref.body;
  const doseBsa = medicationRequests.map((mr) => regimenDoseOf(mr)?.bsa ?? null).find((v) => v !== null) ?? null;
  const bsa = doseBsa ?? application?.bsa ?? null;
  if (bsa === null) return null;
  const sameAsHeader = application !== null && application.bsa === bsa;
  return {
    bsa,
    height: sameAsHeader ? application.height : null,
    weight: sameAsHeader ? application.weight : null,
  };
}

/** 「C1 Day8」。 */
export function cycleDayLabel(ref: Pick<RegimenOrderRef, "cycle" | "day">): string {
  return `C${ref.cycle} Day${ref.day}`;
}

/** カードに添える「mFOLFOX6 C1 Day8」。レジメンから出たオーダーでなければ空。 */
export function regimenOrderLabel(sr: fhir4.ServiceRequest): string {
  const ref = regimenOrderOf(sr);
  if (!ref) return "";
  return `${ref.name} ${cycleDayLabel(ref)}`;
}

// ---- 投与量の算出 ----

/** 体表面積(m²)。DuBois 式。身長 cm・体重 kg のどちらかが無ければ null。 */
export function bodySurfaceArea(heightCm: number | null, weightKg: number | null): number | null {
  if (!heightCm || !weightKg || heightCm <= 0 || weightKg <= 0) return null;
  return Math.round(0.007184 * weightKg ** 0.425 * heightCm ** 0.725 * 100) / 100;
}

/** 医薬品コード → 入力単位(mg など)→ 1 [薬価算定単位] あたりの量。 */
export type DoseFactorMap = Map<string, Map<string, number>>;

/** 投与量の算出に使う患者の値。GFR は AUC(Calvert 式)のときだけ要る。 */
export interface RegimenBody {
  bsa: number | null;
  weight: number | null;
  /** Calvert 式に使う GFR(mL/分、体表面積の補正なし)。 */
  gfr?: number | null;
  gfrSource?: GfrSource;
}

/** Calvert 式の量を出した GFR(mL/分)と、その出どころ。 */
export interface RegimenGfr {
  value: number;
  source: GfrSource;
}

/**
 * 薬剤 1 件の投与量。
 *
 * 抗がん剤の指示は力価(mg)で行うので、画面の入力欄は力価にして製剤数(瓶・錠)は
 * 換算して併記する(「1.49 瓶」だけでは何 mg か読めない)。オーダーに保存するのは
 * 製剤数で、注射・処方のフォームが単位を薬価算定単位で出すのに合わせる。
 */
export interface RegimenDrugPlan {
  drug: RegimenDrug;
  /** 入力の主体。amount = 力価で入れて製剤数を導く / pack = 製剤数を直接入れる。 */
  input: "amount" | "pack";
  /** 力価の入力値。pack のときも算出できていれば表示用に持つ。 */
  amount: string;
  /** 力価の単位。基準の単位(mg など)、製剤単位が基準の薬剤では換算に使う単位(mL など)。 */
  unit: string;
  /** 入力した率から出した力価(引き継いだ行は前クールの量)。医師が量を直接直したかの判定に使う。 */
  calculated: string;
  /** 率 100% の力価(上限を当てる前)。直接入れた量を率に直すのに使う。出せなければ null。 */
  full: number | null;
  /** 1 [薬価算定単位] あたりの力価(投与量換算マスタ)。null なら製剤数を直接入れる。 */
  factor: number | null;
  /** 製剤数の入力値。input が pack のときに使う。 */
  packs: string;
  packUnit: string;
  /** 上限値で頭打ちにしたか。 */
  capped: boolean;
  /** 算出の根拠(「85 mg/m² × 1.75 m²」)。 */
  basis: string;
  /** 自動で出せなかった理由(手入力を促す)。 */
  manualReason: string;
  /**
   * 投与率(%)。減量したときに 100 未満になる(§7.6 B-1)。基準 × 体格 × 率 で力価を出す。
   * 持つのは入力した値で、量を直接直したときの率は `ratioOf` が量から出す。
   * 用量表の薬剤は率を入力せず、選んだ段階の量が標準の何 % かを持つ(規格違いは合計で比べる。§8.35)。
   */
  ratio: string;
  /** 用量表で選んだ段階の名前。量を直接直した行と、用量表でない薬剤は空。 */
  level: string;
  /** 前クールの量を写した行か。体格や GFR を直しても動かさない(§7.6 B-2)。 */
  carried: boolean;
  /** このクールは休薬するか。オーダーを作らず、量は再開するときのために残す(§8.32)。 */
  withheld: boolean;
  /** AUC の量を出した GFR。前クールの量を写した行は前クールの GFR(記録が無ければ null)。AUC 以外は null。 */
  gfr: RegimenGfr | null;
}

/**
 * 量を直接直したとき、率から出した量との差がこの割合までは端数の調整とみなし、率を変えない。
 * 減量は 10〜25% 刻みで行うので、それより十分に小さく取る(§8.31)。
 */
export const DOSE_ROUNDING_TOLERANCE = 0.05;

/** 標準量(いまの体格・率 100%)をこの割合を超えて上回る量は、登録の前に確かめる(§8.31)。 */
export const DOSE_OVER_TOLERANCE = 0.1;

/** 投与率を持つ薬剤か。製剤単位が基準の補液などは、量を変えても減量ではないので持たない。 */
export function hasDoseRatio(drug: RegimenDrug): boolean {
  return drug.dose_basis !== "unit";
}

/**
 * 率の入力欄を出す薬剤か。AUC は Calvert 式の目標値そのものが指示なので出さない
 * (量を直接直せば、その割合が率として残る)。用量表は率ではなく段階で選ぶ。
 */
export function canReduceDose(drug: RegimenDrug): boolean {
  return hasDoseRatio(drug) && drug.dose_basis !== "auc" && drug.dose_basis !== "table";
}

/** 端数の調整とみなす差か。 */
function isRounding(value: number, base: number): boolean {
  return Math.abs(value - base) <= base * DOSE_ROUNDING_TOLERANCE;
}

/** 量を from から to に変えたときの率。端数の調整なら変えない。 */
function scaleRatio(ratio: number, from: number, to: number): number {
  return isRounding(to, from) ? ratio : Math.max(1, Math.round((ratio * to) / from));
}

/** 入力した率(%)。空や不正なら 100。 */
function enteredRatio(ratio: string): number {
  const value = Number(ratio);
  return Number.isFinite(value) && value > 0 ? value : 100;
}

/** 量を直接直していて、入力した率と合わない行か。 */
export function isDoseAdjusted(plan: RegimenDrugPlan): boolean {
  if (plan.input !== "amount" || !plan.full || !hasDoseRatio(plan.drug)) return false;
  const amount = Number(plan.amount);
  return amount > 0 && !isRounding(amount, Number(plan.calculated));
}

/** 投与率(%)。量を直接直していれば、その量が率 100% の量の何 % かを返す。 */
export function ratioOf(plan: RegimenDrugPlan): number {
  if (!isDoseAdjusted(plan)) return enteredRatio(plan.ratio);
  return Math.max(1, Math.round((Number(plan.amount) / (plan.full ?? 1)) * 100));
}

/** オーダーに載せる製剤数(薬価算定単位)。力価で入れているなら換算して出す。 */
export function planPacks(plan: RegimenDrugPlan): string {
  if (plan.input === "pack") return plan.packs;
  const amount = Number(plan.amount);
  if (!plan.factor || !Number.isFinite(amount) || amount <= 0) return "";
  return fmt(amount / plan.factor);
}

/** 薬剤コメントに添える率。用量表の減量は段階の名前も付ける(「（減量段階1 80%）」)。標準量なら空。 */
function ratioMark(ratio: number, level = ""): string {
  return ratio !== 100 ? `（${[level, `${ratio}%`].filter(Boolean).join(" ")}）` : "";
}

/**
 * 薬剤コメントに写す投与量の目安。オーダーに載るのは力価(148.75 mg。§8.5)なので、払出の
 * 当たりになる**製剤数**を添える(「≒ 1.49 瓶」)。算出の式は書かない — 体表面積・体重は
 * 適用のヘッダに残してあり、基準はレジメンマスタで読めるので、カードや注射箋で毎回読ませる
 * ほどの情報ではない。換算を持たず製剤数で出す薬剤は逆に力価の目安を添える。
 */
export function planNote(plan: RegimenDrugPlan): string {
  // 減量したときだけ率を添える。基準はレジメンマスタで読めるので式は書かないが、
  // 標準量でないことは指示そのものなので薬剤部・病棟に伝える。
  const ratio = ratioOf(plan);
  const reduced = ratioMark(ratio, plan.level);
  if (plan.input === "amount") {
    // オーダーには力価が載るので、製剤数の目安を添える(「≒ 1.19 瓶」。払出の当たりになる)。
    const packs = planPacks(plan);
    if (packs) return `≒ ${packs} ${plan.packUnit}${reduced}`;
    // 力価を出せないもの(AUC)は基準をそのまま残す。
    return `${plan.basis}${reduced}`;
  }
  // 製剤数で出す薬剤(換算を持たないもの)。力価の目安があれば添える。
  if (plan.drug.dose_basis === "unit") return reduced;
  if (plan.amount.trim() !== "") return `${plan.amount} ${plan.unit}${reduced}`;
  return `${plan.basis}${reduced}`;
}

function round(value: number, digits: number): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function fmt(value: number): string {
  return String(round(value, 2));
}

/**
 * 製剤単位が基準の薬剤(補液・溶解液)を力価で入れるときの単位。輸液は容量(mL)で
 * 指示するのが自然で、粉末は力価。換算マスタにある単位を上から順に探す。
 */
const PACK_BASIS_UNITS = ["mL", "mg", "g", "単位", "万単位", "国際単位", "mEq", "MBq", "ug"];

function pickPackBasisUnit(byUnit: Map<string, number> | undefined): { unit: string; factor: number } | null {
  for (const unit of PACK_BASIS_UNITS) {
    const factor = byUnit?.get(unit);
    if (factor && factor > 0) return { unit, factor };
  }
  return null;
}

/** 量を出す前の薬剤 1 件。 */
function blankPlan(drug: RegimenDrug): RegimenDrugPlan {
  return {
    drug,
    input: "pack",
    amount: "",
    unit: drug.dose_unit ?? "",
    calculated: "",
    full: null,
    factor: null,
    packs: "",
    packUnit: drug.resolved_unit_name ?? "",
    capped: false,
    basis: "",
    manualReason: "",
    ratio: "100",
    level: "",
    carried: false,
    withheld: false,
    gfr: null,
  };
}

function noConversionReason({ unit, packUnit }: Pick<RegimenDrugPlan, "unit" | "packUnit">): string {
  return `${unit || "力価"} から ${packUnit || "製剤単位"} への換算がありません`;
}

/**
 * 薬剤 1 件の投与量を体格から出す(用量表の薬剤は `planTableDose`)。
 *
 * ［決定］入力は**力価が基本**。抗がん剤も補液も、指示は「148.75 mg」「250 mL」の形で
 * 出すものなので、換算マスタで製剤数に直せる薬剤はすべて力価で入力する
 * (製剤単位が基準のレジメン設定でも、画面では mL・mg に直して入れる)。
 * 換算を持たない薬剤(規格が読めない粉末バイアルなど)だけ製剤数を直接入れる。
 */
export function planDrugDose(
  drug: RegimenDrug,
  body: RegimenBody,
  factors: DoseFactorMap,
  /** 投与率(%)。減量するときに 100 未満を渡す。 */
  ratio = 100,
): RegimenDrugPlan {
  const value = drug.dose_value !== null ? Number(drug.dose_value) : null;
  const byUnit = factors.get(drug.medicine_code);
  const base = { ...blankPlan(drug), ratio: String(hasDoseRatio(drug) ? ratio : 100) };
  const { unit, packUnit } = base;
  const suffix = doseUnitSuffix(drug.dose_basis, unit);
  const noConversion = noConversionReason(base);

  if (value === null) return { ...base, manualReason: "基準値がありません" };

  // 製剤単位が基準(「1 袋」)でも、容量・力価に直せるならそちらで入れる。
  if (drug.dose_basis === "unit") {
    const picked = pickPackBasisUnit(byUnit);
    if (!picked) return { ...base, packs: fmt(value) };
    const amount = fmt(round(value * picked.factor, 2));
    return {
      ...base,
      input: "amount",
      unit: picked.unit,
      factor: picked.factor,
      amount,
      calculated: amount,
      full: Number(amount),
      basis: `${value} ${packUnit}`,
    };
  }

  const factor = byUnit?.get(unit) ?? null;

  // 体格や GFR が無くて出せないときも、換算できる薬剤は力価で入れる。
  const input = factor ? "amount" : "pack";

  let full: number;
  let basis: string;
  let usedGfr: RegimenGfr | null = null;
  switch (drug.dose_basis) {
    // Calvert 式: 投与量(mg) = AUC × (GFR + 25)。GFR は体表面積で補正しない値で、
    // 画面で出どころ(CCr / eGFR)を選び、手で直せる(§7.6 B-3)。
    case "auc": {
      const gfr = body.gfr ?? null;
      if (gfr === null) {
        return {
          ...base,
          input,
          factor,
          basis: `AUC ${value}`,
          manualReason: factor ? "GFR が出せません。力価(mg)を入力してください" : noConversion,
        };
      }
      full = value * (gfr + CALVERT_ADD);
      usedGfr = { value: gfr, source: body.gfrSource ?? "manual" };
      basis = `AUC ${value} × (GFR ${gfr} + ${CALVERT_ADD})`;
      break;
    }
    case "bsa":
      if (body.bsa === null) return { ...base, input, factor, manualReason: "体表面積が出せません" };
      full = value * body.bsa;
      basis = `${value} ${suffix} × ${body.bsa} m²`;
      break;
    case "weight":
      if (body.weight === null) return { ...base, input, factor, manualReason: "体重がありません" };
      full = value * body.weight;
      basis = `${value} ${suffix} × ${body.weight} kg`;
      break;
    default:
      full = value;
      basis = `${value} ${suffix}`;
      break;
  }

  if (ratio !== 100) basis = `${basis} × ${ratio}%`;
  const { amount, capped } = dosedAmount(full, ratio, drug);
  const dosed = { ...base, amount, calculated: amount, full, basis, capped, gfr: usedGfr };
  // 力価は出せるが製剤数に直せない薬剤は、製剤数を手で入れる(力価は目安として出す)。
  return factor ? { ...dosed, input: "amount", factor } : { ...dosed, manualReason: noConversion };
}

/**
 * 率 100% の量に率と上限を当てる。上限値は「体格から計算しても超えない量」なので、率を掛けた**後**に
 * 当てる(減量したのに上限で戻る、ということが起きない。§7.6 B-1)。
 */
function dosedAmount(full: number, ratio: number, drug: RegimenDrug): { amount: string; capped: boolean } {
  const max = drug.dose_max !== null ? Number(drug.dose_max) : null;
  const amount = (full * ratio) / 100;
  const capped = max !== null && amount > max;
  return { amount: fmt(capped ? max : amount), capped };
}

/** 力価か製剤数の、画面に入っている量。 */
function enteredDose(plan: RegimenDrugPlan): string {
  return plan.input === "amount" ? plan.amount : plan.packs;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * 用量表の薬剤 1 件の投与量(1 日量)。表の 1 回量に用法の回数を掛ける(§8.35)。`level` が表に無ければ標準で出す。
 * 規格違いを組み合わせる薬は、段階の率を組の合計で比べ、使わない規格は量 0 の行にする。
 */
function planTableDose(
  step: RegimenStep,
  drug: RegimenDrug,
  body: RegimenBody,
  factors: DoseFactorMap,
  level: string,
): RegimenDrugPlan {
  const table = drug.dose_table;
  const standard = table?.levels[0]?.name;
  const factor = factors.get(drug.medicine_code)?.get(drug.dose_unit ?? "") ?? null;
  const base: RegimenDrugPlan = { ...blankPlan(drug), input: factor ? "amount" : "pack", factor };
  if (standard === undefined) return { ...base, manualReason: "用量表がありません" };

  const name = table?.levels.some((l) => l.name === level) ? level : standard;
  const planned = { ...base, level: name, basis: `用量表 ${name}` };
  const times = dailyTimesOf(step.usage_code);
  if (times === null) return { ...planned, manualReason: "用法から 1 日の回数が分かりません" };

  const single = singleDoseAt(table, name, body.bsa);
  if (single === null) {
    return { ...planned, manualReason: body.bsa === null ? "体表面積が出せません" : `用量表の「${name}」に量がありません` };
  }
  const totalAt = (l: string) =>
    sum(step.drugs.filter((d) => sharesDoseTable(d, drug)).map((d) => singleDoseAt(d.dose_table, l, body.bsa) ?? 0));
  const total = totalAt(name);
  if (total <= 0) return { ...planned, manualReason: `この体表面積では「${name}」を選べません` };

  const standardTotal = totalAt(standard);
  const ratio = standardTotal > 0 ? Math.max(1, Math.round((total / standardTotal) * 100)) : 100;
  const amount = fmt(single * times);
  const full = single > 0 ? (single * times * 100) / ratio : null;
  const dosed = { ...planned, amount, calculated: amount, full, ratio: String(ratio) };
  if (factor) return dosed;
  return single > 0 ? { ...dosed, manualReason: noConversionReason(base) } : { ...dosed, packs: "0" };
}

/** 薬剤 1 件の投与量。用量表の薬剤は段階(`level`)、それ以外は率で決まる。 */
export function planDose(
  step: RegimenStep,
  drug: RegimenDrug,
  body: RegimenBody,
  factors: DoseFactorMap,
  { ratio = 100, level = "" }: { ratio?: number; level?: string } = {},
): RegimenDrugPlan {
  return drug.dose_basis === "table"
    ? planTableDose(step, drug, body, factors, level)
    : planDrugDose(drug, body, factors, ratio);
}

/** 同じ用量表で一緒に動かす行(規格違い)。用量表でない薬剤は自分だけ。 */
export function doseGroupOf(drugs: RegimenDrugPlan[], plan: RegimenDrugPlan): RegimenDrugPlan[] {
  return drugs.filter((d) => d.drug.id === plan.drug.id || sharesDoseTable(d.drug, plan.drug));
}

/** 用量表の組ごとに行を置き換える。行の位置は動かさない。 */
function mapDoseGroups(
  drugs: RegimenDrugPlan[],
  change: (rows: RegimenDrugPlan[]) => RegimenDrugPlan[],
): RegimenDrugPlan[] {
  const changed = new Map<number, RegimenDrugPlan>();
  for (const plan of drugs) {
    if (plan.drug.dose_basis !== "table" || changed.has(plan.drug.id)) continue;
    for (const row of change(doseGroupOf(drugs, plan))) changed.set(row.drug.id, row);
  }
  return drugs.map((plan) => changed.get(plan.drug.id) ?? plan);
}

/** 量を手で決めた用量表の組。率は、組の合計が標準の合計の何 % か。 */
function manualDoseGroup(rows: RegimenDrugPlan[]): RegimenDrugPlan[] {
  const total = sum(rows.map((d) => Number(d.amount) || 0));
  const full = sum(rows.map((d) => d.full ?? 0));
  const ratio = total > 0 && full > 0 && !isRounding(total, full) ? Math.max(1, Math.round((total / full) * 100)) : 100;
  // 製剤数で入れる行は力価の合計を比べられないので、率を変えない。
  const comparable = rows.every((d) => d.input === "amount");
  return rows.map((d) => ({
    ...d,
    level: "",
    calculated: d.amount,
    ratio: comparable ? String(ratio) : d.ratio,
  }));
}

/** 規格違いの組のうち、いまの量では使わない規格の行か。オーダーにも休薬にもしない。 */
export function isUnusedStrength(drugs: RegimenDrugPlan[], plan: RegimenDrugPlan): boolean {
  const entered = enteredDose(plan);
  if (plan.drug.dose_basis !== "table" || entered.trim() === "" || Number(entered) !== 0) return false;
  return doseGroupOf(drugs, plan).some((d) => Number(enteredDose(d)) > 0);
}

/** 用量表の段階の選択肢。いまの体表面積で量の無い段階は選べない。 */
export function doseLevelOptions(
  { step, drugs }: RegimenStepPlan,
  plan: RegimenDrugPlan,
  body: RegimenBody,
): { name: string; available: boolean }[] {
  const group = doseGroupOf(drugs, plan);
  return (plan.drug.dose_table?.levels ?? []).map(({ name }) => ({
    name,
    available:
      dailyTimesOf(step.usage_code) !== null &&
      group.some((d) => (singleDoseAt(d.drug.dose_table, name, body.bsa) ?? 0) > 0),
  }));
}

/** 用量表の段階を選ぶ。規格違いの行も同じ段階にする。 */
export function withDoseLevel(
  plan: RegimenStepPlan,
  drugIndex: number,
  level: string,
  body: RegimenBody,
  factors: DoseFactorMap,
): RegimenStepPlan {
  const group = new Set(doseGroupOf(plan.drugs, plan.drugs[drugIndex]));
  return {
    ...plan,
    drugs: plan.drugs.map((d) =>
      group.has(d) ? { ...planTableDose(plan.step, d.drug, body, factors, level), withheld: d.withheld } : d,
    ),
  };
}

/** 力価を直接直す。用量表の薬剤は段階から外れ、規格違いの行も含めて率を出し直す。 */
export function withDoseAmount(plan: RegimenStepPlan, drugIndex: number, amount: string): RegimenStepPlan {
  const target = plan.drugs[drugIndex].drug;
  const drugs = plan.drugs.map((d, i) => (i === drugIndex ? { ...d, amount } : d));
  if (target.dose_basis !== "table") return { ...plan, drugs };
  return {
    ...plan,
    drugs: mapDoseGroups(drugs, (rows) => (rows.some((d) => d.drug.id === target.id) ? manualDoseGroup(rows) : rows)),
  };
}

/** 薬剤を休薬にする / 戻す。規格違いの行も一緒に動かす。 */
export function withWithheld(plan: RegimenStepPlan, drugIndex: number, withheld: boolean): RegimenStepPlan {
  const group = new Set(doseGroupOf(plan.drugs, plan.drugs[drugIndex]));
  return { ...plan, drugs: plan.drugs.map((d) => (group.has(d) ? { ...d, withheld } : d)) };
}

/**
 * 投与率を変えた薬剤。その行の率 100% の量(引き継いだ行は前クールの量から戻した値)に率を掛け直す。
 * 入力途中の文字列(空欄・「8」)はそのまま持ち、量は 100% として出す。
 */
export function withDoseRatio(plan: RegimenDrugPlan, ratio: string): RegimenDrugPlan {
  if (plan.full === null) return { ...plan, ratio };
  const { amount, capped } = dosedAmount(plan.full, enteredRatio(ratio), plan.drug);
  // 換算を持たない薬剤の製剤数は、目安の力価が変わるので入れ直してもらう。
  return { ...plan, ratio, amount, calculated: amount, capped, packs: plan.input === "pack" ? "" : plan.packs };
}

// ---- 適用の入力値 ----

export interface RegimenStepPlan {
  step: RegimenStep;
  drugs: RegimenDrugPlan[];
}

/** 休薬の薬剤と使わない規格を除いた、実際に投与するステップ。薬剤がすべて休薬のステップは無くなる。 */
export function administeredSteps(steps: RegimenStepPlan[]): RegimenStepPlan[] {
  return steps
    .map((plan) => ({ ...plan, drugs: plan.drugs.filter((d) => !d.withheld && !isUnusedStrength(plan.drugs, d)) }))
    .filter((plan) => plan.drugs.length > 0);
}

/** 休薬にした薬剤があるか。 */
export function hasWithheldDrug(steps: RegimenStepPlan[]): boolean {
  return steps.some((plan) => plan.drugs.some((d) => d.withheld));
}

export interface RegimenApplyValues {
  /** 登録する最初のクールの Day 1。 */
  startDate: string;
  /** 登録する最初のクール番号(新規適用は 1、追加登録は続き)。 */
  firstCycle: number;
  /** 今回登録するクール数。 */
  cycleCount: string;
  /** 予定クール数(新規適用のときヘッダに焼く)。空は継続。 */
  plannedCycles: string;
  setting: PrescriptionSetting;
  /** 注射区分(注射ステップがあるとき)。 */
  injectionCategory: string;
  /** 処方区分(内服ステップがあるとき)。 */
  prescriptionCategory: string;
  problem: ProblemRef | null;
  height: string;
  weight: string;
  /** Calvert 式に使う GFR(mL/分)。AUC の薬剤があるレジメンでだけ使う。 */
  gfr: string;
  /** GFR の出どころ。手で直したら "manual" になり、体格を変えても追随しない。 */
  gfrSource: GfrSource;
  comment: string;
  /** 減量した理由(そのクールの日オーダーに焼く)。減量していなければ空。 */
  reductionReason: string;
  /** 休薬した理由(そのクールの日オーダーに焼く)。休薬が無ければ焼かない。 */
  withheldReason: string;
  /** 前クールと同じ量で出しているか(次クール登録のみ。§7.6 B-2)。 */
  carryOver: boolean;
  steps: RegimenStepPlan[];
}

export type GfrSource = "ccr" | "egfr" | "manual";

export const GFR_SOURCE_OPTIONS: { code: GfrSource; display: string }[] = [
  { code: "ccr", display: "CCr(Cockcroft-Gault)" },
  { code: "egfr", display: "eGFR(補正なしに換算)" },
  { code: "manual", display: "手入力" },
];

/** 入力値から Calvert 式に使う GFR。 */
export function gfrOf(values: Pick<RegimenApplyValues, "gfr">): number | null {
  const value = Number(values.gfr);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** 投与量の計算に使う、フォームに入っている体格と GFR。 */
export function regimenBodyOf(
  values: Pick<RegimenApplyValues, "height" | "weight" | "gfr"> & { gfrSource?: GfrSource },
): RegimenBody {
  return { bsa: bsaOf(values), weight: Number(values.weight) || null, gfr: gfrOf(values), gfrSource: values.gfrSource };
}

/** 投与量の拡張に残した、登録したときの記録。 */
interface RegimenDoseRecord {
  ratio: number;
  /** 力価。製剤数で入れた薬剤は null。 */
  amount: number | null;
  unit: string;
  /** 製剤数。 */
  packs: number | null;
  /** 用量表の段階の名前。量を手で決めたときと、用量表でない薬剤は空。 */
  level: string;
  /** AUC の量を出した GFR。AUC 以外の薬剤と、記録の無いオーダーは null。 */
  gfr: RegimenGfr | null;
}

/** 前クールの投与量(薬剤 1 件ぶん)。 */
export interface PreviousDose extends RegimenDoseRecord {
  /** レジメンマスタの薬剤 id。 */
  drugId: number;
  medicineCode: string;
  /** オーダーに載っている量(指示の実体)。登録の後に編集していれば記録の量と違う。休薬した薬剤は null。 */
  ordered: { value: number; unit: string } | null;
  /** そのクールで休薬していたか。次のクールも休薬で始める(§8.32)。 */
  withheld: boolean;
}

/** 入力値から体表面積。 */
export function bsaOf(values: Pick<RegimenApplyValues, "height" | "weight">): number | null {
  return bodySurfaceArea(Number(values.height) || null, Number(values.weight) || null);
}

/**
 * ステップの薬剤をすべて算出する。`previous` を渡すと**前クールと同じ量**で出す
 * (§7.6 B-2)。渡さなければそのときの体格から率 100% で出す。
 */
export function planSteps(
  regimen: RegimenDetail,
  body: RegimenBody,
  factors: DoseFactorMap,
  previous?: Pick<PreviousCycle, "doses"> | null,
): RegimenStepPlan[] {
  const matched = matchPreviousDoses(regimen, previous?.doses ?? []);
  return regimen.steps.map((step) => {
    const doses = dosesByStrength(step, matched);
    const drugs = step.drugs.map((drug) => {
      const prev = doses.get(drug.id);
      const plan = planDose(step, drug, body, factors, prev);
      return prev ? { ...carryOverDose(plan, prev, factors), withheld: prev.withheld } : plan;
    });
    return { step, drugs: mapDoseGroups(drugs, (rows) => carryOverGroup(rows, doses)) };
  });
}

/** 前クールの編集で用量表の別の規格に替えていれば、その規格の行に当て直す。 */
export function dosesByStrength(step: RegimenStep, matched: Map<number, PreviousDose>): Map<number, PreviousDose> {
  const doses = new Map(matched);
  for (const drug of step.drugs) {
    const prev = matched.get(drug.id);
    if (!prev || prev.medicineCode === drug.medicine_code) continue;
    const target = step.drugs.find((d) => sharesDoseTable(d, drug) && d.medicine_code === prev.medicineCode);
    if (!target || doses.has(target.id)) continue;
    doses.delete(drug.id);
    doses.set(target.id, { ...prev, level: "" });
  }
  return doses;
}

/**
 * 前クールの量を写した用量表の組を揃える。使わなかった規格には記録が無いので量 0 にし、標準量に戻さない。
 * 片方の規格だけを編集で消していれば、休薬ではなく使わない規格として扱う。
 */
function carryOverGroup(rows: RegimenDrugPlan[], doses: Map<number, PreviousDose>): RegimenDrugPlan[] {
  const recorded = rows.filter((d) => doses.has(d.drug.id));
  if (recorded.length === 0) return rows;
  const given = recorded.filter((d) => !d.withheld);
  const withheld = given.length === 0;
  const used = withheld ? recorded : given;
  const { level } = used[0];
  const carried = rows.map((d) =>
    used.includes(d)
      ? d
      : {
          ...d,
          amount: "0",
          calculated: "0",
          packs: "0",
          full: recorded.includes(d) ? d.full : null,
          manualReason: "",
          ratio: used[0].ratio,
          level,
          carried: true,
          withheld,
        },
  );
  const sameLevel = level !== "" && used.length === recorded.length && used.every((d) => d.level === level);
  return sameLevel ? carried : manualDoseGroup(carried);
}

/**
 * 前クールの量をレジメンの薬剤 id に対応づける。マスタを作り直して id が変わった薬剤だけは医薬品コードで引く
 * (§8.13 N-2)。同じ医薬品が複数のステップにあるとき(mFOLFOX6 の 5-FU 急速静注と持続点滴)は RP の順に当てるが、
 * 片方を編集で消していると数が合わず、持続点滴の量を急速静注に入れてしまうので当てない。
 */
export function matchPreviousDoses(regimen: RegimenDetail, doses: PreviousDose[]): Map<number, PreviousDose> {
  const matched = new Map<number, PreviousDose>();
  const drugs = regimen.steps.flatMap((step) => step.drugs);
  const ids = new Set(drugs.map((drug) => drug.id));
  for (const dose of doses) if (ids.has(dose.drugId)) matched.set(dose.drugId, dose);
  const orphans = doses.filter((dose) => !ids.has(dose.drugId));
  for (const code of new Set(orphans.map((dose) => dose.medicineCode))) {
    const candidates = orphans.filter((dose) => dose.medicineCode === code);
    const targets = drugs.filter((drug) => drug.medicine_code === code && !matched.has(drug.id));
    if (candidates.length !== targets.length) continue;
    targets.forEach((drug, i) => matched.set(drug.id, candidates[i]));
  }
  return matched;
}

/** 量を力価の単位に直す。換算マスタに無い単位は製剤数とみなす(`toMilliliters` と同じ)。換算できなければ null。 */
export function toAmountUnit(
  value: number,
  unit: string,
  medicineCode: string,
  target: string,
  factors: DoseFactorMap,
): number | null {
  if (unit === target) return value;
  const byUnit = factors.get(medicineCode);
  const factor = byUnit?.get(target);
  return factor ? (value / (byUnit?.get(unit) ?? 1)) * factor : null;
}

/**
 * 前クールの投与量を写す。率だけでなく**力価そのもの**を引き継ぐ(端数調整や手入力をそのまま持ち越すため)。
 * 登録の後に編集した量は、オーダーに載っている方を採り、率もそれに合わせる。単位を換算できなければ
 * 率だけを引き継いで、量は今の体格から出した値を残す(単位違いの数字をそのまま入れる方が危ない)。
 */
function carryOverDose(plan: RegimenDrugPlan, prev: PreviousDose, factors: DoseFactorMap): RegimenDrugPlan {
  const withRatio = (from: number | null, to: number) => {
    if (!hasDoseRatio(plan.drug)) return 100;
    return from ? scaleRatio(prev.ratio, from, to) : prev.ratio;
  };
  const table = plan.drug.dose_basis === "table";
  // 表に残っている段階だけを引き継ぐ。
  const level = table && prev.level === plan.level ? prev.level : "";
  if (plan.input === "pack") {
    // 換算を持たない薬剤。力価の単位で載っている量は製剤数に直せない。
    const ordered = prev.ordered && prev.ordered.unit !== plan.unit ? prev.ordered.value : null;
    const packs = ordered ?? prev.packs;
    if (packs === null) return plan;
    const ratio = String(withRatio(prev.packs, packs));
    const rated = table ? { ...plan, ratio, manualReason: "" } : withDoseRatio(plan, ratio);
    return { ...rated, packs: fmt(packs), level: packs === prev.packs ? level : "", carried: true, gfr: prev.gfr };
  }
  const recorded =
    prev.amount !== null ? toAmountUnit(prev.amount, prev.unit, prev.medicineCode, plan.unit, factors) : null;
  const ordered = prev.ordered
    ? toAmountUnit(prev.ordered.value, prev.ordered.unit, prev.medicineCode, plan.unit, factors)
    : null;
  // 製剤数で載っている量は小数 2 位までに丸めてあるので、製剤数にして同じなら記録の力価を採る。
  const samePacks =
    prev.ordered?.unit !== prev.unit &&
    recorded !== null &&
    ordered !== null &&
    plan.factor !== null &&
    fmt(recorded / plan.factor) === fmt(ordered / plan.factor);
  const amount = samePacks ? recorded : (ordered ?? recorded);
  if (!amount) {
    // 段階の分からない用量表は率だけから量を出せないので、標準量にせず入れ直してもらう。
    return table && !level
      ? { ...plan, amount: "", calculated: "", level, manualReason: "前クールの量が分かりません" }
      : plan;
  }
  const ratio = withRatio(recorded, amount);
  return {
    ...plan,
    amount: fmt(amount),
    calculated: fmt(amount),
    full: (amount * 100) / ratio,
    ratio: String(ratio),
    level: recorded !== null && fmt(amount) === fmt(recorded) ? level : "",
    capped: false,
    manualReason: "",
    carried: true,
    gfr: prev.gfr,
  };
}

/**
 * 体格・GFR を変えたあとの投与量。**率は保ったまま**量だけを出し直す。量を直接直していた薬剤も、その割合を
 * 率として持ち越す。変えた値が量に効かない薬剤(固定量・補液など)は、直した量も含めてそのまま残す。
 *
 * 前クールの量を写した行は動かさない。`release`(「いまの体格で出し直す」)なら、その行も率を保って出し直す。
 *
 * 用量表の薬剤は率ではなく段階を保つ。手で決めた量には段階が無いので動かさず、`release` でも減らした量は残す
 * (標準量に戻さない)。
 */
export function replanSteps(
  steps: RegimenStepPlan[],
  body: RegimenBody,
  factors: DoseFactorMap,
  { release = false }: { release?: boolean } = {},
): RegimenStepPlan[] {
  return steps.map((plan) => ({
    ...plan,
    drugs: plan.drugs.map((d) => {
      if (d.carried && !release) return d;
      const table = d.drug.dose_basis === "table";
      if (table && d.level === "" && (!release || ratioOf(d) < 100)) return d;
      const next = {
        ...planDose(plan.step, d.drug, body, factors, { ratio: ratioOf(d), level: d.level }),
        withheld: d.withheld,
      };
      return !table && !d.carried && next.full === d.full ? { ...d, gfr: next.gfr } : next;
    }),
  }));
}

/**
 * 標準量(いまの体格・率 100%・上限の適用後)を大きく上回る薬剤と、上限値を超える薬剤の警告。桁の打ち間違いと、
 * 前クールの量を引き継いだまま体格や腎機能が落ちた場合を拾う。標準量を出せない薬剤は判定しない。
 * 用量表の規格違いは合計で比べ、先頭の行に出す。
 *
 * AUC の量を引き継いだ行は、減量していて標準量に届かないときも、GFR の変化を知らせる(`carriedGfrNotice`)。
 */
export function regimenDoseAdvisories(
  steps: RegimenStepPlan[],
  body: RegimenBody,
  factors: DoseFactorMap,
): Advisory[] {
  return steps.flatMap(({ step, drugs }, rp) =>
    drugs.flatMap((plan, line): Advisory[] => {
      if (plan.withheld) return [];
      const group = doseGroupOf(drugs, plan);
      if (group[0] !== plan) return [];
      const standards = group.map((d) => planDose(step, d.drug, body, factors));
      const over =
        plan.drug.dose_basis === "table" ? overTableDoseMessage(group, standards) : overDoseMessage(plan, standards[0]);
      const notice = carriedGfrNotice(plan, body.gfr ?? null);
      const message = over || notice?.message;
      if (!message) return [];
      return [
        {
          key: advisoryKey("regimen-dose", plan.drug.id),
          kind: "regimen-dose",
          severity: severityOf("regimen-dose", Boolean(over) || Boolean(notice?.changed)),
          message,
          scope: { rp, line },
        },
      ];
    }),
  );
}

/**
 * 引き継いだ AUC の量が、いまの GFR に合っているかの注意。前クールの GFR で出した量と、いまの GFR で出す量が
 * `DOSE_OVER_TOLERANCE` 以上違えば確認を求め、いまの GFR が分からなければ表示だけする。
 */
function carriedGfrNotice(plan: RegimenDrugPlan, gfr: number | null): { message: string; changed: boolean } | null {
  if (plan.drug.dose_basis !== "auc" || !plan.carried) return null;
  const name = plan.drug.resolved_name ?? plan.drug.medicine_code;
  if (gfr === null) {
    return { message: `GFR が出せないため、${name} の量がいまの腎機能に合うか確かめられません`, changed: false };
  }
  if (!plan.gfr) return null;
  const change = (gfr + CALVERT_ADD) / (plan.gfr.value + CALVERT_ADD) - 1;
  if (Math.abs(change) < DOSE_OVER_TOLERANCE) return null;
  return {
    message: `${name} の量は前クールの GFR ${plan.gfr.value} mL/分で出したものです(いまは ${gfr} mL/分)`,
    changed: true,
  };
}

/** 標準量を大きく上回る量の文。上回っていなければ空。 */
function overStandardMessage(name: string, value: number, base: number, unit: string): string {
  if (!(base > 0) || !(value > base * (1 + DOSE_OVER_TOLERANCE))) return "";
  return `${name} の投与量 ${fmt(value)} ${unit} が標準量 ${fmt(base)} ${unit} の ${Math.round((value / base) * 100)}% です`;
}

function overTableDoseMessage(group: RegimenDrugPlan[], standards: RegimenDrugPlan[]): string {
  if (group.some((d) => d.input !== "amount")) return "";
  const used = group.filter((d) => Number(d.amount) > 0);
  const name = used.map((d) => d.drug.resolved_name ?? d.drug.medicine_code).join("・");
  const base = sum(standards.map((d) => Number(d.amount) || 0)) || sum(group.map((d) => d.full ?? 0));
  return overStandardMessage(name, sum(used.map((d) => Number(d.amount))), base, group[0].unit);
}

function overDoseMessage(plan: RegimenDrugPlan, standard: RegimenDrugPlan): string {
  const byAmount = plan.input === "amount";
  // 換算を持たない薬剤は、製剤数が基準のときだけ比べられる。
  if (!byAmount && hasDoseRatio(plan.drug)) return "";
  const value = Number(byAmount ? plan.amount : plan.packs);
  const unit = byAmount ? plan.unit : plan.packUnit;
  const name = plan.drug.resolved_name ?? plan.drug.medicine_code;
  const max = hasDoseRatio(plan.drug) && plan.drug.dose_max !== null ? Number(plan.drug.dose_max) : null;
  if (max !== null && value > max) return `${name} の投与量 ${value} ${unit} が上限 ${max} ${unit} を超えています`;
  const base = Number(byAmount ? standard.amount : standard.packs) || (plan.full ?? 0);
  return overStandardMessage(name, value, base, unit);
}

/** 標準量から減らした薬剤があるか。減量理由の入力欄を出すかどうかの判定に使う。 */
export function hasReducedDose(values: Pick<RegimenApplyValues, "steps">): boolean {
  return administeredSteps(values.steps).some((plan) => plan.drugs.some((d) => ratioOf(d) < 100));
}

export function regimenHasInjection(regimen: RegimenDetail): boolean {
  return regimen.steps.some((s) => s.usage_type !== "oral");
}

/** AUC(Calvert 式)で量を出す薬剤があるか。GFR の入力欄を出すかの判定。 */
export function regimenHasAuc(regimen: RegimenDetail): boolean {
  return regimen.steps.some((s) => s.drugs.some((d) => d.dose_basis === "auc"));
}

export function regimenHasOral(regimen: RegimenDetail): boolean {
  return regimen.steps.some((s) => s.usage_type === "oral");
}

/** 適用の入力を検証する。問題なければ null。 */
export function validateRegimenApply(values: RegimenApplyValues, regimen: RegimenDetail): string | null {
  if (!values.startDate) return "開始日(Day 1)を入力してください";
  const count = Number(values.cycleCount);
  if (!Number.isInteger(count) || count < 1) return "登録するクール数は 1 以上の整数で入力してください";
  if (count > MAX_REGIMEN_CYCLES_AT_ONCE) return `一度に登録できるのは ${MAX_REGIMEN_CYCLES_AT_ONCE} クールまでです`;
  if (values.plannedCycles.trim() !== "") {
    const planned = Number(values.plannedCycles);
    if (!Number.isInteger(planned) || planned < 1) return "予定クール数は 1 以上の整数で入力してください";
  }
  if (!values.setting) return "入外区分を選択してください";
  const steps = administeredSteps(values.steps);
  if (steps.length === 0) return "すべての薬剤が休薬になっています";
  if (steps.some((plan) => plan.step.usage_type !== "oral") && !values.injectionCategory) {
    return "注射区分を選択してください";
  }
  if (steps.some((plan) => plan.step.usage_type === "oral") && !values.prescriptionCategory) {
    return "処方区分を選択してください";
  }
  const cycleDays = (regimen.treatment_days ?? 0) + (regimen.rest_days ?? 0);
  if (count > 1 && cycleDays <= 0) return "1 クールの日数が無いレジメンは 1 クールずつ登録してください";
  for (const plan of steps) {
    if (plan.step.usage_type === "oral" && !plan.step.usage) {
      return `ステップ「${plan.step.name || "内服"}」の用法がマスタにありません`;
    }
    for (const d of plan.drugs) {
      const name = d.drug.resolved_name ?? d.drug.medicine_code;
      const entered = enteredDose(d);
      const value = Number(entered);
      if (entered.trim() === "" || !Number.isFinite(value) || value <= 0) {
        return `${name} の投与量を入力してください`;
      }
      // 力価で入れていても、オーダーに載るのは製剤数(換算できないと保存できない)。
      if (Number(planPacks(d)) <= 0) return `${name} の投与量を製剤数に換算できません`;
    }
  }
  return null;
}

// ---- FHIR の組み立て ----

/**
 * オーダーに載せる薬剤。`unit_name` は**投与量の単位**として `doseQuantity.unit` に写るので、
 * 力価で出す薬剤は力価の単位(mg)、製剤数で出す薬剤は薬価算定単位(瓶)を入れる。
 */
function medicineOf(drug: RegimenDrug, unitName: string | null): Medicine {
  return {
    id: 0,
    medicine_code: drug.medicine_code,
    name: drug.resolved_name ?? drug.medicine_code,
    name_kana: null,
    unit_code: null,
    unit_name: unitName,
    dosage_form: drug.dosage_form,
    injection_volume: null,
    yakka_code: null,
    price: null,
    generic_name_description: null,
    abolished_on: null,
    yakko_code: null,
    yakko_name: null,
    yj_code: drug.yj_code,
  };
}

function medicineLines(plan: RegimenStepPlan): MedicineLineValues[] {
  return plan.drugs.map((d) => ({
    // ［決定］保存は**力価**(148.75 mg)。指示の実体が力価で、カード・実施入力・帳票は
    // `doseQuantity.unit` を尊重して出す。製剤数は払出で換算マスタから出す
    // (`doseConversionHelpers`)。換算を持たない薬剤だけ製剤数のまま。
    medicine: medicineOf(d.drug, d.input === "amount" ? d.unit : d.packUnit),
    dose: enteredDose(d),
    // 内服は量に力価区分を付ける(`buildDosage`)。補液を容量で入れたものは力価ではない。
    potency: d.input === "amount" && isPotencyConversion(d.unit, d.packUnit),
    comment: planNote(d),
  }));
}

/**
 * マスタの点滴時間(分)を用法コメントに添える。注射のフォームの「投与時間」は総投与量から
 * 投与速度を出すための画面内の値で FHIR には残らない(残るのは速度と開始・終了時刻)ので、
 * 時間そのものは文字で運ぶ(§8.13 N-8)。46 時間の持続点滴のように選択肢に無い長さも書ける。
 */
function infusionNote(step: RegimenStep): string {
  if (step.usage_type !== "drip" || !step.infusion_minutes) return "";
  const hours = step.infusion_minutes / 60;
  const hoursLabel = Number.isInteger(hours) ? `${hours} 時間` : Number.isInteger(hours * 2) ? `${hours} 時間` : "";
  return `点滴時間 ${step.infusion_minutes} 分${hoursLabel ? `(${hoursLabel})` : ""}`;
}

/** ステップの見出し・点滴時間・器材・注意を用法コメントにまとめる(注射箋・ラベルに出る)。 */
function stepComment(step: RegimenStep): string {
  return [step.name, infusionNote(step), step.device_note ? `器材: ${step.device_note}` : "", step.note]
    .filter((s): s is string => Boolean(s))
    .join(" / ");
}

export function injectionRpOf(plan: RegimenStepPlan): InjectionRpValues {
  const step = plan.step;
  return {
    usageType: step.usage_type === "drip" ? "drip" : "one-shot",
    routeCode: step.route_code ?? "",
    siteCode: "",
    methodCode: step.method_code ?? "",
    lineCode: step.line_code ?? "",
    // 速度はマスタの値。点滴時間はフォーム内だけの値なので用法コメントに書く(`infusionNote`)。
    // 投与時刻は病棟・化学療法室が決めるもの(予約 §7.6 D-3)で、オーダーには載せない。
    rate: step.rate ? String(Number(step.rate)) : "",
    infusionHours: "",
    times: [],
    usageComment: stepComment(step),
    medicines: medicineLines(plan),
  };
}

export function oralRpOf(plan: RegimenStepPlan): RpValues {
  const step = plan.step;
  const usage: MedicineUsage | null = step.usage ?? null;
  return {
    usage,
    doseDays: step.dose_days ? String(step.dose_days) : "",
    doseCount: "",
    usageComment: stepComment(step),
    medicines: medicineLines(plan),
  };
}

/** 減量理由を書かずに減量したときに焼く文。一覧の「減量」の印は、理由があるときだけ出る。 */
const REDUCTION_WITHOUT_REASON = "理由の記載なし";

interface StampRef {
  headerReference: string;
  instanceId: string;
  cycle: number;
  day: number;
  code: string;
  name: string;
  /** そのクールの減量理由。空なら焼かない。 */
  reduction: string;
  /** そのクールで休薬した薬剤と理由。 */
  withheld: WithheldDrug[];
  withheldReason: string;
  body: RegimenCycleBody | null;
}

function regimenOrderExtension(ref: StampRef): fhir4.Extension {
  return {
    url: REGIMEN_ORDER_EXT_URL,
    extension: [
      { url: "regimen", valueReference: { reference: ref.headerReference } },
      { url: "cycle", valueInteger: ref.cycle },
      { url: "day", valueInteger: ref.day },
      { url: "code", valueString: ref.code },
      { url: "name", valueString: ref.name },
      ...(ref.reduction ? [{ url: "reduction", valueString: ref.reduction }] : []),
      ...ref.withheld.map(withheldExtension),
      ...(ref.withheld.length > 0 && ref.withheldReason
        ? [{ url: "withheldReason", valueString: ref.withheldReason }]
        : []),
      ...(ref.body ? bodyExtensionParts(ref.body) : []),
    ],
  };
}

/** 投与量の記録と、どの薬剤をどの体表面積で出したか。 */
type DrugDoseRecord = RegimenDoseRecord & { drugId: number; bsa: number | null };

/** 画面の 1 行から、登録する量の記録。 */
function planDoseRecord(plan: RegimenDrugPlan, bsa: number | null): DrugDoseRecord {
  const positive = (value: string) => (Number(value) > 0 ? Number(value) : null);
  return {
    drugId: plan.drug.id,
    ratio: ratioOf(plan),
    bsa,
    amount: positive(plan.amount),
    unit: plan.unit,
    packs: positive(planPacks(plan)),
    level: plan.level,
    gfr: plan.gfr,
  };
}

function doseRecordParts(record: DrugDoseRecord): fhir4.Extension[] {
  return [
    { url: "drug", valueInteger: record.drugId },
    { url: "ratio", valueDecimal: record.ratio },
    ...(record.bsa !== null ? [{ url: "bsa", valueDecimal: record.bsa }] : []),
    ...(record.amount !== null ? [{ url: "amount", valueDecimal: record.amount }] : []),
    ...(record.amount !== null && record.unit ? [{ url: "unit", valueString: record.unit }] : []),
    ...(record.packs !== null ? [{ url: "packs", valueDecimal: record.packs }] : []),
    ...(record.level ? [{ url: "level", valueString: record.level }] : []),
    ...(record.gfr
      ? [
          { url: "gfr", valueDecimal: record.gfr.value },
          { url: "gfrSource", valueCode: record.gfr.source },
        ]
      : []),
  ];
}

function doseRecordOf(ext: fhir4.Extension): DrugDoseRecord | null {
  const drugId = extInt(ext, "drug");
  if (drugId === null) return null;
  const gfr = extDecimal(ext, "gfr");
  return {
    drugId,
    ratio: extDecimal(ext, "ratio") ?? 100,
    amount: extDecimal(ext, "amount"),
    unit: extString(ext, "unit"),
    packs: extDecimal(ext, "packs"),
    level: extString(ext, "level"),
    bsa: extDecimal(ext, "bsa"),
    gfr: gfr !== null ? { value: gfr, source: gfrSourceOf(extString(ext, "gfrSource")) } : null,
  };
}

function gfrSourceOf(code: string): GfrSource {
  return GFR_SOURCE_OPTIONS.find((o) => o.code === code)?.code ?? "manual";
}

/** 「GFR 88 mL/分（CCr）」。 */
export function regimenGfrLabel(gfr: RegimenGfr): string {
  return `GFR ${gfr.value} mL/分（${{ ccr: "CCr", egfr: "eGFR", manual: "手入力" }[gfr.source]}）`;
}

/**
 * 薬剤 1 件の投与量を MedicationRequest に焼く。レジメンマスタの薬剤 id を一緒に
 * 持たせて、クールをまたいでも取り違えないようにする。体表面積は登録したときの値で、
 * 累積投与量(mg/m²)をオーダーごとの体格で積算するのに使う(§8.23)。
 */
function regimenDoseExtension(record: DrugDoseRecord): fhir4.Extension {
  return { url: REGIMEN_DOSE_EXT_URL, extension: doseRecordParts(record) };
}

/** 薬剤 1 件の投与量の拡張を読む。レジメンから出たオーダーでなければ null。 */
export function regimenDoseOf(mr: fhir4.MedicationRequest): DrugDoseRecord | null {
  const ext = mr.extension?.find((e) => e.url === REGIMEN_DOSE_EXT_URL);
  return ext ? doseRecordOf(ext) : null;
}

/** 画面で休薬にした薬剤。 */
function withheldDrugsOfPlans(steps: RegimenStepPlan[], bsa: number | null): WithheldDrug[] {
  return steps.flatMap(({ step, drugs }) =>
    drugs
      .filter((plan) => plan.withheld && !isUnusedStrength(drugs, plan))
      .map((plan) => ({
        ...planDoseRecord(plan, bsa),
        medicineCode: plan.drug.medicine_code,
        name: plan.drug.resolved_name ?? plan.drug.medicine_code,
        days: step.days,
      })),
  );
}

/** オーダーに載っている量(日数を持つ内服は 1 日量)。 */
export function orderedDoseOf(mr: fhir4.MedicationRequest): PreviousDose["ordered"] {
  const dosage = mr.dosageInstruction?.[0];
  const value = orderedDose(prescriptionDoseOf(dosage));
  return value ? { value, unit: prescriptionDoseUnitOf(dosage) ?? "" } : null;
}

function medicineCodeOf(mr: fhir4.MedicationRequest): string {
  return codingBySystem(mr.medicationCodeableConcept?.coding, MEDICINE_CODE_SYSTEM)?.code ?? "";
}

/**
 * 日オーダーの MedicationRequest に投与量の拡張を焼く。RP 番号と RP 内の順で薬剤に
 * 引き当てる(`buildCycleEntries` が RP の並びをステップの並びと一致させている)。
 */
function stampRegimenDrugs(
  entries: fhir4.BundleEntry[],
  plans: RegimenStepPlan[],
  bsa: number | null,
): fhir4.BundleEntry[] {
  return entries.map((entry) => {
    const resource = entry.resource;
    if (resource?.resourceType !== "MedicationRequest") return entry;
    const mr = resource as fhir4.MedicationRequest;
    const rp = Number(identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0");
    const order = Number(identifierValue(mr, ORDER_IN_RP_SYSTEM) ?? "0");
    const plan = plans[rp - 1]?.drugs[order - 1];
    if (!plan) return entry;
    return {
      ...entry,
      resource: { ...mr, extension: [...(mr.extension ?? []), regimenDoseExtension(planDoseRecord(plan, bsa))] },
    };
  });
}

/**
 * 日オーダーのヘッダにレジメンの印を焼く。注射の束ね(requisition と series 拡張)は
 * レジメンが担うので落とし、requisition を適用 1 件の uuid に差し替える。
 */
function stampRegimenOrder(entries: fhir4.BundleEntry[], ref: StampRef): fhir4.BundleEntry[] {
  return entries.map((entry) => {
    if (!isHeaderEntry(entry)) return entry;
    const sr = entry.resource;
    return {
      ...entry,
      resource: {
        ...sr,
        requisition: { system: REGIMEN_INSTANCE_SYSTEM, value: ref.instanceId },
        extension: [
          ...(sr.extension ?? []).filter(
            (e) =>
              e.url !== SERIES_START_EXT_URL &&
              e.url !== SERIES_SCHEDULE_EXT_URL &&
              e.url !== REGIMEN_ORDER_EXT_URL,
          ),
          regimenOrderExtension(ref),
        ],
      },
    };
  });
}

/** 同じ薬か。銘柄や規格だけを替えたもの(YJ コードの上 7 桁 = 成分が同じ)も同じとみなす。 */
function sameDrug(a: fhir4.MedicationRequest, b: fhir4.MedicationRequest): boolean {
  if (medicineCodeOf(a) !== "" && medicineCodeOf(a) === medicineCodeOf(b)) return true;
  const ingredient = (mr: fhir4.MedicationRequest) =>
    codingBySystem(mr.medicationCodeableConcept?.coding, YJ_CODE_SYSTEM)?.code?.slice(0, 7) ?? "";
  return ingredient(a).length === 7 && ingredient(a) === ingredient(b);
}

/**
 * 移動・編集で MedicationRequest を組み直すときに、投与量の拡張(`regimen-dose`)を写す。
 * フォーム(`parseInjectionForm`)は拡張を持たないので、写さないと日を動かしただけで
 * 減量の記録が消える。編集で量を変えていれば、拡張もその量に合わせる(`withOrderedDose`)。
 *
 * 行はリソースの id で引き当てる(RP を消したり並べ替えたりしても別の薬に付かない)。行を消して同じ薬を
 * 入れ直したときは id が変わるので、残った元の行から同じ薬を探す。別の薬に選び直した行には写さない。
 */
function carryRegimenDoses(
  entries: fhir4.BundleEntry[],
  originals: fhir4.MedicationRequest[],
): { entries: fhir4.BundleEntry[]; removed: fhir4.MedicationRequest[] } {
  const rest = sortByRp(originals).filter((mr) => regimenDoseOf(mr) !== null);
  const rows = entries.flatMap((entry) =>
    entry.resource?.resourceType === "MedicationRequest" ? [entry.resource as fhir4.MedicationRequest] : [],
  );
  const origins = new Map<fhir4.MedicationRequest, fhir4.MedicationRequest>();
  const claim = (row: fhir4.MedicationRequest, matches: (original: fhir4.MedicationRequest) => boolean) => {
    const index = rest.findIndex((original) => matches(original) && sameDrug(row, original));
    if (index >= 0) origins.set(row, rest.splice(index, 1)[0]);
  };
  for (const row of rows) claim(row, (original) => Boolean(row.id) && original.id === row.id);
  for (const row of rows) if (!origins.has(row)) claim(row, () => true);
  const rowIds = new Set(rows.map((row) => row.id));
  return {
    entries: entries.map((entry) => {
      const row = entry.resource as fhir4.MedicationRequest | undefined;
      const original = row && origins.get(row);
      const ext = original?.extension?.find((e) => e.url === REGIMEN_DOSE_EXT_URL);
      return row && ext ? { ...entry, resource: withOrderedDose(row, ext) } : entry;
    }),
    // 別の薬に選び直した行は、元の行の id を持ったまま残っている。
    removed: rest.filter((original) => !rowIds.has(original.id)),
  };
}

/**
 * 休薬していた薬剤を編集で足し直した行に、休薬する前の量の記録を写す。写した薬剤は、その日の休薬から外す。
 */
function resumeWithheldDrugs(
  entries: fhir4.BundleEntry[],
  ref: RegimenOrderRef,
): { entries: fhir4.BundleEntry[]; withheld: WithheldDrug[] } {
  const waiting = withheldOnDay(ref);
  const resumed = new Set<WithheldDrug>();
  const next = entries.map((entry) => {
    if (entry.resource?.resourceType !== "MedicationRequest") return entry;
    const row = entry.resource as fhir4.MedicationRequest;
    if (regimenDoseOf(row)) return entry;
    const drug = waiting.find((d) => !resumed.has(d) && d.medicineCode === medicineCodeOf(row));
    if (!drug) return entry;
    resumed.add(drug);
    return { ...entry, resource: withOrderedDose(row, regimenDoseExtension(drug)) };
  });
  const withheld = ref.withheld
    .map((drug) => (resumed.has(drug) ? { ...drug, days: drug.days.filter((day) => day !== ref.day) } : drug))
    .filter((drug) => drug.days.length > 0);
  return { entries: next, withheld };
}

/** 編集で行ごと消した薬剤。その日の休薬として残す。 */
function withheldByRemoval(removed: fhir4.MedicationRequest[], day: number): WithheldDrug[] {
  return removed.flatMap((mr) => {
    const record = regimenDoseOf(mr);
    if (!record) return [];
    const code = medicineCodeOf(mr);
    return [{ ...record, medicineCode: code, name: medicationNameOf(mr) || code, days: [day] }];
  });
}

/**
 * 投与量の拡張を付ける。オーダーに載っている量が記録と違えば、力価・製剤数・率と、薬剤コメントの
 * 製剤数の目安をその量に合わせる(実施計画書・薬剤部の監査が読む)。単位を替えた編集は換算が要るので記録の
 * まま残し、次クールの登録で換算して引き継ぐ(`carryOverDose`)。用量表の量から外れるので、段階の記録は落とす。
 */
function withOrderedDose(mr: fhir4.MedicationRequest, ext: fhir4.Extension): fhir4.MedicationRequest {
  const stamped = (dose: fhir4.Extension, note = mr.note): fhir4.MedicationRequest => ({
    ...mr,
    ...(note ? { note } : {}),
    extension: [...(mr.extension ?? []).filter((e) => e.url !== REGIMEN_DOSE_EXT_URL), dose],
  });
  const record = regimenDoseOf({ ...mr, extension: [ext] });
  const ordered = orderedDoseOf(mr);
  if (!record || !ordered || !record.amount || ordered.unit !== record.unit || ordered.value === record.amount) {
    return stamped(ext);
  }
  // 容量で入れる補液は、量を変えても減量ではない。
  const ratio =
    doseUnitKind(record.unit, "") === "volume" ? record.ratio : scaleRatio(record.ratio, record.amount, ordered.value);
  const packs = record.packs !== null ? round((record.packs * ordered.value) / record.amount, 2) : null;
  const values: Record<string, number | null> = { ratio, amount: ordered.value, packs };
  const next: fhir4.Extension = {
    ...ext,
    extension: ext.extension
      ?.filter((part) => part.url !== "level")
      .map((part) => {
        const value = values[part.url];
        return value == null ? part : { ...part, valueDecimal: value };
      }),
  };
  const comment = mr.note?.[0]?.text;
  if (!comment || record.packs === null || packs === null) return stamped(next);
  const text = replacePackNote(comment, { ...record, packs: record.packs }, { packs, ratio });
  return stamped(next, [{ ...mr.note![0], text }, ...mr.note!.slice(1)]);
}

/** 薬剤コメントの先頭にある製剤数の目安(`planNote` の「≒ 1.43 瓶（80%）」)を差し替える。書き換えてあれば触らない。 */
function replacePackNote(
  comment: string,
  from: { packs: number; ratio: number; level: string },
  to: { packs: number; ratio: number },
): string {
  const head = `≒ ${fmt(from.packs)} `;
  if (!comment.startsWith(head)) return comment;
  const plain = `≒ ${fmt(to.packs)} ${comment.slice(head.length).replace(ratioMark(from.ratio, from.level), "")}`;
  return plain.replace(/^≒ \S+ \S+/, (note) => `${note}${ratioMark(to.ratio)}`);
}

/** 保存済みの日オーダーの印(`regimenOrderOf`)から、組み直した entry に焼き直すための参照を作る。 */
function stampRefOf(ref: RegimenOrderRef): StampRef {
  return {
    headerReference: `ServiceRequest/${ref.regimenSrId}`,
    instanceId: ref.instanceId,
    cycle: ref.cycle,
    day: ref.day,
    code: ref.code,
    name: ref.name,
    reduction: ref.reduction,
    withheld: ref.withheld,
    withheldReason: ref.withheldReason,
    body: ref.body,
  };
}

/**
 * 通常の注射編集・処方編集で組み直した entry に、元のオーダーが持っていたレジメンの印
 * (`regimen-order` 拡張・requisition・薬剤の `regimen-dose`)を写す。レジメンの日オーダーで
 * なければ何もしない(手入力の注射・処方はそのまま)。
 *
 * フォーム(`parseInjectionForm` / `parsePrescriptionForm`)は拡張を持たないので、写さないと
 * 編集しただけで暦・治療歴・ワークリストの印から消え、減量の記録も失われる(§8.13 N-1)。
 * 当日に減らした量は次クールの「前クールと同じ量」に(§8.31)、行ごと消した薬剤は次クールの休薬に入る(§8.32)。
 */
export function preserveRegimenStamp(
  entries: fhir4.BundleEntry[],
  originalSr: fhir4.ServiceRequest,
  originalMrs: fhir4.MedicationRequest[],
): fhir4.BundleEntry[] {
  const ref = regimenOrderOf(originalSr);
  if (!ref) return entries;
  const carried = carryRegimenDoses(entries, originalMrs);
  const resumed = resumeWithheldDrugs(carried.entries, ref);
  const withheld = [...resumed.withheld, ...withheldByRemoval(carried.removed, ref.day)];
  const reduced = resumed.entries.some(
    ({ resource }) =>
      resource?.resourceType === "MedicationRequest" &&
      (regimenDoseOf(resource as fhir4.MedicationRequest)?.ratio ?? 100) < 100,
  );
  // 注射・処方の編集には減量理由の欄が無い。理由が無くても部門の一覧に減量の印を出す。
  const reduction = ref.reduction || (reduced ? REDUCTION_WITHOUT_REASON : "");
  return stampRegimenOrder(resumed.entries, stampRefOf({ ...ref, reduction, withheld }));
}

/**
 * 1 クールぶんの日オーダー。ステップの相対日を Day 1 の実日付から展開し、同じ日の
 * 注射ステップは 1 つの注射オーダー(RP = ステップ)、内服ステップは 1 つの処方にまとめる。
 */
function buildCycleEntries(
  values: RegimenApplyValues,
  regimen: RegimenDetail,
  cycle: number,
  day1: string,
  headerReference: string,
  instanceId: string,
  patientId: string,
  requester: OrderAttribution,
  authoredOn: string,
): fhir4.BundleEntry[] {
  // RP の並び = ステップの並び。投与量の拡張(`stampRegimenDrugs`)がこの順で薬剤に
  // 引き当てるので、値ではなく plan を積んで順を保つ。
  const injectionByDay = new Map<number, RegimenStepPlan[]>();
  const oralByDay = new Map<number, RegimenStepPlan[]>();
  for (const plan of administeredSteps(values.steps)) {
    for (const day of plan.step.days) {
      if (plan.step.usage_type === "oral") {
        oralByDay.set(day, [...(oralByDay.get(day) ?? []), plan]);
      } else {
        injectionByDay.set(day, [...(injectionByDay.get(day) ?? []), plan]);
      }
    }
  }

  const bsa = bsaOf(values);
  const withheld = withheldDrugsOfPlans(values.steps, bsa);
  const ref = (day: number): StampRef => ({
    headerReference,
    instanceId,
    cycle,
    day,
    code: regimen.regimen_code,
    name: regimen.name,
    // 出し直して標準量に戻したときは、引き継いだ理由をそのまま焼かない。
    reduction: hasReducedDose(values) ? values.reductionReason.trim() || REDUCTION_WITHOUT_REASON : "",
    withheld,
    withheldReason: values.withheldReason.trim(),
    body: cycleBodyOfValues(values),
  });
  const entries: fhir4.BundleEntry[] = [];
  const days = Array.from(new Set([...injectionByDay.keys(), ...oralByDay.keys()])).sort((a, b) => a - b);
  for (const day of days) {
    const date = addDays(day1, day - 1);
    const injectionPlans = injectionByDay.get(day);
    if (injectionPlans) {
      const injection: InjectionFormValues = {
        setting: values.setting,
        category: values.injectionCategory,
        startDate: date,
        endDate: date,
        schedule: DAILY_SCHEDULE,
        comment: values.comment,
        problem: values.problem,
        rps: injectionPlans.map(injectionRpOf),
        series: null,
      };
      entries.push(
        ...stampRegimenDrugs(
          stampRegimenOrder(buildInjectionSingleDayEntries(injection, patientId, requester, authoredOn), ref(day)),
          injectionPlans,
          bsa,
        ),
      );
    }
    const oralPlans = oralByDay.get(day);
    if (oralPlans) {
      const prescription: PrescriptionFormValues = {
        setting: values.setting,
        category: values.prescriptionCategory,
        startDate: date,
        comment: values.comment,
        problem: values.problem,
        rps: oralPlans.map(oralRpOf),
      };
      entries.push(
        ...stampRegimenDrugs(
          stampRegimenOrder(buildPrescriptionBundle(prescription, patientId, requester).entry ?? [], ref(day)),
          oralPlans,
          bsa,
        ),
      );
    }
  }
  return entries;
}

function cycleDaysOfRegimen(regimen: RegimenDetail): number {
  return (regimen.treatment_days ?? 0) + (regimen.rest_days ?? 0);
}

function buildHeader(
  values: RegimenApplyValues,
  regimen: RegimenDetail,
  patientId: string,
  requester: OrderAttribution,
  authoredOn: string,
  instanceId: string,
): fhir4.ServiceRequest {
  const planned = values.plannedCycles.trim() === "" ? null : Number(values.plannedCycles);
  const sr: fhir4.ServiceRequest = {
    resourceType: "ServiceRequest",
    status: "active",
    // 個々の投与ではなく治療計画なので plan。日オーダーが order。
    intent: "plan",
    category: [
      { coding: [{ system: ORDER_TYPE_SYSTEM, ...REGIMEN_ORDER_TYPE }] },
      ...careSettingCategory(values.setting),
    ],
    code: {
      coding: [{ system: REGIMEN_CODE_SYSTEM, code: regimen.regimen_code, display: regimen.name }],
      text: regimen.name,
    },
    identifier: [{ system: REGIMEN_INSTANCE_SYSTEM, value: instanceId }],
    instantiatesUri: [`${REGIMEN_URI_PREFIX}${regimen.regimen_code}`],
    subject: { reference: `Patient/${patientId}` },
    authoredOn,
    occurrenceDateTime: values.startDate,
    extension: [
      {
        url: REGIMEN_EXT_URL,
        extension: [
          { url: "cycleDays", valueInteger: cycleDaysOfRegimen(regimen) },
          { url: "treatmentDays", valueInteger: regimen.treatment_days ?? 0 },
          ...(planned !== null ? [{ url: "plannedCycles", valueInteger: planned }] : []),
          ...bodyExtensionParts(cycleBodyOfValues(values)),
        ],
      },
    ],
  };
  if (values.problem) {
    sr.reasonReference = [
      { reference: `Condition/${values.problem.conditionId}`, display: values.problem.display },
    ];
  }
  applyOrderContext(sr, requester);
  if (values.comment) sr.note = [{ text: values.comment }];
  return sr;
}

/**
 * 新規適用。ヘッダ + 指定したクール数ぶんの日オーダーを 1 つの transaction で登録する
 * (全部登録か全部失敗か)。
 */
export function buildRegimenApplicationBundle(
  values: RegimenApplyValues,
  regimen: RegimenDetail,
  patientId: string,
  requester: OrderAttribution,
): fhir4.Bundle {
  const instanceId = crypto.randomUUID();
  const headerReference = `urn:uuid:${crypto.randomUUID()}`;
  const authoredOn = registrationAuthoredOn();
  const header = buildHeader(values, regimen, patientId, requester, authoredOn, instanceId);
  const entries: fhir4.BundleEntry[] = [
    { fullUrl: headerReference, resource: header, request: { method: "POST", url: "ServiceRequest" } },
  ];
  const cycleDays = cycleDaysOfRegimen(regimen);
  const count = Number(values.cycleCount) || 1;
  for (let i = 0; i < count; i += 1) {
    const cycle = values.firstCycle + i;
    const day1 = addDays(values.startDate, cycleDays * i);
    entries.push(
      ...buildCycleEntries(values, regimen, cycle, day1, headerReference, instanceId, patientId, requester, authoredOn),
    );
  }
  return { resourceType: "Bundle", type: "transaction", entry: entries };
}

/**
 * 適用済みのレジメンにクールを追加登録する。ヘッダの体格と入外区分は、このクールの値に
 * 合わせて更新する(§7.6 B-8。ヘッダは「直近のクール」を表し、クールごとの値は日オーダーの印に残る)。
 * ヘッダの PUT は末尾に置く(来歴の活動は先頭のヘッダで決まり、登録は CREATE にしたい)。
 */
export function buildRegimenCycleBundle(
  values: RegimenApplyValues,
  regimen: RegimenDetail,
  header: fhir4.ServiceRequest,
  patientId: string,
  requester: OrderAttribution,
): fhir4.Bundle {
  const application = parseRegimenApplication(header);
  if (!application) throw new Error("レジメンの適用ではありません");
  const authoredOn = registrationAuthoredOn();
  const headerReference = `ServiceRequest/${application.id}`;
  const cycleDays = application.cycleDays || cycleDaysOfRegimen(regimen);
  const count = Number(values.cycleCount) || 1;
  const entries: fhir4.BundleEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const cycle = values.firstCycle + i;
    const day1 = addDays(values.startDate, cycleDays * i);
    entries.push(
      ...buildCycleEntries(
        values,
        regimen,
        cycle,
        day1,
        headerReference,
        application.instanceId,
        patientId,
        requester,
        authoredOn,
      ),
    );
  }
  const headerEntry = regimenHeaderCycleEntry(header, application, values);
  return { resourceType: "Bundle", type: "transaction", entry: headerEntry ? [...entries, headerEntry] : entries };
}

/**
 * ヘッダの体格・入外区分をこのクールの値にする PUT。変わらなければ null(版を無駄に増やさない)。
 * 身長・体重が揃わないクールは体表面積を出せないので、ヘッダの体格は前の値のまま残す。
 */
function regimenHeaderCycleEntry(
  header: fhir4.ServiceRequest,
  application: RegimenApplication,
  values: RegimenApplyValues,
): fhir4.BundleEntry | null {
  const entered = cycleBodyOfValues(values);
  const body = entered.bsa !== null ? entered : application;
  const unchanged =
    application.setting === values.setting &&
    application.bsa === body.bsa &&
    application.height === body.height &&
    application.weight === body.weight;
  if (unchanged) return null;
  const bodyUrls = new Set(["bsa", "height", "weight"]);
  const current = header.extension?.find((e) => e.url === REGIMEN_EXT_URL);
  const resource: fhir4.ServiceRequest = {
    ...header,
    category: [
      ...(header.category ?? []).filter((c) => !isCareSettingCategory(c)),
      ...careSettingCategory(values.setting),
    ],
    extension: [
      ...(header.extension ?? []).filter((e) => e.url !== REGIMEN_EXT_URL),
      {
        url: REGIMEN_EXT_URL,
        extension: [
          ...(current?.extension ?? []).filter((e) => !bodyUrls.has(e.url)),
          ...bodyExtensionParts(body),
        ],
      },
    ],
  };
  return { resource, request: { method: "PUT", url: `ServiceRequest/${header.id}` } };
}

// ---- 登録済みの日オーダー ----

export interface RegimenDayOrder {
  kind: "injection" | "prescription";
  serviceRequest: fhir4.ServiceRequest;
  medicationRequests: fhir4.MedicationRequest[];
  /** 進捗の Task(注射・処方とも同じ形)。まだ無ければ undefined = 依頼済。 */
  task?: fhir4.Task;
  /** 当日の投与可否の Task(fhir/regimenDecisionHelpers.ts)。まだ確認していなければ undefined。 */
  decision?: fhir4.Task;
  ref: RegimenOrderRef;
  date: string;
  status: InjectionTaskStatus | RxTaskStatus;
}

/** 日オーダーの中止・中止取消の対象。 */
export type RegimenDayTarget = Pick<RegimenDayOrder, "kind" | "serviceRequest" | "medicationRequests" | "task">;

/** 日オーダーを止める(中止)か、止めた日を戻す(中止取消)書き込みの状態。 */
export type RegimenDayStopStatus = "cancelled" | "requested";

/**
 * 進捗の変更が化学療法の日オーダーの中止・中止取消か。受付取消も依頼済へ戻すので、
 * 中止取消は今の進捗が中止のときだけとして見分ける。
 */
export function isRegimenDayStop(
  sr: fhir4.ServiceRequest,
  current: InjectionTaskStatus | RxTaskStatus,
  next: InjectionTaskStatus | RxTaskStatus,
): boolean {
  if (regimenOrderOf(sr) === null) return false;
  return next === "cancelled" || (next === "requested" && current === "cancelled");
}

/** クール番号 → そのクールの Day 1 の実日付(登録された日オーダーから逆算)。 */
export function cycleStartDates(orders: RegimenDayOrder[]): Map<number, string> {
  const result = new Map<number, string>();
  for (const order of orders) {
    const start = addDays(order.date, -(order.ref.day - 1));
    const current = result.get(order.ref.cycle);
    // 同じクールで食い違えば早い方(移動で一部だけずれたときは最初の日を基準にする)。
    if (!current || start < current) result.set(order.ref.cycle, start);
  }
  return result;
}

/** 直前のクールの投与量。次のクールを「前クールと同じ量で」出すために読む(§7.6 B-2)。 */
export interface PreviousCycle {
  cycle: number;
  /** 投与量と休薬(レジメンマスタの薬剤の順。薬剤 1 件につき 1 つ)。 */
  doses: PreviousDose[];
  /** そのクールの減量理由。 */
  reduction: string;
  /** そのクールの休薬の理由。 */
  withheldReason: string;
  /** そのクールで使った注射区分・処方区分。次クールの既定にする(§7.6 B-4)。 */
  injectionCategory: string;
  prescriptionCategory: string;
}

/** RP 番号 → RP 内の順 で並べるための数値の組。 */
function rpOrderOf(mr: fhir4.MedicationRequest): [number, number] {
  return [Number(identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0"), Number(identifierValue(mr, ORDER_IN_RP_SYSTEM) ?? "0")];
}

/**
 * 薬剤を RP 番号 → RP 内の順 に並べる。上流の応答順は保存順(編集で差し替えた薬剤が
 * 後ろに来る)なので、暦のステップ名や前クールの引き当てが RP の順で読めるように揃える。
 */
export function sortByRp(mrs: fhir4.MedicationRequest[]): fhir4.MedicationRequest[] {
  return [...mrs].sort((a, b) => {
    const [rpA, orderA] = rpOrderOf(a);
    const [rpB, orderB] = rpOrderOf(b);
    return rpA - rpB || orderA - orderB;
  });
}

/**
 * `beforeCycle` より前で最も新しいクールの投与量を集める。同じ薬剤が複数の日に出る
 * (Day 1, 8, 15)ときは、途中で減らした量や休薬を引き継ぐために最後の日のものを採る。中止した日の量は、
 * ほかに投与する日が無いときだけ使う。
 */
export function previousCycleOf(orders: RegimenDayOrder[], beforeCycle: number): PreviousCycle | null {
  const earlier = orders.filter((o) => o.ref.cycle < beforeCycle);
  if (earlier.length === 0) return null;
  const cycle = Math.max(...earlier.map((o) => o.ref.cycle));
  const ofCycle = earlier
    .filter((o) => o.ref.cycle === cycle)
    .sort((a, b) => a.ref.day - b.ref.day || a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  const found = ofCycle.flatMap((order) => {
    const cancelled = order.status === "cancelled";
    const given = sortByRp(order.medicationRequests).flatMap((mr) => {
      const record = regimenDoseOf(mr);
      if (!record) return [];
      const dose = { ...record, medicineCode: medicineCodeOf(mr), ordered: orderedDoseOf(mr), withheld: false };
      return [{ dose, day: order.ref.day, cancelled }];
    });
    const withheld = order.ref.withheld.map((drug) => ({
      dose: { ...drug, ordered: null, withheld: true },
      day: Math.max(...drug.days),
      cancelled,
    }));
    return [...withheld, ...given];
  });
  // 後のものほど優先する。同じ日に投与と休薬の両方があれば(休薬を当日の編集で戻した)投与を採る。
  found.sort(
    (a, b) =>
      Number(b.cancelled) - Number(a.cancelled) ||
      a.day - b.day ||
      Number(b.dose.withheld) - Number(a.dose.withheld),
  );
  const latest = new Map(found.map(({ dose }) => [dose.drugId, dose]));
  // 医薬品コードでの引き当てがマスタの並びを使う。マスタの子は並び順に作られるので id の順が並びになる。
  const doses = Array.from(latest.values(), (dose): PreviousDose => ({
    drugId: dose.drugId,
    medicineCode: dose.medicineCode,
    ratio: dose.ratio,
    amount: dose.amount,
    unit: dose.unit,
    packs: dose.packs,
    level: dose.level,
    gfr: dose.gfr,
    ordered: dose.ordered,
    withheld: dose.withheld,
  })).sort((a, b) => a.drugId - b.drugId);
  const reduction =
    ofCycle.map((o) => o.ref.reduction).find((r) => r !== "" && r !== REDUCTION_WITHOUT_REASON) ?? "";
  if (doses.length === 0 && !reduction) return null;
  const injection = ofCycle.find((o) => o.kind === "injection")?.serviceRequest;
  const prescription = ofCycle.find((o) => o.kind === "prescription")?.serviceRequest;
  return {
    cycle,
    doses,
    reduction,
    withheldReason: ofCycle.map((o) => o.ref.withheldReason).find(Boolean) ?? "",
    injectionCategory: injection ? injectionCategoryOf(injection) : "",
    prescriptionCategory: prescription ? prescriptionCategoryOf(prescription) : "",
  };
}

/** 次に登録するクールの番号と既定の Day 1。 */
export function nextCycleOf(
  application: RegimenApplication,
  orders: RegimenDayOrder[],
): { cycle: number; startDate: string } {
  const starts = cycleStartDates(orders);
  if (starts.size === 0) return { cycle: 1, startDate: application.startDate };
  const last = Math.max(...starts.keys());
  const lastStart = starts.get(last) ?? application.startDate;
  return { cycle: last + 1, startDate: addDays(lastStart, application.cycleDays) };
}

export function medicationNameOf(mr: fhir4.MedicationRequest): string {
  return mr.medicationCodeableConcept?.text ?? mr.medicationCodeableConcept?.coding?.[0]?.display ?? "";
}

/** 医薬品名の並び(その日の内容を tooltip などに出す)。 */
export function dayOrderDrugNames(order: RegimenDayOrder): string[] {
  return order.medicationRequests.map(medicationNameOf).filter(Boolean);
}

/** クール 1 つの休薬。1 日でも投与しない日がある薬剤を挙げる。 */
export interface CycleWithheld {
  drugs: WithheldDrug[];
  reason: string;
}

/**
 * クールの休薬を日オーダーの印から集める。印は登録したときの休薬をどの日オーダーにも持つので、薬剤ごとに
 * 投与しない日をまとめ、実際に投与する日(休薬を当日の編集で戻した日)は除く。
 */
export function cycleWithheldOf(orders: RegimenDayOrder[], cycle: number): CycleWithheld {
  const own = cycleOrdersOf(orders, cycle);
  const given = new Set(
    own.flatMap((o) => o.medicationRequests.map((mr) => `${regimenDoseOf(mr)?.drugId ?? ""}/${o.ref.day}`)),
  );
  const drugs = new Map<number, WithheldDrug>();
  for (const drug of own.flatMap((o) => o.ref.withheld)) {
    const days = new Set([...(drugs.get(drug.drugId)?.days ?? []), ...drug.days]);
    drugs.set(drug.drugId, { ...drug, days: [...days].sort((a, b) => a - b) });
  }
  return {
    drugs: [...drugs.values()]
      .map((drug) => ({ ...drug, days: drug.days.filter((day) => !given.has(`${drug.drugId}/${day}`)) }))
      .filter((drug) => drug.days.length > 0)
      .sort((a, b) => a.drugId - b.drugId),
    reason: own.map((o) => o.ref.withheldReason).find(Boolean) ?? "",
  };
}

/**
 * その日のステップ見出し(「前投薬」「オキサリプラチン＋レボホリナート」)。
 *
 * 暦のマスは狭く、薬剤名を並べても読めないので、医師が組んだ単位である
 * ステップ名を出す。適用時に用法コメント(`stepComment`)の先頭へ写してあるので、
 * レジメンマスタを引き直さずに読める。見出しの無いステップは薬剤名で代える。
 */
export function dayOrderStepNames(order: RegimenDayOrder): string[] {
  const byRp = new Map<string, string>();
  for (const mr of order.medicationRequests) {
    const rp = identifierValue(mr, RP_NUMBER_SYSTEM) ?? "";
    if (byRp.has(rp) && byRp.get(rp)) continue;
    const comment = usageCommentOf(mr.dosageInstruction?.[0]) ?? "";
    const head = comment.split(" / ")[0].trim();
    // stepComment は [見出し, 器材, 注意] を並べたものなので、見出しが無いと
    // 器材が先頭に来る。それはステップ名ではないので薬剤名に落とす。
    const name =
      head && !head.startsWith("器材:")
        ? head
        : (mr.medicationCodeableConcept?.text ?? mr.medicationCodeableConcept?.coding?.[0]?.display ?? "");
    byRp.set(rp, name);
  }
  return Array.from(byRp.values()).filter(Boolean);
}

/** 暦の 1 日がクールのどこに当たるか。登録済みのクールの範囲だけを見る。 */
export interface CyclePosition {
  cycle: number;
  /** 1 始まりの相対日。 */
  day: number;
  /** 休薬期間(投与期間を過ぎた日)か。 */
  rest: boolean;
}

/**
 * 日付 → クール内の位置。クールの Day 1 は登録済みの日オーダーから逆算した値
 * (`cycleStartDates`)を使うので、移動した日にも追随する。
 */
export function cyclePositionOf(
  date: string,
  starts: Map<number, string>,
  cycleDays: number,
  treatmentDays: number,
): CyclePosition | null {
  if (cycleDays <= 0) return null;
  for (const [cycle, start] of starts) {
    const offset = diffDays(start, date);
    if (offset < 0 || offset >= cycleDays) continue;
    const day = offset + 1;
    return { cycle, day, rest: treatmentDays > 0 && day > treatmentDays };
  }
  return null;
}

/**
 * 日オーダーを別の日へ動かす。内容は変えず日付だけを差し替えて、同じ id へ PUT する
 * (注射の開始時刻の日付も注射日から決まるので一緒に動く)。レジメンの印は引き継ぐ。
 */
export function buildRegimenMoveBundle(
  orders: RegimenDayOrder[],
  deltaDays: number,
  patientId: string,
): fhir4.Bundle {
  const entries = orders.flatMap((order) => {
    const sr = order.serviceRequest;
    const newDate = addDays(order.date, deltaDays);
    const requester = orderRequester(sr);
    const mrIds = order.medicationRequests.map((mr) => mr.id).filter((id): id is string => Boolean(id));
    const ref = stampRefOf(order.ref);
    if (order.kind === "injection") {
      const values = parseInjectionForm(sr, order.medicationRequests);
      const bundle = buildInjectionUpdateBundle(
        { ...values, startDate: newDate, endDate: newDate, series: null },
        patientId,
        sr,
        mrIds,
        requester,
      );
      return carryRegimenDoses(stampRegimenOrder(bundle.entry ?? [], ref), order.medicationRequests).entries;
    }
    const values = parsePrescriptionForm(sr, order.medicationRequests);
    const bundle = buildPrescriptionUpdateBundle({ ...values, startDate: newDate }, patientId, sr, mrIds, requester);
    return carryRegimenDoses(stampRegimenOrder(bundle.entry ?? [], ref), order.medicationRequests).entries;
  });
  return { resourceType: "Bundle", type: "transaction", entry: entries };
}

/**
 * 薬剤部が作業を始めた日オーダー(受付済・照会中・払出済/調剤済)を移動するときの注意文。
 * 移動しても進捗はそのまま移り、払い出した薬は元の日のために調製されているので、移動の確認で
 * 必ず見せる(§7.6 D-6)。該当が無ければ空。
 *
 * 注射の変更は薬剤部のチームに通知される(`withInjectionChangeNotices`)。処方と、チームを登録していない
 * 施設(`pharmacyNotified` が false)では、移動した人が伝える。
 */
export function startedDayOrdersNote(
  orders: Pick<RegimenDayOrder, "kind" | "status">[],
  pharmacyNotified: boolean,
): string {
  const counts = new Map<string, number>();
  let notified = false;
  let untold = false;
  for (const order of orders) {
    if (order.status !== "accepted" && order.status !== "on-hold" && order.status !== "in-progress") continue;
    const label = `${order.kind === "injection" ? "注射" : "処方"}の${regimenDayStatusLabel(order)}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    if (order.kind === "injection" && pharmacyNotified) notified = true;
    else untold = true;
  }
  if (counts.size === 0) return "";
  const list = [...counts].map(([label, count]) => `${label} ${count} 件`).join("・");
  return [
    `薬剤部が作業を始めたオーダーがあります(${list})。進捗はそのまま移ります。`,
    notified ? "注射の変更は薬剤部のチームに通知されます。" : "",
    untold ? `${notified ? "処方は、" : ""}薬剤部に日付の変更を伝えてください。` : "",
  ].join("");
}

/**
 * 中止取消で戻す Task。中止する前の版(受付・払出など)を今の版の上に戻す。中止より前に依頼済
 * 以外の版が無い(部門が触る前に止めた)なら null で、呼ぶ側が依頼済に戻す。
 */
export function taskBeforeCancel(current: fhir4.Task, versions: fhir4.Task[]): fhir4.Task | null {
  const before = versions
    .filter((v) => v.id === current.id && v.status !== "cancelled")
    .sort((a, b) => Number(b.meta?.versionId ?? 0) - Number(a.meta?.versionId ?? 0))[0];
  if (!before || before.status === "requested") return null;
  const { statusReason: _dropped, ...rest } = before;
  return { ...rest, meta: current.meta, lastModified: nowFhirDateTime() };
}

/**
 * 移動後の最初の投与日にヘッダの開始日(occurrenceDateTime)を合わせる entry。開始日は暦の初期位置・
 * 治療歴・二重適用の注意に出るので、Day 1 を動かしたら追随させる。変わらなければ空。
 */
export function regimenStartDateEntries(
  header: fhir4.ServiceRequest,
  orders: RegimenDayOrder[],
  targets: RegimenDayOrder[],
  deltaDays: number,
): fhir4.BundleEntry[] {
  const moved = new Set(targets.map((o) => o.serviceRequest.id));
  const dates = orders.map((o) => (moved.has(o.serviceRequest.id) ? addDays(o.date, deltaDays) : o.date));
  if (dates.length === 0) return [];
  const first = dates.reduce((a, b) => (a < b ? a : b));
  if (first === orderDay(header)) return [];
  const resource: fhir4.ServiceRequest = { ...header, occurrenceDateTime: first };
  return [
    {
      resource,
      request: { method: "PUT", url: `ServiceRequest/${header.id}` },
    },
  ];
}

// ---- 重なり・重複の検出(§7.6 A-7) ----

/**
 * 新規適用のときの注意。同じレジメンが進行中なら確認を要する(二重適用の疑い)、別のレジメンとの
 * 併用は表示のみ。どちらも止めない(前の適用を閉じ忘れたまま新しく作る運用も、併用も、あり得る)。
 */
export function applicationConflictAdvisories(code: string, existing: RegimenApplication[]): Advisory[] {
  const running = existing.filter((a) => a.status === "active" || a.status === "on-hold");
  const same = running.filter((a) => a.code === code);
  const others = running.filter((a) => a.code !== code);
  const advisories: Advisory[] = [];
  if (same.length > 0) {
    advisories.push({
      key: advisoryKey("regimen-conflict", "same", same[0].id),
      kind: "regimen-conflict",
      severity: severityOf("regimen-conflict", true),
      message: `このレジメンは${regimenStatusLabel(same[0].status)}です(${same[0].name}、開始 ${same[0].startDate})。二重に適用しようとしていないか確かめてください。`,
    });
  }
  if (others.length > 0) {
    advisories.push({
      key: advisoryKey("regimen-conflict", "others", ...others.map((a) => a.id)),
      kind: "regimen-conflict",
      severity: severityOf("regimen-conflict", false),
      message: `ほかに進行中のレジメンがあります(${others.map((a) => a.name).join("・")})。`,
    });
  }
  return advisories;
}

/**
 * 開始日の注意(表示のみ)。過去日はどちらのモードでも、重なりは次クールの登録で見る
 * (前のクールの最終投与日以前に Day 1 を置くと、暦の休薬期間もクールの進捗も読めなくなる)。
 */
export function startDateAdvisories(startDate: string, lastAdministered: string): Advisory[] {
  const advisories: Advisory[] = [];
  if (startDate && startDate < today()) {
    advisories.push({
      key: advisoryKey("regimen-date", "past"),
      kind: "regimen-date",
      severity: severityOf("regimen-date", true),
      message: `開始日が過去の日付です(${startDate})。`,
    });
  }
  if (lastAdministered && startDate && startDate <= lastAdministered) {
    advisories.push({
      key: advisoryKey("regimen-date", "overlap"),
      kind: "regimen-date",
      severity: severityOf("regimen-date", true),
      message: `登録済みの投与日(${lastAdministered})と重なります。開始日を確かめてください。`,
    });
  }
  return advisories;
}

// ---- ヘッダの編集(§7.6 C-6) ----

/**
 * 適用のヘッダで後から直せる項目。投与内容(ステップ・薬剤)は直せない —— それはレジメン
 * マスタのものだから。体格も直さない(次クールの登録で、そのクールの値に更新される。§7.6 B-8)。
 */
export interface RegimenHeaderValues {
  setting: PrescriptionSetting;
  /** 予定クール数。空は「継続」。 */
  plannedCycles: string;
  problem: ProblemRef | null;
  comment: string;
}

export function headerValuesOf(application: RegimenApplication): RegimenHeaderValues {
  return {
    setting: application.setting,
    plannedCycles: application.plannedCycles !== null ? String(application.plannedCycles) : "",
    problem: application.problem,
    comment: application.comment,
  };
}

export function validateRegimenHeader(values: RegimenHeaderValues): string | null {
  if (!values.setting) return "入外区分を選択してください";
  if (values.plannedCycles.trim() !== "") {
    const planned = Number(values.plannedCycles);
    if (!Number.isInteger(planned) || planned < 1) return "予定クール数は 1 以上の整数で入力してください";
  }
  return null;
}

/**
 * ヘッダの更新。**登録済みの日オーダーは触らない**(入外区分を変えても、既に出したオーダーは
 * その時の区分のまま。次に登録するクールから新しい区分になる)。
 */
export function buildRegimenHeaderUpdateBundle(
  header: fhir4.ServiceRequest,
  values: RegimenHeaderValues,
): fhir4.Bundle {
  const planned = values.plannedCycles.trim() === "" ? null : Number(values.plannedCycles);
  const current = header.extension?.find((e) => e.url === REGIMEN_EXT_URL);
  const parts = (current?.extension ?? []).filter((e) => e.url !== "plannedCycles");
  const resource: fhir4.ServiceRequest = {
    ...header,
    category: [
      { coding: [{ system: ORDER_TYPE_SYSTEM, ...REGIMEN_ORDER_TYPE }] },
      ...careSettingCategory(values.setting),
    ],
    extension: [
      ...(header.extension ?? []).filter((e) => e.url !== REGIMEN_EXT_URL),
      {
        url: REGIMEN_EXT_URL,
        extension: planned !== null ? [...parts, { url: "plannedCycles", valueInteger: planned }] : parts,
      },
    ],
  };
  if (values.problem) {
    resource.reasonReference = [
      { reference: `Condition/${values.problem.conditionId}`, display: values.problem.display },
    ];
  } else {
    delete resource.reasonReference;
  }
  if (values.comment.trim()) resource.note = [{ text: values.comment.trim() }];
  else delete resource.note;
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: [{ resource, request: { method: "PUT", url: `ServiceRequest/${header.id}` } }],
  };
}

// ---- クール単位の取消(§7.6 C-7) ----

/** そのクールの日オーダー。 */
export function cycleOrdersOf(orders: RegimenDayOrder[], cycle: number): RegimenDayOrder[] {
  return orders.filter((o) => o.ref.cycle === cycle);
}

/**
 * クールごと取り消せるか。**部門が動き出した日が 1 つでもあれば消させない**
 * (受付・払出・実施の記録が宙に浮くため)。その場合は日ごとの中止を使う。
 */
export function canDeleteCycle(orders: RegimenDayOrder[]): boolean {
  return orders.length > 0 && orders.every((o) => o.status === "requested" || o.status === "cancelled");
}

/** ヘッダの `regimen` 拡張に、状態遷移の記録(中止理由・完了日)を足して返す。 */
function withRegimenExtension(header: fhir4.ServiceRequest, parts: fhir4.Extension[]): fhir4.Extension[] {
  const others = (header.extension ?? []).filter((e) => e.url !== REGIMEN_EXT_URL);
  const current = header.extension?.find((e) => e.url === REGIMEN_EXT_URL);
  const urls = new Set(parts.map((p) => p.url));
  return [
    ...others,
    {
      url: REGIMEN_EXT_URL,
      extension: [...(current?.extension ?? []).filter((e) => !urls.has(e.url)), ...parts],
    },
  ];
}

function regimenStatusEntry(
  header: fhir4.ServiceRequest,
  status: fhir4.ServiceRequest["status"],
  parts: fhir4.Extension[],
): fhir4.BundleEntry {
  const resource: fhir4.ServiceRequest = {
    ...header,
    status,
    extension: withRegimenExtension(header, parts),
  };
  return { resource, request: { method: "PUT", url: `ServiceRequest/${header.id}` } };
}

/** レジメンの中止。理由と、病勢進行の根拠にした評価は `regimen` 拡張に残す(治療歴で読む。§7.6 C-2)。 */
export function revokeRegimenEntry(
  header: fhir4.ServiceRequest,
  discontinuation: Pick<RegimenDiscontinuation, "reason" | "note" | "evidence">,
): fhir4.BundleEntry {
  const evidence = discontinuation.reason === PROGRESSION_REASON ? discontinuation.evidence : null;
  return regimenStatusEntry(header, "revoked", [
    { url: "discontinuationReason", valueCode: discontinuation.reason },
    ...(discontinuation.note.trim() ? [{ url: "discontinuationNote", valueString: discontinuation.note.trim() }] : []),
    ...(evidence
      ? [
          {
            url: "discontinuationEvidence",
            valueReference: { reference: `Observation/${evidence.observationId}`, display: evidence.display },
          },
        ]
      : []),
    { url: "discontinuedOn", valueDate: today() },
  ]);
}

/** レジメンの完了。予定どおり終えたときに医師が押す(自動では完了にしない。§7.6 C-1)。 */
export function completeRegimenEntry(header: fhir4.ServiceRequest): fhir4.BundleEntry {
  return regimenStatusEntry(header, "completed", [{ url: "completedOn", valueDate: today() }]);
}

/** 休止(on-hold)と再開(active)。登録済みの日オーダーは触らない(可逆な操作にする)。 */
export function holdRegimenEntry(header: fhir4.ServiceRequest, hold: boolean): fhir4.BundleEntry {
  return regimenStatusEntry(header, hold ? "on-hold" : "active", []);
}

/** 日オーダーの最後の投与日。内服は飲み終わる日、注射はその日。 */
function lastDoseDate(order: Pick<RegimenDayOrder, "kind" | "date" | "medicationRequests">): string {
  if (order.kind === "injection") return order.date;
  const days = order.medicationRequests.map((mr) => mr.dispenseRequest?.expectedSupplyDuration?.value ?? 1);
  return addDays(order.date, Math.max(1, ...days) - 1);
}

/**
 * 投与を終えた日オーダーか。注射は実施の記録で決まる。内服には実施の記録が無いので、処方箋を発行(または調剤)
 * していて、飲み終わる日を過ぎたら終えたとみなす(§8.36)。
 */
export function isDayOrderDone(
  order: Pick<RegimenDayOrder, "kind" | "date" | "status" | "medicationRequests">,
  on: string,
): boolean {
  if (order.status === "completed") return true;
  if (order.kind === "injection") return false;
  return rxPrescriptionIssueOf(order.status as RxTaskStatus) === "issued" && lastDoseDate(order) < on;
}

/** クール 1 つの進み具合(レジメン詳細のクール一覧・治療歴で使う)。 */
export interface CycleProgress {
  cycle: number;
  /** 日オーダーの数と、投与を終えた数(`isDayOrderDone`)・中止の数。 */
  total: number;
  completed: number;
  cancelled: number;
  /** 全部が投与を終えたか中止で、少なくとも 1 件は投与した(= 投与したクール)。 */
  done: boolean;
  /** 全部が中止(投与しなかったクール)。 */
  skipped: boolean;
}

export function cycleProgressOf(orders: RegimenDayOrder[], on = today()): Map<number, CycleProgress> {
  const result = new Map<number, CycleProgress>();
  for (const order of orders) {
    const p = result.get(order.ref.cycle) ?? {
      cycle: order.ref.cycle,
      total: 0,
      completed: 0,
      cancelled: 0,
      done: false,
      skipped: false,
    };
    p.total += 1;
    if (isDayOrderDone(order, on)) p.completed += 1;
    if (order.status === "cancelled") p.cancelled += 1;
    result.set(order.ref.cycle, p);
  }
  for (const p of result.values()) {
    p.skipped = p.total > 0 && p.cancelled === p.total;
    p.done = p.total > 0 && p.completed > 0 && p.completed + p.cancelled === p.total;
  }
  return result;
}

/** 最後の投与日(中止したオーダーは数えない)。無ければ空。 */
export function lastAdministrationDate(orders: RegimenDayOrder[]): string {
  return orders
    .filter((o) => o.status !== "cancelled")
    .reduce((max, o) => (o.date > max ? o.date : max), "");
}

/** 日オーダーを中止した理由(Task.statusReason)。無ければ空。 */
export function dayOrderCancelReason(order: RegimenDayOrder): string {
  return order.status === "cancelled" ? (order.task?.statusReason?.text ?? "") : "";
}

/** 日オーダーの種別(注射か処方か)。レジメンの日オーダーはこの 2 つしか無い。 */
export function regimenDayOrderKind(sr: fhir4.ServiceRequest): "injection" | "prescription" {
  return isInjectionServiceRequest(sr) ? "injection" : "prescription";
}

/** 進捗の表示。注射一覧・処方一覧と同じ語を出す(払出済 / 調剤済)。 */
export function regimenDayStatusLabel(order: Pick<RegimenDayOrder, "kind" | "status">): string {
  return order.kind === "injection"
    ? injectionTaskStatusDisplay(order.status as InjectionTaskStatus)
    : rxTaskStatusDisplay(order.status as RxTaskStatus);
}
