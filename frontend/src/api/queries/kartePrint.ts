import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ADVERSE_EVENT_CATEGORY, parseAdverseEvent, type AdverseEventRecord } from "../../fhir/adverseEventHelpers";
import { parseImmunization, type ImmunizationRecord } from "../../fhir/immunizationHelpers";
import { parseImplantBundle, type ImplantRecord } from "../../fhir/implantHelpers";
import {
  LINE_DRAIN_CATEGORY,
  LINE_DRAIN_CATEGORY_SYSTEM,
  parseLineDrain,
  type LineDrainRecord,
} from "../../fhir/lineDrainHelpers";
import {
  buildKarteCardVersions,
  groupCardVersions,
  karteCardHistoryPlan,
  resourceVersionsOf,
  type HistoryCardItem,
  type KarteCardVersion,
  type ResourceVersion,
} from "../../fhir/karteCardHistory";
import {
  childrenDeletedWith,
  deletedStates,
  deletedVitalObservations,
  finalStates,
  onceFinalizedNoteReferences,
  responseIdsReferencedBy,
  searchsetOf,
} from "../../fhir/karteDeletedItems";
import {
  buildKarteTimeline,
  karteItemKey,
  karteItemMainReferences,
  type KarteDayGroup,
  type KarteTimelineItem,
} from "../../fhir/karteTimeline";
import { DEFAULT_KARTE_CARD_ORDER, sortKarteDayItems } from "../../fhir/karteCardOrderHelpers";
import { deleteRecordsByTarget, noteEditorsByTarget, type DeleteRecord } from "../../fhir/provenanceHelpers";
import { VITAL_ENTRY_SYSTEM, vitalEntryId } from "../../fhir/vitalHelpers";
import { readTypeHistory } from "../fhirClient";
import { hasNextPage, searchAllPages } from "./core";
import {
  appendKarteNoteIncludes,
  appendKarteOrderIncludes,
  kartePeriodCriteria,
  useKartePathwayEvaluations,
} from "./karte";
import { usePatientAdverseEvents } from "./adverseEvent";
import { usePatientTumorAssessments } from "./tumorResponse";
import { usePatientImmunizations } from "./immunization";
import { usePatientLineDrains } from "./lineDrain";
import { IMPLANT_CATEGORY_TOKEN, usePatientImplants } from "./implant";
import { readAllTypeHistory } from "./karteCardHistory";
import { useFacilitySettings } from "./organization";

// ---- カルテ印刷 ----
//
// 期間を指定してカルテ 2 号用紙を印刷する。タイムラインと同じ検索条件を期間で切って
// 全件読み、同じ buildKarteTimeline でカードにする(画面のカードと同じものが印字される)。
// 履歴を印刷するときは、カードを作るリソースの版を型レベルの _history でまとめて引き、
// 削除した記録も並べる(1 件ずつ引くとレート制限に掛かる)。

const PRINT_PAGE = 100;
const PRINT_MAX_PAGES = 10;
// バイタルは 1 回の測定が項目ごとの Observation に分かれるので、1 ページを大きく取る。
const PRINT_VITAL_PAGE = 500;
// 型レベルの _history に渡す id の 1 回ぶん(URL の長さを抑える)。
const HISTORY_ID_CHUNK = 50;
// 削除した記録を探す型レベルの _history。残っているリソースの版も返るので 1 ページを大きく取る。
const PRINT_HISTORY_PAGE = 500;
const PRINT_HISTORY_MAX_PAGES = 10;

interface KartePrintSource {
  noteBundles: fhir4.Bundle[];
  orderBundles: fhir4.Bundle[];
  responseBundles: fhir4.Bundle[];
  vitalBundles: fhir4.Bundle[];
  truncated: boolean;
}

