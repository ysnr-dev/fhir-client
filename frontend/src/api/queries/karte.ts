import { REFERRAL_ORDER_TYPE_TOKEN } from "../../fhir/referralHelpers";
import { useMemo } from "react";
import {
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  groupVitalEntries,
  isEarlyWarningObservation,
  VITAL_ENTRY_SYSTEM,
  vitalDeleteBundle,
  vitalSaveBundle,
  withFullUrls,
} from "../../fhir/vitalHelpers";
import type { EarlyWarningFormFields } from "../../fhir/earlyWarningHelpers";
import { earlyWarningEntries, type EarlyWarningContext } from "../../fhir/earlyWarningTaskHelpers";
import { buildCancelledNotificationTask, notificationTaskEntry } from "../../fhir/notificationHelpers";
import { fetchOpenEwsAlertTasks, fetchOpenEwsAlertTasksByFocus } from "./earlyWarning";
import { KARTE_NOTE_TYPE_SEARCH } from "../../fhir/clinicalNoteHelpers";
import { compareKarteDaysDesc, orderCardDay } from "../../fhir/karteTimeline";
import { PATHWAY_MARKER_CODE, PATHWAY_MARKER_SYSTEM } from "../../fhir/pathwayApplyHelpers";
import { buildPathwayEvaluationCards, type PathwayEvaluationCard } from "../../fhir/pathwayKarteHelpers";
import { EVALUATION_ITEM_SYSTEM, FREE_TEXT_CODE } from "../../fhir/pathwayEvaluationHelpers";
import { today } from "../../lib/dates";
import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import { NURSING_ORDER_TYPE } from "../../fhir/nursingOrderHelpers";
import { DIALYSIS_CHART_FLOWSHEET_CODES, DIALYSIS_CHART_TYPE } from "../../fhir/dialysisChartHelpers";
import { DIALYSIS_MEMO_TAG_TOKEN } from "../../fhir/dialysisMemoHelpers";
import { type FhirResult, postBundle, searchResource } from "../fhirClient";
import { fetchDistinctDates, hasRelation, NOTIFICATION_TASK_KEY, type PagedItems, resourcesOfType, searchAllPages } from "./core";

// ---- カルテ画面のタイムライン ----
//
// 診療記録・処方・テンプレート回答を 1 本の時系列にまとめて無限スクロールする。
// 3 つは別リソースなので個別に無限クエリを持ち、表示側(buildKarteTimeline)が
// 「どこまで表示してよいか」を判断する。
//
// キーはいずれも既存の作成・更新・削除が無効化する ["<型>", "search"] 配下に置く
// (登録後にタイムラインが自動で再取得される)。
const KARTE_PAGE = 20;

// 先読み(日付未定・未来の予定)の 1 ページの件数と、辿るページ数の上限。どちらも未処理の
// 仕事なので溜まらない前提だが、1 ページを超えても取りこぼさないようページを辿る。
const KARTE_PENDING_COUNT = 100;
const KARTE_PENDING_MAX_PAGES = 5;
const NO_PENDING_ORDERS: PagedItems<fhir4.Bundle> = { items: [], truncated: false };

/**
 * カルテのオーダー検索から外す種別。看護指示はカルテのカードにせず指示簿タブで見せる
 * (karteTimeline 側でも落としているが、サーバー側で外さないと診療日ペインに
 * 看護指示しか無い日が空の日として並ぶ)。地域連携の紹介も台帳であってカルテの記載ではない。
 */
const KARTE_EXCLUDED_ORDER_TYPE_TOKENS = `${ORDER_TYPE_SYSTEM}|${NURSING_ORDER_TYPE.code},${REFERRAL_ORDER_TYPE_TOKEN}`;

// _include / _revinclude の関連リソースも entry に混ざるため、次ページのオフセットは
// entry 数ではなく _count 固定で進める。
function karteNextOffset(bundle: fhir4.Bundle | undefined, lastOffset: number): number | undefined {
  return hasRelation(bundle, "next") ? lastOffset + KARTE_PAGE : undefined;
}

/**
 * プロブレム絞り込みの検索値。3 リソースとも参照検索なので、カンマ区切りで OR に
 * なる(親プロブレムを選んだときは下位プロブレムの分も並ぶ)。
 *
 * null は絞り込みなし、undefined は「まだプロブレムが確定していない」= 取得を
 * 始めない、の意味。絞り込み前の並びを一瞬見せないための区別(引数に既定値を付けると
 * undefined が null に化けるので付けない)。
 */
export type KarteProblemFilter = string[] | null | undefined;

function problemSearchValue(problemIds: string[]): string {
  return problemIds.map((id) => `Condition/${id}`).join(",");
}

// クエリキーは値が変われば別のページング列になる。絞り込みごとに 1 列を持つので、
// 絞り込みの切り替えは先頭ページからの読み直しになる。
function problemQueryKey(problemIds: KarteProblemFilter): string | null {
  return problemIds?.length ? problemIds.join(",") : null;
}

