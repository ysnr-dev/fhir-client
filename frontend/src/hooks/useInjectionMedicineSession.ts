import { useMemo } from "react";
import type { Medicine } from "../api/masterClient";
import type { MedicineCandidateCheck } from "../components/MedicineCandidateMarks";
import type { Advisory } from "../fhir/advisoryHelpers";
import type { LineDose } from "../fhir/drugCheckHelpers";
import { injectionDayOf, injectionSeriesOf } from "../fhir/injectionHelpers";
import { orderRequester } from "../fhir/orderHeader";
import { referenceIdOfType } from "../fhir/shared";
import type { AdvisorySession } from "./useAdvisorySession";
import { useChangedMedicineSession } from "./useChangedMedicineSession";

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
 * 注射の実施で足した薬と、払出で替えた銘柄の照合(useChangedMedicineSession)。
 * lines は呼び出し側で useMemo する。
 */
export function useInjectionMedicineSession(
  order: fhir4.ServiceRequest,
  lines: InjectionCheckLine[],
): InjectionMedicineSession {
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
    patientId: referenceIdOfType(order.subject?.reference, "Patient") ?? "",
    startDate: injectionDayOf(order),
    endDate: injectionDayOf(order),
    orderKind: "injection" as const,
    excludeOrderId: order.id,
    excludeSeriesId: injectionSeriesOf(order)?.requisition,
    dispensing: "internal" as const,
    departmentId: orderRequester(order).departmentId,
  };
  const { session, advisoriesAt } = useChangedMedicineSession(candidateCheck, "injection", rps);

  return {
    session,
    advisoriesOf: (index) => (positions[index] ? advisoriesAt(positions[index].rp, positions[index].line) : []),
    candidateCheck,
  };
}
