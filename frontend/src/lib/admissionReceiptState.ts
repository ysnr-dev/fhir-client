import type { AdmissionReceiptState } from "../api/receiptClient";

/** 医事会計と揃っていない入院の状態の名前。揃っている入院と対象外には無い。 */
export const ADMISSION_RECEIPT_LABEL: Partial<Record<AdmissionReceiptState, string>> = {
  unsent: "未送信",
  different: "違い",
  coverage_pending: "保険未定",
  unregistered: "未登録",
};

export const ADMISSION_RECEIPT_TITLE: Partial<Record<AdmissionReceiptState, string>> = {
  unsent: "医事会計に入院がありません",
  different: "病棟・病室・診療科・退院・外泊・食事のどれかが医事会計と違います",
  coverage_pending: "仮の保険で登録されています。医事会計システムで保険を決めてください",
  unregistered: "医事会計に登録されていない患者です(仮番号)",
};
