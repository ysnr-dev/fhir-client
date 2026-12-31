import type { ComponentType } from "react";
import { EWS_ALERT_NOTE, EWS_ALERT_TASK_CODE, ewsAlertRowOf, type EwsAlertRow } from "../../fhir/earlyWarningTaskHelpers";
import {
  INJECTION_CHANGE_NOTICE_NOTE,
  INJECTION_CHANGE_NOTICE_TASK_CODE,
  injectionChangeNoticeRowOf,
  type InjectionChangeNoticeRow,
} from "../../fhir/injectionChangeNoticeHelpers";
import { InjectionChangeNoticeNotificationCells } from "./InjectionChangeNoticeNotificationCells";
import { EarlyWarningNotificationCells } from "./EarlyWarningNotificationCells";
import {
  ANTIMICROBIAL_NOTIFICATION_TASK_CODE,
  antimicrobialNotificationRowOf,
  type AntimicrobialNotificationRow,
} from "../../fhir/antimicrobialNotificationHelpers";
import { AntimicrobialNotificationCells } from "./AntimicrobialNotificationCells";
import {
  approvalTransactionEntries,
  urgentConfirmationEntries,
} from "../../api/notificationActions";
import {
  LAB_PANIC_NOTE,
  LAB_PANIC_TASK_CODE,
  panicRowOf,
  type PanicTaskRow,
} from "../../fhir/labPanicHelpers";
import {
  buildCompletedNotificationTask,
  completeNotificationEntry,
  isTeamOwnedNotification,
  notificationCodeOf,
  type NotificationRowBase,
} from "../../fhir/notificationHelpers";
import {
  ORDER_APPROVAL_TASK_CODE,
  orderApprovalRowOf,
  type OrderApprovalRow,
} from "../../fhir/orderApprovalTaskHelpers";
import {
  buildReviewProvenance,
  reviewProvenanceEntry,
  type OrderEnterer,
} from "../../fhir/provenanceHelpers";
import {
  PATHWAY_VARIANCE_NOTE,
  PATHWAY_VARIANCE_TASK_CODE,
  pathwayVarianceRowOf,
  type PathwayVarianceRow,
} from "../../fhir/pathwayVarianceHelpers";
import {
  EXAM_CRITICAL_FINDING_NOTE,
  examCriticalFindingRowOf,
  type ExamCriticalFindingRow,
} from "../../fhir/examCriticalFindingHelpers";
import {
  EXAM_REPORT_KINDS,
  examReportConfigByKind,
  type ExamReportConfig,
} from "../../fhir/examReportHelpers";
import {
  RESULT_REVIEW_NOTE,
  RESULT_REVIEW_TASK_CODE,
  resultReviewRowOf,
  type ResultReviewRow,
} from "../../fhir/resultReviewHelpers";
import {
  DISCHARGE_SUMMARY_DOCUMENT,
  DOCUMENT_DUE_NOTE,
  DOCUMENT_DUE_TASK_CODE,
  documentDueRowOf,
  type DocumentDueRow,
} from "../../fhir/documentDueHelpers";
import {
  DPC_RECODING_DUE_NOTE,
  DPC_RECODING_DUE_TASK_CODE,
  dpcRecodingDueRowOf,
  type DpcRecodingDueRow,
} from "../../fhir/dpcRecodingDueHelpers";
import { TASK_CODE_SYSTEM } from "../../fhir/taskHelpers";
import {
  BROUGHT_MED_IDENTIFIED_NOTE,
  BROUGHT_MED_IDENTIFIED_TASK_CODE,
  broughtMedIdentifiedRowOf,
  type BroughtMedIdentifiedRow,
} from "../../fhir/broughtMedTaskHelpers";
import {
  KARTE_DETAIL_PARAM,
  KARTE_OPEN_PARAM,
  KARTE_TAB_PARAM,
  formatKarteDetail,
  formatKarteOpen,
} from "../../karteUrl";
import {
  RADIOTHERAPY_REVIEW_DUE_NOTE,
  RADIOTHERAPY_REVIEW_DUE_TASK_CODE,
  radiotherapyReviewDueRowOf,
  type RadiotherapyReviewDueRow,
} from "../../fhir/radiotherapyReviewHelpers";
import { BroughtMedIdentifiedNotificationCells } from "./BroughtMedIdentifiedNotificationCells";
import {
  ReceiptPatientDeletedNotificationCells,
  ReceiptPatientMismatchNotificationCells,
} from "./ReceiptPatientNoticeNotificationCells";
import { DocumentDueNotificationCells } from "./DocumentDueNotificationCells";
import { DpcRecodingDueNotificationCells } from "./DpcRecodingDueNotificationCells";
import { RadiotherapyReviewDueNotificationCells } from "./RadiotherapyReviewDueNotificationCells";
import { LabPanicNotificationCells } from "./LabPanicNotificationCells";
import { OrderApprovalNotificationCells } from "./OrderApprovalNotificationCells";
import { PathwayVarianceNotificationCells } from "./PathwayVarianceNotificationCells";
import { ExamCriticalFindingNotificationCells } from "./ExamCriticalFindingNotificationCells";
import { ResultReviewNotificationCells } from "./ResultReviewNotificationCells";
import { NursingSummaryReturnedNotificationCells } from "./NursingSummaryReturnedNotificationCells";
import {
  NURSING_SUMMARY_RETURNED_NOTE,
  NURSING_SUMMARY_RETURNED_TASK_CODE,
  nursingSummaryReturnedRowOf,
  type NursingSummaryReturnedRow,
} from "../../fhir/nursingSummaryTaskHelpers";
import {
  NOTE_COUNTERSIGN_NOTE,
  NOTE_COUNTERSIGN_TASK_CODE,
  NOTE_RETURNED_DONE_NOTE,
  NOTE_RETURNED_TASK_CODE,
  noteCountersignRowOf,
  noteReturnedRowOf,
  type NoteCountersignRow,
  type NoteReturnedRow,
} from "../../fhir/countersignHelpers";
import { noteCountersignEntries } from "../../api/notificationActions";
import { NoteCountersignNotificationCells } from "./NoteCountersignNotificationCells";
import { NoteReturnedNotificationCells } from "./NoteReturnedNotificationCells";
import {
  RX_INQUIRY_ANSWERED_NOTE,
  RX_INQUIRY_ANSWERED_TASK_CODE,
  RX_INQUIRY_TASK_CODE,
  rxInquiryAnsweredRowOf,
  rxInquiryRowOf,
  type RxInquiryAnsweredRow,
  type RxInquiryRow,
} from "../../fhir/rxInquiryHelpers";
import {
  RxInquiryAnsweredNotificationCells,
  RxInquiryNotificationCells,
} from "./RxInquiryNotificationCells";
import {
  MEAL_ALLERGY_CHECK_NOTE,
  MEAL_ALLERGY_CHECK_TASK_CODE,
  mealAllergyCheckRowOf,
  type MealAllergyCheckRow,
} from "../../fhir/mealAllergyTaskHelpers";
import {
  DOCUMENT_RETURNED_DONE_NOTE,
  DOCUMENT_RETURNED_TASK_CODE,
  DOCUMENT_REVIEW_DONE_NOTE,
  DOCUMENT_REVIEW_TASK_CODE,
  documentReviewRowOf,
  type DocumentReviewRow,
} from "../../fhir/documentReviewHelpers";
import {
  DocumentReturnedNotificationCells,
  DocumentReviewNotificationCells,
} from "./DocumentReviewNotificationCells";
import { MealAllergyCheckNotificationCells } from "./MealAllergyCheckNotificationCells";
import {
  TEAM_REQUEST_TASK_CODE,
  teamRequestNotificationRowOf,
  type TeamRequestNotificationRow,
} from "../../fhir/teamRequestTaskHelpers";
import { teamRequestAcceptEntries } from "../../api/notificationActions";
import { TeamRequestNotificationCells } from "./TeamRequestNotificationCells";
import { RadOrderNoticeNotificationCells } from "./RadOrderNoticeNotificationCells";
import {
  RAD_ORDER_NOTICE_NOTE,
  RAD_ORDER_NOTICE_TASK_CODE,
  radOrderNoticeRowOf,
  type RadOrderNoticeRow,
} from "../../fhir/radOrderNoticeHelpers";
import {
  RECEIPT_PATIENT_DELETED_NOTE,
  RECEIPT_PATIENT_DELETED_TASK_CODE,
  RECEIPT_PATIENT_MISMATCH_NOTE,
  RECEIPT_PATIENT_MISMATCH_TASK_CODE,
  receiptPatientNoticeRowOf,
  type ReceiptPatientNoticeRow,
} from "../../fhir/receiptPatientNoticeHelpers";

