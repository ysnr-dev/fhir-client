import type { AdmissionReceiptState } from "../api/receiptClient";
import { ADMISSION_RECEIPT_LABEL, ADMISSION_RECEIPT_TITLE } from "../lib/admissionReceiptState";

/** 入院 1 件の医事会計との違いの印。揃っていれば何も出さない。 */
export function AdmissionReceiptBadge({ state }: { state: AdmissionReceiptState | undefined }) {
  const label = state ? ADMISSION_RECEIPT_LABEL[state] : undefined;
  if (!state || !label) return null;
  return (
    <span className={`inpatient__receipt inpatient__receipt--${state}`} title={ADMISSION_RECEIPT_TITLE[state]}>
      {label}
    </span>
  );
}
