import { useMemo } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isRadOrderNoticeTask, radOrderNoticeEntry } from "../../fhir/radOrderNoticeHelpers";
import { useCareTeams } from "./careTeam";
import { EXAM_REPORT_CONFIGS, isExamReport } from "../../fhir/examReportHelpers";
import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import {
  buildRadOrderDeleteBundle,
  isRadServiceRequest,
  RAD_ORDER_TYPE,
  radOrderItemRequests,
  radOrderItems,
  radOrderResponseIds,
  radReportRequired,
  radOrderTime,
} from "../../fhir/radOrderHelpers";
import type { RadCountSource } from "../../fhir/radCountHelpers";
import { radPerformRecords } from "../../fhir/radDoseHelpers";
import { buildRadPerformDeleteEntries } from "../../fhir/radResultHelpers";
import {
  buildRadTaskUpdate,
  radTasksByOrderId,
  radTaskStatus,
  radTaskStatusDisplay,
  type RadTaskStatus,
} from "../../fhir/radTaskHelpers";
import type { RadExistingOrder } from "../../fhir/radSafetyHelpers";
import { buildRescheduleEntries } from "../../fhir/appointmentHelpers";
import { RAD_ROOM_TYPE_CODE, sortLocations } from "../../fhir/locationHelpers";
import { orderDay, resourcesOfType } from "../../fhir/shared";
import { postBundle, searchResource } from "../fhirClient";
import { fetchAppointmentSlots, invalidateAppointments } from "./appointment";
import { assertNoExamReportForCancel, examReportDeleteGuard } from "./examReport";
import { invalidateProvenance, useOrderEnterer, useWithOrderProvenance } from "./provenance";
import {
  cancelsPerform,
  deleteOrderWithItems,
  fetchWorklistBundles,
  makeUpdateTaskStatusHook,
  performCancelEntries,
  worklistParams,
} from "./worklist";
import { invalidateOrderDependents } from "./orderDelete";
import { searchAllPages, SearchLimitError, WORKLIST_PAGE } from "./core";
import { fetchPerformExtract } from "./performExtract";

// ---- 放射線検査一覧(部門ワークリスト) ----
//
// 撮影日で 1 日ぶんの放射線検査オーダーを読み、モダリティ・入外区分・診療科・
// ステータスでの絞り込みは画面側で行う。上流は診療科・病棟(拡張)や進捗
// (_has:Task:focus:status)でも絞れるが、絞り込みの選択肢をその日の
// オーダーから組み立てている(RadWorklistPage を参照)ため、サーバーで絞ると
// 選んだ値しか候補に出なくなる。1 日ぶんなら数十件なので、全件読んでから絞る方が、
// ページごとに絞り込み結果が変わる作りより扱いやすい。
//
// 撮影日は ServiceRequest.occurrenceDateTime(実施予定日時)で引く。

/** 放射線検査一覧の 1 行。オーダー(ヘッダ)1 件ぶん。 */
export interface RadWorklistRow {
  order: fhir4.ServiceRequest;
  /** 撮影項目(明細)。セットの構成項目まで含む平坦な一覧。 */
  itemRequests: fhir4.ServiceRequest[];
  patient?: fhir4.Patient;
  /** 進捗。部門がまだ触っていないオーダーには無い(= 依頼済)。 */
  task?: fhir4.Task;
  /** 読影レポート。未登録なら空。 */
  reportId: string;
  reportStatus: string;
}

export interface RadWorklistResult {
  rows: RadWorklistRow[];
  /** 上限まで読んでも読み切れなかった。 */
  truncated: boolean;
}

async function fetchRadWorklist(date: string): Promise<RadWorklistResult> {
  return fetchRadRows((page) =>
    worklistParams(`${ORDER_TYPE_SYSTEM}|${RAD_ORDER_TYPE.code}`, date, page, "occurrence"),
  );
}