/**
 * 「自科」「個人」の絞り込み。null は絞り込みなし、undefined は「まだ相手が確定していない」=
 * 取得を始めない(プロブレムと同じ区別)。
 *
 * - 自科: 記録した診療科(オーダーは依頼科)。どの種別も同じローカル拡張を department で引く。
 * - 個人: 記録者。診療記録は author、オーダーは依頼医師(requester)。テンプレート回答の記入者は
 *   contained の Practitioner(氏名だけ)なので、氏名を author-name で引く。バイタルは記録者を
 *   持たないので、個人では読まない。
 */
export type KarteScope =
  | { kind: "department"; departmentId: string }
  | { kind: "practitioner"; practitionerId: string; practitionerName: string }
  | null
  | undefined;

type KarteScopeSource = "note" | "order" | "response" | "vital";

// クエリキーは値が変われば別のページング列になる(プロブレムと同じ)。
function scopeQueryKey(scope: KarteScope): string | null {
  if (!scope) return null;
  return scope.kind === "department"
    ? `department:${scope.departmentId}`
    : `practitioner:${scope.practitionerId}:${scope.practitionerName}`;
}

/** 絞り込みの条件を足す。その種別に該当が無いと分かっているときは false(検索しない)。 */
function setScope(params: URLSearchParams, scope: KarteScope, source: KarteScopeSource): boolean {
  if (!scope) return true;
  if (scope.kind === "department") {
    params.set("department", `Organization/${scope.departmentId}`);
    return true;
  }
  switch (source) {
    case "note":
    case "order":
      if (!scope.practitionerId) return false;
      params.set(source === "note" ? "author" : "requester", `Practitioner/${scope.practitionerId}`);
      return true;
    case "response":
      if (!scope.practitionerName.trim()) return false;
      // 空白の有無は上流が吸収する(列も検索値も空白を除いて比べる)。
      params.set("author-name:exact", scope.practitionerName);
      return true;
    case "vital":
      return false;
  }
}

/** 検索しないときに返す、0 件の検索結果。 */
function emptySearch<T extends fhir4.Resource>(): FhirResult<fhir4.Bundle<T>> {
  return { data: { resourceType: "Bundle", type: "searchset", total: 0, entry: [] }, etag: null };
}

/** 診療記録の検索の基本条件(タイムライン・診療日ペイン・カルテ印刷で共通)。 */
export function karteNoteParams(patientId: string | undefined): URLSearchParams {
  const params = new URLSearchParams();
  params.set("subject", `Patient/${patientId}`);
  params.set("type", KARTE_NOTE_TYPE_SEARCH);
  return params;
}

/** 代行入力の記録の入力者(来歴)を、記録と同じレスポンスで添えてもらう。来歴を持つのは代行入力の記録だけ。 */
export function appendKarteNoteIncludes(params: URLSearchParams): void {
  params.append("_revinclude", "Provenance:target");
}

/** カルテに出すオーダーの検索の基本条件。看護指示を除いたヘッダだけ(明細は includes で添える)。 */
export function karteOrderParams(patientId: string | undefined): URLSearchParams {
  const params = new URLSearchParams();
  params.set("patient", `Patient/${patientId}`);
  params.set("category:not", KARTE_EXCLUDED_ORDER_TYPE_TOKENS);
  // 検体検査・放射線検査は明細も ServiceRequest なので、オーダーのヘッダだけを
  // 対象にする(明細がカードとして紛れ込まず、ページ数も項目数に左右されない)。
  params.set("based-on:missing", "true");
  return params;
}

/** オーダーのカードの描画に要るものを、ヘッダと同じレスポンスで添えてもらう。 */
export function appendKarteOrderIncludes(params: URLSearchParams): void {
  // カルテは薬剤名・検査項目名まで表示するので、処方明細と検体検査・放射線検査の
  // 明細(構成項目まで 2 段)も同じレスポンスで受け取る。
  params.append("_revinclude", "MedicationRequest:based-on");
  // 検体検査のカードから「検査結果表示」を出せるかの判定に、そのオーダーを
  // 元にした検査結果も添えてもらう。
  params.append("_revinclude", "DiagnosticReport:based-on");
  // 検体検査・放射線検査カードの進捗(依頼済・受付済・実施済・中止)と、
  // 放射線検査の実施記録。進捗の Task は部門で code が違うだけなので 1 つで足りる。
  params.append("_revinclude", "Task:focus");
  // 代行入力の承認の通知(カードに出す代行入力者)。来歴は操作のたびに 1 件できるので添えず、
  // 代行の活動にだけ作られる通知から入力者を読む。
  params.append("_revinclude", "Task:based-on");
  params.append("_revinclude", "Procedure:based-on");
  // 手術カードの麻酔科術前診察。カルテのテンプレート回答は期間とページで区切って読むので、
  // 申込の日と離れた回答はそちらからは拾えない。
  params.append("_revinclude", "QuestionnaireResponse:based-on");
  params.append("_revinclude:iterate", "ServiceRequest:based-on");
  // 実施記録にぶら下がる造影剤・被曝線量。Procedure は上の _revinclude で
  // 入ってくるので、その子を :iterate で 1 段先まで展開してもらう。
  params.append("_revinclude:iterate", "MedicationAdministration:part-of");
  params.append("_revinclude:iterate", "Observation:part-of");
  // 輸血の出庫記録(ハブの Procedure は上の _revinclude で入る)にぶら下がるバッグ。
  params.append("_revinclude:iterate", "MedicationDispense:part-of");
}

