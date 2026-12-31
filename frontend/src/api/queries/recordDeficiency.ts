import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { splitNotificationBundle } from "../../fhir/notificationHelpers";
import { parseDepartmentRoles, practitionerIdOfRole } from "../../fhir/practitionerRoleHelpers";
import { practitionerDisplayName } from "../../fhir/practitionerHelpers";
import {
  COVERING_TASK_CODES,
  COVERING_TASK_ELEMENTS,
  type DeficiencyCounts,
  type DeficiencyItem,
  documentDueCovers,
  isAwaitingDocumentReview,
  DRAFT_NOTE_ELEMENTS,
  DRAFT_NOTE_TYPE_SEARCH,
  DRAFT_RESPONSE_ELEMENTS,
  draftNoteDeficiencyItem,
  draftResponseDeficiencyItem,
  draftResponseKey,
  NO_OWNER,
  RECORD_DEFICIENCY_CODES,
  RECORD_DEFICIENCY_OPEN_CODES,
  returnedNoteIdOf,
  taskCoveredKeys,
  taskDeficiencyTallies,
} from "../../fhir/recordDeficiencyHelpers";
import { today } from "../../lib/dates";
import { DOCUMENT_RETURNED_TASK_CODE } from "../../fhir/documentReviewHelpers";
import { NOTE_RETURNED_TASK_CODE } from "../../fhir/countersignHelpers";
import { DOCUMENT_DUE_TASK_CODE } from "../../fhir/documentDueHelpers";
import { TASK_CODE_SYSTEM } from "../../fhir/taskHelpers";
import { searchResource } from "../fhirClient";
import { fetchCountBy, NOTIFICATION_TASK_KEY, resourcesOfType, searchAllPages } from "./core";

// 未完了記録一覧(docs/features/notifications.md「未完了記録一覧」)。未対応の Task は上流の $count-by で
// 担当者 × 種別の件数だけを取る。下書きの診療記録・テンプレートの回答は、記載者が 0..* の参照で上流では
// 切り口にできず、Task が数えている記録を外す突き合わせも要るので、集計に要る要素だけで全件読んで画面で数える
// (合計に使うので欠けたら失敗にする)。

/** 全件読む上限(500 件 × 20 ページ)。超えたら SearchLimitError。 */
const MAX_PAGES = 20;

/**
 * 集計のもと(未対応の Task の件数と、下書きの診療記録・テンプレートの回答 1 件ずつ)。ownerId を渡すとその人あて・
 * その人が記載者(回答は下書きを保存した人)のものだけ。通知の書き込みで読み直すよう Task は通知と同じキーの下に、
 * 診療記録・回答はそれぞれの検索のキーの下に置く。
 */
export function useRecordDeficiencyItems(ownerId?: string | null, enabled = true) {
  const todayValue = today();
  const tasks = useQuery({
    queryKey: [...NOTIFICATION_TASK_KEY, "record-deficiency", ownerId ?? "all", todayValue],
    queryFn: async () => {
      const openTasks = (codes: string) => {
        const params = new URLSearchParams();
        params.set("code", codes);
        params.set("status", "requested");
        if (ownerId) params.set("owner", `Practitioner/${ownerId}`);
        return params;
      };
      // 件数と最も古い発生日は上流が担当者 × 種別で数える。期限超過は期限(due)で絞ってもう一度数える
      // (日付だけの値は上流が施設のタイムゾーンで解釈する。今日が期限のものは超過に入らない)。
      const overdueParams = openTasks(RECORD_DEFICIENCY_CODES);
      overdueParams.set("due", `lt${todayValue}`);
      const coveringParams = openTasks(COVERING_TASK_CODES);
      coveringParams.set("_elements", COVERING_TASK_ELEMENTS);
      const [open, overdue, covering] = await Promise.all([
        fetchCountBy("Task", openTasks(RECORD_DEFICIENCY_OPEN_CODES), ["owner", "code"], { min: "authored-on" }),
        fetchCountBy("Task", overdueParams, ["owner", "code"], { min: "authored-on" }),
        searchAllPages<fhir4.Task>("Task", coveringParams, { page: 500, maxPages: MAX_PAGES, complete: true }),
      ]);
      return { tallies: taskDeficiencyTallies(open, overdue), covered: taskCoveredKeys(covering.matches) };
    },
    enabled,
    staleTime: 60_000,
  });
  const drafts = useQuery({
    queryKey: ["Composition", "search", "record-deficiency", ownerId ?? "all"],
    queryFn: async () => {
      const { matches } = await searchAllPages<fhir4.Composition>("Composition", draftNoteParams(ownerId), {
        page: 500,
        maxPages: MAX_PAGES,
        complete: true,
      });
      return matches.map(draftNoteDeficiencyItem);
    },
    enabled,
    staleTime: 60_000,
  });
  const draftResponses = useQuery({
    queryKey: ["QuestionnaireResponse", "search", "record-deficiency", ownerId ?? "all"],
    queryFn: async () => {
      const { matches } = await searchAllPages<fhir4.QuestionnaireResponse>(
        "QuestionnaireResponse",
        draftResponseParams(ownerId),
        { page: 500, maxPages: MAX_PAGES, complete: true },
      );
      return matches.map(draftResponseDeficiencyItem).filter((item): item is DeficiencyItem => item !== null);
    },
    enabled,
    staleTime: 60_000,
  });
  const counts = useMemo(
    (): DeficiencyCounts | undefined =>
      tasks.data && drafts.data && draftResponses.data
        ? { drafts: [...drafts.data, ...draftResponses.data], ...tasks.data }
        : undefined,
    [tasks.data, drafts.data, draftResponses.data],
  );
  return {
    counts,
    isPending: tasks.isPending || drafts.isPending || draftResponses.isPending,
    error: tasks.error ?? drafts.error ?? draftResponses.error,
  };
}