// 通知の種別ごとの振る舞いをまとめた対応表。通知そのものの形は notificationHelpers、
// ここは「一覧でどう見せて、どう対応済みにするか」だけを持つ。
//
// 新しい通知(読影の重要所見・退院時サマリーの督促など)を足すときは、Task を作る側の
// ヘルパー(fhir/*TaskHelpers.ts)と内容セルを書いて、NOTIFICATION_KINDS に 1 要素足す。
// 一覧・件数・種別フィルタ・一括対応はそれだけで動く。

export interface NotificationKindDef<Row extends NotificationRowBase = NotificationRowBase> {
  /** Task.code のコード(system は TASK_CODE_SYSTEM 固定)。 */
  code: string;
  /** 種別列とフィルタの表示。 */
  label: string;
  toRow(task: fhir4.Task, patient: fhir4.Patient | undefined): Row;
  /** 内容セル。対象日と内容の 2 列を返す(列数は種別をまたいで揃える)。 */
  Cells: ComponentType<{ row: Row }>;
  /** 「カルテ」の遷移先。開けないものは null。 */
  karteLink(row: Row): string | null;
  /** 操作ボタンの文言と、対応済みにしたとき note に残す文。 */
  action: { label: string; noteText: string };
  /**
   * 対応できる人。省略すると誰でも(緊急異常値は見た人が確認する)。宛先がチームのままの
   * 通知は、これに加えてそのチームのメンバーであることを一覧が確かめる。
   */
  canAct?(row: Row, practitionerId: string | null): boolean;
  /**
   * 対応済みにする transaction entry。省略すると Task を completed にする PUT だけ。
   * オーダー承認は来歴への署名も同じ transaction で送る。
   */
  actionEntries?(rows: Row[], actor: OrderEnterer): Promise<fhir4.BundleEntry[]>;
}