/** カルテに出すテンプレート回答の検索の基本条件。 */
export function karteResponseParams(patientId: string | undefined): URLSearchParams {
  const params = new URLSearchParams();
  params.set("patient", `Patient/${patientId}`);
  // 入院に結び付いた回答(DPC 様式1・看護プロファイル)は入院単位の書類で、カルテの記載
  // ではないので出さない。
  params.set("encounter:missing", "true");
  // 患者単位で 1 件を書き直していく回答(透析の患者メモ)も記載ではないので出さない。
  params.set("_tag:not", DIALYSIS_MEMO_TAG_TOKEN);
  return params;
}

// バイタルは 1 回の測定が項目ごとの Observation に分かれるので、identifier で束ねて
// 1 枚のカードにする(groupVitalEntries)。テンプレート回答から抽出した Observation は
// 回答のカードとして既に出るため、derived-from を持つものは除く。
export function karteVitalParams(patientId: string | undefined): URLSearchParams {
  const params = new URLSearchParams();
  params.set("patient", `Patient/${patientId}`);
  params.set("category", "vital-signs");
  params.set("derived-from:missing", "true");
  return params;
}

function setRange(params: URLSearchParams, name: string, from: string, to: string) {
  params.append(name, `ge${from}`);
  params.append(name, `le${to}`);
}

/**
 * タイムラインと同じ検索条件を期間(from〜to)で切ったもの。期間を全件読む画面(カルテ印刷・マトリックスビュー)が使う。
 * _sort / _include は読む側で足す。
 */
export function kartePeriodCriteria(patientId: string, from: string, to: string) {
  const notes = karteNoteParams(patientId);
  setRange(notes, "date", from, to);

  const orders = karteOrderParams(patientId);
  setRange(orders, "occurrence", from, to);

  // 開始日を持たないオーダーは登録日の日に出るもの(タイムラインの orderCardDay)。
  // 日付未定に出る種別も混ざるので、並べる側で日付未定の日を扱う。
  const undatedOrders = karteOrderParams(patientId);
  undatedOrders.set("occurrence:missing", "true");
  setRange(undatedOrders, "authoredon", from, to);

  const responses = karteResponseParams(patientId);
  setRange(responses, "authored", from, to);

  const vitals = karteVitalParams(patientId);
  setRange(vitals, "date", from, to);

  return { notes, orders, undatedOrders, responses, vitals };
}

export function useKarteClinicalNotesInfinite(
  patientId: string | undefined,
  problemIds: KarteProblemFilter,
  scope: KarteScope,
) {
  return useInfiniteQuery({
    queryKey: ["Composition", "search", "karte", patientId, problemQueryKey(problemIds), scopeQueryKey(scope)],
    queryFn: ({ pageParam }) => {
      const params = karteNoteParams(patientId);
      // 対象プロブレムは問題リストセクション(LOINC 11450-4)の section.entry に持つので、
      // R4 標準の entry で引ける(参照検索のカンマは OR)。
      if (problemIds?.length) params.set("entry", problemSearchValue(problemIds));
      if (!setScope(params, scope, "note")) return emptySearch<fhir4.Composition>();
      params.set("_count", String(KARTE_PAGE));
      params.set("_offset", String(pageParam));
      params.set("_sort", "-date");
      appendKarteNoteIncludes(params);
      // _summary は付けない。カルテは本文を
      // 表示し、テンプレート回答の重複判定にも section の参照拡張が要るため。
      return searchResource<fhir4.Composition>("Composition", params);
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, _pages, lastOffset) => karteNextOffset(lastPage.data, lastOffset),
    enabled: Boolean(patientId) && problemIds !== undefined && scope !== undefined,
  });
}

/**
 * カルテのオーダー本流。**取得軸 = 配置軸 = オーダー開始日(occurrence)** で、今日以前を
 * 新しい順にページングする。カードを置く日(karteTimeline の orderCardDay)と同じ軸で
 * 読むから、「この日より新しい日は読み切った」というカットオフ判定が厳密に成り立つ
 * (登録日時 authoredOn で読むと、先に登録した開始日の新しいオーダーが、その日を
 * 読み切った後に届いて欠ける)。今日より後の予定と日付未定は useKartePendingOrders が
 * 全件先読みする。
 */
