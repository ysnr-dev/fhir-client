import { useMemo } from "react";
import {
  useAllergyDrugGroups,
  useContrastMedicines,
  useIngredientIndex,
  usePatientCautions,
} from "../api/masterQueries";
import {
  useActiveAllergies,
  useActiveFlags,
  useActiveMedications,
  usePatient,
  usePatientImplants,
  useRecentLabResults,
} from "../api/queries";
import type { Advisory } from "../fhir/advisoryHelpers";
import { summarizeRenal } from "../fhir/bodyMeasureHelpers";
import { summarizeFlag } from "../fhir/flagHelpers";
import { calculateAge } from "../fhir/patientHelpers";
import {
  buildRadSafetyNotes,
  contrastAllergenCodes,
  isContrastExam,
  isMriExam,
  matchContrastAllergies,
  radSafetyAdvisories,
  type RadSafetyItem,
} from "../fhir/radSafetyHelpers";
import { today } from "../lib/dates";
import { useInfectionAdvisory, usePregnancyAdvisory } from "./usePatientStateAdvisories";

const NONE: Advisory[] = [];

/**
 * 造影検査・MRI の注意(docs/rad-backlog.md B-1 / B-2)。選んだ撮影項目に造影・MRI が
 * 含まれるときだけ、カルテの記録から拾った注意を共通の警告で返す。該当が無ければ空。
 * 患者が決まらない画面では patientId を空で呼ぶ。
 */
export function useRadSafetyAdvisories(patientId: string, items: RadSafetyItem[]): Advisory[] {
  const contrast = items.some(isContrastExam);
  const mri = items.some(isMriExam);
  const flags = useActiveFlags(patientId || undefined);
  const cautions = usePatientCautions();
  const { allergies } = useActiveAllergies(contrast ? patientId : undefined);
  const contrastMedicines = useContrastMedicines(contrast);
  const ingredients = useIngredientIndex(contrast);
  const allergyDrugGroups = useAllergyDrugGroups(allergies);
  const { medications } = useActiveMedications(contrast ? patientId : undefined, today());
  const patient = usePatient(contrast ? patientId : undefined).data?.data;
  const labResults = useRecentLabResults(contrast ? patientId : undefined);
  const implants = usePatientImplants(mri ? patientId : undefined);

  const notes = useMemo(() => {
    const byCode = new Map((cautions.data?.items ?? []).map((c) => [c.code, c]));
    const age = patient?.birthDate ? calculateAge(patient.birthDate) : undefined;
    return buildRadSafetyNotes({
      items,
      flags: flags.flags.map((flag) => summarizeFlag(flag, byCode)),
      contrastAllergies: matchContrastAllergies(
        allergies,
        contrastAllergenCodes(contrastMedicines.data ?? [], ingredients, allergyDrugGroups),
      ),
      renal: summarizeRenal(labResults.observations, { age, gender: patient?.gender }),
      medications,
      implants: (implants.data ?? []).filter((r) => r.status === "in-progress"),
    });
  }, [
    items,
    flags.flags,
    cautions.data,
    allergies,
    contrastMedicines.data,
    ingredients,
    allergyDrugGroups,
    patient,
    labResults.observations,
    medications,
    implants.data,
  ]);

  // 読み込み中に「クレアチニンの結果がありません」と出さない。
  return useMemo(() => {
    if (!patientId || (contrast && (labResults.isPending || !patient)) || (mri && implants.isPending)) return NONE;
    return radSafetyAdvisories(notes);
  }, [patientId, contrast, mri, labResults.isPending, patient, implants.isPending, notes]);
}

/**
 * 撮影の直前に見る注意。造影・MRI の注意に、妊娠・授乳と感染症を合わせる。オーダーフォームが
 * 出すものと同じ判定で、放射線検査一覧のドロワーと実施入力に出す(表示だけで、確認は求めない)。
 */
export function usePatientRadAdvisories(patientId: string, items: RadSafetyItem[]): Advisory[] {
  const radSafety = useRadSafetyAdvisories(patientId, items);
  const pregnancy = usePregnancyAdvisory(patientId);
  const infection = useInfectionAdvisory(patientId);
  return useMemo(() => [...radSafety, ...pregnancy, ...infection], [radSafety, pregnancy, infection]);
}
