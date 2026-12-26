import { useMemo } from "react";
import { useInjectionDoubleCheckSettings } from "../api/queries";
import { useDrugGroups, useIngredientIndex, useMedicineIngredients, useRuleDrugGroups, useYakkaCodes } from "../api/masterQueries";
import { ruleCodeKind } from "../fhir/ingredientIndex";
import { needsInjectionDoubleCheck } from "../fhir/injectionDoubleCheckHelpers";
import { needsYakkaLookup } from "../fhir/medicationSafetyHelpers";

/** 判定する薬。保存済みのオーダーの行は医薬品コードと YJ コードだけを持つ。 */
export interface DoubleCheckMedicine {
  code: string;
  yjCode?: string;
}

/**
 * ダブルチェックの対象の薬か(docs/injection-order-design.md §6.7)。matches は medicines と同じ並び。
 * 判定に要るマスタを読み終えるまでは isLoading で、対象かどうかを決められない。
 */
export function useInjectionDoubleCheck(medicines: DoubleCheckMedicine[]): { matches: boolean[]; isLoading: boolean } {
  const settings = useInjectionDoubleCheckSettings();
  const rules = settings?.medicines ?? [];
  const enabled = settings !== undefined && (settings.high_risk || rules.length > 0);

  // YJ コードを持たない薬(統一名収載品など)は薬価基準コードで成分を補う。
  const sources = medicines.map(({ code, yjCode }) => ({ medicine_code: code, yj_code: yjCode ?? null }));
  const yakkaCodes = useYakkaCodes(
    enabled ? sources.filter(needsYakkaLookup).map((source) => source.medicine_code) : [],
  );
  const ingredientsQuery = useMedicineIngredients(enabled && rules.length > 0);
  const ingredients = useIngredientIndex(enabled && rules.length > 0);
  const ruleCodes = useMemo(() => (settings?.medicines ?? []).map((rule) => rule.code), [settings]);
  const groupsQuery = useDrugGroups("", ruleCodes.some((code) => ruleCodeKind(code) === "group"));
  const groups = useRuleDrugGroups(ruleCodes);

  return {
    matches: sources.map(
      (source) =>
        enabled &&
        needsInjectionDoubleCheck(
          { ...source, yakka_code: yakkaCodes.data?.get(source.medicine_code) },
          settings,
          ingredients,
          groups,
        ),
    ),
    isLoading:
      settings === undefined ||
      (enabled && (yakkaCodes.isLoading || ingredientsQuery.isLoading || groupsQuery.isLoading)),
  };
}
