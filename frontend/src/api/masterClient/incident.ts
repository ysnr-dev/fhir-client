import { buildError, masterFetch, type MasterSearchResult } from "./core";

// ---- インシデント報告(docs/incident-report-design.md) ----
// 診療録の外に置く医療安全の記録。全職員が報告し、医療安全管理者が確認して区分を整える。

export type IncidentStatus = "submitted" | "reviewed";
export type IncidentExternalReport = "none" | "target" | "reported";

export interface IncidentReport {
  id: number;
  /** 発生日(YYYY-MM-DD)。 */
  occurred_on: string;
  /** 発生時刻(HH:MM)。 */
  occurred_time: string | null;
  /** 事例の概要(INCIDENT_CATEGORIES のコード)。 */
  category: string;
  subcategory: string | null;
  /** 影響度レベル(INCIDENT_LEVELS のコード)。 */
  level: string;
  /** レベル 0 のとき、実施されていた場合に考えられた影響。 */
  potential_severity: string | null;
  /** 上流 Patient.id。患者のいない報告は null。 */
  patient_id: string | null;
  /** 発生部署(Location/xx か Organization/xx)。 */
  unit_ref: string | null;
  unit_name: string | null;
  place: string | null;
  summary: string;
  response: string;
  background: string;
  /** 発生要因(INCIDENT_FACTORS のコード)。 */
  factors: string[];
  prevention: string;
  reporter_id: string | null;
  reporter_name: string | null;
  reporter_occupation: string | null;
  status: IncidentStatus;
  review_note: string;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  /** 医療事故情報の報告(対象外 / 対象 / 報告済)。 */
  external_report: IncidentExternalReport;
  external_reported_on: string | null;
  /** ログイン中の人が中身を直せる(確認される前の報告者本人か administrator)。 */
  editable: boolean;
  created_at: string;
  updated_at: string;
}

export interface IncidentReportPayload {
  occurred_on: string;
  occurred_time: string | null;
  category: string;
  subcategory: string | null;
  level: string;
  potential_severity: string | null;
  patient_id: string | null;
  unit_ref: string | null;
  unit_name: string | null;
  place: string | null;
  summary: string;
  response: string;
  background: string;
  factors: string[];
  prevention: string;
  /** 表示用の報告者名と職種。報告者の id はサーバーがログイン本人で埋める。 */
  reporter_name?: string | null;
  reporter_occupation?: string | null;
}

export interface IncidentReviewPayload {
  status?: IncidentStatus;
  category?: string;
  subcategory?: string | null;
  level?: string;
  potential_severity?: string | null;
  review_note?: string;
  external_report?: IncidentExternalReport;
  external_reported_on?: string | null;
  reviewed_by_name?: string | null;
}

export interface IncidentReportListParams {
  /** 自分の報告だけ。 */
  mine?: boolean;
  /** 発生日の期間。 */
  from?: string;
  to?: string;
  status?: string;
  category?: string;
  level?: string;
  external_report?: string;
}

export interface IncidentReportList {
  items: IncidentReport[];
  total: number;
  /** 読み込みの上限で欠けている。 */
  truncated: boolean;
}

/** 集計の 1 ます(発生月 × 概要 × 内容 × レベル × 部署 × 状態の件数)。 */
export interface IncidentStatsCell {
  month: string;
  category: string;
  subcategory: string | null;
  level: string;
  potential_severity: string | null;
  unit_name: string | null;
  status: IncidentStatus;
  count: number;
}

const INCIDENT_REPORTS_PATH = "/master/incident_reports";
const PER_PAGE = 100;
const MAX_PAGES = 20;

function filterQuery(params: IncidentReportListParams): URLSearchParams {
  const query = new URLSearchParams();
  if (params.mine) query.set("mine", "true");
  for (const key of ["from", "to", "status", "category", "level", "external_report"] as const) {
    const value = params[key];
    if (value) query.set(key, value);
  }
  return query;
}

/** 条件に合う報告を全ページ読む(上限で欠けたら truncated)。 */
export async function fetchIncidentReports(params: IncidentReportListParams = {}): Promise<IncidentReportList> {
  const items: IncidentReport[] = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const query = filterQuery(params);
    query.set("page", String(page));
    query.set("per", String(PER_PAGE));
    const res = await masterFetch(`${INCIDENT_REPORTS_PATH}?${query.toString()}`);
    if (!res.ok) throw await buildError(res);
    const result = (await res.json()) as MasterSearchResult<IncidentReport>;
    items.push(...result.items);
    total = result.total;
    if (items.length >= total || result.items.length === 0) break;
  }
  return { items, total, truncated: items.length < total };
}

export async function fetchIncidentStats(params: IncidentReportListParams = {}): Promise<IncidentStatsCell[]> {
  const res = await masterFetch(`${INCIDENT_REPORTS_PATH}/stats?${filterQuery(params).toString()}`);
  if (!res.ok) throw await buildError(res);
  return ((await res.json()) as { cells: IncidentStatsCell[] }).cells;
}

async function send(path: string, method: string, payload: unknown): Promise<IncidentReport> {
  const res = await masterFetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as IncidentReport;
}

export function createIncidentReport(payload: IncidentReportPayload): Promise<IncidentReport> {
  return send(INCIDENT_REPORTS_PATH, "POST", payload);
}

export function updateIncidentReport(id: number, payload: IncidentReportPayload): Promise<IncidentReport> {
  return send(`${INCIDENT_REPORTS_PATH}/${id}`, "PATCH", payload);
}

export function reviewIncidentReport(id: number, payload: IncidentReviewPayload): Promise<IncidentReport> {
  return send(`${INCIDENT_REPORTS_PATH}/${id}/review`, "PATCH", payload);
}

export async function deleteIncidentReport(id: number): Promise<void> {
  const res = await masterFetch(`${INCIDENT_REPORTS_PATH}/${id}`, { method: "DELETE" });
  if (!res.ok) throw await buildError(res);
}