export function useKartePrescriptionsInfinite(
  patientId: string | undefined,
  problemIds: KarteProblemFilter,
  scope: KarteScope,
) {
  // 日を跨いで開きっぱなしのタブが古い境界で読み続けないよう、キーに今日を含める。
  const todayDay = today();
  return useInfiniteQuery({
    queryKey: ["ServiceRequest", "search", "karte", patientId, problemQueryKey(problemIds), scopeQueryKey(scope), todayDay],
    queryFn: ({ pageParam }) => {
      const params = karteOrderParams(patientId);
      // オーダーの対象プロブレムは reasonReference(R4 標準)。明細も親から
      // 引き継いだ理由を持つが、下の based-on:missing でヘッダだけに絞られる。
      if (problemIds?.length) params.set("reason-reference", problemSearchValue(problemIds));
      if (!setScope(params, scope, "order")) return emptySearch<fhir4.Resource>();
      params.set("_count", String(KARTE_PAGE));
      params.set("_offset", String(pageParam));
      params.set("_sort", "-occurrence");
      // 今日以前の開始日。上流は日付だけの値をローカル日で解釈するので、le{今日} で
      // 「今日の終わりまで」になる。先読み側の gt{今日} と合わせて過不足なく分割される。
      params.set("occurrence", `le${todayDay}`);
      appendKarteOrderIncludes(params);
      return searchResource<fhir4.Resource>("ServiceRequest", params);
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, _pages, lastOffset) => karteNextOffset(lastPage.data, lastOffset),
    enabled: Boolean(patientId) && problemIds !== undefined && scope !== undefined,
  });
}

/**
 * 先読みするオーダー。カルテの本流は開始日(occurrence)が今日以前のものを新しい順に
 * ページングするので、「日付未定のもの」と「開始日が今日より後のもの」はそこに含まれない。
 * 種別で切ると「手術は件数が少ないから全件取れる」という種別依存の理屈になるので、
 * **状態で切って**全件読む。どちらも件数は自然に小さい(未定は未処理の仕事なので溜まらず、
 * 未来の予定も有限)。
 *
 * occurrence を持たないオーダーも occurrence:missing に
 * 入り、タイムライン側で登録日の位置に落ちる。
 */
export function useKartePendingOrders(
  patientId: string | undefined,
  problemIds: KarteProblemFilter,
  scope: KarteScope,
) {
  const enabled = Boolean(patientId) && problemIds !== undefined && scope !== undefined;

  /** 絞り込みに該当が無いと分かっているときは null(検索しない)。 */
  function baseParams(): URLSearchParams | null {
    const params = karteOrderParams(patientId);
    if (problemIds?.length) params.set("reason-reference", problemSearchValue(problemIds));
    if (!setScope(params, scope, "order")) return null;
    params.set("_include", "ServiceRequest:subject");
    appendKarteOrderIncludes(params);
    return params;
  }

  async function fetchAll(params: URLSearchParams): Promise<PagedItems<fhir4.Bundle>> {
    const { bundles, truncated } = await searchAllPages<fhir4.ServiceRequest>("ServiceRequest", params, {
      page: KARTE_PENDING_COUNT,
      maxPages: KARTE_PENDING_MAX_PAGES,
    });
    return { items: bundles, truncated };
  }

  const unscheduled = useQuery({
    queryKey: ["ServiceRequest", "search", "karte-unscheduled", patientId, problemQueryKey(problemIds), scopeQueryKey(scope)],
    queryFn: () => {
      const params = baseParams();
      if (!params) return NO_PENDING_ORDERS;
      params.set("occurrence:missing", "true");
      params.set("_sort", "-authoredon");
      return fetchAll(params);
    },
    enabled,
  });

  const upcoming = useQuery({
    queryKey: ["ServiceRequest", "search", "karte-upcoming", patientId, problemQueryKey(problemIds), scopeQueryKey(scope)],
    queryFn: () => {
      const params = baseParams();
      if (!params) return NO_PENDING_ORDERS;
      // 今日より後の開始日。今日以前は本流(occurrence=le{今日})が読む。
      params.set("occurrence", `gt${today()}`);
      params.set("_sort", "occurrence");
      return fetchAll(params);
    },
    enabled,
  });

  const bundles = useMemo(
    () => [...(unscheduled.data?.items ?? []), ...(upcoming.data?.items ?? [])],
    [unscheduled.data, upcoming.data],
  );

  return {
    bundles,
    /** 取得の上限に達し、日付未定か今日より後の予定の一部が欠けている。 */
    truncated: Boolean(unscheduled.data?.truncated || upcoming.data?.truncated),
    error: unscheduled.error ?? upcoming.error ?? null,
    // 先読みが届くとタイムラインの上に日が足されるので、初期位置を決める側が待つ。
    isPending: unscheduled.isPending || upcoming.isPending,
  };
}

