import { addDays, localDay } from "../lib/dates";
import { departmentCode } from "./departmentHelpers";
import { observationIdsFromReport } from "./labResultHelpers";
import { microTasksByOrderId } from "./microTaskHelpers";
import {
  parseMicroResultForm,
  type MicComparator,
  type MicroIsolateValues,
  type MicroResultFormValues,
  type MicroSusceptibilityValues,
} from "./microResultHelpers";

// JANIS 検査部門の提出ファイル(docs/janis-lab-export-design.md)。
// 「検査部門提出データの概要と作成の手引き Ver3.9」のデータフォーマットで、1 検体 = 1 レコード
// 3050 バイトの固定長テキスト。分離菌 A〜E と菌ごとの感受性 30 薬剤はレコードの中の固定の繰り返し。
// 値はすべて半角英数記号で書き、出さない項目は半角スペースで埋める。

export const JANIS_RECORD_LENGTH = 3050;
/** 菌名コード Ver6.1・抗菌薬コード Ver5.2・測定法コード Ver4.0 に対応する版。末尾 0 は SIR が CLSI2007 の判定ではないこと。 */
export const JANIS_DATA_VERSION = "V700";

export interface JanisSettings {
  /** 医療機関コード(県コード 2 桁 + 県内連番 3 桁)。 */
  facility_code: string;
  /** 患者 ID を JANIS 用の ID に置き換える鍵。変えると同じ患者が別人として数えられる。 */
  id_key: string;
}

export const DEFAULT_JANIS_SETTINGS: JanisSettings = { facility_code: "", id_key: "" };

export function janisFacilityCodeValid(code: string): boolean {
  return /^\d{5}$/.test(code);
}

export function janisIdKeyValid(key: string): boolean {
  return /^[0-9a-f]{32,64}$/.test(key);
}

/** 患者 ID の鍵を作る(32 バイトの乱数の 16 進)。 */
export function generateJanisIdKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * JANIS に出す患者 ID。院内の ID をそのまま出さないよう、Patient の id を鍵付きハッシュ(HMAC-SHA256)にした
 * 先頭 15 文字(大文字の 16 進)。同じ鍵なら月をまたいで同じ値になる。
 */
export async function janisPatientId(key: string, patientId: string): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(patientId)));
  return [...signature]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 15)
    .toUpperCase();
}

// ---- 診療科 ----

// SS-MIX2 統一診療科コード(2 ケタ科)→ JANIS 診療科コード(departmenttype_ver1.0)。3 ケタ科は先頭 2 桁の科で引く。
// JANIS に同じ科が無いものは、手引きの「専門が決まっていれば専門の科、またがれば内科・外科などの大まかな科」に従い、
// それも決まらなければ 599 その他。
const JANIS_DEPARTMENT_BY_SSMIX2: Record<string, string> = {
  "01": "100", // 内科
  "02": "511", // 精神科
  "03": "510", // 神経科
  "04": "102", // 神経内科
  "05": "103", // 呼吸器科 → 呼吸器内科
  "06": "104", // 消化器科 → 消化器内科
  "07": "105", // 胃腸科
  "08": "101", // 循環器科 → 循環器内科
  "09": "401", // 小児科
  "10": "200", // 外科
  "11": "501", // 整形外科
  "12": "514", // 形成外科
  "13": "502", // 美容外科
  "14": "513", // 脳神経外科
  "15": "206", // 呼吸器外科
  "16": "204", // 心臓血管外科
  "17": "207", // 小児外科
  "18": "508", // 皮膚泌尿器科
  "19": "506", // 皮膚科
  "20": "507", // 泌尿器科
  "21": "509", // 性病科
  "22": "202", // 肛門科
  "23": "301", // 産婦人科
  "24": "302", // 産科
  "25": "303", // 婦人科
  "26": "503", // 眼科
  "27": "504", // 耳鼻咽喉科
  "28": "505", // 気管食道科
  "30": "512", // 放射線科
  "31": "534", // 麻酔科
  "33": "116", // 心療内科
  "34": "111", // アレルギー科 → アレルギー内科
  "35": "112", // リウマチ科 → リウマチ内科
  "36": "533", // リハビリテーション科
  "39": "522", // 救急科 → 救急部
  "41": "113", // 血液内科
  "42": "113", // 血液腫瘍内科 → 血液内科
  "43": "529", // 血液透析科 → 透析科
  "45": "103", // 呼吸器内科
  "48": "107", // 腎臓内科
  "50": "511", // 精神神経科 → 精神科
  "51": "520", // 総合診療科 → 総合診療部
  "52": "528", // 内視鏡診療部 → 内視鏡科
  "53": "106", // 内分泌・代謝科 → 内分泌・代謝内科
  "54": "110", // 膠原病科 → 膠原病内科
  "70": "104", // 消化器内科
  "71": "106", // 内分泌内科 → 内分泌・代謝内科
  "72": "106", // 代謝内科 → 内分泌・代謝内科
  "73": "108", // 糖尿病内科
  "74": "107", // 腎臓・内分泌内科 → 腎臓内科
  "75": "114", // 感染症科 → 感染症内科
  "77": "115", // 老年科 → 老人内科
  "78": "204", // 血管外科 → 心臓血管外科
  "7A": "201", // 消化器外科
  "7B": "201", // 上部消化管外科 → 消化器外科
  "7C": "201", // 下部消化管外科 → 消化器外科
  "80": "203", // 肝胆膵外科
  "81": "530", // 移植外科 → 移植・人工臓器科
  "82": "200", // 乳腺外科 → 外科
  "84": "524", // 集中治療部(ICU)
  "86": "517", // 顎口腔診療科 → 口腔外科
  "8D": "521", // 手術部
  "90": "516", // 歯科
};

