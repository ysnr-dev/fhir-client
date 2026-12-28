import { useQuery } from "@tanstack/react-query";
import { resourceFromBundleResponse, resourceWithImagesBundle } from "../../fhir/schemaImage";
import {
  createResource,
  type FhirResult,
  postBundle,
  searchResource,
  type SearchOptions,
  typeOperation,
  updateResource,
} from "../fhirClient";
import { resourcesOfType } from "../../fhir/shared";

/**
 * 内服の予定を出すのに遡る日数。処方の投与日数には上限が無いが、上流は投与日数を
 * 索引しないので「これより前に始まった処方は引かない」線を引く必要がある。
 */
export const ORAL_LOOKBACK_DAYS = 92;

// シェーマ画像を伴う保存は、画像 Binary と本体を 1 つの transaction Bundle で
// atomic に書く(片方だけ保存されて孤児 Binary が残ることを防ぐ)。画像がない
// 保存は単体リソースの POST / PUT。戻り値は両者で同じ形に揃える。
export async function saveWithImages<T extends fhir4.Resource & { id?: string }>(
  resource: T,
  imageEntries: fhir4.BundleEntry[] | undefined,
  etag?: string,
  fullUrl?: string,
): Promise<FhirResult<T>> {
  if (!imageEntries?.length) {
    return etag ? updateResource(resource, etag) : createResource(resource);
  }

  const { data: bundle } = await postBundle(resourceWithImagesBundle(resource, imageEntries, etag, fullUrl));
  const saved = resourceFromBundleResponse<T>(bundle);
  if (!saved.resource) throw new Error("保存結果を取得できませんでした。");
  return { data: saved.resource, etag: saved.etag };
}

/** 詳細の検索に足すもの。 */
export interface DetailSearchOptions {
  /**
   * 記録を指す来歴(Provenance)と Task も同じ応答に添える(カルテカードの FHIRリソース表示)。
   * 承認待ちの通知は来歴を focus にするので、:iterate で来歴の先まで辿る。
   */
  audit?: boolean;
}

export function appendDetailRevincludes(params: URLSearchParams, options: DetailSearchOptions | undefined) {
  if (options?.audit) params.append("_revinclude:iterate", "Provenance:target,Task:focus,Task:based-on");
}

/** 来歴・Task を添えた応答は別のキャッシュにする(添えない詳細の利用者に余分を返さない)。 */
export function detailKeySuffix(options: DetailSearchOptions | undefined): string[] {
  return options?.audit ? ["audit"] : [];
}

/**
 * オーダー 1 件の詳細を引く hook を作る。ヘッダを `_id` で引き、明細(基づく先を持つ
 * ServiceRequest)や進捗・実施記録は `_revinclude` で同じ応答に添えてもらう。
 * queryKey の種別名は書き込み側の invalidate と対応させる。
 */
export function makeOrderDetailHook<T extends fhir4.Resource = fhir4.ServiceRequest>(
  kind: string,
  revincludes: { iterate?: string[]; direct?: string[] },
) {
  return function useOrderDetail(srId: string | undefined, options?: DetailSearchOptions) {
    const params = new URLSearchParams();
    if (srId) params.set("_id", srId);
    for (const target of revincludes.iterate ?? []) params.append("_revinclude:iterate", target);
    for (const target of revincludes.direct ?? []) params.append("_revinclude", target);
    appendDetailRevincludes(params, options);

    return useQuery({
      queryKey: ["ServiceRequest", "detail", kind, srId, ...detailKeySuffix(options)],
      queryFn: () => searchResource<T>("ServiceRequest", params),
      enabled: Boolean(srId),
    });
  };
}

/** ヘッダと明細(パネルの構成項目まで 2 段)を 1 リクエストで受け取る。 */
export const ORDER_ITEM_REVINCLUDES = { iterate: ["ServiceRequest:based-on"] };
/** 明細を持たないヘッダに、進捗と実施記録を添える。 */
export const ORDER_PERFORM_REVINCLUDES = { direct: ["Task:focus", "Procedure:based-on"] };