export function useKarteQuestionnaireResponsesInfinite(
  patientId: string | undefined,
  problemIds: KarteProblemFilter,
  scope: KarteScope,
) {
  return useInfiniteQuery({
    queryKey: ["QuestionnaireResponse", "search", "karte", patientId, problemQueryKey(problemIds), scopeQueryKey(scope)],
    queryFn: ({ pageParam }) => {
      const params = karteResponseParams(patientId);
      // 診療記録と同じローカル拡張による絞り込み。
      if (problemIds?.length) params.set("problem", problemSearchValue(problemIds));
      if (!setScope(params, scope, "response")) return emptySearch<fhir4.Resource>();
      params.set("_count", String(KARTE_PAGE));
      params.set("_offset", String(pageParam));
      params.set("_sort", "-authored");
      params.set("_include", "QuestionnaireResponse:questionnaire");
      return searchResource<fhir4.Resource>("QuestionnaireResponse", params);
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, _pages, lastOffset) => karteNextOffset(lastPage.data, lastOffset),
    enabled: Boolean(patientId) && problemIds !== undefined && scope !== undefined,
  });
}

// 1 回の検索で渡すテンプレート url の数(url をカンマで並べるので URL の長さで区切る)。
const TEMPLATE_URL_CHUNK = 40;

/**
 * 患者に回答があるテンプレート(左ペインの種別)。タイムラインと同じ条件の回答から
 * テンプレートの url を集め、テンプレート本体を引く。版の違いは 1 つにまとめ、
 * 公開中の版(無ければ最後に更新した版)の名前とカテゴリを使う。使われなくなった
 * テンプレートも回答があれば並ぶ。
 */
export function useKarteTemplatesInUse(
  patientId: string | undefined,
  problemIds: KarteProblemFilter,
  scope: KarteScope,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [
      "QuestionnaireResponse",
      "search",
      "karte-templates",
      patientId,
      problemQueryKey(problemIds),
      scopeQueryKey(scope),
    ],
    queryFn: async ({ signal }) => {
      const params = karteResponseParams(patientId);
      if (problemIds?.length) params.set("problem", problemSearchValue(problemIds));
      if (!setScope(params, scope, "response")) return [];
      params.set("_elements", "questionnaire");
      const { matches } = await searchAllPages<fhir4.QuestionnaireResponse>("QuestionnaireResponse", params, {
        page: 500,
        maxPages: 20,
        complete: true,
        signal,
      });
      const urls = [
        ...new Set(matches.map((response) => (response.questionnaire ?? "").split("|")[0]).filter(Boolean)),
      ];

      const byUrl = new Map<string, fhir4.Questionnaire>();
      for (let start = 0; start < urls.length; start += TEMPLATE_URL_CHUNK) {
        const templateParams = new URLSearchParams();
        templateParams.set("url", urls.slice(start, start + TEMPLATE_URL_CHUNK).join(","));
        templateParams.set("_elements", "url,title,name,status,extension");
        templateParams.set("_sort", "-_lastUpdated");
        const { matches: templates } = await searchAllPages<fhir4.Questionnaire>("Questionnaire", templateParams, {
          page: 500,
          maxPages: 2,
          complete: true,
          strict: true,
          signal,
        });
        for (const template of templates) {
          const url = template.url ?? "";
          const current = byUrl.get(url);
          if (!current || (current.status !== "active" && template.status === "active")) {
            byUrl.set(url, template);
          }
        }
      }
      return [...byUrl.values()].sort((a, b) => templateTitle(a).localeCompare(templateTitle(b), "ja"));
    },
    enabled: enabled && Boolean(patientId) && problemIds !== undefined && scope !== undefined,
  });
}

function templateTitle(questionnaire: fhir4.Questionnaire): string {
  return questionnaire.title ?? questionnaire.name ?? questionnaire.url ?? "";
}

export function useKarteVitalsInfinite(
  patientId: string | undefined,
  problemIds: KarteProblemFilter,
  scope: KarteScope,
) {
  return useInfiniteQuery({
    queryKey: ["Observation", "search", "karte-vital", patientId, problemQueryKey(problemIds), scopeQueryKey(scope)],
    queryFn: ({ pageParam }) => {
      const params = karteVitalParams(patientId);
      if (problemIds?.length) params.set("problem", problemSearchValue(problemIds));
      if (!setScope(params, scope, "vital")) return emptySearch<fhir4.Observation>();
      params.set("_count", String(KARTE_PAGE));
      params.set("_offset", String(pageParam));
      params.set("_sort", "-date");
      return searchResource<fhir4.Observation>("Observation", params);
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, _pages, lastOffset) => karteNextOffset(lastPage.data, lastOffset),
    enabled: Boolean(patientId) && problemIds !== undefined && scope !== undefined,
  });
}

