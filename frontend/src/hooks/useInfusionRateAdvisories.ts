import { useMemo } from "react";
import { usePatientFactors } from "../components/MedicineWarnings";
import {
  useDrugDoseRules,
  useIngredientIndex,
  useMedicineDoseFactors,
  useRuleDrugGroups,
  useYakkaCodes,
} from "../api/masterQueries";
import type { Medicine } from "../api/masterClient";
import type { Advisory } from "../fhir/advisoryHelpers";
import { buildDrugCheckWarnings, type RouteContext } from "../fhir/drugCheckHelpers";
import { medicationAdvisories, needsYakkaLookup } from "../fhir/medicationSafetyHelpers";

/** 速度を入れた RP。 */
export interface InfusionRateRp {
  route: RouteContext;
  /** 投与速度(mL/h)。 */
  rate: number;
  medicines: { medicine: Medicine; dose: number }[];
}

/**
 * 施用で決めた投与速度を、用量規則の投与速度の上限と比べる。速度のほか(薬・量・濃度)は登録時に確認が
 * 済んでいるので比べない。速度は RP の値で薬剤の行に出せないので、文言に薬剤名を添える。
 * rps は呼び出し側で useMemo する。
 */
export function useInfusionRateAdvisories(patientId: string, rps: InfusionRateRp[]): Advisory[] {
  const enabled = rps.length > 0;
  const { data: rules } = useDrugDoseRules("", enabled);
  const rateRules = useMemo(
    () =>
      (rules ?? [])
        .filter((rule) => rule.max_rate !== null)
        .map((rule) => ({
          ...rule,
          max_concentration: null,
          max_daily_dose: null,
          max_single_dose: null,
          max_days: null,
          max_cumulative_dose: null,
        })),
    [rules],
  );
  const patient = usePatientFactors(enabled ? patientId : "");
  const medicines = rps.flatMap((rp) => rp.medicines.map((line) => line.medicine));
  const { data: conversions } = useMedicineDoseFactors(
    rateRules.length > 0 ? medicines.map((medicine) => medicine.medicine_code) : [],
  );
  const { data: yakkaCodes } = useYakkaCodes(
    rateRules.length > 0 ? medicines.filter(needsYakkaLookup).map((medicine) => medicine.medicine_code) : [],
  );
  const ingredients = useIngredientIndex(enabled);
  const ruleCodes = useMemo(() => rateRules.map((rule) => rule.code), [rateRules]);
  const drugGroups = useRuleDrugGroups(ruleCodes);

  return useMemo(() => {
    if (!enabled || rateRules.length === 0) return [];
    const checked = rps.map((rp) => ({
      infusion: { ...rp.route, rate: rp.rate, hours: null },
      medicines: rp.medicines.map(({ medicine, dose }) => ({
        medicine: { ...medicine, yakka_code: medicine.yakka_code ?? yakkaCodes?.get(medicine.medicine_code) ?? null },
        dose: { daily: null, single: dose, unit: medicine.unit_name ?? "" },
      })),
    }));
    const warnings = buildDrugCheckWarnings({
      rps: checked,
      active: [],
      interactions: [],
      doseRules: rateRules,
      patient,
      conversions,
      ingredients,
      drugGroups,
    });
    return medicationAdvisories(warnings, checked).map(({ scope, ...advisory }) => ({
      ...advisory,
      message: [scope && checked[scope.rp].medicines[scope.line].medicine.name, advisory.message]
        .filter(Boolean)
        .join(": "),
    }));
  }, [enabled, rps, rateRules, patient, conversions, yakkaCodes, ingredients, drugGroups]);
}
