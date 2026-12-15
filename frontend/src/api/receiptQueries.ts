import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelBilling,
  fetchAdmissionSyncPreview,
  fetchBillingPreview,
  fetchBillingStatus,
  fetchDiagnosisSyncPreview,
  fetchBillingChanges,
  fetchInpatientBillingDays,
  fetchReceptionBillingStates,
  fetchReceiptStatus,
  refreshReceiptPatient,
  sendBilling,
  sendDiagnosisSync,
  syncAdmission,
} from "./receiptClient";

export const RECEIPT_STATUS_KEY = ["receipt", "status"];
const STATUS_KEY = RECEIPT_STATUS_KEY;
export const ADMISSION_RECEIPT_KEY = ["receipt", "admissions"];
const RECEPTION_STATES_KEY = ["receipt", "states"];
const BILLING_CHANGES_KEY = ["receipt", "changes"];
export const INPATIENT_BILLING_DAYS_KEY = ["receipt", "inpatient-days"];

function billingKey(patientId: string, date: string, suffix: string) {
  return ["receipt", "billing", suffix, patientId, date];
}

/**
 * 連携が使えるかどうか。連携UIの出し分けはすべてこれを見る。
 * 無効な環境で毎回叩いても意味が無いので、セッション中は取り直さない。
 */
export function useReceiptStatus() {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: fetchReceiptStatus,
    staleTime: Infinity,
    retry: false,
  });
}

/** 患者・保険をレセコンから取り直す。取り込み先は上流の Patient と Coverage。 */
export function useRefreshReceiptPatient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patientId: string) => refreshReceiptPatient(patientId),
    retry: false,
    onSuccess: (_data, patientId) => {
      queryClient.invalidateQueries({ queryKey: ["coverages", patientId] });
      queryClient.invalidateQueries({ queryKey: ["patient", patientId] });
    },
  });
}

export function useBillingPreview(
  patientId: string,
  date: string,
  options: { enabled?: boolean; practitionerId?: string; encounterId?: string } = {},
) {
  return useQuery({
    queryKey: [
      ...billingKey(patientId, date, "preview"),
      options.practitionerId ?? "",
      options.encounterId ?? "",
    ],
    queryFn: () =>
      fetchBillingPreview({
        patient_id: patientId,
        date,
        practitioner_id: options.practitionerId,
        encounter_id: options.encounterId,
      }),
    enabled: options.enabled !== false && !!patientId && !!date,
    retry: false,
  });
}

/** その日の受診ごとのレセコン側の状態。外来一覧の「送信済」「会計済」と未送信の絞り込みに使う。 */
export function useReceptionBillingStates(
  date: string,
  options: { enabled?: boolean; refetchInterval?: number | false } = {},
) {
  return useQuery({
    queryKey: [...RECEPTION_STATES_KEY, date],
    queryFn: () => fetchReceptionBillingStates(date),
    enabled: options.enabled !== false && !!date,
    // 医事課が会計を打つと変わる。開き直しや切り替え(外来一覧は自動更新)で拾う。
    staleTime: 30_000,
    refetchInterval: options.refetchInterval ?? false,
    retry: false,
  });
}

/** 送信後にカルテが変わった受診(外来一覧の「変更あり」)。カルテ側の記録の更新で変わる。 */
export function useBillingChanges(
  date: string,
  options: { enabled?: boolean; refetchInterval?: number | false } = {},
) {
  return useQuery({
    queryKey: [...BILLING_CHANGES_KEY, date],
    queryFn: () => fetchBillingChanges(date),
    enabled: options.enabled !== false && !!date,
    staleTime: 30_000,
    refetchInterval: options.refetchInterval ?? false,
    retry: false,
  });
}

/**
 * 入院の会計送信の一覧。期間に在院していた入院の、送る内容のある日ごとの状態。
 * カルテの記録でも送信でも変わるので、開くたびに取り直す。
 */
export function useInpatientBillingDays(from: string, to: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...INPATIENT_BILLING_DAYS_KEY, from, to],
    queryFn: () => fetchInpatientBillingDays(from, to),
    enabled: options.enabled !== false && !!from && !!to && from <= to,
    staleTime: 0,
    retry: false,
  });
}

/** 送信済みかはレセコンに訊く。送ったときの指紋だけは backend が控えている。 */
export function useBillingStatus(
  patientId: string,
  date: string,
  departmentCode?: string,
  options: { enabled?: boolean; encounterId?: string } = {},
) {
  return useQuery({
    queryKey: [...billingKey(patientId, date, "status"), departmentCode ?? "", options.encounterId ?? ""],
    queryFn: () =>
      fetchBillingStatus({
        patient_id: patientId,
        date,
        department_code: departmentCode,
        encounter_id: options.encounterId,
      }),
    enabled: options.enabled !== false && !!patientId && !!date,
    retry: false,
  });
}

export function useSendBilling() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: sendBilling,
    retry: false,
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: billingKey(variables.patient_id, variables.date, "status"),
      });
      queryClient.invalidateQueries({ queryKey: [...RECEPTION_STATES_KEY, variables.date] });
      queryClient.invalidateQueries({ queryKey: [...BILLING_CHANGES_KEY, variables.date] });
      queryClient.invalidateQueries({ queryKey: INPATIENT_BILLING_DAYS_KEY });
    },
  });
}

export function useCancelBilling() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: cancelBilling,
    retry: false,
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: billingKey(variables.patient_id, variables.date, "status"),
      });
      queryClient.invalidateQueries({ queryKey: [...RECEPTION_STATES_KEY, variables.date] });
      queryClient.invalidateQueries({ queryKey: [...BILLING_CHANGES_KEY, variables.date] });
      queryClient.invalidateQueries({ queryKey: INPATIENT_BILLING_DAYS_KEY });
    },
  });
}

const DIAGNOSIS_SYNC_KEY = ["receipt", "diagnoses"];

/**
 * 病名だけの送信の内容。カルテの保険病名とレセコンの病名をそのつど突き合わせる。
 * レセコンの病名は医事課の操作でも変わるので、開くたびに取り直し、前の結果を見せない。
 */
export function useDiagnosisSyncPreview(patientId: string) {
  return useQuery({
    queryKey: [...DIAGNOSIS_SYNC_KEY, patientId],
    queryFn: () => fetchDiagnosisSyncPreview(patientId),
    enabled: !!patientId,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export function useSendDiagnosisSync() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: sendDiagnosisSync,
    retry: false,
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: [...DIAGNOSIS_SYNC_KEY, variables.patient_id] });
    },
  });
}

/**
 * 入院 1 件について、これから送る処理と止まっている理由。医事会計の入院は医事課の操作でも変わるので、
 * 開くたびに取り直し、前の結果を見せない。
 */
export function useAdmissionSyncPreview(encounterId: string) {
  return useQuery({
    queryKey: [...ADMISSION_RECEIPT_KEY, "preview", encounterId],
    queryFn: () => fetchAdmissionSyncPreview(encounterId),
    enabled: !!encounterId,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export function useSyncAdmission() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: syncAdmission,
    retry: false,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ADMISSION_RECEIPT_KEY });
    },
  });
}
