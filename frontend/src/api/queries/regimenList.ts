import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ADVERSE_EVENT_CATEGORY, parseAdverseEvent, type AdverseEventRecord } from "../../fhir/adverseEventHelpers";
import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import { parseRegimenApplication, REGIMEN_ORDER_TYPE, type RegimenDayOrder } from "../../fhir/regimenOrderHelpers";
import { regimenStatCases } from "../../fhir/regimenStatsHelpers";
import { today } from "../../lib/dates";
import { resourcesOfType, searchAllPages } from "./core";
import { regimenDayOrderParams, regimenDayOrdersOf } from "./regimen";

// 化学療法一覧(docs/chemo-regimen-design.md §8.38)の読み込み。適用のヘッダを院内ぶん引き、その適用の日オーダー
// (進捗・投与可否の Task つき)と有害事象をまとめて引く。欠けると次クールの未登録や割合を誤るので、日オーダーと
// 有害事象は全件を読む。薬剤(MedicationRequest)は件数が多く、一覧と集計の判定に要らないので引かない。

const PAGE = 500;
const MAX_PAGES = 20;
/** 1 回の検索に並べる適用の数(URL の長さ)。 */
const APPLICATION_CHUNK = 40;

function chunks<T>(items: T[]): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += APPLICATION_CHUNK) result.push(items.slice(i, i + APPLICATION_CHUNK));
  return result;
}

function headerParams(): URLSearchParams {
  const params = new URLSearchParams();
  params.set("category", `${ORDER_TYPE_SYSTEM}|${REGIMEN_ORDER_TYPE.code}`);
  params.append("_include", "ServiceRequest:subject");
  return params;
}

function patientsOf(bundles: fhir4.Bundle[]): Map<string, fhir4.Patient> {
  return new Map(
    bundles.flatMap((bundle) => resourcesOfType<fhir4.Patient>(bundle, "Patient")).map((p) => [p.id ?? "", p]),
  );
}

/** 適用のヘッダから出た日オーダー(薬剤なし)と有害事象。 */
async function fetchRegimenRecords(headers: fhir4.ServiceRequest[], signal?: AbortSignal) {
  const options = { page: PAGE, maxPages: MAX_PAGES, complete: true, signal };
  const orders: RegimenDayOrder[] = [];
  const adverseEvents: AdverseEventRecord[] = [];
  for (const part of chunks(headers)) {
    const instanceIds = part.flatMap((header) => parseRegimenApplication(header)?.instanceId || []);
    const eventParams = new URLSearchParams();
    eventParams.set("category", ADVERSE_EVENT_CATEGORY.code);
    eventParams.set("based-on", part.map((header) => `ServiceRequest/${header.id}`).join(","));
    eventParams.set("status:not", "entered-in-error,cancelled");
    const [dayOrders, events] = await Promise.all([
      instanceIds.length > 0
        ? searchAllPages<fhir4.ServiceRequest>("ServiceRequest", regimenDayOrderParams(instanceIds), options)
        : null,
      searchAllPages<fhir4.Observation>("Observation", eventParams, options),
    ]);
    const resources = (dayOrders?.bundles ?? []).flatMap((bundle) =>
      (bundle.entry ?? []).flatMap((entry) => entry.resource ?? []),
    );
    orders.push(...regimenDayOrdersOf(resources));
    adverseEvents.push(...events.matches.flatMap((observation) => parseAdverseEvent(observation) ?? []));
  }
  return { orders, adverseEvents };
}

/** 院内の適用中・休止中のレジメン。 */
export function useActiveRegimens() {
  return useQuery({
    queryKey: ["ServiceRequest", "search", "regimen-active-all"],
    queryFn: async ({ signal }) => {
      const params = headerParams();
      params.set("status", "active,on-hold");
      params.set("_sort", "occurrence");
      const { matches, bundles, truncated } = await searchAllPages<fhir4.ServiceRequest>("ServiceRequest", params, {
        page: PAGE,
        maxPages: 4,
        signal,
      });
      return { headers: matches, patients: patientsOf(bundles), truncated };
    },
  });
}

/** 適用中のレジメンの日オーダーと有害事象。次クールの登録などでヘッダが変わっても、読み直す間は前の内容を出す。 */
export function useRegimenListRecords(headers: fhir4.ServiceRequest[]) {
  const ids = headers.map((header) => header.id ?? "").filter(Boolean).sort();
  return useQuery({
    queryKey: ["ServiceRequest", "search", "regimen-list-records", ids.join(",")],
    queryFn: async ({ signal }) => ({ ...(await fetchRegimenRecords(headers, signal)), headerIds: new Set(ids) }),
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
  });
}

/** 開始日が期間に入る適用の集計の材料。 */
export function useRegimenStats(from: string, to: string) {
  return useQuery({
    queryKey: ["ServiceRequest", "search", "regimen-stats", from, to],
    queryFn: async ({ signal }) => {
      const params = headerParams();
      params.append("occurrence", `ge${from}`);
      params.append("occurrence", `le${to}`);
      params.set("status:not", "entered-in-error");
      params.set("_sort", "-occurrence");
      const { matches, bundles } = await searchAllPages<fhir4.ServiceRequest>("ServiceRequest", params, {
        page: PAGE,
        maxPages: MAX_PAGES,
        complete: true,
        signal,
      });
      const { orders, adverseEvents } = await fetchRegimenRecords(matches, signal);
      return { cases: regimenStatCases(matches, orders, adverseEvents, today()), patients: patientsOf(bundles) };
    },
    enabled: Boolean(from && to),
  });
}