export const JANIS_DEPARTMENT_OTHER = "599";

export const JANIS_DEPARTMENT_NAMES: Record<string, string> = {
  "100": "内科",
  "101": "循環器内科",
  "102": "神経内科",
  "103": "呼吸器内科",
  "104": "消化器内科",
  "105": "胃腸科",
  "106": "内分泌・代謝内科",
  "107": "腎臓内科",
  "108": "糖尿病内科",
  "109": "アレルギー・膠原病内科",
  "110": "膠原病内科",
  "111": "アレルギー内科",
  "112": "リウマチ内科",
  "113": "血液内科",
  "114": "感染症内科",
  "115": "老人内科",
  "116": "心療内科",
  "200": "外科",
  "201": "消化器外科",
  "202": "肛門科",
  "203": "肝胆膵外科",
  "204": "心臓血管外科",
  "205": "内分泌外科",
  "206": "呼吸器外科",
  "207": "小児外科",
  "208": "小児循環器外科",
  "209": "小児消化器外科",
  "301": "産婦人科",
  "302": "産科",
  "303": "婦人科",
  "401": "小児科",
  "402": "新生児科",
  "501": "整形外科",
  "502": "美容外科",
  "503": "眼科",
  "504": "耳鼻咽喉科",
  "505": "気管食道科",
  "506": "皮膚科",
  "507": "泌尿器科",
  "508": "皮膚・泌尿器科",
  "509": "性病科",
  "510": "神経科",
  "511": "精神科",
  "512": "放射線科",
  "513": "脳神経外科",
  "514": "形成外科",
  "515": "歯科口腔外科",
  "516": "歯科",
  "517": "口腔外科",
  "518": "小児歯科",
  "519": "矯正歯科",
  "520": "総合診療部",
  "521": "手術部",
  "522": "救急部",
  "523": "救急・集中治療部",
  "524": "集中治療部(ICU)",
  "525": "冠動脈疾患集中治療部(CCU)",
  "526": "新生児集中治療部(NICU)",
  "527": "周産期センター",
  "528": "内視鏡科",
  "529": "透析科",
  "530": "移植・人工臓器科",
  "531": "理学療法・リハビリテーション科",
  "532": "理学療法科",
  "533": "リハビリテーション科",
  "534": "麻酔科",
  "599": "その他",
};

/** 診療科(Organization)の JANIS 診療科コード。SS-MIX2 のコードが無ければ空。 */
export function janisDepartmentCode(department: fhir4.Organization | undefined): string {
  const code = department ? departmentCode(department) : "";
  if (!code) return "";
  return JANIS_DEPARTMENT_BY_SSMIX2[code.slice(0, 2).toUpperCase()] ?? JANIS_DEPARTMENT_OTHER;
}

// ---- 固定長レコード ----

class FixedRecord {
  private readonly chars: string[] = Array<string>(JANIS_RECORD_LENGTH).fill(" ");

  /** start は 1 始まりの位置。値は半角英数記号で length 以内(呼び出し側で確かめる)。 */
  put(start: number, length: number, value: string, align: "left" | "right" = "left"): void {
    if (!value) return;
    if (value.length > length || !/^[\x20-\x7e]*$/.test(value)) {
      throw new Error(`JANIS の項目(${start} 桁目)に入らない値です: ${value}`);
    }
    const padded = align === "right" ? value.padStart(length, " ") : value.padEnd(length, " ");
    for (let i = 0; i < length; i++) this.chars[start - 1 + i] = padded[i];
  }

