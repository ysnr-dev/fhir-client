// 未完了記録一覧(docs/features/notifications.md「未完了記録一覧」)。
//
// 承認待ち・差戻し・作成待ちの文書・未確認の結果などの未対応の Task と、下書きのままの診療記録(Composition)・
// テンプレートの回答(QuestionnaireResponse)を種別 × 担当者で数える。担当者は Task.owner、診療記録は記載者(author)、
// 回答は下書きを保存した医療従事者(source)。種別はここに 1 要素足せば画面と
// ホームのカードに乗る。緊急異常値・早期警告のような臨床の警報は記録の不備ではないので入れない。
import { localDay, today as todayString, diffDays } from "../lib/dates";
import { ANTIMICROBIAL_NOTIFICATION_TASK_CODE } from "./antimicrobialNotificationHelpers";
import { CONSULT_NOTE_TYPE, PROGRESS_NOTE_TYPE } from "./clinicalNoteHelpers";
import { NOTE_COUNTERSIGN_TASK_CODE, NOTE_RETURNED_TASK_CODE } from "./countersignHelpers";
import { DOCUMENT_DUE_TASK_CODE, documentDueTemplateCodes } from "./documentDueHelpers";
import { documentDraftOfResponse } from "./documentFormQuestionnaire";
import {
  DOCUMENT_RETURNED_TASK_CODE,
  DOCUMENT_REVIEW_TASK_CODE,
  documentReviewOf,
  reviewedResponseIdOf,
} from "./documentReviewHelpers";
import { DPC_RECODING_DUE_TASK_CODE } from "./dpcRecodingDueHelpers";
import { FOLLOW_UP_TASK_CODE } from "./followUpHelpers";
import { notificationCodeOf, taskInputOf } from "./notificationHelpers";
import { NURSING_SUMMARY_RETURNED_TASK_CODE } from "./nursingSummaryTaskHelpers";
import { ORDER_APPROVAL_TASK_CODE } from "./orderApprovalTaskHelpers";
import { RADIOTHERAPY_REVIEW_DUE_TASK_CODE } from "./radiotherapyReviewHelpers";
import { RESULT_EXPLANATION_TASK_CODE } from "./resultExplanationHelpers";
import { RESULT_REVIEW_TASK_CODE } from "./resultReviewHelpers";
import { RX_INQUIRY_TASK_CODE } from "./rxInquiryHelpers";
import { referenceId } from "./shared";
import { TASK_CODE_SYSTEM } from "./taskHelpers";

export type RecordDeficiencyGroup = "記録" | "結果" | "照会・届出";

/** 数える元。task は Task.code の種別、draft-note は下書きの診療記録、draft-response は下書きのテンプレートの回答。 */
export type RecordDeficiencySource = "task" | "draft-note" | "draft-response";

export interface RecordDeficiencyKind {
  /** 種別のキー。task は Task.code のコード(system は TASK_CODE_SYSTEM)。 */
  code: string;
  source: RecordDeficiencySource;
  /** 列見出し。 */
  label: string;
  group: RecordDeficiencyGroup;
  /** 対応する一覧の画面。無いものはモーダルの行からカルテへ移るだけ。 */
  link: string | null;
  /**
   * 期限を過ぎたものだけを数える(期限が先の Task は不備ではない)。期限は restriction.period.end。
   * フォロー推奨は数か月先の期限で作るので、期限前は数えない。
   */
  overdueOnly?: boolean;
}

/** 下書きの診療記録の種別キー(Task.code とは重ならない)。 */
export const DRAFT_NOTE_KIND_CODE = "draft-note";
/** 下書きのテンプレートの回答(様式文書の下書きを含む)の種別キー。 */
export const DRAFT_RESPONSE_KIND_CODE = "draft-response";

