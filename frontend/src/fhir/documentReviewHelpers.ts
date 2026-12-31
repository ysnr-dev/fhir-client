import {
  buildCancelledNotificationTask,
  buildCompletedNotificationTask,
  buildNotificationTask,
  completeNotificationEntry,
  hasTaskCode,
  notificationTaskEntry,
  taskInputOf,
  taskOwnerName,
  taskPatientId,
  type NotificationRowBase,
} from "./notificationHelpers";
import { buildNoteProvenanceEntry, type OrderEnterer } from "./provenanceHelpers";
import { referenceId } from "./shared";

// 事務職が代行入力した様式文書の、指示医師による確認(docs/document-template-design.md §7.6)。
//
// 確認が済むまで PDF と文書(DocumentReference)は作らず、回答(QuestionnaireResponse)は下書き(in-progress)の
// まま置く。いまの段階・指示医師・入力した本人は回答の拡張に持つので、カルテのカードは通知を引かずに出せる。
//   draft      事務職の書きかけ
//   requested  指示医師の確認待ち。文書確認の通知が指示医師にある
//   returned   差戻し。理由を持つ文書差戻しの通知が入力した本人にある
//   approved   指示医師が「作成」した。文書ができている

export type DocumentReviewState = "draft" | "requested" | "returned" | "approved";

export interface DocumentReview {
  state: DocumentReviewState;
  /** 指示医師。確認して作成したあとは、作成した人。 */
  author: fhir4.Reference;
  /** 入力した本人。 */
  enterer: fhir4.Reference;
}

export const DOCUMENT_REVIEW_STATE_LABELS: Record<DocumentReviewState, string> = {
  draft: "下書き",
  requested: "確認待ち",
  returned: "差戻し",
  approved: "確認済",
};

export const RESPONSE_DOCUMENT_REVIEW_EXT_URL =
  "http://fhir-client.local/StructureDefinition/questionnaire-response-document-review";

export function documentReviewExtension(review: DocumentReview): fhir4.Extension {
  return {
    url: RESPONSE_DOCUMENT_REVIEW_EXT_URL,
    extension: [
      { url: "state", valueCode: review.state },
      { url: "author", valueReference: review.author },
      { url: "enterer", valueReference: review.enterer },
    ],
  };
}

/** 代行入力の様式文書の回答なら、その確認の状態。それ以外は null。 */
export function documentReviewOf(response: fhir4.QuestionnaireResponse | undefined): DocumentReview | null {
  const parts = response?.extension?.find((e) => e.url === RESPONSE_DOCUMENT_REVIEW_EXT_URL)?.extension;
  const part = (url: string) => parts?.find((e) => e.url === url);
  const state = part("state")?.valueCode;
  const author = part("author")?.valueReference;
  const enterer = part("enterer")?.valueReference;
  if (!state || !(state in DOCUMENT_REVIEW_STATE_LABELS) || !author || !enterer) return null;
  return { state: state as DocumentReviewState, author, enterer };
}

/** 事務職に作成済みの文書を直させないときの説明。 */
export const DOCUMENT_EDIT_LOCKED_MESSAGE = "作成済みの文書は、事務職の代行入力では編集できません。";

/** 様式文書の画面に出す操作。 */
export interface DocumentFormActions {
  /** 下書き保存。 */
  draft: boolean;
  /** 確認依頼(事務職)。 */
  request: boolean;
  /** 差戻し(指示医師)。 */
  sendBack: boolean;
  /** 作成(作成済みの文書なら更新)。 */
  create: boolean;
}

/**
 * だれに何をさせるか。事務職は「作成」の代わりに確認を依頼し、作成済みの文書は直せない。
 * 確認待ち・差戻しの文書を「作成」できるのは指示医師だけ。
 */
export function documentFormActions(args: {
  /** 事務職の代行入力か。 */
  proxy: boolean;
  practitionerId: string | null;
  review: DocumentReview | null;
  /** 作成済みの文書を直しているか。 */
  existing: boolean;
}): DocumentFormActions {
  const { proxy, practitionerId, review, existing } = args;
  if (existing) return { draft: false, request: false, sendBack: false, create: !proxy };
  // 確認待ちのあいだの保存し直しは、確認依頼の出し直しにする(書きかけを指示医師に見せない)。
  if (proxy) return { draft: review?.state !== "requested", request: true, sendBack: false, create: false };
  const reviewing = review?.state === "requested" || review?.state === "returned";
  const reviewer = Boolean(practitionerId) && referenceId(review?.author.reference) === practitionerId;
  return {
    draft: true,
    request: false,
    sendBack: reviewer && review?.state === "requested",
    create: !reviewing || reviewer,
  };
}

// ---- 通知 ----

export const DOCUMENT_REVIEW_TASK_CODE = { code: "document-review", display: "文書確認" };
export const DOCUMENT_RETURNED_TASK_CODE = { code: "document-returned", display: "文書差戻し" };

export const DOCUMENT_REVIEW_DONE_NOTE = "内容を確認して作成しました。";
export const DOCUMENT_REVIEW_RETURN_NOTE = "文書を差し戻しました。";
export const DOCUMENT_RETURNED_DONE_NOTE = "確認を依頼し直しました。";

const TITLE_INPUT = "文書";
const ENTERER_INPUT = "入力者";
const REASON_INPUT = "理由";