// タイムラインと同じ検索条件を期間で切ったもの。_sort / _include は読む側で足す
// (削除した記録を型レベルの _history で引くときは条件だけを使う)。
function kartePrintCriteria(patientId: string, from: string, to: string) {
  // 日付未定に出る種別の開始日なしも混ざるが、日付未定の日は印刷しないので並べる側で落ちる。
  const { notes, orders, undatedOrders, responses, vitals } = kartePeriodCriteria(patientId, from, to);

  // 有害事象は患者ぶんを全部読んで発現日で並べる(タイムラインと同じ)。
  const adverseEvents = new URLSearchParams();
  adverseEvents.set("patient", `Patient/${patientId}`);
  adverseEvents.set("category", ADVERSE_EVENT_CATEGORY.code);

  // 留置物・植込み機器・予防接種も患者ぶんを全部読み、挿入日・植込み日・接種日で並べる(タイムラインと同じ)。
  const lineDrains = new URLSearchParams();
  lineDrains.set("patient", `Patient/${patientId}`);
  lineDrains.set("category", `${LINE_DRAIN_CATEGORY_SYSTEM}|${LINE_DRAIN_CATEGORY.code}`);
  const implants = new URLSearchParams();
  implants.set("patient", `Patient/${patientId}`);
  implants.set("category", IMPLANT_CATEGORY_TOKEN);
  const immunizations = new URLSearchParams();
  immunizations.set("patient", `Patient/${patientId}`);

  return { notes, orders, undatedOrders, responses, vitals, adverseEvents, lineDrains, implants, immunizations };
}

async function readKartePrintSource(patientId: string, from: string, to: string): Promise<KartePrintSource> {
  const { notes, orders, undatedOrders, responses, vitals } = kartePrintCriteria(patientId, from, to);
  notes.set("_sort", "date");
  appendKarteNoteIncludes(notes);
  orders.set("_sort", "occurrence");
  appendKarteOrderIncludes(orders);
  undatedOrders.set("_sort", "authoredon");
  appendKarteOrderIncludes(undatedOrders);
  responses.set("_sort", "authored");
  responses.set("_include", "QuestionnaireResponse:questionnaire");
  vitals.set("_sort", "date");

  const options = { page: PRINT_PAGE, maxPages: PRINT_MAX_PAGES };
  const [noteResult, orderResult, undatedResult, responseResult, vitalResult] = await Promise.all([
    searchAllPages<fhir4.Composition>("Composition", notes, options),
    searchAllPages<fhir4.ServiceRequest>("ServiceRequest", orders, options),
    searchAllPages<fhir4.ServiceRequest>("ServiceRequest", undatedOrders, options),
    searchAllPages<fhir4.QuestionnaireResponse>("QuestionnaireResponse", responses, options),
    searchAllPages<fhir4.Observation>("Observation", vitals, { page: PRINT_VITAL_PAGE, maxPages: PRINT_MAX_PAGES }),
  ]);
  return {
    noteBundles: noteResult.bundles,
    orderBundles: [...orderResult.bundles, ...undatedResult.bundles],
    responseBundles: responseResult.bundles,
    vitalBundles: vitalResult.bundles,
    truncated: [noteResult, orderResult, undatedResult, responseResult, vitalResult].some((r) => r.truncated),
  };
}

// ---- 削除した記録 ----
//
// 「履歴を印刷」では、期間内に削除した記録も最後に残っていた内容で並べる。上流は論理削除で、
// 検索条件付きの型レベル _history が削除済みのリソースの版も返すので、タイムラインと同じ条件で
// 版を引き、最後の版が削除のものを拾う(残っているリソースの版も返るので数は多い)。
// 誰が・なぜ消したかは中継が添えた削除の来歴(Provenance)から引く。

interface KartePrintDeleted {
  noteBundles: fhir4.Bundle[];
  orderBundles: fhir4.Bundle[];
  responseBundles: fhir4.Bundle[];
  vitalBundles: fhir4.Bundle[];
  adverseEvents: AdverseEventRecord[];
  lineDrains: LineDrainRecord[];
  implants: ImplantRecord[];
  immunizations: ImmunizationRecord[];
  /** 削除されたリソースの参照 → 削除の記録(来歴が無い削除は時刻だけ)。 */
  deletions: Map<string, DeleteRecord>;
  truncated: boolean;
}

async function readTypeHistoryPages(
  resourceType: string,
  params: URLSearchParams,
): Promise<{ versions: ResourceVersion[]; truncated: boolean }> {
  const versions: ResourceVersion[] = [];
  for (let page = 0; page < PRINT_HISTORY_MAX_PAGES; page += 1) {
    const pageParams = new URLSearchParams(params);
    pageParams.set("_count", String(PRINT_HISTORY_PAGE));
    pageParams.set("_offset", String(page * PRINT_HISTORY_PAGE));
    const { data: bundle } = await readTypeHistory(resourceType, pageParams);
    versions.push(...resourceVersionsOf(bundle));
    if (!hasNextPage(bundle)) return { versions, truncated: false };
  }
  return { versions, truncated: true };
}