export const RECORD_DEFICIENCY_KINDS: RecordDeficiencyKind[] = [
  { code: DRAFT_NOTE_KIND_CODE, source: "draft-note", label: "記録の下書き", group: "記録", link: null },
  {
    code: DRAFT_RESPONSE_KIND_CODE,
    source: "draft-response",
    label: "テンプレートの下書き",
    group: "記録",
    link: null,
  },
  { code: NOTE_COUNTERSIGN_TASK_CODE.code, source: "task", label: "カルテ承認", group: "記録", link: "/countersigns" },
  { code: ORDER_APPROVAL_TASK_CODE.code, source: "task", label: "オーダー承認", group: "記録", link: "/countersigns" },
  { code: NOTE_RETURNED_TASK_CODE.code, source: "task", label: "カルテ差戻し", group: "記録", link: "/notifications" },
  {
    code: NURSING_SUMMARY_RETURNED_TASK_CODE.code,
    source: "task",
    label: "看護サマリー差戻し",
    group: "記録",
    link: "/notifications",
  },
  { code: DOCUMENT_DUE_TASK_CODE.code, source: "task", label: "文書作成", group: "記録", link: "/admission-documents" },
  { code: DOCUMENT_REVIEW_TASK_CODE.code, source: "task", label: "文書確認", group: "記録", link: "/notifications" },
  { code: DOCUMENT_RETURNED_TASK_CODE.code, source: "task", label: "文書差戻し", group: "記録", link: "/notifications" },
  { code: DPC_RECODING_DUE_TASK_CODE.code, source: "task", label: "DPC再判定", group: "記録", link: "/notifications" },
  {
    code: RADIOTHERAPY_REVIEW_DUE_TASK_CODE.code,
    source: "task",
    label: "放射線治療レビュー",
    group: "記録",
    link: "/notifications",
  },
  { code: RESULT_REVIEW_TASK_CODE.code, source: "task", label: "検査結果確認", group: "結果", link: "/notifications" },
  {
    code: FOLLOW_UP_TASK_CODE.code,
    source: "task",
    label: "フォロー推奨(期限超過)",
    group: "結果",
    link: "/result-followup",
    overdueOnly: true,
  },
  { code: RESULT_EXPLANATION_TASK_CODE.code, source: "task", label: "患者説明", group: "結果", link: "/result-followup" },
  { code: RX_INQUIRY_TASK_CODE.code, source: "task", label: "疑義照会", group: "照会・届出", link: "/notifications" },
  {
    code: ANTIMICROBIAL_NOTIFICATION_TASK_CODE.code,
    source: "task",
    label: "特定抗菌薬の届出",
    group: "照会・届出",
    link: "/ast-worklist?tab=notify",
  },
];

const taskCodeSearch = (kinds: readonly RecordDeficiencyKind[]) =>
  kinds.map((kind) => `${TASK_CODE_SYSTEM}|${kind.code}`).join(",");
const TASK_KINDS = RECORD_DEFICIENCY_KINDS.filter((kind) => kind.source === "task");

/** Task の検索の `code`。Task の種別を全部並べて 1 回で引く(カンマ区切りは OR)。期限超過の件数に使う。 */
export const RECORD_DEFICIENCY_CODES = taskCodeSearch(TASK_KINDS);
/** 期限に関わらず数える種別だけの `code`(期限を過ぎたものだけを数える種別は期限超過の件数で数える)。 */
export const RECORD_DEFICIENCY_OPEN_CODES = taskCodeSearch(TASK_KINDS.filter((kind) => !kind.overdueOnly));

/**
 * 下書きを数えから外す Task(カルテ差戻し・文書差戻しと文書作成の督促)。件数は上流が数えるが、どの記録・様式文書を
 * 指すかは本文に要るので、この 3 種別だけ要る要素で読む(_elements は JSON キー完全一致)。
 */
export const COVERING_TASK_CODES = taskCodeSearch(
  TASK_KINDS.filter((kind) =>
    [NOTE_RETURNED_TASK_CODE.code, DOCUMENT_RETURNED_TASK_CODE.code, DOCUMENT_DUE_TASK_CODE.code].includes(kind.code),
  ),
);
export const COVERING_TASK_ELEMENTS = "code,owner,for,input,focus";

/**
 * 下書きを数える診療記録の種別(経過記録と他科依頼の回答。看護記録・チーム回診記録も経過記録の type)。
 * 退院時サマリーの下書きは「文書作成」の Task で数えるので入れない。
 */
const codingOf = (concept: fhir4.CodeableConcept) => concept.coding![0];
export const DRAFT_NOTE_TYPE_SEARCH = [PROGRESS_NOTE_TYPE, CONSULT_NOTE_TYPE]
  .map((type) => `${codingOf(type).system}|${codingOf(type).code}`)
  .join(",");