  toString(): string {
    return this.chars.join("");
  }
}

function yyyymmdd(date: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.replace(/-/g, "") : "";
}

const MILLER_JONES_CODES: Record<string, string> = { P1: "1", P2: "2", P3: "3", M1: "4", M2: "5" };
const PYURIA_METHOD_CODES: Record<string, string> = { "sediment-wbc": "1", "wbc-count": "2", esterase: "3", other: "4" };
const FOUR_STEP_CODES: Record<string, string> = { none: "1", intermediate: "2", present: "3", unknown: "4" };
const CAUSATIVE_CODES: Record<string, string> = { none: "1", present: "2", unknown: "3" };
const COMPARATOR_CODES: Record<MicComparator, string> = { "": "", "<": "1", ">": "2", "<=": "3", ">=": "4" };
const GRADE_CODES: Record<string, string> = { "-": "1", "+": "2", "++": "3", "+++": "4" };

const ORGANISM_CODE = /^\d{4}$/;
const DRUG_CODE = /^\d{4}$/;
const METHOD_CODE = /^\d{2}$/;
const SPECIMEN_CODE = /^\d{3}$/;
/** 測定法が無い感受性に入れる「その他」。 */
const METHOD_OTHER = "99";

const MAX_ORGANISMS = 5;
const MAX_DRUGS = 30;
const ORGANISM_START = 500;
const ORGANISM_LENGTH = 7;
const DRUG_BLOCK_START = 535;
const DRUG_BLOCK_LENGTH = 480;
const DRUG_LENGTH = 16;

/**
 * MIC を 5 桁に書く。整数は右寄せ、小数は「□.□□□」(小数点の位置固定)。書けない値は null、
 * 丸めたときは rounded を立てる。
 */
export function janisMic(value: string): { text: string; rounded: boolean } | null {
  const n = Number(value);
  if (!value.trim() || !Number.isFinite(n) || n < 0) return null;
  if (Number.isInteger(n)) return n <= 99999 ? { text: String(n).padStart(5, " "), rounded: false } : null;
  if (n < 10) {
    const text = n.toFixed(3);
    return { text, rounded: Number(text) !== n };
  }
  const integer = Math.round(n);
  return integer <= 99999 ? { text: String(integer).padStart(5, " "), rounded: true } : null;
}

// ---- 検体 1 件 ----

/** レコードを組むのに使う、検体 1 件ぶんの値。 */
export interface JanisSpecimenInput {
  values: MicroResultFormValues;
  /** 検体番号(英数字とハイフン 15 文字以内)。 */
  specimenNumber: string;
  /** 各医療機関利用領域に書く値(半角 50 文字以内)。 */
  facilityMemo: string;
  janisPatientId: string;
  gender: string | undefined;
  birthDate: string | undefined;
  departmentCode: string;
  submittedDate: string;
  collectedDate: string;
}

export interface JanisRecordResult {
  /** 出せないとき null。理由は errors。 */
  record: string | null;
  errors: string[];
  /** 出すが一部を落とした・置き換えたもの。 */
  warnings: string[];
}

function putSusceptibility(
  record: FixedRecord,
  start: number,
  s: MicroSusceptibilityValues,
  label: string,
  warnings: string[],
): boolean {
  if (!DRUG_CODE.test(s.drugCode)) {
    warnings.push(`${label}: 抗菌薬コードが JANIS のコードではないため除きました`);
    return false;
  }
  const mic = s.mic ? janisMic(s.mic) : null;
  if (s.mic && !mic) warnings.push(`${label}: MIC「${s.mic}」を書けないため除きました`);
  if (mic?.rounded) warnings.push(`${label}: MIC「${s.mic}」を丸めました`);
  const zone = /^\d{1,2}$/.test(s.zone) ? s.zone : "";
  if (s.zone && !zone) warnings.push(`${label}: 阻止円径「${s.zone}」を書けないため除きました`);
  if (!mic && !zone && !s.sir && !s.grade) {
    warnings.push(`${label}: 結果が無いため除きました`);
    return false;
  }
  let method = s.methodCode;
  if (!METHOD_CODE.test(method)) {
    method = METHOD_OTHER;
    warnings.push(`${label}: 測定法を「99 その他」にしました`);
  }
  record.put(start, 4, s.drugCode);
  record.put(start + 4, 2, method);
  if (mic || zone) record.put(start + 6, 1, COMPARATOR_CODES[s.comparator] ?? "");
  if (mic) record.put(start + 7, 5, mic.text);
  if (zone) record.put(start + 12, 2, zone, "right");
  if (s.sir) record.put(start + 14, 1, s.sir);
  record.put(start + 15, 1, GRADE_CODES[s.grade] ?? "");
  return true;
}