async function readQuestionnaires(responses: fhir4.QuestionnaireResponse[]): Promise<fhir4.Questionnaire[]> {
  const urls = [...new Set(responses.map((response) => response.questionnaire?.split("|")[0] ?? ""))].filter(Boolean);
  const questionnaires: fhir4.Questionnaire[] = [];
  for (const chunk of chunks(urls, HISTORY_ID_CHUNK)) {
    const result = await searchAllPages<fhir4.Questionnaire>(
      "Questionnaire",
      new URLSearchParams({ url: chunk.join(",") }),
      { page: PRINT_PAGE, maxPages: PRINT_MAX_PAGES },
    );
    questionnaires.push(...result.matches);
  }
  return questionnaires;
}

async function readProvenancesOf(references: string[]): Promise<fhir4.Provenance[]> {
  const provenances: fhir4.Provenance[] = [];
  for (const chunk of chunks(references, HISTORY_ID_CHUNK)) {
    const result = await searchAllPages<fhir4.Provenance>(
      "Provenance",
      new URLSearchParams({ target: chunk.join(",") }),
      { page: PRINT_HISTORY_PAGE, maxPages: PRINT_HISTORY_MAX_PAGES, complete: true },
    );
    provenances.push(...result.matches);
  }
  return provenances;
}

/** 型レベルの履歴を、いま削除されているリソースの版だけに絞る条件(上流の `_deleted=true`)。 */
function deletedOnly(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set("_deleted", "true");
  return next;
}

/**
 * 削除されたバイタルが属する測定のうち、まだ残っている値がある測定の id。測定の一部だけを消した
 * (編集で項目を外した)ものは削除した測定として出さないので、残りがあるかを確かめる。
 */
async function readSurvivingVitalEntries(patientId: string, entryIds: string[]): Promise<Set<string>> {
  const surviving = new Set<string>();
  for (const chunk of chunks([...new Set(entryIds.filter(Boolean))], HISTORY_ID_CHUNK)) {
    const params = new URLSearchParams();
    params.set("patient", `Patient/${patientId}`);
    params.set("identifier", chunk.map((id) => `${VITAL_ENTRY_SYSTEM}|${id}`).join(","));
    params.set("_elements", "identifier");
    const result = await searchAllPages<fhir4.Observation>("Observation", params, {
      page: PRINT_HISTORY_PAGE,
      maxPages: PRINT_HISTORY_MAX_PAGES,
      complete: true,
    });
    for (const observation of result.matches) surviving.add(vitalEntryId(observation));
  }
  return surviving;
}

