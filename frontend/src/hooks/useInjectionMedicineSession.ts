import { useMemo } from "react";
import type { Medicine } from "../api/masterClient";
import type { MedicineCandidateCheck } from "../components/MedicineCandidateMarks";
import { useMedicationAdvisories } from "../components/MedicineWarnings";
import type { Advisory } from "../fhir/advisoryHelpers";
import { advisoryOrderItemsOf } from "../fhir/advisoryRuleHelpers";
import type { LineDose } from "../fhir/drugCheckHelpers";
import { injectionDayOf, injectionSeriesOf } from "../fhir/injectionHelpers";
import { orderRequester } from "../fhir/orderHeader";
import { referenceIdOfType } from "../fhir/shared";
import { useAdvisoryRuleAdvisories } from "./useAdvisoryRuleAdvisories";
import { useAdvisorySession, type AdvisorySession } from "./useAdvisorySession";
import { usePregnancyAdvisory } from "./usePatientStateAdvisories";

/** 照合する薬剤 1 行。 */
export interface InjectionCheckLine {
  rpNumber: number;
  medicine: Medicine | null;
  dose: LineDose | null;
  /** 医師のオーダーに無い薬(実施で足した薬・払出で替えた銘柄)。警告はこの行にだけ出す。 */
  changed: boolean;
}

export interface InjectionMedicineSession {
  session: AdvisorySession;
  /** lines の添字ごとの警告。 */
  advisoriesOf: (index: number) => Advisory[];
  /** 医薬品を選ぶ画面の候補の印に使う、同じ条件。 */
  candidateCheck: MedicineCandidateCheck;
}

/**
 * 実施で足した薬と払出で替えた銘柄を、注射オーダーの画面と同じ条件で照合する
 * (アレルギー・重複・相互作用・用量と患者条件・妊娠・施設の規則)。オーダーにある薬の警告は
 * 登録時に確認が済んでいるので出さない。照合の相手には同じオーダーの薬も入れる。
 * lines は呼び出し側で useMemo する。
 */
export function useInjectionMedicineSession(
  order: fhir4.ServiceRequest,
  lines: InjectionCheckLine[],
): InjectionMedicineSession {
  const patientId = referenceIdOfType(order.subject?.reference, "Patient") ?? "";
  const enabled = lines.some((line) => line.changed);

  const { rps, positions } = useMemo(() => {
    const rpNumbers = [...new Set(lines.map((line) => line.rpNumber))].sort((a, b) => a - b);
    const rps = rpNumbers.map((): { medicines: InjectionCheckLine[] } => ({ medicines: [] }));
    const positions = lines.map((line) => {
      const rp = rpNumbers.indexOf(line.rpNumber);
      return { rp, line: rps[rp].medicines.push(line) - 1 };
    });
    return { rps, positions };
  }, [lines]);

  const candidateCheck = {
    patientId,
    startDate: injectionDayOf(order),
    endDate: injectionDayOf(order),
    orderKind: "injection" as const,
    excludeOrderId: order.id,
    excludeSeriesId: injectionSeriesOf(order)?.requisition,
    dispensing: "internal" as const,
    departmentId: orderRequester(order).departmentId,
  };
  // 照合する薬が無いあいだは患者を渡さず、アレルギーや投与中の薬を読みに行かない。
  const checkedPatientId = enabled ? patientId : "";
  const medication = useMedicationAdvisories({ ...candidateCheck, patientId: checkedPatientId, rps });
  const pregnancy = usePregnancyAdvisory(checkedPatientId);
  const orderItems = useMemo(
    () => advisoryOrderItemsOf([{ medicines: lines.filter((line) => line.changed) }]),
    [lines],
  );
  const rules = useAdvisoryRuleAdvisories(checkedPatientId, "injection", orderItems);

  const input = useMemo(
    () => [
      ...medication.filter(({ scope }) => scope && rps[scope.rp]?.medicines[scope.line]?.changed),
      ...pregnancy,
      ...rules,
    ],
    [medication, pregnancy, rules, rps],
  );
  const session = useAdvisorySession(input, "injection", enabled);

  return {
    session,
    advisoriesOf: (index) =>
      session.advisories.filter(
        ({ scope }) => scope && scope.rp === positions[index]?.rp && scope.line === positions[index]?.line,
      ),
    candidateCheck,
  };
}
