// 帳票出力(/reports/*)のクライアント。認証は /fhir と同水準
// (ログインセッション Cookie。非 GET は CSRF トークンを付ける)。
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import type { DocumentFormProblem, PdfFieldPayload } from "../fhir/documentFormLayout";
import type { LabLabelScope } from "../fhir/labSpecimenHelpers";
import { notifyUnauthorized, withCsrfHeaders } from "./session";

export interface ReportLayoutStatus {
  registered: boolean;
  name?: string;
  updated_at?: string;
}

export async function fetchReportLayoutStatus(canonical: string): Promise<ReportLayoutStatus> {
  const res = await fetch(`/reports/layouts?canonical=${encodeURIComponent(canonical)}`);
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) throw new Error(`帳票レイアウトの照会に失敗しました (HTTP ${res.status})`);
  return (await res.json()) as ReportLayoutStatus;
}

/**
 * 様式テンプレートの表示用 PDF。画面が整形した値を送り、ページ画像の上に描いたものを受け取る。
 * 保存は呼び出し側が Binary + DocumentReference として行う。
 */
export async function postDocumentFormPdf(templateId: number, fields: PdfFieldPayload[]): Promise<Blob> {
  const res = await fetch(`/reports/document_forms/${templateId}/pdf`, {
    method: "POST",
    headers: withCsrfHeaders("POST", { "Content-Type": "application/json" }),
    body: JSON.stringify({ fields }),
  });
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) {
    let message = `PDF を作成できませんでした (HTTP ${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // 非 JSON はそのまま
    }
    throw new Error(message);
  }
  return res.blob();
}

const NO_PROBLEMS: DocumentFormProblem[] = [];

async function postDocumentFormCheck(
  templateId: number,
  fields: PdfFieldPayload[],
  signal: AbortSignal,
): Promise<DocumentFormProblem[]> {
  const res = await fetch(`/reports/document_forms/${templateId}/check`, {
    method: "POST",
    headers: withCsrfHeaders("POST", { "Content-Type": "application/json" }),
    body: JSON.stringify({ fields }),
    signal,
  });
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) throw new Error(`様式の文字あふれを確認できませんでした (HTTP ${res.status})`);
  return ((await res.json()) as { problems: DocumentFormProblem[] }).problems;
}

/**
 * 様式に入力した値のうち、PDF にすると紙に出し切れない項目。入力の補助なので、確認できないときは
 * 何も返さない(作成のときに backend が同じ判定で止める)。
 */
export function useDocumentFormProblems(
  template: { id: number; questionnaire_version?: string | null },
  fields: PdfFieldPayload[],
): DocumentFormProblem[] {
  const { data } = useQuery({
    queryKey: ["document-form-check", template.id, template.questionnaire_version, fields],
    queryFn: ({ signal }) => postDocumentFormCheck(template.id, fields, signal),
    enabled: fields.length > 0,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  return data ?? NO_PROBLEMS;
}

/** 複数オーダーの検体ラベルを order の順に 1 つにまとめた PDF。 */
export async function postLabLabelsPdf(orderIds: string[], scope: LabLabelScope): Promise<Blob> {
  const res = await fetch("/reports/lab_labels/pdf", {
    method: "POST",
    headers: withCsrfHeaders("POST", { "Content-Type": "application/json" }),
    body: JSON.stringify({ order_ids: orderIds, scope }),
  });
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) throw new Error(`検体ラベルを発行できませんでした (HTTP ${res.status})`);
  return res.blob();
}

/** 複数オーダーの処方箋を order の順に 1 つにまとめた PDF。 */
export async function postPrescriptionsPdf(orderIds: string[]): Promise<Blob> {
  const res = await fetch("/reports/prescriptions/pdf", {
    method: "POST",
    headers: withCsrfHeaders("POST", { "Content-Type": "application/json" }),
    body: JSON.stringify({ order_ids: orderIds }),
  });
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) throw new Error(`処方箋を発行できませんでした (HTTP ${res.status})`);
  return res.blob();
}

async function postInjectionPdf(path: string, label: string, orderIds: string[]): Promise<Blob> {
  const res = await fetch(path, {
    method: "POST",
    headers: withCsrfHeaders("POST", { "Content-Type": "application/json" }),
    body: JSON.stringify({ order_ids: orderIds }),
  });
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) throw new Error(`${label}を発行できませんでした (HTTP ${res.status})`);
  return res.blob();
}

/** 複数オーダーの注射箋を order の順に 1 つにまとめた PDF。 */
export function postInjectionsPdf(orderIds: string[]): Promise<Blob> {
  return postInjectionPdf("/reports/injections/pdf", "注射箋", orderIds);
}

/** 複数オーダーの注射ラベルを order の順に 1 つにまとめた PDF。 */
export function postInjectionLabelsPdf(orderIds: string[]): Promise<Blob> {
  return postInjectionPdf("/reports/injection_labels/pdf", "注射ラベル", orderIds);
}

/** QuestionnaireResponse の帳票 PDF の URL(新規タブでそのまま開ける)。 */
export function questionnaireResponsePdfUrl(qrId: string): string {
  return `/reports/questionnaire_responses/${encodeURIComponent(qrId)}/pdf`;
}

/** 検体検査オーダー 1 件ぶんの検体ラベル PDF の URL(1 ページ = 採取管 1 本)。 */
export function labLabelPdfUrl(orderId: string): string {
  return `/reports/lab_labels/${encodeURIComponent(orderId)}/pdf`;
}

/** 輸血関連情報カード(患者 1 人ぶん。血液型・不規則抗体・移植後の型・輸血歴・副作用歴)PDF の URL。 */
export function transfusionCardPdfUrl(patientId: string): string {
  return `/reports/transfusion_cards/${encodeURIComponent(patientId)}/pdf`;
}

/** 自己血の採血ラベル PDF の URL(採血記録 1 件 = 1 枚)。 */
export function autologousLabelPdfUrl(procedureId: string): string {
  return `/reports/autologous_labels/${encodeURIComponent(procedureId)}/pdf`;
}

/** 病理検査オーダー 1 件ぶんの検体ラベル PDF の URL(1 ページ = 容器 1 つ)。 */
export function pathoLabelPdfUrl(orderId: string): string {
  return `/reports/patho_labels/${encodeURIComponent(orderId)}/pdf`;
}

/** 細菌検査オーダー 1 件ぶんの検体ラベル PDF の URL(1 ページ = 容器 1 つ)。 */
export function microLabelPdfUrl(orderId: string): string {
  return `/reports/micro_labels/${encodeURIComponent(orderId)}/pdf`;
}

/**
 * 処方オーダー 1 件ぶんの処方箋 PDF の URL。院外処方は様式第2号、それ以外は院内の
 * 簡易様式で、どちらで刷るかはオーダーの区分から backend が決める。
 */
export function prescriptionPdfUrl(orderId: string): string {
  return `/reports/prescriptions/${encodeURIComponent(orderId)}/pdf`;
}

/** 注射オーダー(1 日分)1 件ぶんの注射箋(注射指示票を兼ねる)PDF の URL。 */
export function injectionPdfUrl(orderId: string): string {
  return `/reports/injections/${encodeURIComponent(orderId)}/pdf`;
}

/** 注射オーダー 1 件ぶんの注射ラベル PDF の URL(1 ページ = RP 1 つ)。 */
export function injectionLabelPdfUrl(orderId: string): string {
  return `/reports/injection_labels/${encodeURIComponent(orderId)}/pdf`;
}

/** 化学療法実施計画書(適用 1 件の 1 クールぶん)の PDF の URL。 */
export function regimenPlanPdfUrl(regimenOrderId: string, cycle: number): string {
  return `/reports/regimens/${encodeURIComponent(regimenOrderId)}/plan/pdf?cycle=${cycle}`;
}

/** 患者向けの化学療法スケジュール表(登録済みのクール全部。1 ページ = 1 か月)の PDF の URL。 */
export function regimenSchedulePdfUrl(regimenOrderId: string): string {
  return `/reports/regimens/${encodeURIComponent(regimenOrderId)}/schedule/pdf`;
}

/** 外部公開用のレジメン(承認済のレジメンマスタ 1 件。患者情報なし)の PDF の URL。 */
export function regimenPublicPdfUrl(regimenId: number): string {
  return `/reports/regimen_masters/${regimenId}/pdf`;
}

/** 注射箋と注射ラベルを 1 つのタブに並べる画面(pages/InjectionPrintPage)。 */
export const INJECTION_PRINT_PATH = "/injection-print";

export function injectionPrintUrl(orderId: string): string {
  return `${INJECTION_PRINT_PATH}/${encodeURIComponent(orderId)}`;
}

/** 一括発行した注射箋と注射ラベルを並べる画面。PDF は開く側が作った blob: の URL で渡す。 */
export const INJECTION_BATCH_PRINT_PATH = `${INJECTION_PRINT_PATH}/batch`;

export function injectionBatchPrintUrl(orderPdfUrl: string, labelPdfUrl: string): string {
  return `${INJECTION_BATCH_PRINT_PATH}?${new URLSearchParams({ order: orderPdfUrl, label: labelPdfUrl })}`;
}

/** パス定義のパスシートを紙に出す画面(pages/PathwayPrintPage)。 */
export const PATHWAY_PRINT_PATH = "/pathway-print";

export function pathwayPrintUrl(pathwayId: number | string): string {
  return `${PATHWAY_PRINT_PATH}/${encodeURIComponent(pathwayId)}`;
}

/** 照射録を紙に出す画面(pages/RadIrradiationRecordPage)。実施日 1 日ぶん。 */
export const RAD_IRRADIATION_RECORD_PATH = "/rad-irradiation-record";

export function radIrradiationRecordUrl(date: string): string {
  return `${RAD_IRRADIATION_RECORD_PATH}?date=${encodeURIComponent(date)}`;
}

/** 患者 1 人の予防接種の記録を紙に出す画面(pages/ImmunizationRecordPrintPage)。 */
export const IMMUNIZATION_RECORD_PRINT_PATH = "/immunization-record";

export function immunizationRecordPrintUrl(patientId: string): string {
  return `${IMMUNIZATION_RECORD_PRINT_PATH}/${encodeURIComponent(patientId)}`;
}

/** 外注伝票を紙に出す画面(pages/LabOutsourceSlipPage)。外注先 1 つ・提出日 1 日ぶん。 */
export const LAB_OUTSOURCE_SLIP_PATH = "/lab-outsource-slip";

export function labOutsourceSlipUrl({
  organizationId,
  date,
  from,
  to,
}: {
  organizationId: string;
  /** 提出日。 */
  date: string;
  /** 読みに行く検査日の期間。 */
  from: string;
  to: string;
}): string {
  const params = new URLSearchParams({ organization: organizationId, date, from, to });
  return `${LAB_OUTSOURCE_SLIP_PATH}?${params}`;
}

/** 透析経過表を紙に出す画面(pages/DialysisChartPrintPage)。sessionId は実施記録のハブの id。 */
export const DIALYSIS_CHART_PRINT_PATH = "/dialysis-chart-print";

export function dialysisChartPrintUrl(sessionId: string): string {
  return `${DIALYSIS_CHART_PRINT_PATH}/${encodeURIComponent(sessionId)}`;
}

/** 麻酔チャートを紙に出す画面(pages/AnesthesiaChartPrintPage)。orderId は手術オーダーの id。 */
export const ANESTHESIA_CHART_PRINT_PATH = "/anesthesia-chart-print";

export function anesthesiaChartPrintUrl(orderId: string): string {
  return `${ANESTHESIA_CHART_PRINT_PATH}/${encodeURIComponent(orderId)}`;
}

/** 検体検査結果(DiagnosticReport)1 件ぶんの報告書 PDF の URL(A4、左右 2 段、材料なし)。 */
export function labResultPdfUrl(reportId: string): string {
  return `/reports/lab_results/${encodeURIComponent(reportId)}/pdf`;
}

/** 退院時サマリー(Composition)1 件ぶんの PDF の URL。確定したものだけ刷れる(下書きは 422)。 */
export function dischargeSummaryPdfUrl(compositionId: string): string {
  return `/reports/discharge_summaries/${encodeURIComponent(compositionId)}/pdf`;
}

/** canonical(url|version)に帳票レイアウトが登録されているかを照会する。 */
export function useReportLayoutStatus(canonical: string | undefined) {
  return useQuery({
    queryKey: ["reports", "layout_status", canonical],
    queryFn: () => fetchReportLayoutStatus(canonical!),
    enabled: Boolean(canonical),
    // レイアウトの登録・差し替えは稀なので、画面を行き来するたびに照会しない。
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/**
 * 渡した canonical のうち帳票レイアウトが登録されているもの。一覧の行ごとに PDF の有無を出すため、
 * 回答が指す canonical の種類ぶんだけ照会する(結果は useReportLayoutStatus と共有する)。
 */
export function useRegisteredLayoutCanonicals(canonicals: string[]): Set<string> {
  const distinct = [...new Set(canonicals.filter(Boolean))].sort();
  return useQueries({
    queries: distinct.map((canonical) => ({
      queryKey: ["reports", "layout_status", canonical],
      queryFn: () => fetchReportLayoutStatus(canonical),
      staleTime: 5 * 60_000,
      retry: false,
    })),
    combine: (results) => new Set(distinct.filter((_, i) => results[i]?.data?.registered)),
  });
}

// ---- DPC 様式1 の提出ファイル ----

export type DpcForm1ExportStatus = "none" | "in-progress" | "completed" | "amended";

/** 対象月に退院した入院 1 件と、その様式1 の状態。 */
export interface DpcForm1ExportEncounter {
  encounter_id: string;
  patient_id: string;
  patient_display: string | null;
  admit_date: string | null;
  discharge_date: string | null;
  form1_status: DpcForm1ExportStatus;
  questionnaire_response_id: string | null;
}

export interface DpcForm1ExportWarning {
  type: string;
  message: string;
  encounter_id: string | null;
  patient_id: string | null;
  patient_display: string | null;
  code: string | null;
}

export interface DpcForm1ExportSummary {
  month: string;
  /** 出力できる様式1 が 1 件も無いときは null。 */
  filename: string | null;
  facility_code: string | null;
  encounters: DpcForm1ExportEncounter[];
  warnings: DpcForm1ExportWarning[];
  /** 出力する様式1 の件数(確定・修正済み)。 */
  exported_count: number;
  /** 出力しない入院の件数(未作成・下書き)。 */
  excluded_count: number;
  record_count: number;
}

async function fetchDpcForm1ExportSummary(month: string): Promise<DpcForm1ExportSummary> {
  const res = await fetch(`/reports/dpc_form1?month=${encodeURIComponent(month)}`);
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) throw new Error(`様式1 の対象一覧の取得に失敗しました (HTTP ${res.status})`);
  return (await res.json()) as DpcForm1ExportSummary;
}

/** 退院月(YYYY-MM)ごとの、様式1 の対象入院と作成状況。 */
export function useDpcForm1ExportSummary(month: string) {
  return useQuery({
    queryKey: ["reports", "dpc_form1", month],
    queryFn: () => fetchDpcForm1ExportSummary(month),
    enabled: /^\d{4}-\d{2}$/.test(month),
  });
}

/** 様式1 の提出ファイル(FF1)の URL。開くとダウンロードになる。 */
export function dpcForm1FileUrl(month: string): string {
  return `/reports/dpc_form1/file?month=${encodeURIComponent(month)}`;
}
