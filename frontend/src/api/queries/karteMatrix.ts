import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { DEFAULT_KARTE_CARD_ORDER, sortKarteDayGroups } from "../../fhir/karteCardOrderHelpers";
import { buildKarteTimeline, type KarteDayGroup } from "../../fhir/karteTimeline";
import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import { ORDER_KIND_CORE, PERIOD_ORDER_KINDS } from "../../fhir/orderKinds";
import { usePatientAdverseEvents } from "./adverseEvent";
import { usePatientTumorAssessments } from "./tumorResponse";
import { searchAllPages, setOrderPeriod, type PagedItems } from "./core";
import { usePatientImmunizations } from "./immunization";
import { usePatientImplants } from "./implant";
import {
  appendKarteNoteIncludes,
  appendKarteOrderIncludes,
  karteOrderParams,
  kartePeriodCriteria,
  useKartePathwayEvaluations,
  useKartePendingOrders,
} from "./karte";
import { usePatientLineDrains } from "./lineDrain";
import { useFacilitySettings } from "./organization";

// ---- マトリックスビュー ----
//
// 期間(from〜to)のカルテを全件読み、タイムラインと同じ buildKarteTimeline でカードにする
// (セルに出すものとポップオーバーのカードが、タイムラインのカードと同じものになる)。
// キーは既存の作成・更新・削除が無効化する ["<型>", "search"] 配下に置く。

const MATRIX_PAGE = 100;
const MATRIX_MAX_PAGES = 10;
// バイタルは 1 回の測定が項目ごとの Observation に分かれるので、1 ページを大きく取る。
const MATRIX_VITAL_PAGE = 500;

const PERIOD_ORDER_TYPE_TOKENS = PERIOD_ORDER_KINDS.map(
  (kind) => `${ORDER_TYPE_SYSTEM}|${ORDER_KIND_CORE[kind].orderType.code}`,
).join(",");

const NO_BUNDLES: fhir4.Bundle[] = [];

async function readBundles(
  type: fhir4.FhirResource["resourceType"],
  params: URLSearchParams,
  page = MATRIX_PAGE,
): Promise<PagedItems<fhir4.Bundle>> {
  const { bundles, truncated } = await searchAllPages<fhir4.Resource>(type, params, {
    page,
    maxPages: MATRIX_MAX_PAGES,
  });
  return { items: bundles, truncated };
}

/**
 * 期間内のカルテ(日ごとのカード)。日付未定の日と、期間より前に始まって期間に掛かる
 * 期間継続型のオーダー(帯を引くため)の日も含む。期間で絞るのは並べる側。
 */
