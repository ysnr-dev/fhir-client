import type { RegimenLabCriterion } from "../api/masterClient";
import { useBodyMeasures, usePatient, useRecentLabResults } from "../api/queries";
import { summarizeBodyMeasures, summarizeRenal } from "../fhir/bodyMeasureHelpers";
import { calculateAge } from "../fhir/patientHelpers";
import { checkLabCriteria, summarizeLabChecks } from "../fhir/regimenCheckHelpers";

/**
 * 登録済みの日オーダーの投与前チェック(当日の投与可否・処方監査)。投与日より後の結果では判定しない
 * (過去の投与日を開いたときに、後から出た値で見ないため)。
 */
export function useRegimenLabChecks({
  patientId,
  criteria,
  date,
  fallbackWeight,
}: {
  patientId: string;
  criteria: RegimenLabCriterion[] | undefined;
  date: string;
  /** 体重の測定が無いときに CCr の計算に使う体重。 */
  fallbackWeight: number | null;
}) {
  const labResults = useRecentLabResults(patientId, { until: date });
  const body = useBodyMeasures(patientId);
  const patient = usePatient(patientId).data?.data;

  const { weight } = summarizeBodyMeasures(body.observations);
  const renal = summarizeRenal(labResults.observations, {
    age: patient?.birthDate ? calculateAge(patient.birthDate) : undefined,
    gender: patient?.gender,
    weight: weight?.value ?? fallbackWeight,
  });
  const checks = checkLabCriteria(
    criteria ?? [],
    labResults.observations,
    {
      ccr: renal.ccr,
      egfr: renal.egfr,
      date: renal.creatinine?.date ?? "",
      unavailable: renal.ccrUnavailable || renal.egfrUnavailable || "クレアチニンの結果がありません",
    },
    date,
  );
  return { checks, summary: summarizeLabChecks(checks), weight, labResults };
}
