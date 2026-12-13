import { notifyUnauthorized, withCsrfHeaders } from "../session";

export type MasterType =
  | "hot_codes"
  | "medicines"
  | "medicine_usages"
  | "jlac_items"
  | "diseases"
  | "modifiers"
  | "disease_indexes"
  | "jfagy_allergens"
  | "jfagy_drugs"
  | "medicine_ingredients"
  | "atc_classes"
  | "lab_specimens"
  | "rad_jj1017_codes"
  | "rad_frequent_codes"
  | "medical_materials"
  | "medical_device_codes"
  | "medical_procedures"
  | "comments"
  | "comment_relations"
  | "micro_specimen_types"
  | "micro_organisms"
  | "micro_antimicrobials"
  | "micro_susceptibility_methods"
  | "nursing_acts"
  | "nursing_observations"
  | "nursing_observation_results"
  | "nursing_units"
  | "postal_codes"
  | "national_public_expenses"
  | "regional_public_expenses"
  | "ctcae_terms"
  | "bom_outcomes"
  | "bom_assessments"
  | "dpc_tables"
  | "dpc_stem7_codes"
  | "nursing_acuity_codes"
  | "holidays";

export interface MasterImportResult {
  imported: number;
  /** 取り込めなかった行数。配布ファイルの欠番・桁不足・重複を数えるマスタだけが返す。 */
  skipped?: number;
  /** JJ1017 部品コード・DPC 電子点数表: 取り込んだ要素(シート)ごとの件数。 */
  elements?: Record<string, number>;
  /** JJ1017 頻用コード: 取り込んだ区分ごとの件数。 */
  categories?: Record<string, number>;
  /** JANIS 病原体コード: 実際に読んだ版シート名(最新版だけを読むため)。 */
  sheet?: string;
  /** 医科診療行為: ファイル名から読んだ配布日(YYYY-MM-DD)。 */
  file_date?: string;
  /** 医科診療行為: 年度版(改定の施行日、YYYY-MM-DD)。 */
  edition?: string;
  /** 医科診療行為: 世代の突き合わせの結果ごとの件数。 */
  counts?: MasterGenerationCounts;
  /** 医科診療行為: 確認が要る行(最終日を近似にしたコードなど)。 */
  warnings?: string[];
}

/** 世代を持つマスタの取込で、行がどう扱われたか。 */
export interface MasterGenerationCounts {
  /** 新しいコード。 */
  created: number;
  /** 前の世代を閉じて足した世代。 */
  revised: number;
  /** その場で上書きした世代(訂正)。 */
  corrected: number;
  /** 開始日を付け替えた、まだ始まっていない世代。 */
  redated: number;
  /** 全件から無くなって終わらせたコード。 */
  closed: number;
  /** 始まる前に取り下げられた世代。 */
  erased: number;
  unchanged: number;
}

/** 世代を持つマスタの、取り込んだ全件ファイルの記録。 */
export interface MasterImportFile {
  id: number;
  filename: string;
  file_date: string;
  edition: string;
  counts: Partial<MasterGenerationCounts>;
  imported_at: string;
}

export interface MasterSearchResult<T> {
  total: number;
  page: number;
  per: number;
  items: T[];
}

// ログインセッションは same-origin fetch に自動で載る。非 GET への CSRF
// トークン付与と 401(セッション失効)の通知だけを行う(fhirClient と同じ)。
export async function masterFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const res = await fetch(url, { ...init, headers: withCsrfHeaders(method, init.headers) });
  if (res.status === 401) notifyUnauthorized();
  return res;
}

export class MasterApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "MasterApiError";
    this.status = status;
  }
}

export async function buildError(res: Response): Promise<MasterApiError> {
  let message = `サーバーエラーが発生しました (HTTP ${res.status})`;
  try {
    const body = (await res.json()) as { error?: string; errors?: string[] };
    if (body.error) message = body.error;
    else if (body.errors?.length) message = body.errors.join(" / ");
  } catch {
    // 非JSONレスポンスはデフォルトメッセージのまま
  }
  return new MasterApiError(message, res.status);
}

/** マスタ取込(/master/<type>/import)。どのマスタも同じ形で受ける。 */
export async function importMaster(
  masterType: MasterType,
  file: File,
  options: { reset?: boolean } = {},
): Promise<MasterImportResult> {
  const formData = new FormData();
  formData.append("file", file);
  // 全世代を消してから取り込む(世代を持つマスタだけが見る)。
  if (options.reset) formData.append("reset", "true");

  // Content-Type は指定しない（ブラウザが multipart boundary 付きで設定する）
  const res = await masterFetch(`/master/${masterType}/import`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MasterImportResult;
}

/** 世代を持つマスタの、取り込んだ全件ファイル(新しい順)。 */
export async function fetchMasterImportFiles(masterType: MasterType): Promise<MasterImportFile[]> {
  const res = await masterFetch(`/master/${masterType}/import_files`);
  if (!res.ok) throw await buildError(res);
  return ((await res.json()) as { items: MasterImportFile[] }).items;
}