export function useKarteMatrixTimeline(patientId: string | undefined, from: string, to: string) {
  const enabled = Boolean(patientId && from && to);
  const key = [patientId, from, to];
  const criteria = () => kartePeriodCriteria(patientId as string, from, to);

  const notes = useQuery({
    queryKey: ["Composition", "search", "karte-matrix", ...key],
    queryFn: () => {
      const params = criteria().notes;
      params.set("_sort", "date");
      appendKarteNoteIncludes(params);
      return readBundles("Composition", params);
    },
    enabled,
    placeholderData: keepPreviousData,
  });

  const orders = useQuery({
    queryKey: ["ServiceRequest", "search", "karte-matrix", ...key],
    queryFn: () => {
      const params = criteria().orders;
      params.set("_sort", "occurrence");
      appendKarteOrderIncludes(params);
      return readBundles("ServiceRequest", params);
    },
    enabled,
    placeholderData: keepPreviousData,
  });

  // 期間に掛かっている期間継続型のオーダー。開始日が期間より前のものは上の検索に入らない。
  const periodOrders = useQuery({
    queryKey: ["ServiceRequest", "search", "karte-matrix-period", ...key],
    queryFn: () => {
      const params = karteOrderParams(patientId);
      params.set("category", PERIOD_ORDER_TYPE_TOKENS);
      setOrderPeriod(params, from, to);
      params.set("_sort", "occurrence");
      appendKarteOrderIncludes(params);
      return readBundles("ServiceRequest", params);
    },
    enabled,
    placeholderData: keepPreviousData,
  });

  const responses = useQuery({
    queryKey: ["QuestionnaireResponse", "search", "karte-matrix", ...key],
    queryFn: () => {
      const params = criteria().responses;
      params.set("_sort", "authored");
      params.set("_include", "QuestionnaireResponse:questionnaire");
      return readBundles("QuestionnaireResponse", params);
    },
    enabled,
    placeholderData: keepPreviousData,
  });

  const vitals = useQuery({
    queryKey: ["Observation", "search", "karte-matrix-vital", ...key],
    queryFn: () => {
      const params = criteria().vitals;
      params.set("_sort", "date");
      return readBundles("Observation", params, MATRIX_VITAL_PAGE);
    },
    enabled,
    placeholderData: keepPreviousData,
  });

  // 日付未定と開始日を持たないオーダー(登録日の日に出る)は、タイムラインと同じ先読みを使う。
  const pendingOrders = useKartePendingOrders(patientId, null, null);
  const pathwayEvaluations = useKartePathwayEvaluations(patientId, null);
  const adverseEvents = usePatientAdverseEvents(patientId);
  const tumorResponses = usePatientTumorAssessments(patientId);
  const lineDrains = usePatientLineDrains(patientId);
  const implants = usePatientImplants(patientId);
  const immunizations = usePatientImmunizations(patientId);
  const cardOrder = useFacilitySettings().data?.karte_card_order ?? DEFAULT_KARTE_CARD_ORDER;

  const orderBundles = useMemo(
    () => [...(orders.data?.items ?? NO_BUNDLES), ...(periodOrders.data?.items ?? NO_BUNDLES)],
    [orders.data, periodOrders.data],
  );

  const groups = useMemo<KarteDayGroup[]>(() => {
    const timeline = buildKarteTimeline({
      noteBundles: notes.data?.items ?? NO_BUNDLES,
      prescriptionBundles: orderBundles,
      pendingBundles: pendingOrders.bundles,
      responseBundles: responses.data?.items ?? NO_BUNDLES,
      vitalBundles: vitals.data?.items ?? NO_BUNDLES,
      pathwayEvaluations: pathwayEvaluations.data ?? [],
      adverseEvents: adverseEvents.data ?? [],
      tumorResponses: tumorResponses.data ?? [],
      lineDrains: lineDrains.data ?? [],
      implants: implants.data ?? [],
      immunizations: immunizations.data?.items ?? [],
      noteHasNext: false,
      prescriptionHasNext: false,
      responseHasNext: false,
      vitalHasNext: false,
    });
    return sortKarteDayGroups(timeline.groups, cardOrder, "desc");
  }, [
    notes.data,
    orderBundles,
    pendingOrders.bundles,
    responses.data,
    vitals.data,
    pathwayEvaluations.data,
    adverseEvents.data,
    tumorResponses.data,
    lineDrains.data,
    implants.data,
    immunizations.data,
    cardOrder,
  ]);

  const ranged = [notes, orders, periodOrders, responses, vitals];
  const all = [...ranged, pathwayEvaluations, adverseEvents, tumorResponses, lineDrains, implants, immunizations];
  return {
    groups,
    /** 取得の上限に達し、期間の一部が欠けている。 */
    truncated: ranged.some((query) => query.data?.truncated) || pendingOrders.truncated,
    isPending: all.some((query) => query.isPending) || pendingOrders.isPending,
    /** 期間を変えた直後で、前の期間の内容を出している。 */
    isRefreshing: ranged.some((query) => query.isPlaceholderData),
    error: all.find((query) => query.error)?.error ?? pendingOrders.error,
  };
}