// ---- 部門ワークリスト共通 ----
//
// 放射線・検体検査・処方の一覧は、1 日ぶんのオーダー(ヘッダ)を _offset で
// ページングしながら全件読み、患者(_include)と進捗(Task の _revinclude)を
// 同じ応答から回収する、という骨格が共通。ドメインごとの明細の回収と行の
// 組み立てはコールバックで注入する。

export const WORKLIST_PAGE = 500;

// ---- $distinct-dates(サーバー集計) ----

/** 実行環境のタイムゾーンオフセット("+09:00" 形式)。$distinct-dates の日境界に使う。 */
function localTimezoneOffset(): string {
  const minutes = -new Date().getTimezoneOffset();
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

interface DistinctDatesResult {
  /** 新しい順。precision=day なら "2026-08-23"、full なら UTC の dateTime。 */
  dates: string[];
  /** 対象パラメータの値を持たないリソースが 1 件でもあるか。 */
  hasUndated: boolean;
}

/**
 * GET /<型>/$distinct-dates。ある date 検索パラメータが取る値の重複なし集合を
 * サーバー集計で取得する(上流の独自 operation)。「診療日の一覧」「直近 N 回分の
 * 採取日」を作るのに使う。
 */
export async function fetchDistinctDates(
  resourceType: string,
  params: URLSearchParams,
  dateParam: string,
  options: { precision?: "day" | "full"; limit?: number } = {},
): Promise<DistinctDatesResult> {
  params.set("date-param", dateParam);
  // day(既定)はローカルの日付に丸める。full は dateTime の実値(経過表の列)。
  if (options.precision === "full") params.set("precision", "full");
  else params.set("timezone", localTimezoneOffset());
  if (options.limit) params.set("limit", String(options.limit));

  const { data } = await typeOperation<fhir4.Parameters>(resourceType, "distinct-dates", params);
  const dates: string[] = [];
  let hasUndated = false;
  for (const parameter of data.parameter ?? []) {
    if (parameter.name === "date") {
      const value = parameter.valueDate ?? parameter.valueDateTime;
      if (value) dates.push(value);
    } else if (parameter.name === "undated") {
      hasUndated = Boolean(parameter.valueBoolean);
    }
  }
  return { dates, hasUndated };
}

/**
 * 同じ operation の件数モード(count=true)。日付 -> 件数の Map を返す。
 * 応答は Parameters の不変条件(value と part は排他)により part 形式になる。
 */
export async function fetchDateCounts(
  resourceType: string,
  params: URLSearchParams,
  dateParam: string,
): Promise<Map<string, number>> {
  params.set("date-param", dateParam);
  params.set("timezone", localTimezoneOffset());
  params.set("count", "true");

  const { data } = await typeOperation<fhir4.Parameters>(resourceType, "distinct-dates", params);
  const counts = new Map<string, number>();
  for (const parameter of data.parameter ?? []) {
    if (parameter.name !== "date") continue;
    const date = parameter.part?.find((p) => p.name === "value")?.valueDate;
    const count = parameter.part?.find((p) => p.name === "count")?.valueInteger;
    if (date && count !== undefined) counts.set(date, count);
  }
  return counts;
}

/** 通知(Task)の queryKey。通知一覧と、通知を書き込む各機能の読み直しで共有する。 */
export const NOTIFICATION_TASK_KEY = ["Task", "notification"];

/** パスの適用の木の検索のキーの先頭。オーダーの実施を記録した各機能の読み直しで共有する。 */
export const PATHWAY_TREE_KEY_PREFIX: string[] = ["CarePlan", "search", "pathway-tree"];

// 版履歴の取得件数。1 つの記録がこれを超えて修正されることは想定していない。
export const HISTORY_COUNT = 50;

/**
 * 期間継続型のオーダー(食事・リハビリ・栄養指導・看護指示)を「from〜to の期間に
 * 掛かっているもの」に絞る。開始は occurrenceDateTime、終了は各種別の *-order-end
 * 拡張を上流が order-period として索引している。終了の無いオーダーは継続中として掛かる。
 * from と to に同じ日を渡すと「その日に効いている」になる。
 */
export function setOrderPeriod(params: URLSearchParams, from: string, to: string): void {
  params.append("order-period", `ge${from}`);
  params.append("order-period", `le${to}`);
}

export { resourcesOfType };

export function hasRelation<T extends fhir4.Resource>(
  bundle: fhir4.Bundle<T> | undefined,
  relation: string,
): boolean {
  return Boolean(bundle?.link?.some((l) => l.relation === relation));
}

/** 続きのページがあるか。上流は一致の総数から `next` を出すので、件数からの推測より正確。 */
export function hasNextPage(bundle: fhir4.Bundle | undefined): boolean {
  return hasRelation(bundle, "next");
}

/** 全件が要る読み込みが取得の上限に達した。欠けたまま判定や集計に使わせないために投げる。 */
const PART_OF_PAGE = 500;
// ページ数の上限は暴走ガード(4 ページ = 2000 件)。超えたら欠けたチャートを出さずにエラーにする。
const PART_OF_MAX_PAGES = 4;

/**
 * part-of の子を全件読む(麻酔チャート・透析経過表の打点)。5 分毎の打点 × 数時間で 1 ページに
 * 収まらないことがあるので、1 ページ目の total から残りのページ数を決め、2 ページ目以降は並列に読む。
 */
export async function fetchAllByPartOf<T extends fhir4.Resource>(resourceType: string, hubId: string): Promise<T[]> {
  const fetchPage = async (page: number) => {
    const params = new URLSearchParams();
    params.set("part-of", `Procedure/${hubId}`);
    params.set("_count", String(PART_OF_PAGE));
    params.set("_offset", String(page * PART_OF_PAGE));
    const { data: bundle } = await searchResource<T>(resourceType, params);
    return {
      total: bundle.total,
      resources: (bundle.entry ?? [])
        .filter((entry) => entry.search?.mode !== "include")
        .map((entry) => entry.resource)
        .filter((resource): resource is T => resource?.resourceType === resourceType),
    };
  };

  const first = await fetchPage(0);
  const total = first.total ?? first.resources.length;
  const pages = Math.ceil(total / PART_OF_PAGE);
  if (pages > PART_OF_MAX_PAGES) throw new SearchLimitError();
  if (pages <= 1) return first.resources;

  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, i) => fetchPage(i + 1).then((r) => r.resources)),
  );
  return [...first.resources, ...rest.flat()];
}