function defineNotificationKind<Row extends NotificationRowBase>(
  def: NotificationKindDef<Row>,
): NotificationKindDef<Row> {
  return def;
}

const labPanicKind = defineNotificationKind<PanicTaskRow>({
  code: LAB_PANIC_TASK_CODE.code,
  label: LAB_PANIC_TASK_CODE.display,
  toRow: panicRowOf,
  Cells: LabPanicNotificationCells,
  karteLink: (row) => {
    const params = new URLSearchParams();
    params.set(KARTE_TAB_PARAM, "lab");
    if (row.reportId) params.set("view", row.reportId);
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  action: { label: "確認", noteText: LAB_PANIC_NOTE },
  // 緊急異常値が出ている間は検査結果確認を出さないので、最終報告なら既読もここで残す。
  actionEntries: (rows, actor) => urgentConfirmationEntries(rows, actor, LAB_PANIC_NOTE),
});

const orderApprovalKind = defineNotificationKind<OrderApprovalRow>({
  code: ORDER_APPROVAL_TASK_CODE.code,
  label: ORDER_APPROVAL_TASK_CODE.display,
  toRow: orderApprovalRowOf,
  Cells: OrderApprovalNotificationCells,
  // 種別の詳細モーダルを開いた状態で開く(承認ボタンはそこにもある)。
  // 看護指示と化学療法はカルテのカードにならないのでタブへ。
  karteLink: (row) => {
    if (!row.patientId) return null;
    const kind = row.kinds[0];
    const params = new URLSearchParams();
    if (kind === "nursing-order") params.set(KARTE_TAB_PARAM, "nursing");
    else if (kind === "chemo-regimen") params.set(KARTE_TAB_PARAM, "chemo");
    else if (kind && row.orderId) {
      params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind, id: row.orderId }));
    }
    const query = params.toString();
    return `/patients/${row.patientId}/karte${query ? `?${query}` : ""}`;
  },
  action: { label: "承認", noteText: "代行入力を承認しました。" },
  // 承認できるのは指示医師(通知の宛先)本人だけ。
  canAct: (row, practitionerId) =>
    Boolean(practitionerId && row.task.owner?.reference === `Practitioner/${practitionerId}`),
  actionEntries: (rows, actor) =>
    approvalTransactionEntries(
      rows.map((row) => row.provenanceId),
      actor,
    ),
});

const resultReviewKind = defineNotificationKind<ResultReviewRow>({
  code: RESULT_REVIEW_TASK_CODE.code,
  label: RESULT_REVIEW_TASK_CODE.display,
  toRow: resultReviewRowOf,
  Cells: ResultReviewNotificationCells,
  // 検体検査・細菌・病理は種別の名前がカルテのタブのキーでもある。検査レポート
  // (放射線・生理検査・内視鏡)はタブのキーが別名なので設定から引く。
  karteLink: (row) => {
    const params = new URLSearchParams();
    params.set(KARTE_TAB_PARAM, examReportConfigByKind(row.kind)?.tabKey ?? row.kind);
    if (row.reportId) params.set("view", row.reportId);
    const query = params.toString();
    return `/patients/${row.patientId}/karte${query ? `?${query}` : ""}`;
  },
  action: { label: "確認", noteText: RESULT_REVIEW_NOTE },
  // 確認の正本は来歴なので、通知を対応済みにするのと同じ transaction で書く。
  actionEntries: async (rows, actor) =>
    rows.flatMap((row) => [
      reviewProvenanceEntry(buildReviewProvenance(`DiagnosticReport/${row.reportId}`, actor)),
      completeNotificationEntry(
        buildCompletedNotificationTask(row.task, actor, RESULT_REVIEW_NOTE),
      ),
    ]),
});