export const DRAFT_NOTE_ELEMENTS = "author,date";
/** 下書きの回答の集計に要る要素。様式文書の下書きは questionnaire と拡張で見分ける。 */
export const DRAFT_RESPONSE_ELEMENTS = "source,authored,subject,questionnaire,extension";

export function recordDeficiencyKindOf(code: string): RecordDeficiencyKind | undefined {
  return RECORD_DEFICIENCY_KINDS.find((kind) => kind.code === code);
}

/** 期限。文書作成は input「期限」、ほかは restriction.period.end。無ければ空。 */
export function taskDueDateOf(task: fhir4.Task): string {
  return (taskInputOf(task, "期限")?.valueDate ?? task.restriction?.period?.end ?? "").slice(0, 10);
}

/** 宛先の決まっていない Task(記載者の無い記録)の担当者キー。 */
export const NO_OWNER = "";

/** 数える下書き 1 件(診療記録・テンプレートの回答)。 */
export interface DeficiencyItem {
  kindCode: string;
  ownerId: string;
  /** 発生日(YYYY-MM-DD)。診療記録は記録日、回答は最後に保存した日。 */
  since: string;
  /** 下書きが表す記録のキー。Task が数えている記録(DeficiencyCounts.covered)と同じなら数えない。 */
  recordKey: string;
}

/** 担当者 × 種別の Task の件数(上流の $count-by で数えたもの)。 */
export interface DeficiencyTally {
  kindCode: string;
  ownerId: string;
  count: number;
  /** 期限を過ぎた件数。 */
  overdue: number;
  /** 最も古いものの発生日(YYYY-MM-DD)。分からなければ空。 */
  since: string;
}

/** 未完了記録一覧の集計のもと。下書きは 1 件ずつ、Task は上流が数えた件数。 */
export interface DeficiencyCounts {
  drafts: DeficiencyItem[];
  tallies: DeficiencyTally[];
  /**
   * Task が数えている記録のキー。同じキーの下書きは数えない(同じ記録を 2 度数えない)。
   * カルテ差戻し・文書差戻しは差し戻した記録、文書作成の督促は待っている様式文書。
   */
  covered: string[];
}

/** $count-by の 1 群(api/queries/core の CountByGroup)。切り口は owner と code。 */
interface TaskCountGroup {
  values: Record<string, string>;
  count: number;
  min?: string;
}

/**
 * 担当者 × 種別の Task の件数を組み立てる。open は期限に関わらず数える種別の未対応、overdue は全種別の
 * 期限を過ぎた未対応(どちらも by=owner,code、min=authored-on)。期限を過ぎたものだけを数える種別は
 * overdue の件数がそのまま件数になる。
 */
export function taskDeficiencyTallies(
  open: readonly TaskCountGroup[],
  overdue: readonly TaskCountGroup[],
): DeficiencyTally[] {
  const tallies = new Map<string, DeficiencyTally>();
  const read = (group: TaskCountGroup) => {
    const [system, code] = (group.values.code ?? "").split("|");
    const kind = system === TASK_CODE_SYSTEM ? recordDeficiencyKindOf(code ?? "") : undefined;
    if (!kind || kind.source !== "task") return null;
    const ownerId = referenceId(group.values.owner) ?? NO_OWNER;
    return { kind, ownerId, key: `${ownerId}|${kind.code}`, since: group.min ? localDay(group.min) : "" };
  };
  for (const group of open) {
    const cell = read(group);
    if (!cell || cell.kind.overdueOnly) continue;
    tallies.set(cell.key, {
      kindCode: cell.kind.code,
      ownerId: cell.ownerId,
      count: group.count,
      overdue: 0,
      since: cell.since,
    });
  }
  for (const group of overdue) {
    const cell = read(group);
    if (!cell) continue;
    const current = tallies.get(cell.key);
    if (current && !cell.kind.overdueOnly) current.overdue = group.count;
    else {
      tallies.set(cell.key, {
        kindCode: cell.kind.code,
        ownerId: cell.ownerId,
        count: group.count,
        overdue: group.count,
        since: cell.since,
      });
    }
  }
  return [...tallies.values()];
}