async function readKartePrintDeleted(patientId: string, from: string, to: string): Promise<KartePrintDeleted> {
  const criteria = kartePrintCriteria(patientId, from, to);
  // 記録とオーダーは、残っているものの版も見る(編集で外した回答を拾うため)。回答・バイタル・有害事象・
  // 留置物・植込み機器・予防接種は削除したものだけで足りるので、上流で絞って読む。
  const [notes, orders, undatedOrders, responses, vitals, adverseEvents, lineDrains, implants, immunizations] =
    await Promise.all([
    readTypeHistoryPages("Composition", criteria.notes),
    readTypeHistoryPages("ServiceRequest", criteria.orders),
    readTypeHistoryPages("ServiceRequest", criteria.undatedOrders),
    readTypeHistoryPages("QuestionnaireResponse", deletedOnly(criteria.responses)),
    readTypeHistoryPages("Observation", deletedOnly(criteria.vitals)),
    readTypeHistoryPages("Observation", deletedOnly(criteria.adverseEvents)),
    readTypeHistoryPages("Procedure", deletedOnly(criteria.lineDrains)),
    readTypeHistoryPages("Procedure", deletedOnly(criteria.implants)),
    readTypeHistoryPages("Immunization", deletedOnly(criteria.immunizations)),
  ]);

  // 一度も確定していない下書きは記録になる前のものなので出さない。
  const finalizedNotes = onceFinalizedNoteReferences(notes.versions);
  const deletedNotes = deletedStates(finalStates(notes.versions)).filter((state) =>
    finalizedNotes.has(state.reference),
  );
  const deletedHeaders = deletedStates(finalStates([...orders.versions, ...undatedOrders.versions]));
  const headerRefs = deletedHeaders.map((state) => state.reference);
  const medicationVersions = await readHistoryOf("MedicationRequest", "based-on", headerRefs);
  const itemVersions = await readHistoryOf("ServiceRequest", "based-on", headerRefs);
  const componentVersions = await readHistoryOf(
    "ServiceRequest",
    "based-on",
    [...new Set(itemVersions.map((version) => version.reference))],
  );
  const children = childrenDeletedWith(
    deletedHeaders,
    finalStates([...medicationVersions, ...itemVersions, ...componentVersions]),
  );

  // 記録の本文として出る回答(記録と一緒に消えたもの・記録の編集で外したもの)は単独のカードにしない。
  const linkedResponseIds = responseIdsReferencedBy([...notes.versions, ...orders.versions, ...undatedOrders.versions]);
  const deletedResponses = deletedStates(finalStates(responses.versions)).filter(
    (state) => !linkedResponseIds.has(state.resource.id ?? ""),
  );
  const questionnaires = await readQuestionnaires(
    deletedResponses.map((state) => state.resource as fhir4.QuestionnaireResponse),
  );
  const vitalStates = finalStates(vitals.versions);
  const survivingEntries = await readSurvivingVitalEntries(
    patientId,
    [...vitalStates.values()].map((state) => vitalEntryId(state.resource as fhir4.Observation)),
  );
  for (const [reference, state] of vitalStates) {
    if (survivingEntries.has(vitalEntryId(state.resource as fhir4.Observation))) vitalStates.delete(reference);
  }
  const deletedVitals = deletedVitalObservations(vitalStates);
  const deletedAdverseEvents = deletedStates(finalStates(adverseEvents.versions));
  const deletedLineDrains = deletedStates(finalStates(lineDrains.versions));
  const deletedImplants = deletedStates(finalStates(implants.versions));
  const deletedImmunizations = deletedStates(finalStates(immunizations.versions));
  // 植込み機器の製品・ロットは Device にあり、Procedure と一緒に消えているので最後の内容を版から引く。
  const implantDeviceIds = deletedImplants.flatMap((state) => {
    const reference = (state.resource as fhir4.Procedure).focalDevice?.[0]?.manipulated?.reference ?? "";
    return reference.startsWith("Device/") ? [idOf(reference)] : [];
  });
  const implantDevices = [...finalStates(await readHistoryOf("Device", "_id", implantDeviceIds)).values()].map(
    (state) => state.resource,
  );

  const deleted = [
    ...deletedNotes,
    ...deletedHeaders,
    ...deletedResponses,
    ...deletedVitals,
    ...deletedAdverseEvents,
    ...deletedLineDrains,
    ...deletedImplants,
    ...deletedImmunizations,
  ];
  const records = deleteRecordsByTarget(await readProvenancesOf(deleted.map((state) => state.reference)));
  const deletions = new Map<string, DeleteRecord>();
  for (const state of deleted) {
    deletions.set(state.reference, records.get(state.reference) ?? { at: state.deletedAt ?? "", name: "", reason: "" });
  }

  return {
    noteBundles: [searchsetOf(deletedNotes.map((state) => state.resource))],
    orderBundles: [searchsetOf([...deletedHeaders.map((state) => state.resource), ...children])],
    responseBundles: [searchsetOf([...deletedResponses.map((state) => state.resource), ...questionnaires])],
    vitalBundles: [searchsetOf(deletedVitals.map((state) => state.resource))],
    adverseEvents: deletedAdverseEvents.flatMap((state) => parseAdverseEvent(state.resource as fhir4.Observation) ?? []),
    lineDrains: deletedLineDrains.flatMap((state) => parseLineDrain(state.resource as fhir4.Procedure, []) ?? []),
    implants: parseImplantBundle([...deletedImplants.map((state) => state.resource), ...implantDevices]),
    immunizations: deletedImmunizations.flatMap((state) => parseImmunization(state.resource as fhir4.Immunization) ?? []),
    deletions,
    truncated: [notes, orders, undatedOrders, responses, vitals, adverseEvents, lineDrains, implants, immunizations].some(
      (r) => r.truncated,
    ),
  };
}

/**
 * 期間内のカルテ(古い日から)。日付未定・日付なしの日は含めない。
 * withDeleted のときは削除した記録も並べ、`deletions` にカードのキー → 削除の記録を返す。
 */
