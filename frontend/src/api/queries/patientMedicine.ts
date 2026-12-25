import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { INJECTION_ORDER_TYPE } from "../../fhir/injectionHelpers";
import { injectionTaskStatus, injectionTasksByOrderId } from "../../fhir/injectionTaskHelpers";
import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import {
  patientMedicineLines,
  patientMedicines,
  patientUsages,
  type PatientMedicineLine,
} from "../../fhir/patientMedicineHelpers";
import { PRESCRIPTION_ORDER_TYPE } from "../../fhir/prescriptionHelpers";
import { rxTasksByOrderId, rxTaskStatus } from "../../fhir/rxTaskHelpers";
import { addDays, today } from "../../lib/dates";
import { searchMedicines, type Medicine } from "../masterClient";
import { resourcesOfType, searchAllPages } from "./core";

/** 患者の薬を遡る日数(1 年)。 */
const LOOKBACK_DAYS = 365;
/** 医薬品マスタを 1 度に引く件数の上限。 */
const MEDICINE_LIMIT = 100;

const NO_CODES: string[] = [];
const NO_LINES: PatientMedicineLine[] = [];

export interface PatientOrderConditions {
  patientId: string;
  orderKind?: "prescription" | "injection";
  /** オーダーの投与開始日。空なら今日。 */
  startDate: string;
  /** 編集中のオーダーと、その連日の束ね。 */
  excludeOrderId?: string;
  excludeSeriesId?: string;
}

export interface PatientMedicineConditions extends PatientOrderConditions {
  /** 剤形区分("4"=注射薬 など)。 */
  dosageForm?: string;
  /** 一般名(【般】〜)で出した薬も含める。 */
  generic?: boolean;
}

/** 患者にこの 1 年に出した処方(orderKind が injection なら注射)の薬。編集中のオーダーは除く。 */
function usePatientMedicineLines(conditions: PatientOrderConditions, enabled: boolean) {
  const { patientId, orderKind = "prescription", excludeOrderId, excludeSeriesId } = conditions;
  const onDate = conditions.startDate || today();
  const { data, error, isLoading } = useQuery({
    queryKey: ["ServiceRequest", "search", "patient-medicines", patientId, orderKind, onDate],
    queryFn: async () => {
      const injection = orderKind === "injection";
      const params = new URLSearchParams();
      params.set("patient", `Patient/${patientId}`);
      params.set("category", `${ORDER_TYPE_SYSTEM}|${(injection ? INJECTION_ORDER_TYPE : PRESCRIPTION_ORDER_TYPE).code}`);
      params.set("based-on:missing", "true");
      params.set("status:not", "revoked,entered-in-error");
      params.set("occurrence", `ge${addDays(onDate, -LOOKBACK_DAYS)}`);
      params.append("_revinclude", "MedicationRequest:based-on");
      params.append("_revinclude", "Task:focus");
      params.set("_sort", "-occurrence");
      const { matches, bundles, truncated } = await searchAllPages<fhir4.ServiceRequest>("ServiceRequest", params, {
        page: 500,
        maxPages: 2,
      });
      const tasks = bundles.flatMap((bundle) => resourcesOfType<fhir4.Task>(bundle, "Task"));
      const injectionTasks = injectionTasksByOrderId(tasks);
      const rxTasks = rxTasksByOrderId(tasks);
      const cancelled = (id: string) =>
        (injection ? injectionTaskStatus(injectionTasks.get(id)) : rxTaskStatus(rxTasks.get(id))) === "cancelled";
      return {
        lines: patientMedicineLines(
          matches.filter((order) => order.id && !cancelled(order.id)),
          bundles.flatMap((bundle) => resourcesOfType<fhir4.MedicationRequest>(bundle, "MedicationRequest")),
        ),
        truncated,
      };
    },
    enabled: enabled && Boolean(patientId),
    staleTime: 30 * 1000,
  });
  const lines = useMemo(
    () =>
      (data?.lines ?? NO_LINES).filter(
        (line) => line.orderId !== excludeOrderId && (!excludeSeriesId || line.seriesId !== excludeSeriesId),
      ),
    [data, excludeOrderId, excludeSeriesId],
  );
  return { lines, onDate, truncated: Boolean(data?.truncated), error, isLoading };
}

/** 患者にこの 1 年に出した薬を、医薬品マスタの行で返す。 */
export function usePatientMedicines(conditions: PatientMedicineConditions, enabled: boolean) {
  const { dosageForm, generic } = conditions;
  const { lines, onDate, ...orders } = usePatientMedicineLines(conditions, enabled);

  const listed = useMemo(
    () => patientMedicines(lines, onDate).filter((medicine) => generic || !medicine.generic),
    [lines, onDate, generic],
  );
  const shown = useMemo(() => listed.slice(0, MEDICINE_LIMIT), [listed]);
  const codes = useMemo(() => (enabled ? shown.map((medicine) => medicine.code) : NO_CODES), [enabled, shown]);

  const medicines = useQuery({
    queryKey: ["master", "medicines", "patient-medicines", codes, onDate, dosageForm ?? ""],
    queryFn: async () => {
      const search = (generic: boolean) => {
        const wanted = shown.filter((medicine) => medicine.generic === generic).map((medicine) => medicine.code);
        if (wanted.length === 0) return [];
        return searchMedicines({
          medicine_code: wanted.join(","),
          generic: generic || undefined,
          dosage_form: dosageForm || undefined,
          available_on: onDate,
          per: MEDICINE_LIMIT,
        }).then((result) => result.items);
      };
      const found = await Promise.all([search(false), search(true)]);
      return new Map(found.flat().map((medicine) => [medicine.medicine_code, medicine]));
    },
    enabled: codes.length > 0,
    staleTime: 30 * 1000,
  });

  const items = useMemo(
    () =>
      shown.flatMap(({ code }): Medicine[] => {
        const medicine = medicines.data?.get(code);
        return medicine ? [medicine] : [];
      }),
    [shown, medicines.data],
  );
  return {
    items,
    error: orders.error ?? medicines.error,
    truncated: orders.truncated || listed.length > shown.length,
  };
}

/** 患者がこの 1 年に使った用法のうち、medicines を前回出した用法と、投与中の薬の用法。 */
export function usePatientUsages(conditions: PatientOrderConditions, medicines: Medicine[]) {
  const { lines, onDate, ...orders } = usePatientMedicineLines(conditions, true);
  const usages = useMemo(() => patientUsages(lines, medicines, onDate), [lines, medicines, onDate]);
  return { usages, ...orders };
}