/** 検査レポートの重要所見。種別(放射線・生理検査・内視鏡)ごとに Task.code が分かれる。 */
function examCriticalFindingKind(config: ExamReportConfig) {
  return defineNotificationKind<ExamCriticalFindingRow>({
    code: config.critical.taskCode.code,
    label: config.critical.label,
    toRow: (task, patient) => examCriticalFindingRowOf(config, task, patient),
    Cells: ExamCriticalFindingNotificationCells,
    // カルテの検査結果配下のタブを、そのレポートを選んだ状態で開く。
    karteLink: (row) => {
      const params = new URLSearchParams();
      params.set(KARTE_TAB_PARAM, config.tabKey);
      if (row.reportId) params.set("view", row.reportId);
      return `/patients/${row.patientId}/karte?${params.toString()}`;
    },
    action: { label: "確認", noteText: EXAM_CRITICAL_FINDING_NOTE },
    // 重要所見が出ている間は検査結果確認を出さないので、最終報告なら既読もここで残す。
    actionEntries: (rows, actor) => urgentConfirmationEntries(rows, actor, EXAM_CRITICAL_FINDING_NOTE),
  });
}

const pathwayVarianceKind = defineNotificationKind<PathwayVarianceRow>({
  code: PATHWAY_VARIANCE_TASK_CODE.code,
  label: PATHWAY_VARIANCE_TASK_CODE.display,
  toRow: pathwayVarianceRowOf,
  Cells: PathwayVarianceNotificationCells,
  // カルテのパスタブを、未達成を記録した病日の日めくりで開く。
  karteLink: (row) => {
    const params = new URLSearchParams();
    params.set(KARTE_TAB_PARAM, "pathway");
    if (row.applyId) params.set("view", `${row.applyId}~day${row.eventId ? `@${row.eventId}` : ""}`);
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  action: { label: "確認", noteText: PATHWAY_VARIANCE_NOTE },
});

const documentDueKind = defineNotificationKind<DocumentDueRow>({
  code: DOCUMENT_DUE_TASK_CODE.code,
  label: DOCUMENT_DUE_TASK_CODE.display,
  toRow: documentDueRowOf,
  Cells: DocumentDueNotificationCells,
  // カルテの右ペインをその入院の退院時サマリー、または待っている文書テンプレートの文書作成で開く
  // (一回限りの open パラメータ)。
  karteLink: (row) => {
    if (!row.patientId) return null;
    const params = new URLSearchParams();
    if (row.documentCode === DISCHARGE_SUMMARY_DOCUMENT && row.encounterId) {
      params.set(KARTE_OPEN_PARAM, formatKarteOpen({ kind: "discharge-summary", encounterId: row.encounterId }));
    } else if (row.templateCodes[0]) {
      params.set(KARTE_OPEN_PARAM, formatKarteOpen({ kind: "document-template", templateCode: row.templateCodes[0] }));
    }
    const query = params.toString();
    return `/patients/${row.patientId}/karte${query ? `?${query}` : ""}`;
  },
  // 文書を確定すれば自動で閉じる。ここからは「不要」として手で閉じる。
  action: { label: "対応済", noteText: DOCUMENT_DUE_NOTE },
});

const dpcRecodingDueKind = defineNotificationKind<DpcRecodingDueRow>({
  code: DPC_RECODING_DUE_TASK_CODE.code,
  label: DPC_RECODING_DUE_TASK_CODE.display,
  toRow: dpcRecodingDueRowOf,
  Cells: DpcRecodingDueNotificationCells,
  // カルテの右ペインをその入院の診断群分類で開く(一回限りの open パラメータ)。
  karteLink: (row) => {
    if (!row.patientId) return null;
    if (!row.encounterId) return `/patients/${row.patientId}/karte`;
    const params = new URLSearchParams();
    params.set(KARTE_OPEN_PARAM, formatKarteOpen({ kind: "dpc-coding", encounterId: row.encounterId }));
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  // 転棟時・退院時の決定を保存すれば自動で閉じる。ここからは手で閉じる。
  action: { label: "対応済", noteText: DPC_RECODING_DUE_NOTE },
});

const radiotherapyReviewDueKind = defineNotificationKind<RadiotherapyReviewDueRow>({
  code: RADIOTHERAPY_REVIEW_DUE_TASK_CODE.code,
  label: RADIOTHERAPY_REVIEW_DUE_TASK_CODE.display,
  toRow: radiotherapyReviewDueRowOf,
  Cells: RadiotherapyReviewDueNotificationCells,
  // カルテの右ペインをそのコースの週次レビューで開く(一回限りの open パラメータ)。
  karteLink: (row) => {
    if (!row.patientId || !row.orderSrId) return null;
    const params = new URLSearchParams();
    params.set(
      KARTE_OPEN_PARAM,
      formatKarteOpen({ kind: "radiotherapy-review", srId: row.orderSrId }),
    );
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  // 診察を書けば自動で閉じる。ここからは「不要」として手で閉じる。
  action: { label: "対応済", noteText: RADIOTHERAPY_REVIEW_DUE_NOTE },
});

const broughtMedIdentifiedKind = defineNotificationKind<BroughtMedIdentifiedRow>({
  code: BROUGHT_MED_IDENTIFIED_TASK_CODE.code,
  label: BROUGHT_MED_IDENTIFIED_TASK_CODE.display,
  toRow: broughtMedIdentifiedRowOf,
  Cells: BroughtMedIdentifiedNotificationCells,
  // カルテの持参薬タブで継続・休止・中止を判断する。
  karteLink: (row) => {
    if (!row.patientId) return null;
    const params = new URLSearchParams();
    params.set(KARTE_TAB_PARAM, "brought-medication");
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  // 全部の持参薬を判断すれば自動で閉じる。ここからは手で閉じる。
  action: { label: "対応済", noteText: BROUGHT_MED_IDENTIFIED_NOTE },
});

const nursingSummaryReturnedKind = defineNotificationKind<NursingSummaryReturnedRow>({
  code: NURSING_SUMMARY_RETURNED_TASK_CODE.code,
  label: NURSING_SUMMARY_RETURNED_TASK_CODE.display,
  toRow: nursingSummaryReturnedRowOf,
  Cells: NursingSummaryReturnedNotificationCells,
  // カルテの右ペインをその看護サマリーで開く(一回限りの open パラメータ)。
  karteLink: (row) => {
    if (!row.patientId || !row.compositionId) return null;
    const params = new URLSearchParams();
    params.set(KARTE_OPEN_PARAM, formatKarteOpen({ kind: "nursing-summary", compositionId: row.compositionId }));
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  // 確定し直せば自動で閉じる。ここからは手で閉じる。
  action: { label: "対応済", noteText: NURSING_SUMMARY_RETURNED_NOTE },
  canAct: (row, practitionerId) =>
    Boolean(practitionerId && row.task.owner?.reference === `Practitioner/${practitionerId}`),
});

/** 承認する記録を開いた状態のカルテ(詳細モーダル)。 */
function noteKarteLink(row: { patientId: string; compositionId: string }): string | null {
  if (!row.patientId || !row.compositionId) return null;
  const params = new URLSearchParams();
  params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind: "note", id: row.compositionId }));
  return `/patients/${row.patientId}/karte?${params.toString()}`;
}

const noteCountersignKind = defineNotificationKind<NoteCountersignRow>({
  code: NOTE_COUNTERSIGN_TASK_CODE.code,
  label: NOTE_COUNTERSIGN_TASK_CODE.display,
  toRow: noteCountersignRowOf,
  Cells: NoteCountersignNotificationCells,
  karteLink: noteKarteLink,
  action: { label: "承認", noteText: NOTE_COUNTERSIGN_NOTE },
  // 承認できるのは宛先本人(研修医の記録は指導医、代行入力の記録は指示医師。差戻し・コメントはカルテの詳細から)。
  canAct: (row, practitionerId) =>
    Boolean(practitionerId && row.task.owner?.reference === `Practitioner/${practitionerId}`),
  actionEntries: (rows, actor) => noteCountersignEntries(rows, actor),
});

const noteReturnedKind = defineNotificationKind<NoteReturnedRow>({
  code: NOTE_RETURNED_TASK_CODE.code,
  label: NOTE_RETURNED_TASK_CODE.display,
  toRow: noteReturnedRowOf,
  Cells: NoteReturnedNotificationCells,
  karteLink: noteKarteLink,
  // 確定し直せば自動で閉じる。ここからは手で閉じる。
  action: { label: "対応済", noteText: NOTE_RETURNED_DONE_NOTE },
  canAct: (row, practitionerId) =>
    Boolean(practitionerId && row.task.owner?.reference === `Practitioner/${practitionerId}`),
});

/** 確認・差戻しの文書を、カルテの右ペインで開き直した状態のカルテ。 */
function documentReviewKarteLink(row: DocumentReviewRow): string | null {
  if (!row.patientId || !row.responseId) return null;
  const params = new URLSearchParams();
  params.set(KARTE_OPEN_PARAM, formatKarteOpen({ kind: "document-draft", responseId: row.responseId }));
  return `/patients/${row.patientId}/karte?${params.toString()}`;
}

const documentReviewKind = defineNotificationKind<DocumentReviewRow>({
  code: DOCUMENT_REVIEW_TASK_CODE.code,
  label: DOCUMENT_REVIEW_TASK_CODE.display,
  toRow: documentReviewRowOf,
  Cells: DocumentReviewNotificationCells,
  karteLink: documentReviewKarteLink,
  // 内容を見て「作成」すると文書ができるので、一覧の一括対応には乗せない(作成・差戻しで閉じる)。
  action: { label: "確認", noteText: DOCUMENT_REVIEW_DONE_NOTE },
  canAct: () => false,
});

const documentReturnedKind = defineNotificationKind<DocumentReviewRow>({
  code: DOCUMENT_RETURNED_TASK_CODE.code,
  label: DOCUMENT_RETURNED_TASK_CODE.display,
  toRow: documentReviewRowOf,
  Cells: DocumentReturnedNotificationCells,
  karteLink: documentReviewKarteLink,
  // 確認を依頼し直せば自動で閉じる。ここからは手で閉じる。
  action: { label: "対応済", noteText: DOCUMENT_RETURNED_DONE_NOTE },
  canAct: (row, practitionerId) =>
    Boolean(practitionerId && row.task.owner?.reference === `Practitioner/${practitionerId}`),
});

/** 照会したオーダーを詳細モーダルで開いた状態のカルテ(回答もそこから)。 */
function rxInquiryKarteLink(row: RxInquiryRow): string | null {
  if (!row.patientId || !row.orderId) return null;
  const params = new URLSearchParams();
  params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind: row.orderKind, id: row.orderId }));
  return `/patients/${row.patientId}/karte?${params.toString()}`;
}