function putOrganism(record: FixedRecord, slot: number, isolate: MicroIsolateValues, warnings: string[]): void {
  const start = ORGANISM_START + ORGANISM_LENGTH * slot;
  record.put(start, 4, isolate.organismCode);
  record.put(start + 4, 1, isolate.quantityType);
  record.put(start + 5, 1, isolate.colonyCount);
  record.put(start + 6, 1, CAUSATIVE_CODES[isolate.causative] ?? "");
  const blockStart = DRUG_BLOCK_START + DRUG_BLOCK_LENGTH * slot;
  let drugSlot = 0;
  for (const s of isolate.susceptibilities) {
    const label = `${isolate.organismName} ${s.drugAbbreviation || s.drugName}`;
    if (drugSlot >= MAX_DRUGS) {
      warnings.push(`${label}: 1 菌 ${MAX_DRUGS} 薬剤を超えたため除きました`);
      continue;
    }
    if (putSusceptibility(record, blockStart + DRUG_LENGTH * drugSlot, s, label, warnings)) drugSlot++;
  }
}

/** 検体 1 件を JANIS のレコードにする。 */
export function buildJanisRecord(facilityCode: string, input: JanisSpecimenInput): JanisRecordResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { values } = input;
  if (!janisFacilityCodeValid(facilityCode)) errors.push("医療機関コードがありません");
  if (!/^[A-Za-z0-9]{1,15}$/.test(input.janisPatientId)) errors.push("患者 ID を作れません");
  if (values.reportStatus !== "final") errors.push("中間報告");
  if (!SPECIMEN_CODE.test(values.specimenTypeCode)) errors.push("材料が JANIS の検査材料コードではありません");
  if (values.setting !== "inpatient" && values.setting !== "outpatient") errors.push("入外区分がありません");
  if (!yyyymmdd(input.submittedDate)) errors.push("検体提出日がありません");
  if (!/^[A-Za-z0-9-]{1,15}$/.test(input.specimenNumber)) errors.push("検体番号を作れません");
  if (errors.length > 0) return { record: null, errors, warnings };

  const record = new FixedRecord();
  record.put(1, 1, "1");
  record.put(2, 5, facilityCode);
  record.put(7, 15, input.janisPatientId);
  record.put(30, 1, input.gender === "male" ? "M" : input.gender === "female" ? "F" : "");
  record.put(31, 8, yyyymmdd(input.birthDate ?? ""));
  record.put(39, 1, values.setting === "inpatient" ? "2" : "1");
  record.put(40, 3, input.departmentCode);

  record.put(467, 3, values.specimenTypeCode);
  record.put(470, 8, yyyymmdd(input.submittedDate));
  record.put(478, 8, yyyymmdd(input.collectedDate));
  if (values.millerJones) {
    record.put(486, 1, "1");
    record.put(487, 1, MILLER_JONES_CODES[values.millerJones] ?? "");
  }
  if (values.geckler) {
    record.put(488, 1, "1");
    record.put(489, 1, /^[1-6]$/.test(values.geckler) ? values.geckler : "");
  }
  if (values.pyuriaMethod || values.pyuriaResult) {
    record.put(497, 1, PYURIA_METHOD_CODES[values.pyuriaMethod] ?? "");
    record.put(498, 1, FOUR_STEP_CODES[values.pyuriaResult] ?? "");
  }

  const isolates = values.isolates.filter((isolate) => {
    if (ORGANISM_CODE.test(isolate.organismCode)) return true;
    warnings.push(`${isolate.organismName || "菌"}: 菌名コードが JANIS のコードではないため除きました`);
    return false;
  });
  if (isolates.length > MAX_ORGANISMS) warnings.push(`分離菌が ${MAX_ORGANISMS} 株を超えたため 6 株目以降を除きました`);
  // 分離菌が無ければ陰性。培養結果が陽性でも菌が無ければ JANIS では陽性として数えられないので陰性で出す。
  if (isolates.length === 0) {
    record.put(499, 1, "1");
    if (values.culture === "positive") warnings.push("培養陽性ですが出せる分離菌がありません");
  }
  isolates.slice(0, MAX_ORGANISMS).forEach((isolate, slot) => putOrganism(record, slot, isolate, warnings));

  record.put(2958, 1, "(");
  record.put(2959, 15, input.specimenNumber);
  record.put(2974, 1, ")");
  record.put(2997, 4, JANIS_DATA_VERSION);
  record.put(3001, 50, input.facilityMemo);
  return { record: record.toString(), errors, warnings };
}