export interface CountByGroup {
  /**
   * 切り口(検索パラメータ名)ごとの値。token は `system|code`、reference は `型/id`、日付は丸めた文字列、
   * boolean は "true" / "false"。値を持たないリソースの群はそのキーが無い。
   */
  values: Record<string, string>;
  count: number;
  /** min に指定した日付の、群の中で最も古い値(どのリソースも値を持たなければ undefined)。 */
  min?: string;
}

/** $count-by が 1 回で返す群の上限(上流の最大)。達したら欠けているとみなす。 */
const COUNT_BY_LIMIT = 5000;

/**
 * GET /<型>/$count-by。検索に当たったリソースを、検索パラメータの値ごとに数える(上流の独自 operation)。
 * 本文を読まずに内訳の件数だけを取る。合計に使うので、群が上限に達したら SearchLimitError にする。
 * 未知の条件を黙って読み飛ばされると件数が嘘になるので strict で送る(対応していない上流は 400)。
 */
export async function fetchCountBy(
  resourceType: string,
  params: URLSearchParams,
  by: readonly string[],
  options: { min?: string } = {},
): Promise<CountByGroup[]> {
  params.set("by", by.join(","));
  params.set("limit", String(COUNT_BY_LIMIT));
  if (options.min) params.set("min", options.min);
  const { data } = await typeOperation<fhir4.Parameters>(resourceType, "count-by", params, { strict: true });
  const groups = (data.parameter ?? [])
    .filter((parameter) => parameter.name === "group")
    .map((parameter): CountByGroup => {
      const group: CountByGroup = { values: {}, count: 0 };
      for (const part of parameter.part ?? []) {
        if (part.name === "count") group.count = part.valueInteger ?? 0;
        else if (part.name === "min") group.min = part.valueDateTime ?? part.valueDate;
        else if (part.valueCoding) {
          group.values[part.name] = `${part.valueCoding.system ?? ""}|${part.valueCoding.code ?? ""}`;
        } else if (part.valueReference?.reference) group.values[part.name] = part.valueReference.reference;
        else if (part.valueString !== undefined) group.values[part.name] = part.valueString;
        else if (part.valueBoolean !== undefined) group.values[part.name] = String(part.valueBoolean);
      }
      return group;
    });
  if (groups.length >= COUNT_BY_LIMIT) throw new SearchLimitError();
  return groups;
}