/** ヘッダの検索条件を受け取り、撮影項目・進捗・読影レポートを添えて行にする。 */
async function fetchRadRows(baseParams: (page: number) => URLSearchParams): Promise<RadWorklistResult> {
  const orders: fhir4.ServiceRequest[] = [];
  const items: fhir4.ServiceRequest[] = [];
  const reportByOrderId = new Map<string, { id: string; status: string }>();

  const { patientsById, tasks, truncated } = await fetchWorklistBundles(
    (page) => {
      const params = baseParams(page);
      // 撮影項目・進捗・読影レポートも同じ応答に添えてもらう。
      // _revinclude は複数指定するので append(set だと先に入れたものが消える)。
      params.set("_revinclude:iterate", "ServiceRequest:based-on");
      params.append("_revinclude", "Task:focus");
      params.append("_revinclude", "DiagnosticReport:based-on");
      return params;
    },
    (resource) => {
      if (resource.resourceType === "DiagnosticReport") {
        const report = resource as fhir4.DiagnosticReport;
        const orderId = report.basedOn?.[0]?.reference?.match(/^ServiceRequest\/(.+)$/)?.[1];
        if (orderId && report.id && isExamReport(EXAM_REPORT_CONFIGS.rad, report)) {
          reportByOrderId.set(orderId, { id: report.id, status: report.status });
        }
        return false;
      }
      if (resource.resourceType !== "ServiceRequest") return false;
      const request = resource as fhir4.ServiceRequest;
      // 検索にヒットしたヘッダと、添えられた明細を分ける。
      if (isRadServiceRequest(request) && !request.basedOn?.length) {
        orders.push(request);
        return true;
      }
      items.push(request);
      return false;
    },
  );

  const taskByOrderId = radTasksByOrderId(tasks);

  const rows = orders.map((order) => ({
    order,
    itemRequests: radOrderItemRequests(items, order.id ?? ""),
    patient: patientsById.get(order.subject?.reference?.split("/").pop() ?? ""),
    task: taskByOrderId.get(order.id ?? ""),
    reportId: reportByOrderId.get(order.id ?? "")?.id ?? "",
    reportStatus: reportByOrderId.get(order.id ?? "")?.status ?? "",
  }));

  // 撮影時刻の早い順。時刻を指定していないオーダー(撮影日だけ)は後ろにまとめる。
  rows.sort((a, b) => radWorklistSortKey(a).localeCompare(radWorklistSortKey(b)));

  return { rows, truncated };
}

function radWorklistSortKey(row: RadWorklistRow): string {
  const time = radOrderTime(row.order);
  return time || "99:99";
}

/** 撮影日 1 日ぶんの放射線検査オーダー。日付が未選択の間は読みに行かない。 */
export function useRadWorklist(date: string) {
  return useQuery({
    queryKey: RAD_WORKLIST_KEY(date),
    queryFn: () => fetchRadWorklist(date),
    enabled: Boolean(date),
    placeholderData: keepPreviousData,
  });
}

const RAD_WORKLIST_KEY = (date: string) => ["ServiceRequest", "rad-worklist", date];

// ---- 読影待ち(docs/rad-backlog.md A-5) ----

/** 読影待ちを遡る日数。これより前の撮影は並べない。 */
export const RAD_READING_DAYS = 60;

/**
 * 読影待ちの検査。撮影日が from 以降で、実施済・読影あり・レポートが未登録か暫定のオーダーを、
 * 撮影日の古い順に並べる。実施済かどうかは上流で絞り(_has)、読影の要否とレポートの状態は
 * 読んだ行から決める(読影の要否は明細の拡張で、検索できない)。
 */
async function fetchRadReadingWorklist(from: string): Promise<RadWorklistResult> {
  const { rows, truncated } = await fetchRadRows((page) => {
    const params = worklistParams(`${ORDER_TYPE_SYSTEM}|${RAD_ORDER_TYPE.code}`, `ge${from}`, page, "occurrence");
    params.set("_has:Task:focus:status", "completed");
    return params;
  });
  const waiting = rows.filter(
    (row) =>
      radTaskStatus(row.task) === "completed" &&
      (!row.reportId || row.reportStatus === "preliminary") &&
      radReportRequired(radOrderItems(row.order, row.itemRequests)),
  );
  waiting.sort((a, b) => (a.order.occurrenceDateTime ?? "").localeCompare(b.order.occurrenceDateTime ?? ""));
  return { rows: waiting, truncated };
}

export function useRadReadingWorklist(from: string) {
  return useQuery({
    queryKey: [...RAD_WORKLIST_KEY("reading"), from],
    queryFn: () => fetchRadReadingWorklist(from),
    placeholderData: keepPreviousData,
  });
}