/** 提出ファイルの中身(レコードを CRLF でつなぐ)。 */
export function janisFileContent(records: string[]): string {
  return records.map((record) => `${record}\r\n`).join("");
}

// ---- 提出月の行 ----

/** 細菌検査の検体提出日(受付日)。オーダーの進捗の受付時刻、無ければ採取日。 */
export function janisSubmittedDate(
  report: fhir4.DiagnosticReport,
  values: MicroResultFormValues,
  tasksByOrderId: Map<string, fhir4.Task>,
): { date: string; fromCollection: boolean } {
  const accepted = localDay(tasksByOrderId.get(values.orderId)?.executionPeriod?.start);
  if (accepted && accepted >= values.specimenDate) return { date: accepted, fromCollection: false };
  return { date: values.specimenDate || localDay(report.effectiveDateTime), fromCollection: true };
}

/** 検体番号。レポートの id からハイフンを除いた先頭 15 文字(id は上流が振る UUID)。 */
export function janisSpecimenNumber(reportId: string): string {
  return reportId.replace(/[^A-Za-z0-9]/g, "").slice(0, 15);
}

/** 提出月(YYYY-MM)の 1 日と末日。 */
export function janisMonthRange(month: string): { from: string; to: string } {
  const from = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** 読み込む採取日の始まり。提出月より前に採って月内に受け付けた検体を拾うため、月初の 30 日前から読む。 */
export function janisReadFrom(month: string): string {
  return addDays(janisMonthRange(month).from, -30);
}

export interface JanisRow {
  report: fhir4.DiagnosticReport;
  patientId: string;
  values: MicroResultFormValues;
  submittedDate: string;
  /** 受付の記録が無く、採取日を検体提出日にした。 */
  submittedFromCollection: boolean;
  departmentCode: string;
  result: JanisRecordResult;
}

export interface JanisRowSource {
  reports: fhir4.DiagnosticReport[];
  observations: Map<string, fhir4.Observation>;
  specimens: Map<string, fhir4.Specimen>;
  patients: Map<string, fhir4.Patient>;
  tasks: fhir4.Task[];
}

/**
 * 提出月の行。検体提出日が月内の検体だけを、提出日・患者 ID の順に並べる。patientIds は Patient の id →
 * JANIS の患者 ID(鍵付きハッシュ)、departments は診療科の id → Organization。
 */
export function janisRows(
  source: JanisRowSource,
  month: string,
  facilityCode: string,
  patientIds: Map<string, string>,
  departments: Map<string, fhir4.Organization>,
): JanisRow[] {
  const { from, to } = janisMonthRange(month);
  const tasks = microTasksByOrderId(source.tasks);
  const rows: JanisRow[] = [];
  for (const report of source.reports) {
    if (!report.id) continue;
    const observations = observationIdsFromReport(report).flatMap((id) => source.observations.get(id) ?? []);
    const specimens = (report.specimen ?? []).flatMap((ref) => source.specimens.get(ref.reference?.split("/").pop() ?? "") ?? []);
    const values = parseMicroResultForm(report, observations, specimens);
    const submitted = janisSubmittedDate(report, values, tasks);
    if (submitted.date < from || submitted.date > to) continue;
    const patientId = report.subject?.reference?.split("/").pop() ?? "";
    const patient = source.patients.get(patientId);
    const departmentCode = janisDepartmentCode(departments.get(values.departmentId));
    const result = buildJanisRecord(facilityCode, {
      values,
      specimenNumber: janisSpecimenNumber(report.id),
      facilityMemo: report.id.length <= 50 ? report.id : "",
      janisPatientId: patientIds.get(patientId) ?? "",
      gender: patient?.gender,
      birthDate: patient?.birthDate,
      departmentCode,
      submittedDate: submitted.date,
      collectedDate: values.specimenDate,
    });
    rows.push({
      report,
      patientId,
      values,
      submittedDate: submitted.date,
      submittedFromCollection: submitted.fromCollection,
      departmentCode,
      result,
    });
  }
  return rows.sort(
    (a, b) =>
      a.submittedDate.localeCompare(b.submittedDate) ||
      a.patientId.localeCompare(b.patientId) ||
      (a.report.id ?? "").localeCompare(b.report.id ?? ""),
  );
}
