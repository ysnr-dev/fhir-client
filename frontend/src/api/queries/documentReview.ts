import { useQuery } from "@tanstack/react-query";
import {
  closeDocumentReviewEntries,
  DOCUMENT_RETURNED_TASK_CODE,
  DOCUMENT_REVIEW_TASK_CODE,
} from "../../fhir/documentReviewHelpers";
import { TASK_CODE_SYSTEM } from "../../fhir/taskHelpers";
import { searchResource } from "../fhirClient";
import { NOTIFICATION_TASK_KEY, resourcesOfType } from "./core";

// 代行入力の様式文書の確認(docs/document-template-design.md §7.6)の通知の読み込み。

/** その回答の文書確認・文書差戻しの通知。閉じたものも含む。 */
export async function fetchDocumentReviewTasks(responseId: string): Promise<fhir4.Task[]> {
  const params = new URLSearchParams();
  params.set(
    "code",
    [DOCUMENT_REVIEW_TASK_CODE, DOCUMENT_RETURNED_TASK_CODE].map((c) => `${TASK_CODE_SYSTEM}|${c.code}`).join(","),
  );
  params.set("focus", `QuestionnaireResponse/${responseId}`);
  params.set("_sort", "-authored-on");
  params.set("_count", "200");
  const { data } = await searchResource<fhir4.Task>("Task", params);
  return resourcesOfType<fhir4.Task>(data, "Task");
}

export function useDocumentReviewTasks(responseId: string | undefined) {
  return useQuery({
    queryKey: [...NOTIFICATION_TASK_KEY, "document-review", responseId],
    queryFn: () => fetchDocumentReviewTasks(responseId as string),
    enabled: Boolean(responseId),
  });
}

/** 回答を消すときに、残っている通知を取り下げる entry。 */
export async function documentReviewCancelEntries(responseId: string): Promise<fhir4.BundleEntry[]> {
  return closeDocumentReviewEntries(await fetchDocumentReviewTasks(responseId), null, "");
}
