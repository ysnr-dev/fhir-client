import { taskInputOf, taskOwnerName, taskPatientId, type NotificationRowBase } from "./notificationHelpers";

// 医事会計(レセコン)の患者について、医事課の判断が要ることを知らせる通知。
//
// backend の取り込み(Integrations::ReceiptComputer::PatientNotice)が作る。宛先は医事課のチーム
// (CareTeam、種別 medical-office。無ければ宛先なし)。どちらもカルテの患者には触っていないので、
// 番号の揃え直しや患者の無効化は人が行い、ここからは確認済にするだけ。
//   - 医事の患者と不一致: 同じ患者番号のカルテの患者が別人に見えて、取り込みを止めた
//   - 医事の患者削除: 医事会計で患者が削除された(同じ番号のカルテの患者が同じ人かは確かめられない)

export const RECEIPT_PATIENT_MISMATCH_TASK_CODE = {
  code: "receipt-patient-mismatch",
  display: "医事の患者と不一致",
};

export const RECEIPT_PATIENT_DELETED_TASK_CODE = {
  code: "receipt-patient-deleted",
  display: "医事の患者削除",
};

export const RECEIPT_PATIENT_MISMATCH_NOTE = "医事会計の患者との食い違いを確認しました。";
export const RECEIPT_PATIENT_DELETED_NOTE = "医事会計での患者の削除を確認しました。";

const RECEIPT_PATIENT_INPUT = "医事会計の患者";
const DIFFERENCES_INPUT = "違う項目";

export interface ReceiptPatientNoticeRow extends NotificationRowBase {
  /** 医事会計の患者。不一致は番号・氏名・生年月日・性別、削除は番号だけ。 */
  receiptPatient: string;
  /** 違った項目(不一致のときだけ)。 */
  differences: string;
}

export function receiptPatientNoticeRowOf(
  task: fhir4.Task,
  patient: fhir4.Patient | undefined,
): ReceiptPatientNoticeRow {
  return {
    task,
    patient,
    patientId: taskPatientId(task),
    authoredOn: task.authoredOn ?? "",
    ownerName: taskOwnerName(task),
    receiptPatient: taskInputOf(task, RECEIPT_PATIENT_INPUT)?.valueString ?? "",
    differences: taskInputOf(task, DIFFERENCES_INPUT)?.valueString ?? "",
  };
}
