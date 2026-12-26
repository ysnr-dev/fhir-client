import { useMemo } from "react";
import type { MedicineCandidateCheck } from "../components/MedicineCandidateMarks";
import { useMedicationAdvisories } from "../components/MedicineWarnings";
import type { Advisory } from "../fhir/advisoryHelpers";
import { advisoryOrderItemsOf } from "../fhir/advisoryRuleHelpers";
import type { MedicationCheckRp } from "../fhir/prescriptionCheckHelpers";
import { useAdvisoryRuleAdvisories } from "./useAdvisoryRuleAdvisories";
import { useAdvisorySession, type AdvisorySession } from "./useAdvisorySession";
import { usePregnancyAdvisory } from "./usePatientStateAdvisories";

/** 照合する RP。`changed` は医師のオーダーと違う行(足した薬・替えた銘柄・直した量)。 */
export type ChangedMedicineRp = Omit<MedicationCheckRp, "medicines"> & {
  medicines: (MedicationCheckRp["medicines"][number] & { changed: boolean })[];
};

export interface ChangedMedicineSession {
  session: AdvisorySession;
  /** その行の警告。 */
  advisoriesAt: (rpIndex: number, lineIndex: number) => Advisory[];
}

/**
 * 調剤・払出・実施で医師のオーダーから変えた薬を、オーダーの画面と同じ条件で照合する
 * (アレルギー・重複・相互作用・用量と患者条件・妊娠・施設の規則)。変えていない薬の警告は
 * 登録時に確認が済んでいるので出さない。照合の相手には同じオーダーの薬も入れる。
 * rps は呼び出し側で useMemo する。
 */
export function useChangedMedicineSession(
  check: MedicineCandidateCheck,
  context: "prescription" | "injection",
  rps: ChangedMedicineRp[],
): ChangedMedicineSession {
  const enabled = rps.some((rp) => rp.medicines.some((line) => line.changed));
  // 照合する薬が無いあいだは患者を渡さず、アレルギーや投与中の薬を読みに行かない。
  const patientId = enabled ? check.patientId : "";
  const medication = useMedicationAdvisories({ ...check, orderKind: context, patientId, rps });
  const pregnancy = usePregnancyAdvisory(patientId);
  const orderItems = useMemo(
    () => advisoryOrderItemsOf(rps.map((rp) => ({ medicines: rp.medicines.filter((line) => line.changed) }))),
    [rps],
  );
  const rules = useAdvisoryRuleAdvisories(patientId, context, orderItems);

  const input = useMemo(
    () => [
      ...medication.filter(({ scope }) => scope && rps[scope.rp]?.medicines[scope.line]?.changed),
      ...pregnancy,
      ...rules,
    ],
    [medication, pregnancy, rules, rps],
  );
  const session = useAdvisorySession(input, context, enabled);

  return {
    session,
    advisoriesAt: (rpIndex, lineIndex) =>
      session.advisories.filter(({ scope }) => scope && scope.rp === rpIndex && scope.line === lineIndex),
  };
}