export function useKartePrintTimeline(
  patientId: string | undefined,
  from: string,
  to: string,
  withDeleted: boolean,
) {
  const source = useQuery({
    queryKey: ["karte-print", patientId, from, to],
    queryFn: () => readKartePrintSource(patientId as string, from, to),
    enabled: Boolean(patientId && from && to),
  });
  const deleted = useQuery({
    queryKey: ["karte-print-deleted", patientId, from, to],
    queryFn: () => readKartePrintDeleted(patientId as string, from, to),
    enabled: Boolean(patientId && from && to && withDeleted),
  });
  const pathwayEvaluations = useKartePathwayEvaluations(patientId, null);
  const adverseEvents = usePatientAdverseEvents(patientId);
  const tumorResponses = usePatientTumorAssessments(patientId);
  const lineDrains = usePatientLineDrains(patientId);
  const implants = usePatientImplants(patientId);
  const immunizations = usePatientImmunizations(patientId);
  const cardOrder = useFacilitySettings().data?.karte_card_order ?? DEFAULT_KARTE_CARD_ORDER;

  const { groups, deletions } = useMemo(() => {
    const empty = { groups: [] as KarteDayGroup[], deletions: new Map<string, DeleteRecord>() };
    if (
      !source.data ||
      !pathwayEvaluations.data ||
      !adverseEvents.data ||
      !tumorResponses.data ||
      !lineDrains.data ||
      !implants.data ||
      !immunizations.data
    ) {
      return empty;
    }
    if (withDeleted && !deleted.data) return empty;
    const extra = withDeleted ? deleted.data : undefined;
    const timeline = buildKarteTimeline({
      noteBundles: [...source.data.noteBundles, ...(extra?.noteBundles ?? [])],
      prescriptionBundles: [...source.data.orderBundles, ...(extra?.orderBundles ?? [])],
      pendingBundles: [],
      responseBundles: [...source.data.responseBundles, ...(extra?.responseBundles ?? [])],
      vitalBundles: [...source.data.vitalBundles, ...(extra?.vitalBundles ?? [])],
      pathwayEvaluations: pathwayEvaluations.data,
      adverseEvents: [...adverseEvents.data, ...(extra?.adverseEvents ?? [])],
      tumorResponses: tumorResponses.data,
      lineDrains: [...lineDrains.data, ...(extra?.lineDrains ?? [])],
      implants: [...implants.data, ...(extra?.implants ?? [])],
      immunizations: [...immunizations.data.items, ...(extra?.immunizations ?? [])],
      noteHasNext: false,
      prescriptionHasNext: false,
      responseHasNext: false,
      vitalHasNext: false,
    });
    const groups = timeline.groups
      .filter((group) => /^\d{4}-\d{2}-\d{2}$/.test(group.day) && group.day >= from && group.day <= to)
      .map((group) => ({
        ...group,
        items: sortKarteDayItems(group.items, cardOrder, "asc"),
      }))
      .sort((a, b) => a.day.localeCompare(b.day));
    return { groups, deletions: extra ? itemDeletions(groups, extra.deletions) : empty.deletions };
  }, [
    source.data,
    deleted.data,
    withDeleted,
    pathwayEvaluations.data,
    adverseEvents.data,
    tumorResponses.data,
    lineDrains.data,
    implants.data,
    immunizations.data,
    from,
    to,
    cardOrder,
  ]);

  const queries = [
    source,
    ...(withDeleted ? [deleted] : []),
    pathwayEvaluations,
    adverseEvents,
    tumorResponses,
    lineDrains,
    implants,
    immunizations,
  ];
  return {
    groups,
    deletions,
    truncated: Boolean(source.data?.truncated || (withDeleted && deleted.data?.truncated)),
    isPending: queries.some((query) => query.isPending),
    error: queries.find((query) => query.error)?.error ?? null,
  };
}

// カードの本体がすべて削除されたものだけを削除したカードにする(バイタルは 1 回ぶんの Observation 全部)。
function itemDeletions(groups: KarteDayGroup[], byReference: Map<string, DeleteRecord>): Map<string, DeleteRecord> {
  const result = new Map<string, DeleteRecord>();
  for (const item of groups.flatMap((group) => group.items)) {
    const references = karteItemMainReferences(item);
    if (references.length === 0 || !references.every((reference) => byReference.has(reference))) continue;
    const records = references.map((reference) => byReference.get(reference) as DeleteRecord);
    result.set(karteItemKey(item), records.find((record) => record.name) ?? records[0]);
  }
  return result;
}

