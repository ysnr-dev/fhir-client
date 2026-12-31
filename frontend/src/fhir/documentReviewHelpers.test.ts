import { describe, expect, it } from "vitest";
import {
  buildDocumentReviewEntries,
  DOCUMENT_RETURNED_TASK_CODE,
  DOCUMENT_REVIEW_TASK_CODE,
  documentFormActions,
  documentReturnOf,
  documentReviewExtension,
  documentReviewOf,
  type DocumentReview,
  type DocumentReviewState,
} from "./documentReviewHelpers";
import { hasTaskCode } from "./notificationHelpers";

const doctor = { practitionerId: "doctor", display: "医師 一郎" };
const clerk = { practitionerId: "clerk", display: "事務 花子" };

function review(state: DocumentReviewState): DocumentReview {
  return {
    state,
    author: { reference: "Practitioner/doctor", display: "医師 一郎" },
    enterer: { reference: "Practitioner/clerk", display: "事務 花子" },
  };
}

function entriesOf(
  action: Parameters<typeof buildDocumentReviewEntries>[0]["action"],
  actor: typeof doctor,
  tasks: fhir4.Task[] = [],
) {
  return buildDocumentReviewEntries({
    action,
    review: review(action.kind === "return" ? "returned" : action.kind === "approve" ? "approved" : "requested"),
    responseReference: "QuestionnaireResponse/qr1",
    created: false,
    patientId: "p1",
    title: "診断書.pdf",
    actor,
    tasks,
  });
}

/** 上流に保存された通知(PUT は id を持ったまま、POST は id が付く)。 */
function savedTasks(entries: fhir4.BundleEntry[]): fhir4.Task[] {
  return entries
    .map((entry) => entry.resource)
    .filter((resource): resource is fhir4.Task => resource?.resourceType === "Task")
    .map((task, index) => ({ ...task, id: task.id ?? `new-${index}` }));
}

const statusOf = (tasks: fhir4.Task[], code: { code: string }) =>
  tasks.filter((task) => hasTaskCode(task, code.code)).map((task) => [task.status, task.owner?.reference]);

describe("documentReviewOf", () => {
  it("拡張に書いた状態・指示医師・入力者を読み戻す", () => {
    const response = {
      resourceType: "QuestionnaireResponse",
      status: "in-progress",
      extension: [documentReviewExtension(review("returned"))],
    } as fhir4.QuestionnaireResponse;
    expect(documentReviewOf(response)).toEqual(review("returned"));
    expect(documentReviewOf({ ...response, extension: [] })).toBeNull();
  });
});

describe("documentFormActions", () => {
  const actions = (
    proxy: boolean,
    practitionerId: string | null,
    state: DocumentReviewState | null,
    existing = false,
  ) =>
    Object.entries(documentFormActions({ proxy, practitionerId, review: state && review(state), existing }))
      .filter(([, enabled]) => enabled)
      .map(([name]) => name);

  it("事務職は作成できず、確認を依頼する。作成済みの文書は直せない", () => {
    expect(actions(true, "clerk", null)).toEqual(["draft", "request"]);
    expect(actions(true, "clerk", "returned")).toEqual(["draft", "request"]);
    expect(actions(true, "clerk", "requested")).toEqual(["request"]);
    expect(actions(true, "clerk", "approved", true)).toEqual([]);
  });

  it("確認待ちを作成・差戻しできるのは指示医師だけ", () => {
    expect(actions(false, "doctor", "requested")).toEqual(["draft", "sendBack", "create"]);
    expect(actions(false, "doctor", "returned")).toEqual(["draft", "create"]);
    expect(actions(false, "other", "requested")).toEqual(["draft"]);
    expect(actions(false, null, "requested")).toEqual(["draft"]);
  });

  it("代行入力でない文書と、確認を依頼する前の下書きは誰でも作成できる", () => {
    expect(actions(false, "other", null)).toEqual(["draft", "create"]);
    expect(actions(false, "other", "draft")).toEqual(["draft", "create"]);
    expect(actions(false, null, null)).toEqual(["draft", "create"]);
    expect(actions(false, "other", "approved", true)).toEqual(["create"]);
  });
});

describe("buildDocumentReviewEntries", () => {
  it("依頼 → 差戻し → 再依頼 → 作成で、未対応の通知は常に 1 件までになる", () => {
    const requested = savedTasks(entriesOf({ kind: "request" }, clerk));
    expect(statusOf(requested, DOCUMENT_REVIEW_TASK_CODE)).toEqual([["requested", "Practitioner/doctor"]]);
    expect(requested[0].description).toBe("診断書 の確認(入力: 事務 花子)");

    const returned = savedTasks(entriesOf({ kind: "return", reason: "病名を直す" }, doctor, requested));
    expect(statusOf(returned, DOCUMENT_REVIEW_TASK_CODE)).toEqual([["completed", "Practitioner/doctor"]]);
    expect(statusOf(returned, DOCUMENT_RETURNED_TASK_CODE)).toEqual([["requested", "Practitioner/clerk"]]);
    expect(documentReturnOf(returned)).toEqual({ reason: "病名を直す", by: "医師 一郎" });

    const again = savedTasks(entriesOf({ kind: "request" }, clerk, returned));
    expect(statusOf(again, DOCUMENT_RETURNED_TASK_CODE)).toEqual([["completed", "Practitioner/clerk"]]);
    expect(statusOf(again, DOCUMENT_REVIEW_TASK_CODE)).toEqual([["requested", "Practitioner/doctor"]]);

    const approved = savedTasks(entriesOf({ kind: "approve" }, doctor, again));
    expect(approved.map((task) => task.status)).toEqual(["completed"]);
  });

  it("差戻しのまま指示医師が作成したら、入力者あての通知を取り下げる", () => {
    const returned = savedTasks(entriesOf({ kind: "return", reason: "x" }, doctor));
    expect(statusOf(savedTasks(entriesOf({ kind: "approve" }, doctor, returned)), DOCUMENT_RETURNED_TASK_CODE)).toEqual([
      ["cancelled", "Practitioner/clerk"],
    ]);
  });

  it("確認依頼には、指示医師と入力した本人の来歴を添える", () => {
    const provenance = entriesOf({ kind: "request" }, clerk).find((e) => e.resource?.resourceType === "Provenance")
      ?.resource as fhir4.Provenance;
    expect(provenance.target[0].reference).toBe("QuestionnaireResponse/qr1");
    expect(provenance.agent.map((agent) => agent.who.reference)).toEqual(["Practitioner/doctor", "Practitioner/clerk"]);
  });
});
