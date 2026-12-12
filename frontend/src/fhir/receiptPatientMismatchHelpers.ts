import { hasTaskCode, taskInputOf, taskOwnerName, taskPatientId, type NotificationRowBase } from "./notificationHelpers";

// 医事会計(レセコン)の患者と、同じ患者番号のカルテの患者が別人に見える、という通知。
//
// backend の取り込み(Integrations::ReceiptComputer::PatientMismatchNotice)が作る。カルテと医事会計が
// 同じ番号を別々の人に払い出したときに、カルテの患者を別人の情報で上書きせずに止めたことを知らせる。
// 宛先は医事課のチーム(CareTeam、種別 medical-office。無ければ宛先なし)。
// 番号を揃え直す(どちらかの患者の番号を直す)のは人の判断なので、ここからは確認済にするだけ。

export const RECEIPT_PATIENT_MISMATCH_TASK_CODE = {
  code: "receipt-patient-mismatch",
  display: "医事の患者と不一致",
};

export const RECEIPT_PATIENT_MISMATCH_NOTE = "医事会計の患者との食い違いを確認しました。";

const RECEIPT_PATIENT_INPUT = "医事会計の患者";
const DIFFERENCES_INPUT = "違う項目";

export function isReceiptPatientMismatchTask(task: fhir4.Task): boolean {
  return hasTaskCode(task, RECEIPT_PATIENT_MISMATCH_TASK_CODE.code);
}

export interface ReceiptPatientMismatchRow extends NotificationRowBase {
  /** 医事会計の患者(番号・氏名・生年月日・性別)。 */
  receiptPatient: string;
  differences: string;
}

export function receiptPatientMismatchRowOf(
  task: fhir4.Task,
  patient: fhir4.Patient | undefined,
): ReceiptPatientMismatchRow {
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