// ---- 件数集計(docs/rad-result-design.md §8.5) ----

const RAD_COUNT_PAGING = { page: WORKLIST_PAGE, maxPages: 10 };

/**
 * 撮影日が期間に入る放射線検査オーダーを、撮影項目と進捗を添えて読む。合計に使うので、
 * 読み切れないときは欠けたまま返さずエラーにする。
 */
async function fetchRadCountSources(from: string, to: string, signal: AbortSignal): Promise<RadCountSource[]> {
  const params = new URLSearchParams();
  params.set("category", `${ORDER_TYPE_SYSTEM}|${RAD_ORDER_TYPE.code}`);
  params.set("based-on:missing", "true");
  params.append("occurrence", `ge${from}`);
  params.append("occurrence", `le${to}`);
  params.set("_revinclude:iterate", "ServiceRequest:based-on");
  params.append("_revinclude", "Task:focus");
  const { matches, bundles } = await searchAllPages<fhir4.ServiceRequest>("ServiceRequest", params, {
    ...RAD_COUNT_PAGING,
    complete: true,
    signal,
  });
  const included = bundles.flatMap((bundle) =>
    (bundle.entry ?? []).filter((entry) => entry.search?.mode === "include").map((entry) => entry.resource),
  );
  const items = included.filter((r): r is fhir4.ServiceRequest => r?.resourceType === "ServiceRequest");
  const tasks = radTasksByOrderId(included.filter((r): r is fhir4.Task => r?.resourceType === "Task"));
  return matches.filter(isRadServiceRequest).map((order) => ({
    order,
    itemRequests: radOrderItemRequests(items, order.id ?? ""),
    task: tasks.get(order.id ?? ""),
  }));
}

export function useRadCountSources(from: string, to: string) {
  return useQuery({
    queryKey: [...RAD_WORKLIST_KEY("counts"), from, to],
    queryFn: ({ signal }) => fetchRadCountSources(from, to, signal),
    enabled: Boolean(from && to),
    placeholderData: keepPreviousData,
  });
}

/**
 * 受付・実施などの進捗を書き込む。実施済から戻す(取消)ときは、実施記録も同じ transaction で消す。
 * 読影レポートが付いた検査は取り消させない。実施記録を消すとレポートの撮影日時の
 * 根拠が消え、撮っていない検査に読影が残る(docs/rad-report-design.md §8)。
 */
export const useUpdateRadTaskStatus = makeUpdateTaskStatusHook<RadTaskStatus>(
  buildRadTaskUpdate,
  "rad-worklist",
  {
    releaseAppointments: true,
    activityProvenance: true,
    cancelPerform: {
      cancels: cancelsPerform(radTaskStatus),
      entries: async (order) => {
        await assertNoExamReportForCancel(EXAM_REPORT_CONFIGS.rad, order.id ?? "");
        return performCancelEntries(order.id ?? "", { observations: true }, buildRadPerformDeleteEntries);
      },
    },
  },
);

/**
 * 放射線検査の実施登録。実施記録(Procedure 一式)と Task の完了を 1 つの
 * transaction で書き込む。Bundle の組み立ては radResultHelpers を参照。
 */
export function useRegisterRadPerform() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (bundle: fhir4.Bundle) => postBundle(bundle),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "rad-worklist"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "search"] });
      queryClient.invalidateQueries({ queryKey: ["Procedure", "search"] });
    },
  });
}

// ---- 重複撮影の照合(docs/rad-backlog.md B-3) ----

/**
 * 患者の、撮影日が from 以降の放射線検査オーダー(中止を除く)。撮影項目と進捗を同じ応答に
 * 添えてもらう。件数が上限を超えるほど多いことは想定しない(1 患者・数十日ぶん)。
 */
