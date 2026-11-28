import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EXAM_REPORT_CONFIGS, isExamReport } from "../../fhir/examReportHelpers";
import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import {
  buildRadOrderDeleteBundle,
  isRadServiceRequest,
  RAD_ORDER_TYPE,
  radOrderItemRequests,
  radOrderItems,
  radOrderResponseIds,
  radOrderTime,
} from "../../fhir/radOrderHelpers";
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
import { invalidateProvenance, useWithOrderProvenance } from "./provenance";
import {
  cancelsPerform,
  deleteOrderWithItems,
  fetchWorklistBundles,
  makeUpdateTaskStatusHook,
  performCancelEntries,
  worklistParams,
} from "./worklist";
import { invalidateOrderDependents } from "./orderDelete";
import { SearchLimitError, WORKLIST_PAGE } from "./core";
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
  const orders: fhir4.ServiceRequest[] = [];
  const items: fhir4.ServiceRequest[] = [];
  const reportByOrderId = new Map<string, { id: string; status: string }>();

  const { patientsById, tasks, truncated } = await fetchWorklistBundles(
    (page) => {
      const params = worklistParams(
        `${ORDER_TYPE_SYSTEM}|${RAD_ORDER_TYPE.code}`,
        date,
        page,
        "occurrence",
      );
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
  return useMutation({
    mutationFn: async ({
      bundle,
      booking,
    }: {
      bundle: fhir4.Bundle;
      booking: RadBookingChange | null;
    }) => {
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
