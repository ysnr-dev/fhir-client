import type { IncidentReport, IncidentStatsCell } from "../api/masterClient";
import { addDays, addMonths } from "./dates";

// インシデント報告の区分と集計(docs/incident-report-design.md)。区分のコードは backend の
// IncidentReport(CATEGORIES・LEVELS・POTENTIAL_SEVERITIES)と揃える。

export interface IncidentOption {
  code: string;
  label: string;
}

/** 事例の概要(医療事故情報収集等事業の区分)。 */
export const INCIDENT_CATEGORIES: IncidentOption[] = [
  { code: "drug", label: "薬剤" },
  { code: "transfusion", label: "輸血" },
  { code: "treatment", label: "治療・処置" },
  { code: "device", label: "医療機器等" },
  { code: "tube", label: "ドレーン・チューブ" },
  { code: "exam", label: "検査" },
  { code: "care", label: "療養上の世話" },
  { code: "other", label: "その他" },
];

/** 概要の中の内容。挙げていない概要は内容を持たない。 */
export const INCIDENT_SUBCATEGORIES: Record<string, IncidentOption[]> = {
  drug: [
    { code: "prescription", label: "処方" },
    { code: "dispensing", label: "調剤" },
    { code: "administration", label: "与薬" },
    { code: "injection", label: "注射・点滴" },
  ],
  care: [
    { code: "fall", label: "転倒" },
    { code: "drop", label: "転落" },
    { code: "aspiration", label: "誤嚥・誤飲" },
    { code: "meal", label: "食事" },
    { code: "transfer", label: "移動・搬送" },
  ],
};

/** 転倒・転落として数える内容。 */
export const INCIDENT_FALL_SUBCATEGORIES = ["fall", "drop"];

/** 影響度レベル(国立大学附属病院医療安全管理協議会の分類)。 */
export const INCIDENT_LEVELS: IncidentOption[] = [
  { code: "0", label: "実施されなかった" },
  { code: "1", label: "実害なし" },
  { code: "2", label: "観察の強化・検査を要した" },
  { code: "3a", label: "簡単な処置・治療を要した" },
  { code: "3b", label: "濃厚な処置・治療を要した" },
  { code: "4a", label: "障害が残った(機能障害なし)" },
  { code: "4b", label: "障害が残った(機能障害あり)" },
  { code: "5", label: "死亡" },
];

/** レベル 0 のとき、実施されていた場合に考えられた影響(ヒヤリ・ハットの発生件数情報の列)。 */
export const INCIDENT_POTENTIAL_SEVERITIES: IncidentOption[] = [
  { code: "severe", label: "死亡・重篤" },
  { code: "intensive", label: "濃厚な処置・治療" },
  { code: "minor", label: "軽微な処置・治療または不要" },
];

/** 誤った医療が実施され、影響が軽微までだったレベル(ヒヤリ・ハットの「実施あり」)。 */
const NEAR_MISS_PERFORMED_LEVELS = ["1", "2", "3a"];
/** 医療事故情報の報告の候補にするレベル。 */
export const INCIDENT_ACCIDENT_LEVELS = ["3b", "4a", "4b", "5"];
/** 医療事故情報の報告期限(発生日からの日数)。 */
export const INCIDENT_EXTERNAL_DUE_DAYS = 14;

export const INCIDENT_FACTORS: IncidentOption[] = [
  { code: "check", label: "確認を怠った" },
  { code: "observation", label: "観察を怠った" },
  { code: "reporting", label: "報告が遅れた" },
  { code: "record", label: "記録の不備" },
  { code: "coordination", label: "連携の不足" },
  { code: "explanation", label: "患者への説明不足" },
  { code: "judgment", label: "判断の誤り" },
  { code: "knowledge", label: "知識不足" },
  { code: "skill", label: "技術・手技が未熟" },
  { code: "workload", label: "繁忙" },
  { code: "physical", label: "身体的条件" },
  { code: "mental", label: "心理的条件" },
  { code: "system", label: "コンピュータシステム" },
  { code: "medicine", label: "医薬品" },
  { code: "equipment", label: "医療機器" },
  { code: "facility", label: "施設・設備" },
  { code: "supplies", label: "諸物品" },
  { code: "patient", label: "患者側" },
  { code: "training", label: "教育・訓練" },
  { code: "mechanism", label: "仕組み" },
  { code: "rule", label: "ルールの不備" },
  { code: "other", label: "その他" },
];