/**
 * 下書きのテンプレートの回答の検索条件。担当者は下書きを保存した医療従事者(source)。source の無い下書き
 * (DPC 様式1 の未確定など、下書き保存の入口以外で書く回答)は数えない。
 */
function draftResponseParams(ownerId: string | null | undefined, elements = true): URLSearchParams {
  const params = new URLSearchParams();
  params.set("status", "in-progress");
  if (ownerId) params.set("source", `Practitioner/${ownerId}`);
  else params.set("source:missing", "false");
  if (elements) params.set("_elements", DRAFT_RESPONSE_ELEMENTS);
  return params;
}

/** 下書きの診療記録の検索条件。記載者は author(0..* の参照、jsonb で一致)。 */
function draftNoteParams(ownerId: string | null | undefined, elements = true): URLSearchParams {
  const params = new URLSearchParams();
  params.set("status", "preliminary");
  params.set("type", DRAFT_NOTE_TYPE_SEARCH);
  if (ownerId) params.set("author", `Practitioner/${ownerId}`);
  if (elements) params.set("_elements", DRAFT_NOTE_ELEMENTS);
  return params;
}

export interface DeficiencyOwner {
  name: string;
  /** 所属科(既定科が先頭)。 */
  departments: { organizationId: string; name: string }[];
}

/**
 * 担当者の氏名と所属科。所属ロールを医療従事者 id の OR で引き、本体を _include で添えてもらう。
 * URL が長くなりすぎないよう 50 人ずつに分ける。
 */
export function useDeficiencyOwners(ownerIds: readonly string[]) {
  const ids = [...new Set(ownerIds.filter((id) => id !== NO_OWNER))].sort();
  return useQuery({
    queryKey: ["PractitionerRole", "search", "deficiency-owners", ids.join(",")],
    queryFn: async () => {
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
      const bundles = await Promise.all(
        chunks.map((chunk) => {
          const params = new URLSearchParams();
          params.set("practitioner", chunk.map((id) => `Practitioner/${id}`).join(","));
          params.set("_include", "PractitionerRole:practitioner");
          params.set("_count", "500");
          return searchResource<fhir4.Resource>("PractitionerRole", params).then((result) => result.data);
        }),
      );
      const roles = bundles.flatMap((bundle) => resourcesOfType<fhir4.PractitionerRole>(bundle, "PractitionerRole"));
      const practitioners = bundles.flatMap((bundle) => resourcesOfType<fhir4.Practitioner>(bundle, "Practitioner"));
      const owners = new Map<string, DeficiencyOwner>();
      for (const id of ids) {
        const practitioner = practitioners.find((p) => p.id === id);
        const own = roles.filter((role) => practitionerIdOfRole(role) === id);
        owners.set(id, {
          name: practitioner ? practitionerDisplayName(practitioner) : "",
          departments: parseDepartmentRoles(own).map(({ organizationId, name }) => ({ organizationId, name })),
        });
      }
      return owners;
    },
    enabled: ids.length > 0,
    staleTime: 5 * 60_000,
  });
}

/**
 * 1 セルぶん(担当者 × 種別)の未対応の Task と患者。表のセルを押したときだけ引く。
 * 宛先なしは owner:missing で引く。古い順(滞留の長いものから)。overdueOnly なら期限を過ぎたものだけ
 * (上流で絞る。絞らないと、古い順の 200 件に期限前のものが混ざって期限超過が押し出される)。
 */