export function useRadOrdersSince(patientId: string, from: string) {
  return useQuery({
    queryKey: ["ServiceRequest", "search", "rad-since", patientId, from],
    queryFn: async (): Promise<RadExistingOrder[]> => {
      const params = new URLSearchParams();
      params.set("subject", `Patient/${patientId}`);
      params.set("category", `${ORDER_TYPE_SYSTEM}|${RAD_ORDER_TYPE.code}`);
      params.set("based-on:missing", "true");
      params.set("occurrence", `ge${from}`);
      params.set("_count", String(WORKLIST_PAGE));
      params.append("_revinclude", "ServiceRequest:based-on");
      params.append("_revinclude", "Task:focus");
      const { data } = await searchResource<fhir4.ServiceRequest>("ServiceRequest", params, { strict: true });
      const requests = resourcesOfType<fhir4.ServiceRequest>(data, "ServiceRequest");
      const taskByOrderId = radTasksByOrderId(resourcesOfType<fhir4.Task>(data, "Task"));
      return requests
        .filter((request) => isRadServiceRequest(request) && !request.basedOn?.length)
        .flatMap((order) => {
          const status = radTaskStatus(taskByOrderId.get(order.id ?? ""));
          if (status === "cancelled") return [];
          return [
            {
              orderId: order.id ?? "",
              day: orderDay(order),
              statusLabel: radTaskStatusDisplay(status),
              items: radOrderItems(order, radOrderItemRequests(requests, order.id ?? "")),
            },
          ];
        });
    },
    enabled: Boolean(patientId && from),
    staleTime: 60 * 1000,
  });
}

// ---- 実施記録の期間読み(線量履歴・線量集計・照射録) ----

export interface RadPerformRecordsCriteria {
  /** 実施日の範囲。空は絞らない(患者の全期間)。 */
  from: string;
  to: string;
  patientId?: string;
  /** 欠けた結果を使えない読み込み(集計・照射録)。上限に達したらエラーにする。 */
  complete?: boolean;
}

/**
 * 放射線検査の実施を、実施 1 回 1 行(新しい順)で読む。実施のハブを実施日で引き、線量・造影剤・
 * オーダーと明細を同じ応答に添えてもらう(データ抽出の実施記録と同じ読み方)。
 */