export const INCIDENT_OCCUPATIONS: IncidentOption[] = [
  { code: "doctor", label: "医師" },
  { code: "dentist", label: "歯科医師" },
  { code: "nurse", label: "看護師" },
  { code: "assistant-nurse", label: "准看護師" },
  { code: "midwife", label: "助産師" },
  { code: "pharmacist", label: "薬剤師" },
  { code: "clinical-engineer", label: "臨床工学技士" },
  { code: "radiographer", label: "診療放射線技師" },
  { code: "lab-technician", label: "臨床検査技師" },
  { code: "dietitian", label: "管理栄養士" },
  { code: "therapist", label: "リハビリ職" },
  { code: "nursing-aide", label: "看護助手" },
  { code: "clerk", label: "事務職員" },
  { code: "other", label: "その他" },
];

export const INCIDENT_PLACES: IncidentOption[] = [
  { code: "ward-room", label: "病室" },
  { code: "nurse-station", label: "ナースステーション" },
  { code: "corridor", label: "廊下" },
  { code: "toilet", label: "トイレ" },
  { code: "bathroom", label: "浴室" },
  { code: "outpatient", label: "外来診察室" },
  { code: "treatment-room", label: "処置室" },
  { code: "operating-room", label: "手術室" },
  { code: "icu", label: "ICU" },
  { code: "emergency", label: "救急外来" },
  { code: "exam-room", label: "検査室" },
  { code: "radiology", label: "放射線撮影室" },
  { code: "pharmacy", label: "薬局" },
  { code: "rehab", label: "リハビリ室" },
  { code: "dialysis", label: "透析室" },
  { code: "other", label: "その他" },
];

export const INCIDENT_STATUS_LABELS: Record<string, string> = { submitted: "未確認", reviewed: "確認済" };
export const INCIDENT_EXTERNAL_LABELS: Record<string, string> = { none: "対象外", target: "対象", reported: "報告済" };

export function incidentLabel(options: IncidentOption[], code: string | null | undefined): string {
  if (!code) return "";
  return options.find((option) => option.code === code)?.label ?? code;
}

/** 概要と内容を 1 つにした表示(「療養上の世話 / 転倒」)。 */
export function incidentCategoryLabel(report: Pick<IncidentReport, "category" | "subcategory">): string {
  const category = incidentLabel(INCIDENT_CATEGORIES, report.category);
  const subcategory = incidentLabel(INCIDENT_SUBCATEGORIES[report.category] ?? [], report.subcategory);
  return subcategory ? `${category} / ${subcategory}` : category;
}

/** 医療事故情報の報告期限。 */
export function incidentExternalDueDate(report: Pick<IncidentReport, "occurred_on">): string {
  return addDays(report.occurred_on, INCIDENT_EXTERNAL_DUE_DAYS);
}

// ---- 集計 ----

export interface IncidentPivotRow {
  label: string;
  /** 列のコード順の件数。 */
  counts: number[];
  total: number;
}

/**
 * ますを行の見出しごとにまとめ、列(columnCodes)ごとの件数にする。末尾は合計の行。
 * rowOrder を渡すとその順に(件数 0 の行も)並べ、渡さなければ見出しの順。
 */
export function incidentPivot(
  cells: IncidentStatsCell[],
  rowOf: (cell: IncidentStatsCell) => string,
  columnOf: (cell: IncidentStatsCell) => string | null,
  columnCodes: string[],
  rowOrder?: string[],
): IncidentPivotRow[] {
  const empty = () => columnCodes.map(() => 0);
  const byRow = new Map<string, number[]>((rowOrder ?? []).map((label) => [label, empty()]));
  const totals = empty();
  for (const cell of cells) {
    const index = columnCodes.indexOf(columnOf(cell) ?? "");
    if (index < 0) continue;
    const label = rowOf(cell);
    const counts = byRow.get(label) ?? empty();
    counts[index] += cell.count;
    totals[index] += cell.count;
    byRow.set(label, counts);
  }
  const labels = rowOrder ?? [...byRow.keys()].sort((a, b) => a.localeCompare(b, "ja"));
  const sum = (counts: number[]) => counts.reduce((a, b) => a + b, 0);
  return [
    ...labels.map((label) => ({ label, counts: byRow.get(label) ?? empty(), total: sum(byRow.get(label) ?? empty()) })),
    { label: "合計", counts: totals, total: sum(totals) },
  ];
}