const rxInquiryKind = defineNotificationKind<RxInquiryRow>({
  code: RX_INQUIRY_TASK_CODE.code,
  label: RX_INQUIRY_TASK_CODE.display,
  toRow: rxInquiryRowOf,
  Cells: RxInquiryNotificationCells,
  karteLink: rxInquiryKarteLink,
  // 回答は区分と回答文を書くので、一覧の一括対応には乗せない(カルテの詳細で回答すると閉じる)。
  action: { label: "回答", noteText: "" },
  canAct: () => false,
});

const rxInquiryAnsweredKind = defineNotificationKind<RxInquiryAnsweredRow>({
  code: RX_INQUIRY_ANSWERED_TASK_CODE.code,
  label: RX_INQUIRY_ANSWERED_TASK_CODE.display,
  toRow: rxInquiryAnsweredRowOf,
  Cells: RxInquiryAnsweredNotificationCells,
  karteLink: rxInquiryKarteLink,
  // 調剤登録・払出登録をすれば自動で閉じる。ここからは手で閉じる。
  action: { label: "確認", noteText: RX_INQUIRY_ANSWERED_NOTE },
  canAct: (row, practitionerId) =>
    Boolean(practitionerId && row.task.owner?.reference === `Practitioner/${practitionerId}`),
});