export function useRadPerformRecords(criteria: RadPerformRecordsCriteria, enabled = true) {
  return useQuery({
    queryKey: ["Procedure", "search", "rad-perform-records", criteria],
    queryFn: async ({ signal }) => {
      const result = await fetchPerformExtract(
        {
          orderType: RAD_ORDER_TYPE.code,
          from: criteria.from,
          to: criteria.to,
          patientIds: criteria.patientId ? [criteria.patientId] : undefined,
        },
        signal,
      );
      if (criteria.complete && result.truncated) throw new SearchLimitError();
      return { records: radPerformRecords(result), truncated: result.truncated };
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** 実施入力で選ぶ撮影室(種別が放射線の、使用中の場所)。 */
export function useRadRoomOptions() {
  const params = new URLSearchParams();
  params.set("status", "active");
  params.set("type", RAD_ROOM_TYPE_CODE);
  params.set("_count", "100");

  const query = useQuery({
    queryKey: ["Location", "search", "rad-room-options"],
    queryFn: () => searchResource<fhir4.Location>("Location", params),
    staleTime: 5 * 60 * 1000,
  });

  return {
    ...query,
    locations: sortLocations(resourcesOfType<fhir4.Location>(query.data?.data, "Location")),
  };
}

// ---- 放射線部への連絡(docs/rad-result-design.md §10.3) ----

/** 放射線部のチーム(種別 radiology の有効なチームの先頭)。通知の宛先。未登録なら undefined。 */
export function useRadiologyTeam(): fhir4.Reference | undefined {
  const teams = useCareTeams({ kind: "radiology" });
  const team = teams.data?.[0];
  return useMemo(
    () => (team?.id ? { reference: `CareTeam/${team.id}`, display: team.name } : undefined),
    [team],
  );
}

/**
 * 更新する放射線オーダーが受付済なら、放射線部への連絡の entry を返す。進捗と未対応の連絡は
 * その場で引き直す(編集を開いたあとに受け付けられていることがある)。
 */
async function acceptedChangeNoticeEntry(
  bundle: fhir4.Bundle,
  team: fhir4.Reference,
  requester: { practitionerId: string; display: string } | undefined,
): Promise<fhir4.BundleEntry | null> {
  const requests = (bundle.entry ?? [])
    .map((entry) => entry.resource)
    .filter((resource): resource is fhir4.ServiceRequest => resource?.resourceType === "ServiceRequest");
  const order = requests.find((request) => request.id && isRadServiceRequest(request) && !request.basedOn?.length);
  if (!order?.id) return null;
  const params = new URLSearchParams();
  params.set("focus", `ServiceRequest/${order.id}`);
  params.set("_count", "50");
  const { data } = await searchResource<fhir4.Task>("Task", params);
  const tasks = resourcesOfType<fhir4.Task>(data, "Task");
  if (radTaskStatus(radTasksByOrderId(tasks).get(order.id)) !== "accepted") return null;
  return radOrderNoticeEntry({
    reason: "changed",
    order,
    itemRequests: radOrderItemRequests(requests, order.id),
    orderReference: `ServiceRequest/${order.id}`,
    team,
    requester,
    existing: tasks.find((task) => isRadOrderNoticeTask(task) && task.status === "requested"),
  });
}

/** 予約日時の変更(付け替え先の枠)。放射線オーダーの更新に同梱する。 */
export interface RadBookingChange {
  appointment: fhir4.Appointment;
  slots: fhir4.Slot[];
}

/**
 * 放射線オーダーの更新。予約日時を変えたときは、予約の付け替え(Appointment の日時と
 * 枠の busy/free)も同じ transaction で書く。オーダーだけ・予約だけが動いて撮影日時が
 * 食い違うことを防ぐため。
 *
 * ヘッダの撮影日時は Bundle を組む前に新しい枠の日時にしてある(フォームが枠を選んだ
 * 時点で書き換える)ので、ここではオーダー側に触らない。
 */
export function useUpdateRadOrder() {
  const queryClient = useQueryClient();
  const withProvenance = useWithOrderProvenance();
  const team = useRadiologyTeam();
  const enterer = useOrderEnterer();
  return useMutation({
    mutationFn: async ({
      bundle: updateBundle,
      booking,
    }: {
      bundle: fhir4.Bundle;
      booking: RadBookingChange | null;
    }) => {
      // 受け付けたあとの変更は、放射線部のチームに知らせる。
      const notice = team ? await acceptedChangeNoticeEntry(updateBundle, team, enterer ?? undefined) : null;
      const bundle = notice ? { ...updateBundle, entry: [...(updateBundle.entry ?? []), notice] } : updateBundle;
      if (!booking) return postBundle(withProvenance(bundle));
      // 空きに戻す元の枠は参照しか持っていないので、ここで引き直す(取消と同じ)。
      const entries = buildRescheduleEntries(
        booking.appointment,
        await fetchAppointmentSlots(booking.appointment),
        booking.slots,
      );
      return postBundle(withProvenance({ ...bundle, entry: [...(bundle.entry ?? []), ...entries] }));
    },
    onSuccess: () => {
      // 撮影日時が動くと放射線検査一覧の当日ぶんも変わるので、ServiceRequest は
      // まとめて読み直させる。
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest"] });
      invalidateAppointments(queryClient);
      // 来歴と、放射線部への連絡(通知)を読み直させる。
      invalidateProvenance(queryClient);
    },
  });
}

/**
 * 明細が参照しているテンプレート回答と、紐づく検査予約の取消も同じ transaction に同梱する。
 * 読影レポートが付いたオーダーは消させない(レポートの basedOn が指す先が無くなる)。
 * useDeleteRadOrder の本体(読み直しの指示を伴わない)。パスの取り消しがまとめて消すときにも使う。
 */
export const deleteRadOrderRequest = (srId: string) =>
  deleteOrderWithItems(srId, {
    itemsOf: radOrderItemRequests,
    withAppointment: true,
    revincludes: ["DiagnosticReport:based-on"],
    guard: examReportDeleteGuard(EXAM_REPORT_CONFIGS.rad),
    build: ({ srId, itemIds, itemRequests, appointmentEntries }) =>
      buildRadOrderDeleteBundle(srId, itemIds, radOrderResponseIds(itemRequests), appointmentEntries),
  });

export function useDeleteRadOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteRadOrderRequest,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "search"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "detail"] });
      queryClient.invalidateQueries({ queryKey: ["Appointment"] });
      queryClient.invalidateQueries({ queryKey: ["Slot"] });
      invalidateOrderDependents(queryClient);
    },
  });
}
