import type { BillingChange, ReceptionBillingState } from "../api/receiptClient";

/**
 * 外来一覧の 1 行(受診)の医事送信の状態。unsent は診察終了済みでレセコンに何も無い受診
 * (送り忘れ)。sent / opened / settled はレセコンに訊いた状態(opened は医事側で展開・編集済み)。
 */
export type RowBillingState = "unsent" | ReceptionBillingState["state"];

export const ROW_BILLING_LABEL: Record<RowBillingState, string> = {
  unsent: "未送信",
  sent: "送信済",
  opened: "送信済",
  settled: "会計済",
};

const PRIORITY: Record<ReceptionBillingState["state"], number> = { sent: 1, opened: 2, settled: 3 };

/** レセコンの患者番号との突き合わせ用。数字だけの番号はゼロ埋めを外す。 */
export function normalizePatientNumber(number: string | undefined): string {
  const text = number ?? "";
  return /^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, "") : text;
}

/** 患者番号(ゼロ埋めなし)ごとに引けるようにする。 */
export function indexReceptionBillingStates(
  states: ReceptionBillingState[],
): Map<string, ReceptionBillingState[]> {
  const byNumber = new Map<string, ReceptionBillingState[]>();
  for (const state of states) {
    const key = normalizePatientNumber(state.patient_number);
    byNumber.set(key, [...(byNumber.get(key) ?? []), state]);
  }
  return byNumber;
}

/**
 * 受診(患者番号 + 診療科)のレセコン側の状態。診療科がどちらかに無ければ患者番号だけで合わせる。
 * 同じ受診が複数の行で並ぶときは 会計済 > 展開済 > 送信済 の順で採る。並ばなければ undefined。
 */
export function receptionBillingState(
  byNumber: Map<string, ReceptionBillingState[]>,
  patientNumber: string | undefined,
  departmentCode: string | undefined,
): ReceptionBillingState["state"] | undefined {
  const candidates = (byNumber.get(normalizePatientNumber(patientNumber)) ?? []).filter(
    (s) => !departmentCode || !s.department_code || s.department_code === departmentCode,
  );
  return candidates.reduce<ReceptionBillingState["state"] | undefined>(
    (best, s) => (!best || PRIORITY[s.state] > PRIORITY[best] ? s.state : best),
    undefined,
  );
}

/**
 * 受診(患者 + 診療科)が送信後に変わったか。診療科がどちらかに無ければ患者だけで合わせる。
 * 控えの無い受診(送っていない・控える前に送った)は false。
 */
export function billingChanged(
  changes: BillingChange[],
  patientId: string | undefined,
  departmentCode: string | undefined,
): boolean {
  return changes.some(
    (c) =>
      c.changed &&
      c.patient_id === patientId &&
      (!departmentCode || !c.department_code || c.department_code === departmentCode),
  );
}