/**
 * 記録のキー。診療記録はその id。様式文書は担当者・患者・様式で決める(督促の Task は文書の id を持たないので、
 * 同じ人が同じ患者のその様式の督促と下書きを持っていれば同じ文書とみなす)。
 */
const noteKey = (compositionId: string) => `Composition/${compositionId}`;
const responseKey = (responseId: string) => `QuestionnaireResponse/${responseId}`;
const documentKey = (ownerId: string, patientId: string, templateCode: string) =>
  `document:${ownerId}|${patientId}|${templateCode}`;

/** 未対応の Task が数えている記録のキー(下書きを数えから外すのに使う)。 */
export function taskCoveredKeys(tasks: readonly fhir4.Task[]): string[] {
  return tasks.flatMap((task) => taskCovers(task, notificationCodeOf(task) ?? ""));
}

function taskCovers(task: fhir4.Task, kindCode: string): string[] {
  if (kindCode === NOTE_RETURNED_TASK_CODE.code) {
    const noteId = returnedNoteIdOf(task);
    return noteId ? [noteKey(noteId)] : [];
  }
  if (kindCode === DOCUMENT_RETURNED_TASK_CODE.code) {
    const responseId = reviewedResponseIdOf(task);
    return responseId ? [responseKey(responseId)] : [];
  }
  if (kindCode === DOCUMENT_DUE_TASK_CODE.code) {
    const ownerId = referenceId(task.owner?.reference);
    const patientId = referenceId(task.for?.reference);
    if (!ownerId || !patientId) return [];
    return documentDueTemplateCodes(task).map((code) => documentKey(ownerId, patientId, code));
  }
  return [];
}

/** カルテ差戻しの Task が指す診療記録の id。 */
export function returnedNoteIdOf(task: fhir4.Task): string {
  return task.focus?.reference?.match(/^Composition\/(.+)$/)?.[1] ?? "";
}

/** 下書きの診療記録の記載者(最初の Practitioner)。 */
export function draftNoteOwnerId(composition: fhir4.Composition): string {
  const author = composition.author?.find((a) => a.reference?.startsWith("Practitioner/"));
  return referenceId(author?.reference) ?? NO_OWNER;
}

/** 下書きの診療記録を数える形にする。 */
export function draftNoteDeficiencyItem(composition: fhir4.Composition): DeficiencyItem {
  return {
    kindCode: DRAFT_NOTE_KIND_CODE,
    ownerId: draftNoteOwnerId(composition),
    since: composition.date ? localDay(composition.date) : "",
    recordKey: noteKey(composition.id ?? ""),
  };
}

/** 下書きの回答を保存した医療従事者(source が Practitioner のときだけ。ほかは数えない)。 */
export function draftResponseOwnerId(response: fhir4.QuestionnaireResponse): string | null {
  const reference = response.source?.reference;
  return reference?.startsWith("Practitioner/") ? (referenceId(reference) ?? null) : null;
}

/** 下書きの回答が様式文書の下書きなら、文書作成の督促と突き合わせるキー。差戻しとほかは回答自身。 */
export function draftResponseKey(response: fhir4.QuestionnaireResponse, ownerId: string): string {
  const returned = documentReviewOf(response)?.state === "returned";
  const templateCode = returned ? undefined : documentDraftOfResponse(response)?.templateCode;
  const patientId = referenceId(response.subject?.reference);
  return templateCode && patientId
    ? documentKey(ownerId, patientId, templateCode)
    : responseKey(response.id ?? "");
}

/** 指示医師の確認待ちの様式文書か。指示医師あての「文書確認」で数えるので、下書きでは数えない。 */
export function isAwaitingDocumentReview(response: fhir4.QuestionnaireResponse): boolean {
  return documentReviewOf(response)?.state === "requested";
}

/** 下書きの回答を数える形にする。保存した医療従事者が分からないものと、確認待ちのものは null。 */
export function draftResponseDeficiencyItem(response: fhir4.QuestionnaireResponse): DeficiencyItem | null {
  const ownerId = draftResponseOwnerId(response);
  if (!ownerId || isAwaitingDocumentReview(response)) return null;
  return {
    kindCode: DRAFT_RESPONSE_KIND_CODE,
    ownerId,
    since: response.authored ? localDay(response.authored) : "",
    recordKey: draftResponseKey(response, ownerId),
  };
}