export function incidentCount(cells: IncidentStatsCell[], predicate: (cell: IncidentStatsCell) => boolean): number {
  return cells.reduce((sum, cell) => (predicate(cell) ? sum + cell.count : sum), 0);
}

/** ヒヤリ・ハットの発生件数情報の列(実施なしの影響 3 つ + 実施あり)。 */
export const NEAR_MISS_COLUMNS: IncidentOption[] = [
  ...INCIDENT_POTENTIAL_SEVERITIES,
  { code: "performed", label: "実施あり" },
];

/** ますが発生件数情報のどの列に入るか。3b 以上は医療事故情報の側なので数えない(null)。 */
export function nearMissColumnOf(cell: Pick<IncidentStatsCell, "level" | "potential_severity">): string | null {
  if (cell.level === "0") return cell.potential_severity;
  return NEAR_MISS_PERFORMED_LEVELS.includes(cell.level) ? "performed" : null;
}

// ---- 四半期 ----

export interface IncidentQuarter {
  /** "2026-Q4" の形。 */
  key: string;
  label: string;
  from: string;
  to: string;
}

/** その日を含む四半期(1〜3 月が第 1 四半期)。 */
export function incidentQuarterOf(date: string): IncidentQuarter {
  const [year, month] = date.split("-").map(Number);
  const quarter = Math.ceil(month / 3);
  const from = `${year}-${String(quarter * 3 - 2).padStart(2, "0")}-01`;
  return {
    key: `${year}-Q${quarter}`,
    label: `${year}年 ${quarter * 3 - 2}〜${quarter * 3}月`,
    from,
    to: addDays(addMonths(from, 3), -1),
  };
}

/** today を含む四半期から過去へ count 個。 */
export function recentIncidentQuarters(todayValue: string, count: number): IncidentQuarter[] {
  const current = incidentQuarterOf(todayValue);
  return Array.from({ length: count }, (_, i) => incidentQuarterOf(addMonths(current.from, -3 * i)));
}

// ---- CSV ----

export const INCIDENT_CSV_HEADER = [
  "報告番号",
  "発生日",
  "発生時刻",
  "概要",
  "内容",
  "影響度レベル",
  "実施されていた場合の影響",
  "患者番号",
  "発生部署",
  "発生場所",
  "事例の内容",
  "行った対応",
  "背景・要因",
  "発生要因",
  "改善策",
  "報告者の職種",
  "状態",
  "所見",
  "医療事故情報の報告",
  "報告日",
];

export function incidentCsvCells(report: IncidentReport, patientNumber: string): (string | number)[] {
  return [
    report.id,
    report.occurred_on,
    report.occurred_time ?? "",
    incidentLabel(INCIDENT_CATEGORIES, report.category),
    incidentLabel(INCIDENT_SUBCATEGORIES[report.category] ?? [], report.subcategory),
    report.level,
    incidentLabel(INCIDENT_POTENTIAL_SEVERITIES, report.potential_severity),
    patientNumber,
    report.unit_name ?? "",
    incidentLabel(INCIDENT_PLACES, report.place),
    report.summary,
    report.response,
    report.background,
    report.factors.map((code) => incidentLabel(INCIDENT_FACTORS, code)).join("、"),
    report.prevention,
    incidentLabel(INCIDENT_OCCUPATIONS, report.reporter_occupation),
    INCIDENT_STATUS_LABELS[report.status] ?? report.status,
    report.review_note,
    INCIDENT_EXTERNAL_LABELS[report.external_report] ?? report.external_report,
    report.external_reported_on ?? "",
  ];
}