/**
 * カルテのタイムラインの「パス評価」(docs/clinical-pathway-design.md §6)。記載のあるアウトカムの評価を
 * 患者ぶん全部読む(1 人の患者で数十件程度なのでページングしない。タイムラインの表示範囲の計算には加わらない)。
 *
 * `Observation?patient&category=パスの印&code=判定` で評価の Observation を引き、basedOn の OAT ユニットを
 * `_include=Observation:based-on` で、その祖先の病日・適用を `_include:iterate=CarePlan:part-of` で同じ応答に揃える。
 *
 * 評価はプロブレムを指さないので、プロブレムで絞り込んでいるときは出さない。
 * キーは評価の記録(useRecordPathwayEvaluation)の読み直しと同じ ["Observation", "search", "pathway"] 配下。
 */
export function useKartePathwayEvaluations(
  patientId: string | undefined,
  problemIds: KarteProblemFilter,
) {
  return useQuery({
    queryKey: ["Observation", "search", "pathway", "karte-cards", patientId, problemQueryKey(problemIds)],
    queryFn: async (): Promise<PathwayEvaluationCard[]> => {
      if (problemIds?.length) return [];
      const params = new URLSearchParams();
      params.set("patient", `Patient/${patientId}`);
      params.set("category", `${PATHWAY_MARKER_SYSTEM}|${PATHWAY_MARKER_CODE}`);
      // アウトカムの評価(判定)と病日の総合評価の両方(カンマ OR)。
      params.set("code", `${EVALUATION_ITEM_SYSTEM}|judgement,${EVALUATION_ITEM_SYSTEM}|${FREE_TEXT_CODE}`);
      params.set("_include", "Observation:based-on");
      params.set("_include:iterate", "CarePlan:part-of");
      params.set("_count", "500");
      const { data: bundle } = await searchResource<fhir4.Resource>("Observation", params);
      const observations = resourcesOfType<fhir4.Observation>(bundle, "Observation");
      if (observations.length === 0) return [];
      return buildPathwayEvaluationCards(observations, resourcesOfType<fhir4.CarePlan>(bundle, "CarePlan"));
    },
    enabled: Boolean(patientId) && problemIds !== undefined,
  });
}

// ---- 診療日インデックス ----
//
// 診療日ペインには、タイムラインの読み込み状況に関係なく全診療日を最初から出す。
// 検索条件(プロブレム絞り込みを含む)はタイムラインの各無限クエリと揃えること。
// キーも同じ ["<型>", "search"] 配下に置くので、登録・削除の invalidate で一緒に
// 再取得される。
// 診療日の集合は $distinct-dates のサーバー集計で取る。limit はカルテの左ペインに
// 出す日数の実用上限。
async function fetchKarteDays(
  resourceType: string,
  params: URLSearchParams,
  dateParam: string,
): Promise<string[]> {
  const { dates, hasUndated } = await fetchDistinctDates(resourceType, params, dateParam, {
    limit: 1000,
  });
  // 日付を持たないリソースは空文字で持ち、タイムラインの「日付なし」に揃える。
  return hasUndated ? [...dates, ""] : dates;
}