/** カードごとの版(新しい順)。診療記録は Composition の版、それ以外は編集ごとに組み直したカード。 */
export interface KartePrintHistory {
  notes: Map<string, fhir4.Composition[]>;
  /** 診療記録の版ごとの編集者("Composition/abc" → 版番号 → 氏名)。 */
  noteEditors: Map<string, Map<string, string>>;
  cards: Map<string, KarteCardVersion[]>;
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

async function readHistoryOf(
  resourceType: string,
  name: string,
  values: string[],
): Promise<ResourceVersion[]> {
  const versions: ResourceVersion[] = [];
  for (const chunk of chunks([...new Set(values)], HISTORY_ID_CHUNK)) {
    versions.push(...(await readAllTypeHistory(resourceType, new URLSearchParams({ [name]: chunk.join(",") }))));
  }
  return versions;
}

function idOf(reference: string): string {
  return reference.split("/").pop() ?? "";
}

async function readKartePrintHistory(items: KarteTimelineItem[]): Promise<KartePrintHistory> {
  const noteIds = items.flatMap((item) => (item.kind === "note" ? [item.id] : []));
  const cardItems = items.filter((item): item is HistoryCardItem => item.kind !== "note");
  const plans = cardItems.map(karteCardHistoryPlan);
  const mainIds = (resourceType: string) =>
    plans.flatMap((plan) => (plan.main?.resourceType === resourceType ? [plan.main.id] : []));
  const headerRefs = (children: "ServiceRequest" | "MedicationRequest") =>
    plans.flatMap((plan) => (plan.main && plan.children === children ? [`ServiceRequest/${plan.main.id}`] : []));

  const noteVersions = await readHistoryOf("Composition", "_id", noteIds);
  const versions: ResourceVersion[] = [
    ...(await readHistoryOf("ServiceRequest", "_id", mainIds("ServiceRequest"))),
    ...(await readHistoryOf("QuestionnaireResponse", "_id", mainIds("QuestionnaireResponse"))),
    ...(await readHistoryOf("Observation", "_id", mainIds("Observation"))),
    ...(await readHistoryOf("Observation", "identifier", plans.flatMap((plan) => plan.identifier ?? []))),
    ...(await readHistoryOf("MedicationRequest", "based-on", headerRefs("MedicationRequest"))),
  ];
  // ヘッダ → 明細 → 構成項目の 2 段。構成項目は明細(消したものも含む)を親に引く。
  const orderItems = await readHistoryOf("ServiceRequest", "based-on", headerRefs("ServiceRequest"));
  const components = await readHistoryOf(
    "ServiceRequest",
    "based-on",
    [...new Set(orderItems.map((version) => version.reference))],
  );
  versions.push(...orderItems, ...components);

  const notes = new Map<string, fhir4.Composition[]>();
  for (const version of noteVersions) {
    if (version.resource?.resourceType !== "Composition") continue;
    const id = idOf(version.reference);
    notes.set(id, [...(notes.get(id) ?? []), version.resource as fhir4.Composition]);
  }
  for (const list of notes.values()) {
    list.sort((a, b) => Number(b.meta?.versionId ?? 0) - Number(a.meta?.versionId ?? 0));
  }

  // 差分を出すのは版が 2 つ以上ある記録だけなので、編集者もそのぶんだけ引く。
  const editedNotes = [...notes].flatMap(([id, list]) => (list.length > 1 ? [`Composition/${id}`] : []));
  const noteEditors = noteEditorsByTarget(await readProvenancesOf(editedNotes));

  const grouped = groupCardVersions(cardItems, versions);
  const cards = new Map<string, KarteCardVersion[]>();
  for (const item of cardItems) {
    const key = karteItemKey(item);
    cards.set(key, buildKarteCardVersions(item, grouped.get(key) ?? []));
  }
  return { notes, noteEditors, cards };
}

/** 印刷するカードの変更履歴。enabled のときだけ引く。 */
export function useKartePrintHistory(items: KarteTimelineItem[], enabled: boolean) {
  const keys = useMemo(() => items.map(karteItemKey).join(","), [items]);
  return useQuery({
    queryKey: ["karte-print-history", keys],
    queryFn: () => readKartePrintHistory(items),
    enabled: enabled && items.length > 0,
  });
}