const mealAllergyCheckKind = defineNotificationKind<MealAllergyCheckRow>({
  code: MEAL_ALLERGY_CHECK_TASK_CODE.code,
  label: MEAL_ALLERGY_CHECK_TASK_CODE.display,
  toRow: mealAllergyCheckRowOf,
  Cells: MealAllergyCheckNotificationCells,
  // カルテの食事タブで食事オーダーを直す(登録し直してアレルギーが写れば自動で閉じる)。
  karteLink: (row) => {
    if (!row.patientId) return null;
    const params = new URLSearchParams();
    params.set(KARTE_TAB_PARAM, "meal");
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  // 食事オーダーの登録・編集で反映すれば自動で閉じる。ここからは手で閉じる。
  action: { label: "確認", noteText: MEAL_ALLERGY_CHECK_NOTE },
});

const ewsAlertKind = defineNotificationKind<EwsAlertRow>({
  code: EWS_ALERT_TASK_CODE.code,
  label: EWS_ALERT_TASK_CODE.display,
  toRow: ewsAlertRowOf,
  Cells: EarlyWarningNotificationCells,
  // カルテの経過表タブで測定の推移を見る。
  karteLink: (row) => {
    if (!row.patientId) return null;
    const params = new URLSearchParams();
    params.set(KARTE_TAB_PARAM, "flowsheet");
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  // 再測定で区分が下がれば自動で取り下げる。ここからは手で閉じる。
  action: { label: "確認", noteText: EWS_ALERT_NOTE },
});

const antimicrobialNotificationKind = defineNotificationKind<AntimicrobialNotificationRow>({
  code: ANTIMICROBIAL_NOTIFICATION_TASK_CODE.code,
  label: ANTIMICROBIAL_NOTIFICATION_TASK_CODE.display,
  toRow: antimicrobialNotificationRowOf,
  Cells: AntimicrobialNotificationCells,
  // 届出書の記入と許可は抗菌薬適正使用の一覧の「届出」タブで行う。
  karteLink: () => "/ast-worklist?tab=notify",
  // 届出書の保存(届出制)・AST の許可(許可制)で閉じる。一覧からは閉じない。
  action: { label: "届出", noteText: "" },
  canAct: () => false,
});

const teamRequestKind = defineNotificationKind<TeamRequestNotificationRow>({
  code: TEAM_REQUEST_TASK_CODE.code,
  label: TEAM_REQUEST_TASK_CODE.display,
  toRow: teamRequestNotificationRowOf,
  Cells: TeamRequestNotificationCells,
  // 依頼の詳細モーダルを開いた状態のカルテ(回診記録・却下はチーム依頼一覧で行う)。
  karteLink: (row) => {
    if (!row.patientId || !row.orderId) return null;
    const params = new URLSearchParams();
    params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind: "team-request", id: row.orderId }));
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  // 受付で依頼済でなくなり、メンバー全員の一覧から消える。
  action: { label: "受付", noteText: "" },
  // チームあてのままならメンバー誰でも、引受け済みなら引受けた人だけ。
  canAct: (row, practitionerId) =>
    isTeamOwnedNotification(row.task) ||
    Boolean(practitionerId && row.task.owner?.reference === `Practitioner/${practitionerId}`),
  actionEntries: (rows) => teamRequestAcceptEntries(rows),
});