/** 診療日ペインに出す全診療日(降順)。 */
export function useKarteDayIndex(
  patientId: string | undefined,
  problemIds: KarteProblemFilter,
  scope: KarteScope,
) {
  const enabled = Boolean(patientId) && problemIds !== undefined && scope !== undefined;
  const problemKey = problemQueryKey(problemIds);
  const scopeKey = scopeQueryKey(scope);

  const notes = useQuery({
    queryKey: ["Composition", "search", "karte-days", patientId, problemKey, scopeKey],
    queryFn: () => {
      const params = karteNoteParams(patientId);
      if (problemIds?.length) params.set("entry", problemSearchValue(problemIds));
      if (!setScope(params, scope, "note")) return [];
      return fetchKarteDays("Composition", params, "date");
    },
    enabled,
  });

  // オーダーはすべて開始日(occurrence)にカードを出すので、診療日もその 1 本で数える
  // (タイムラインと同じくヘッダだけ、看護指示は除く)。
  //
  // occurrence を持たないオーダーの置き場は種別で変わる(未定を許す種別は「日付未定」、
  // それ以外は登録日)。サーバー集計は「occurrence が無い」までしか分からないので、
  // 該当があるときだけ種別と登録日を引き直し、タイムラインと同じ orderCardDay で写す
  // —— 写さずに一律「日付未定」に足すと、カードが登録日に出るぶん空の「日付未定」が並ぶ。
  const orders = useQuery({
    queryKey: ["ServiceRequest", "search", "karte-days-occurrence", patientId, problemKey, scopeKey],
    queryFn: async () => {
      const params = karteOrderParams(patientId);
      if (problemIds?.length) params.set("reason-reference", problemSearchValue(problemIds));
      if (!setScope(params, scope, "order")) return [];
      // fetchDistinctDates は渡した params に集計用の値を足すので、引き直し用に写しを渡す。
      const { dates, hasUndated } = await fetchDistinctDates(
        "ServiceRequest",
        new URLSearchParams(params),
        "occurrence",
        { limit: 1000 },
      );
      if (!hasUndated) return dates;

      params.set("occurrence:missing", "true");
      params.set("_elements", "category,authoredOn");
      params.set("_count", String(KARTE_PENDING_COUNT));
      const { data: bundle } = await searchResource<fhir4.Resource>("ServiceRequest", params);
      const undated = resourcesOfType<fhir4.ServiceRequest>(bundle, "ServiceRequest");
      return [...dates, ...undated.map(orderCardDay)];
    },
    enabled,
  });

  const responses = useQuery({
    queryKey: ["QuestionnaireResponse", "search", "karte-days", patientId, problemKey, scopeKey],
    queryFn: () => {
      const params = karteResponseParams(patientId);
      if (problemIds?.length) params.set("problem", problemSearchValue(problemIds));
      if (!setScope(params, scope, "response")) return [];
      return fetchKarteDays("QuestionnaireResponse", params, "authored");
    },
    enabled,
  });

  const vitals = useQuery({
    queryKey: ["Observation", "search", "karte-days", patientId, problemKey, scopeKey],
    queryFn: () => {
      const params = karteVitalParams(patientId);
      if (problemIds?.length) params.set("problem", problemSearchValue(problemIds));
      if (!setScope(params, scope, "vital")) return [];
      return fetchKarteDays("Observation", params, "date");
    },
    enabled,
  });

  const queries = [notes, orders, responses, vitals];
  const days = useMemo(() => {
    const merged = new Set<string>();
    for (const list of [notes.data, orders.data, responses.data, vitals.data]) {
      for (const day of list ?? []) merged.add(day);
    }
    return Array.from(merged).sort(compareKarteDaysDesc);
  }, [notes.data, orders.data, responses.data, vitals.data]);

  return {
    days,
    isLoading: queries.some((q) => q.isPending),
    error: queries.find((q) => q.error)?.error ?? null,
  };
}

/** 編集対象の測定 1 回分。identifier で束ねてあるので 1 検索で全項目そろう。 */
export function useVitalEntry(entryId: string | undefined) {
  return useQuery({
    queryKey: ["Observation", "search", "vital-entry", entryId],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("identifier", `${VITAL_ENTRY_SYSTEM}|${entryId}`);
      params.set("_count", "50");
      const { data } = await searchResource<fhir4.Observation>("Observation", params);
      const observations = resourcesOfType<fhir4.Observation>(data, "Observation");
      return groupVitalEntries(observations)[0] ?? null;
    },
    enabled: Boolean(entryId),
  });
}

function invalidateVitals(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ["Observation", "search"] });
}

// 経過表は「基準日から 1 週間」を横軸にする(1 日の中は測定ごとに列が分かれる)。
// 期間で絞った Observation をまとめて取る。1 回の測定が 8 件前後に分かれるので、
// 1 週間でも数百件になりうる。ページングで取り切る。
const VITAL_FLOWSHEET_PAGE = 500;
// 1 か月表示だと、測定の多い患者で 1000 件を超えうるので余裕を持たせる。
const VITAL_FLOWSHEET_MAX_PAGES = 4;

// 経過表に載せる Observation の区分。手入力・テンプレート抽出のバイタル(vital-signs)に
// 加えて、看護指示の観察結果(order-type の nursing。nursingPerformHelpers)も同じ表で
// 時系列に読めるようにする。カルテのバイタルカードと診療日の索引
// (useKarteVitalsInfinite / useKarteDayIndex)は vital-signs のままにしてある
// (看護観察を混ぜるとカードにならない Observation で診療日だけが増える)。
const VITAL_FLOWSHEET_CATEGORY = `vital-signs,${NURSING_ORDER_TYPE.code}`;

async function fetchVitalFlowsheetPages(params: URLSearchParams, rangeStart: string, rangeEnd: string) {
  // 日付だけの値は上流が施設のタイムゾーンで日の範囲に広げて解釈する。
  params.append("date", `ge${rangeStart}`);
  params.append("date", `le${rangeEnd}`);
  params.set("_sort", "date");
  return searchAllPages<fhir4.Observation>("Observation", params, {
    page: VITAL_FLOWSHEET_PAGE,
    maxPages: VITAL_FLOWSHEET_MAX_PAGES,
  });
}

/**
 * 24 時間表示にだけ、透析経過表の打点のうちバイタル(血圧・脈拍・SpO2・体温)を重ねる
 * (docs/dialysis-chart-design.md §4)。期間表示では 30 分毎の打点で透析日だけ列が伸びるので出さない。
 * 装置の値(QB・除水など)は code で上流に落としてもらう。
 */