export function useDeficiencyCellTasks(code: string | null, ownerId: string, overdueOnly = false) {
  const todayValue = today();
  return useQuery({
    queryKey: [...NOTIFICATION_TASK_KEY, "record-deficiency", "cell", code, ownerId, overdueOnly ? todayValue : ""],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("code", `${TASK_CODE_SYSTEM}|${code}`);
      params.set("status", "requested");
      if (overdueOnly) params.set("due", `lt${todayValue}`);
      if (ownerId === NO_OWNER) params.set("owner:missing", "true");
      else params.set("owner", `Practitioner/${ownerId}`);
      params.set("_include", "Task:subject");
      params.set("_sort", "authored-on");
      params.set("_count", "200");
      const { data } = await searchResource<fhir4.Resource>("Task", params);
      return { ...splitNotificationBundle(data), hasMore: (data.link ?? []).some((link) => link.relation === "next") };
    },
    enabled: Boolean(code),
  });
}

/**
 * 下書きの診療記録の一覧(1 人ぶん)。表のセルを押したときだけ引く。記載者の無い記録は author:missing で引く。
 * 古い順(滞留の長いものから)。差戻し中の記録は「カルテ差戻し」で数えるので、未対応の差戻しの Task が指す記録は除く。
 */
export function useDeficiencyDraftNotes(ownerId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["Composition", "search", "record-deficiency", "cell", ownerId],
    queryFn: async () => {
      const params = draftNoteParams(ownerId === NO_OWNER ? null : ownerId, false);
      if (ownerId === NO_OWNER) params.set("author:missing", "true");
      params.set("_include", "Composition:subject");
      params.set("_sort", "date");
      params.set("_count", "200");
      const returnedParams = new URLSearchParams();
      returnedParams.set("code", `${TASK_CODE_SYSTEM}|${NOTE_RETURNED_TASK_CODE.code}`);
      returnedParams.set("status", "requested");
      if (ownerId !== NO_OWNER) returnedParams.set("owner", `Practitioner/${ownerId}`);
      returnedParams.set("_elements", "focus");
      returnedParams.set("_count", "500");
      const [{ data }, returnedResult] = await Promise.all([
        searchResource<fhir4.Resource>("Composition", params),
        searchResource<fhir4.Task>("Task", returnedParams),
      ]);
      const returned = new Set(
        resourcesOfType<fhir4.Task>(returnedResult.data, "Task").map(returnedNoteIdOf).filter(Boolean),
      );
      const patients = new Map(
        resourcesOfType<fhir4.Patient>(data, "Patient").map((patient) => [patient.id ?? "", patient]),
      );
      return {
        notes: resourcesOfType<fhir4.Composition>(data, "Composition").filter((note) => !returned.has(note.id ?? "")),
        patients,
        hasMore: (data.link ?? []).some((link) => link.relation === "next"),
      };
    },
    enabled,
  });
}


/**
 * 下書きのテンプレートの回答の一覧(1 人ぶん)。表のセルを押したときだけ引く。古い順(滞留の長いものから)。
 * 督促の出ている様式文書の下書きは「文書作成」で数えるので、その人あての未対応の督促が待っているものは除く。
 * 差戻し・確認待ちの様式文書も「文書差戻し」「文書確認」で数えるので除く。
 */
export function useDeficiencyDraftResponses(ownerId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["QuestionnaireResponse", "search", "record-deficiency", "cell", ownerId],
    queryFn: async () => {
      const params = draftResponseParams(ownerId, false);
      params.set("_include", "QuestionnaireResponse:subject");
      params.append("_include", "QuestionnaireResponse:questionnaire");
      params.set("_sort", "authored");
      params.set("_count", "200");
      const dueParams = new URLSearchParams();
      dueParams.set(
        "code",
        [DOCUMENT_DUE_TASK_CODE, DOCUMENT_RETURNED_TASK_CODE].map((c) => `${TASK_CODE_SYSTEM}|${c.code}`).join(","),
      );
      dueParams.set("status", "requested");
      dueParams.set("owner", `Practitioner/${ownerId}`);
      dueParams.set("_elements", "code,owner,for,input,focus");
      dueParams.set("_count", "500");
      const [{ data }, dueResult] = await Promise.all([
        searchResource<fhir4.Resource>("QuestionnaireResponse", params),
        searchResource<fhir4.Task>("Task", dueParams),
      ]);
      const covered = documentDueCovers(resourcesOfType<fhir4.Task>(dueResult.data, "Task"));
      const patients = new Map(
        resourcesOfType<fhir4.Patient>(data, "Patient").map((patient) => [patient.id ?? "", patient]),
      );
      return {
        responses: resourcesOfType<fhir4.QuestionnaireResponse>(data, "QuestionnaireResponse").filter(
          (response) => !isAwaitingDocumentReview(response) && !covered.has(draftResponseKey(response, ownerId)),
        ),
        questionnaires: resourcesOfType<fhir4.Questionnaire>(data, "Questionnaire"),
        patients,
        hasMore: (data.link ?? []).some((link) => link.relation === "next"),
      };
    },
    enabled,
  });
}