const radOrderNoticeKind = defineNotificationKind<RadOrderNoticeRow>({
  code: RAD_ORDER_NOTICE_TASK_CODE.code,
  label: RAD_ORDER_NOTICE_TASK_CODE.display,
  toRow: radOrderNoticeRowOf,
  Cells: RadOrderNoticeNotificationCells,
  // オーダーの詳細モーダルを開いた状態のカルテ(受付・実施は放射線検査一覧で行う)。
  karteLink: (row) => {
    if (!row.patientId || !row.orderId) return null;
    const params = new URLSearchParams();
    params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind: "rad-order", id: row.orderId }));
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  // 放射線部の誰か 1 人が確認すれば、メンバー全員の一覧から消える。
  action: { label: "確認", noteText: RAD_ORDER_NOTICE_NOTE },
});

// カルテの患者のプロファイル(基本情報・保険)を開き、医事会計の患者と見比べる。
function receiptPatientProfileLink(row: ReceiptPatientNoticeRow): string | null {
  if (!row.patientId) return null;
  const params = new URLSearchParams();
  params.set(KARTE_TAB_PARAM, "profile");
  return `/patients/${row.patientId}/karte?${params.toString()}`;
}

const receiptPatientMismatchKind = defineNotificationKind<ReceiptPatientNoticeRow>({
  code: RECEIPT_PATIENT_MISMATCH_TASK_CODE.code,
  label: RECEIPT_PATIENT_MISMATCH_TASK_CODE.display,
  toRow: receiptPatientNoticeRowOf,
  Cells: ReceiptPatientMismatchNotificationCells,
  karteLink: receiptPatientProfileLink,
  action: { label: "確認", noteText: RECEIPT_PATIENT_MISMATCH_NOTE },
});

