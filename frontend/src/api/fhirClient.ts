import { withVersionLock } from "../fhir/shared";
import { stagedDeleteReason } from "../lib/deleteReasonStage";
import { notifyUnauthorized, withCsrfHeaders } from "./session";

const BASE = "/fhir";
const FHIR_JSON = "application/fhir+json";

// ログインセッション(HttpOnly Cookie)は same-origin fetch に自動で載る。
// ここでは非 GET への CSRF トークン付与と、401(このアプリ自身のセッション
// 失効。上流の 401 は backend が 502 に読み替える)の通知だけを行う。
async function fhirFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const res = await fetch(url, { ...init, headers: withCsrfHeaders(method, init.headers) });
  if (res.status === 401) notifyUnauthorized();
  return res;
}

export class FhirError extends Error {
  status: number;
  outcome?: fhir4.OperationOutcome;

  constructor(status: number, outcome?: fhir4.OperationOutcome) {
    super(`FHIR request failed with status ${status}`);
    this.name = "FhirError";
    this.status = status;
    this.outcome = outcome;
  }
}

export interface FhirResult<T> {
  data: T;
  etag: string | null;
}

async function handle<T>(res: Response): Promise<FhirResult<T>> {
  const etag = res.headers.get("ETag");

  if (res.status === 204) {
    if (!res.ok) throw new FhirError(res.status);
    return { data: undefined as T, etag };
  }

  const text = await res.text();
  const body = text ? (JSON.parse(text) as unknown) : undefined;

  if (!res.ok) {
    throw new FhirError(res.status, body as fhir4.OperationOutcome | undefined);
  }

  return { data: body as T, etag };
}

export interface SearchOptions {
  /**
   * 上流に `Prefer: handling=strict` を送る。上流は既定で未知の検索条件を黙って読み飛ばし、
   * 絞り込み無しの全件を返すので、条件が落ちると結果が嘘になる読み込み(データ抽出)で付ける。
   */
  strict?: boolean;
  signal?: AbortSignal;
}

export function searchResource<T extends fhir4.Resource>(
  resourceType: string,
  params: URLSearchParams,
  options: SearchOptions = {},
): Promise<FhirResult<fhir4.Bundle<T>>> {
  return fhirFetch(`${BASE}/${resourceType}?${params.toString()}`, {
    signal: options.signal,
    headers: options.strict ? { Prefer: "handling=strict" } : undefined,
  }).then((r) => handle(r));
}

/**
 * 型レベルの operation(GET /<型>/$<名前>?...)。$distinct-dates のように検索条件を
 * 受けて集計を返すものに使う。応答は operation が定める Resource(多くは Parameters)。
 */
export function typeOperation<T extends fhir4.Resource>(
  resourceType: string,
  operation: string,
  params: URLSearchParams,
  options: SearchOptions = {},
): Promise<FhirResult<T>> {
  return fhirFetch(`${BASE}/${resourceType}/$${operation}?${params.toString()}`, {
    signal: options.signal,
    headers: options.strict ? { Prefer: "handling=strict" } : undefined,
  }).then((r) => handle(r));
}

export function readResource<T extends fhir4.Resource>(
  resourceType: string,
  id: string,
): Promise<FhirResult<T>> {
  return fhirFetch(`${BASE}/${resourceType}/${id}`).then((r) => handle(r));
}

/**
 * リソースの版履歴(history bundle)。上流の /<型>/<id>/_history をそのまま引く。
 * 各 entry.resource がその版の内容で、meta.versionId / meta.lastUpdated を持つ。
 */
export function readHistory<T extends fhir4.Resource>(
  resourceType: string,
  id: string,
  params?: URLSearchParams,
): Promise<FhirResult<fhir4.Bundle<T>>> {
  const query = params?.toString();
  return fhirFetch(
    `${BASE}/${resourceType}/${id}/_history${query ? `?${query}` : ""}`,
  ).then((r) => handle(r));
}

/**
 * 型レベルの版履歴。上流の /<型>/_history に検索パラメータを付けると、合致するリソース
 * (削除済みを含む)の全版に絞られる(`based-on=ServiceRequest/X` でオーダー明細の履歴)。
 * 削除の版は resource を持たず、request.method が DELETE になる。
 */
export function readTypeHistory(
  resourceType: string,
  params: URLSearchParams,
): Promise<FhirResult<fhir4.Bundle>> {
  return fhirFetch(`${BASE}/${resourceType}/_history?${params.toString()}`).then((r) => handle(r));
}

/**
 * Bundle(transaction / batch)を送る。PUT エントリのリソースが読んだ時点の版(meta.versionId)を
 * 持っていれば ifMatch に添えるので、検索・read で得たリソースを書き換えて送る更新は、ここを
 * 通すだけで楽観ロックが効く(版違いは 412)。
 */
export function postBundle(bundle: fhir4.Bundle): Promise<FhirResult<fhir4.Bundle>> {
  const deleteUrls = (bundle.entry ?? []).flatMap((entry) =>
    entry.request?.method === "DELETE" && entry.request.url ? [entry.request.url] : [],
  );
  return fhirFetch(BASE, {
    method: "POST",
    headers: { "Content-Type": FHIR_JSON, ...deleteReasonHeader(deleteUrls) },
    body: JSON.stringify(withVersionLock(bundle)),
  }).then((r) => handle(r));
}

// 確認モーダルで入れた削除の理由(lib/deleteReasonStage)。中継が削除の来歴に書く。
function deleteReasonHeader(deleteUrls: string[]): Record<string, string> {
  const reason = deleteUrls.length > 0 ? stagedDeleteReason(deleteUrls) : null;
  return reason ? { "X-Delete-Reason": encodeURIComponent(reason) } : {};
}

export function createResource<T extends fhir4.Resource>(resource: T): Promise<FhirResult<T>> {
  return fhirFetch(`${BASE}/${resource.resourceType}`, {
    method: "POST",
    headers: { "Content-Type": FHIR_JSON },
    body: JSON.stringify(resource),
  }).then((r) => handle(r));
}

export function updateResource<T extends fhir4.Resource & { id?: string }>(
  resource: T,
  etag: string,
): Promise<FhirResult<T>> {
  return fhirFetch(`${BASE}/${resource.resourceType}/${resource.id}`, {
    method: "PUT",
    headers: { "Content-Type": FHIR_JSON, "If-Match": etag },
    body: JSON.stringify(resource),
  }).then((r) => handle(r));
}

export function deleteResource(resourceType: string, id: string): Promise<FhirResult<void>> {
  return fhirFetch(`${BASE}/${resourceType}/${id}`, {
    method: "DELETE",
    headers: deleteReasonHeader([`${resourceType}/${id}`]),
  }).then((r) => handle(r));
}

// Binary を raw バイトで取得する。非 FHIR な Accept を送ると上流が data を
// decode した生バイトを contentType 付きで返す(Accept が空・json・*/* だと
// FHIR JSON 表現になるので、必ず具体的な型を送る)。
export async function fetchBinaryBlob(id: string, accept = "application/octet-stream"): Promise<Blob> {
  const res = await fhirFetch(`${BASE}/Binary/${id}`, { headers: { Accept: accept } });
  if (!res.ok) throw new FhirError(res.status);
  return res.blob();
}

// Binary を dataURL にする。
export async function fetchBinaryImage(id: string): Promise<string> {
  const blob = await fetchBinaryBlob(id, "image/*");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("画像の読み込みに失敗しました。"));
    reader.readAsDataURL(blob);
  });
}