export type DocumentReviewAction = { kind: "request" } | { kind: "return"; reason: string } | { kind: "approve" };

/** 未対応の文書確認・文書差戻しを閉じる entry。自分あては対応済み、ほかの人あては取り下げる。 */
export function closeDocumentReviewEntries(
  tasks: fhir4.Task[],
  actor: OrderEnterer | null,
  noteText: string,
): fhir4.BundleEntry[] {
  return tasks
    .filter(
      (task) =>
        task.id &&
        task.status === "requested" &&
        (hasTaskCode(task, DOCUMENT_REVIEW_TASK_CODE.code) || hasTaskCode(task, DOCUMENT_RETURNED_TASK_CODE.code)),
    )
    .map((task) =>
      completeNotificationEntry(
        actor && task.owner?.reference === `Practitioner/${actor.practitionerId}`
          ? buildCompletedNotificationTask(task, actor, noteText)
          : buildCancelledNotificationTask(task),
      ),
    );
}

/**
 * 確認依頼・差戻し・確認(作成)で、回答と同じ transaction に足す entry。
 * それまでの通知を閉じ、確認依頼なら指示医師あて、差戻しなら入力した本人あての通知を出す。
 * 確認依頼には、だれが入力したかの来歴も添える。
 */
export function buildDocumentReviewEntries(args: {
  action: DocumentReviewAction;
  review: DocumentReview;
  /** 回答の参照。新規なら同じ Bundle の fullUrl(urn:uuid:)。 */
  responseReference: string;
  /** 新しく作る回答か。 */
  created: boolean;
  patientId: string;
  title: string;
  actor: OrderEnterer;
  /** この回答についての通知。 */
  tasks: fhir4.Task[];
}): fhir4.BundleEntry[] {
  const { action, review, responseReference, patientId, actor, tasks } = args;
  // 表示名はできあがる PDF のファイル名なので、拡張子を落として文書名にする。
  const title = args.title.replace(/\.pdf$/i, "");
  if (action.kind === "approve") return closeDocumentReviewEntries(tasks, actor, DOCUMENT_REVIEW_DONE_NOTE);

  const requester = { reference: `Practitioner/${actor.practitionerId}`, display: actor.display || undefined };
  if (action.kind === "return") {
    const returned = buildNotificationTask({
      code: DOCUMENT_RETURNED_TASK_CODE,
      severity: "info",
      focusReference: responseReference,
      patientId,
      owner: review.enterer,
      requester,
      description: `${title} 差戻し: ${action.reason}`,
      input: [
        { type: { text: TITLE_INPUT }, valueString: title },
        { type: { text: REASON_INPUT }, valueString: action.reason },
      ],
    });
    return [
      ...closeDocumentReviewEntries(tasks, actor, DOCUMENT_REVIEW_RETURN_NOTE),
      notificationTaskEntry(returned),
    ];
  }

  const requested = buildNotificationTask({
    code: DOCUMENT_REVIEW_TASK_CODE,
    severity: "info",
    focusReference: responseReference,
    patientId,
    owner: review.author,
    requester,
    description: `${title} の確認(入力: ${actor.display})`,
    input: [
      { type: { text: TITLE_INPUT }, valueString: title },
      { type: { text: ENTERER_INPUT }, valueString: actor.display },
    ],
  });
  return [
    ...closeDocumentReviewEntries(tasks, actor, DOCUMENT_RETURNED_DONE_NOTE),
    notificationTaskEntry(requested),
    buildNoteProvenanceEntry(responseReference, review.author, args.created ? "CREATE" : "UPDATE", actor),
  ];
}

/** いちばん新しい差戻しの理由と、差し戻した人。 */
export function documentReturnOf(tasks: fhir4.Task[]): { reason: string; by: string } | null {
  const latest = tasks
    .filter((task) => hasTaskCode(task, DOCUMENT_RETURNED_TASK_CODE.code))
    .sort((a, b) => Date.parse(b.authoredOn ?? "") - Date.parse(a.authoredOn ?? ""))[0];
  if (!latest) return null;
  return { reason: taskInputOf(latest, REASON_INPUT)?.valueString ?? "", by: latest.requester?.display ?? "" };
}

export interface DocumentReviewRow extends NotificationRowBase {
  responseId: string;
  title: string;
  /** 文書確認は空。 */
  reason: string;
  /** 文書確認は入力した人、文書差戻しは差し戻した人。 */
  requesterName: string;
}

export function documentReviewRowOf(task: fhir4.Task, patient: fhir4.Patient | undefined): DocumentReviewRow {
  return {
    task,
    patient,
    patientId: taskPatientId(task),
    authoredOn: task.authoredOn ?? "",
    ownerName: taskOwnerName(task),
    responseId: reviewedResponseIdOf(task),
    title: taskInputOf(task, TITLE_INPUT)?.valueString ?? "",
    reason: taskInputOf(task, REASON_INPUT)?.valueString ?? "",
    requesterName: task.requester?.display ?? "",
  };
}

/** 文書確認・文書差戻しの通知が指す回答の id。 */
export function reviewedResponseIdOf(task: fhir4.Task): string {
  return task.focus?.reference?.match(/^QuestionnaireResponse\/(.+)$/)?.[1] ?? "";
}