const receiptPatientDeletedKind = defineNotificationKind<ReceiptPatientNoticeRow>({
  code: RECEIPT_PATIENT_DELETED_TASK_CODE.code,
  label: RECEIPT_PATIENT_DELETED_TASK_CODE.display,
  toRow: receiptPatientNoticeRowOf,
  Cells: ReceiptPatientDeletedNotificationCells,
  karteLink: receiptPatientProfileLink,
  action: { label: "確認", noteText: RECEIPT_PATIENT_DELETED_NOTE },
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const injectionChangeNoticeKind = defineNotificationKind<InjectionChangeNoticeRow>({
  code: INJECTION_CHANGE_NOTICE_TASK_CODE.code,
  label: INJECTION_CHANGE_NOTICE_TASK_CODE.display,
  toRow: injectionChangeNoticeRowOf,
  Cells: InjectionChangeNoticeNotificationCells,
  // オーダーの詳細モーダルを開いた状態のカルテ。削除されたオーダーは注射カレンダーを開く。
  karteLink: (row) => {
    if (!row.patientId) return null;
    const params = new URLSearchParams();
    if (row.orderId) params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind: "injection", id: row.orderId }));
    else params.set(KARTE_TAB_PARAM, "injection");
    return `/patients/${row.patientId}/karte?${params.toString()}`;
  },
  // 薬剤部の誰か 1 人が確認すれば、メンバー全員の一覧から消える。
  action: { label: "確認", noteText: INJECTION_CHANGE_NOTICE_NOTE },
});

export const NOTIFICATION_KINDS: NotificationKindDef<any>[] = [
  labPanicKind,
  ...EXAM_REPORT_KINDS.map(examCriticalFindingKind),
  resultReviewKind,
  pathwayVarianceKind,
  orderApprovalKind,
  documentDueKind,
  dpcRecodingDueKind,
  radiotherapyReviewDueKind,
  broughtMedIdentifiedKind,
  nursingSummaryReturnedKind,
  noteCountersignKind,
  noteReturnedKind,
  documentReviewKind,
  documentReturnedKind,
  rxInquiryKind,
  rxInquiryAnsweredKind,
  mealAllergyCheckKind,
  ewsAlertKind,
  antimicrobialNotificationKind,
  teamRequestKind,
  radOrderNoticeKind,
  injectionChangeNoticeKind,
  receiptPatientMismatchKind,
  receiptPatientDeletedKind,
];

/** 一覧の検索に渡す `code` の値。種別を全部並べて 1 回で引く(カンマ区切りは OR)。 */
export const NOTIFICATION_CODES = NOTIFICATION_KINDS.map(
  (kind) => `${TASK_CODE_SYSTEM}|${kind.code}`,
).join(",");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function notificationKindOf(task: fhir4.Task): NotificationKindDef<any> | undefined {
  const code = notificationCodeOf(task);
  return NOTIFICATION_KINDS.find((kind) => kind.code === code);
}

/** 一覧の行。どの種別かを添えて、セルの描画と操作をレジストリに振り分ける。 */
export interface NotificationRow {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  kind: NotificationKindDef<any>;
  row: NotificationRowBase;
}

/** Task 検索の応答を一覧の行にする。知らない種別の Task は落とす。 */
export function notificationRows(
  tasks: fhir4.Task[],
  patients: Map<string, fhir4.Patient>,
): NotificationRow[] {
  const rows: NotificationRow[] = [];
  for (const task of tasks) {
    const kind = notificationKindOf(task);
    if (!kind) continue;
    const patientId = task.for?.reference?.split("/").pop() ?? "";
    rows.push({ kind, row: kind.toRow(task, patients.get(patientId)) });
  }
  return rows;
}

/**
 * 選んだ行を対応済みにする transaction entry。種別ごとにまとめて組み立てる
 * (オーダー承認は来歴を引き直すので、1 件ずつではなく種別単位で渡す)。
 */
export async function completeNotificationEntries(
  rows: NotificationRow[],
  actor: OrderEnterer,
): Promise<fhir4.BundleEntry[]> {
  const byKind = new Map<string, { kind: NotificationKindDef<any>; rows: NotificationRowBase[] }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const { kind, row } of rows) {
    const group = byKind.get(kind.code) ?? { kind, rows: [] };
    group.rows.push(row);
    byKind.set(kind.code, group);
  }

  const groups = await Promise.all(
    Array.from(byKind.values()).map(({ kind, rows: kindRows }) =>
      kind.actionEntries
        ? kind.actionEntries(kindRows, actor)
        : Promise.resolve(
            kindRows.map((row) =>
              completeNotificationEntry(
                buildCompletedNotificationTask(row.task, actor, kind.action.noteText),
              ),
            ),
          ),
    ),
  );
  return groups.flat();
}