async function fetchVitalFlowsheetObservations(
  patientId: string,
  rangeStart: string,
  rangeEnd: string,
  withDialysisChart: boolean,
): Promise<PagedItems<fhir4.Observation>> {
  const vitals = new URLSearchParams();
  vitals.set("patient", `Patient/${patientId}`);
  vitals.set("category", VITAL_FLOWSHEET_CATEGORY);
  const dialysis = new URLSearchParams();
  dialysis.set("patient", `Patient/${patientId}`);
  dialysis.set("category", `${ORDER_TYPE_SYSTEM}|${DIALYSIS_CHART_TYPE.code}`);
  dialysis.set("code", DIALYSIS_CHART_FLOWSHEET_CODES.join(","));
  const results = await Promise.all([
    fetchVitalFlowsheetPages(vitals, rangeStart, rangeEnd),
    ...(withDialysisChart ? [fetchVitalFlowsheetPages(dialysis, rangeStart, rangeEnd)] : []),
  ]);
  return { items: results.flatMap((r) => r.matches), truncated: results.some((r) => r.truncated) };
}

export function useVitalFlowsheet(
  patientId: string | undefined,
  rangeStart: string,
  rangeEnd: string,
  /** 24 時間表示(透析経過表の打点も重ねる)。 */
  withDialysisChart = false,
) {
  const query = useQuery({
    // 登録・更新・削除の invalidateQueries(["Observation", "search"]) でまとめて
    // 無効化されるよう search 配下のキーにしている。
    queryKey: ["Observation", "search", "vital-flowsheet", patientId, rangeStart, rangeEnd, withDialysisChart],
    queryFn: () => fetchVitalFlowsheetObservations(patientId ?? "", rangeStart, rangeEnd, withDialysisChart),
    enabled: Boolean(patientId) && Boolean(rangeStart) && Boolean(rangeEnd),
    placeholderData: keepPreviousData,
  });
  return { ...query, data: query.data?.items, truncated: query.data?.truncated ?? false };
}

/** NEWS2 の算出と通知に要る、測定の外側の情報(施設設定で無効なら渡さなくてよい)。 */
export interface VitalEarlyWarningArgs {
  values: EarlyWarningFormFields;
  patientId: string;
  context: Omit<EarlyWarningContext, "existingTask">;
}

export function useSaveVitalEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      observations,
      existingObservationIds,
      earlyWarning,
    }: {
      observations: fhir4.Observation[];
      existingObservationIds?: string[];
      earlyWarning?: VitalEarlyWarningArgs;
    }) => {
      const posts = withFullUrls(observations);
      let extra: fhir4.BundleEntry[] = [];
      if (earlyWarning?.context.settings.enabled) {
        const encounterId = earlyWarning.context.encounter?.id;
        const existingTask = encounterId ? (await fetchOpenEwsAlertTasks([encounterId])).get(encounterId) : undefined;
        extra = earlyWarningEntries({
          posts,
          values: earlyWarning.values,
          patientId: earlyWarning.patientId,
          context: { ...earlyWarning.context, existingTask },
        });
      }
      return postBundle(vitalSaveBundle(posts, existingObservationIds, extra));
    },
    onSuccess: () => {
      invalidateVitals(queryClient);
      queryClient.invalidateQueries({ queryKey: NOTIFICATION_TASK_KEY });
    },
  });
}

/**
 * 測定 1 回ぶんを消す。カードの Observation(派生を除いた検索)では NEWS2 が漏れるので、
 * identifier で引き直して全部消し、消える NEWS2 を指す未対応の早期警告は取り下げる。
 */
export function useDeleteVitalEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (entryId: string) => {
      const params = new URLSearchParams();
      params.set("identifier", `${VITAL_ENTRY_SYSTEM}|${entryId}`);
      params.set("_count", "50");
      const { data } = await searchResource<fhir4.Observation>("Observation", params);
      const observations = resourcesOfType<fhir4.Observation>(data, "Observation");
      const ids = observations.map((observation) => observation.id ?? "").filter(Boolean);
      const news2Ids = observations
        .filter(isEarlyWarningObservation)
        .map((observation) => observation.id ?? "")
        .filter(Boolean);
      const tasks = await fetchOpenEwsAlertTasksByFocus(news2Ids);
      const bundle = vitalDeleteBundle(ids);
      bundle.entry = [
        ...(bundle.entry ?? []),
        ...tasks.map((task) => notificationTaskEntry(buildCancelledNotificationTask(task), task.id)),
      ];
      return postBundle(bundle);
    },
    onSuccess: () => {
      invalidateVitals(queryClient);
      queryClient.invalidateQueries({ queryKey: NOTIFICATION_TASK_KEY });
    },
  });
}