export class SearchLimitError extends Error {
  constructor() {
    super("件数が多すぎて全件を読み込めませんでした。条件を絞ってやり直してください。");
    this.name = "SearchLimitError";
  }
}

interface PagedSearch<T extends fhir4.Resource> {
  /** 検索対象の型のリソース(ページ順)。 */
  matches: T[];
  /** 読んだページの Bundle。_include / _revinclude で添えられたリソースはこちらから拾う。 */
  bundles: fhir4.Bundle[];
  /** maxPages まで読んでも続きのページが残っている。 */
  truncated: boolean;
}

/** 並べて見せる読み込みの結果。truncated のときは画面に「一部のみ」と出す(TruncatedNotice)。 */
export interface PagedItems<T> {
  items: T[];
  truncated: boolean;
}

/** 配列でない結果(id ごとの Map など)に、欠けているかどうかを添える。 */
export interface Truncatable<T> {
  value: T;
  truncated: boolean;
}

interface PagedSearchOptions extends SearchOptions {
  page: number;
  maxPages: number;
  /**
   * 欠けた結果を使えない読み込み(有無の判定・合計・打ち切りの対象)。上限に達したら
   * SearchLimitError を投げる。画面に並べるだけの読み込みは付けず、truncated を画面に出す。
   */
  complete?: boolean;
}

/**
 * `_count` を 1 ページとして `_offset` で順に辿る。応答に `next` のリンクが無くなれば終わり。
 * 一致した行は search.mode が include でないものだけを数える(同じ型を _revinclude:iterate で
 * 添える検索もある)。
 */
export async function searchAllPages<T extends fhir4.Resource>(
  type: T["resourceType"],
  params: URLSearchParams,
  options: PagedSearchOptions,
): Promise<PagedSearch<T>> {
  const matches: T[] = [];
  const bundles: fhir4.Bundle[] = [];
  for (let page = 0; page < options.maxPages; page += 1) {
    const pageParams = new URLSearchParams(params);
    pageParams.set("_count", String(options.page));
    pageParams.set("_offset", String(page * options.page));
    const { data: bundle } = await searchResource<fhir4.Resource>(type, pageParams, {
      strict: options.strict,
      signal: options.signal,
    });
    const found = (bundle.entry ?? [])
      .filter((entry) => entry.search?.mode !== "include")
      .map((entry) => entry.resource)
      .filter((r): r is T => r?.resourceType === type);
    matches.push(...found);
    bundles.push(bundle);
    if (!hasNextPage(bundle)) return { matches, bundles, truncated: false };
  }
  if (options.complete) throw new SearchLimitError();
  return { matches, bundles, truncated: true };
}