/** 督促・差戻しで数えている様式文書のキー。下書きの一覧からそれらを除くのに使う。 */
export function documentDueCovers(tasks: readonly fhir4.Task[]): Set<string> {
  return new Set(taskCoveredKeys(tasks));
}

export interface DeficiencyCell {
  count: number;
  /** 期限を過ぎた件数。 */
  overdue: number;
  /** 最も古いものの発生からの日数。 */
  oldestDays: number;
}

export interface DeficiencyOwnerRow {
  /** Practitioner.id。宛先なしは NO_OWNER。 */
  ownerId: string;
  /** 種別コード → 件数。 */
  cells: Map<string, DeficiencyCell>;
  total: number;
  overdue: number;
  oldestDays: number;
}

/**
 * 担当者ごとに数える。期限を過ぎたものだけを数える種別は、Task の件数を作る時点で期限前と期限なしを
 * 落としてある(taskDeficiencyTallies)。並びは合計の多い順(同数なら滞留の長い順)。
 */
export function aggregateRecordDeficiencies(
  counts: DeficiencyCounts | undefined,
  today: string = todayString(),
): DeficiencyOwnerRow[] {
  const rows = new Map<string, DeficiencyOwnerRow>();
  const add = (tally: DeficiencyTally) => {
    if (tally.count <= 0 || !recordDeficiencyKindOf(tally.kindCode)) return;
    const days = tally.since ? Math.max(0, diffDays(tally.since, today)) : 0;
    const row = rows.get(tally.ownerId) ?? {
      ownerId: tally.ownerId,
      cells: new Map<string, DeficiencyCell>(),
      total: 0,
      overdue: 0,
      oldestDays: 0,
    };
    const cell = row.cells.get(tally.kindCode);
    row.cells.set(tally.kindCode, {
      count: (cell?.count ?? 0) + tally.count,
      overdue: (cell?.overdue ?? 0) + tally.overdue,
      oldestDays: Math.max(cell?.oldestDays ?? 0, days),
    });
    row.total += tally.count;
    row.overdue += tally.overdue;
    row.oldestDays = Math.max(row.oldestDays, days);
    rows.set(tally.ownerId, row);
  };
  // 差し戻された記録は下書きに戻っているが「カルテ差戻し」で、督促の出ている様式文書の下書きは「文書作成」で数えるので、
  // 下書きでは数えない(同じ記録を 2 度数えない)。
  const covered = new Set(counts?.covered ?? []);
  for (const draft of counts?.drafts ?? []) {
    if (draft.recordKey && covered.has(draft.recordKey)) continue;
    add({ kindCode: draft.kindCode, ownerId: draft.ownerId, count: 1, overdue: 0, since: draft.since });
  }
  for (const tally of counts?.tallies ?? []) add(tally);
  return [...rows.values()].sort((a, b) => b.total - a.total || b.oldestDays - a.oldestDays);
}

/** 担当者の行をまとめた合計の行(表の先頭に出す)。 */
export function sumDeficiencyRows(rows: readonly DeficiencyOwnerRow[]): DeficiencyOwnerRow {
  const cells = new Map<string, DeficiencyCell>();
  for (const row of rows) {
    for (const [code, cell] of row.cells) {
      const current = cells.get(code);
      cells.set(code, {
        count: (current?.count ?? 0) + cell.count,
        overdue: (current?.overdue ?? 0) + cell.overdue,
        oldestDays: Math.max(current?.oldestDays ?? 0, cell.oldestDays),
      });
    }
  }
  return {
    ownerId: NO_OWNER,
    cells,
    total: rows.reduce((sum, row) => sum + row.total, 0),
    overdue: rows.reduce((sum, row) => sum + row.overdue, 0),
    oldestDays: rows.reduce((max, row) => Math.max(max, row.oldestDays), 0),
  };
}

/** 一覧のモーダルで、期限を過ぎたものだけを数える種別の行を落とす(集計と揃える)。 */
export function deficiencyTasksOfKind(
  tasks: readonly fhir4.Task[],
  kind: RecordDeficiencyKind,
  today: string = todayString(),
): fhir4.Task[] {
  if (!kind.overdueOnly) return [...tasks];
  return tasks.filter((task) => {
    const due = taskDueDateOf(task);
    return Boolean(due) && due < today;
  });
}
