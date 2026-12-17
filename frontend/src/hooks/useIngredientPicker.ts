import { useCallback } from "react";
import type { Medicine } from "../api/masterClient";
import { useMedicineIngredients } from "../api/masterQueries";
import { buildIngredientIndex, ruleIngredientCode } from "../fhir/ingredientIndex";
import { medicineIdentity } from "../fhir/medicationSafetyHelpers";

/**
 * 選んだ医薬品から成分のコードと名称を作る関数を返す。成分マスタに単一の成分で載っている薬は
 * 成分の ID(薬効分類や銘柄をまたいで当たる)、配合剤と載っていない薬は YJ 上 7 桁(その薬そのもの)。
 * 成分が取れない薬は Error。
 */
export function useIngredientPicker(): (medicine: Medicine) => { code: string; name: string } | Error {
  const { data: rows } = useMedicineIngredients();
  return useCallback(
    (medicine) => {
      const identity = medicineIdentity(medicine, buildIngredientIndex(rows ?? []));
      if (!identity) return new Error(`${medicine.name} は YJ コードを持たないため選べません。`);
      if (identity.components.length === 1) {
        const id = identity.components[0].id;
        const row = rows?.find((r) => r.ingredient_id === id);
        return { code: ruleIngredientCode(id), name: row?.name_ja ?? row?.name ?? medicine.name };
      }
      const generic = (medicine.generic_name_description ?? "").replace(/^【般】/, "");
      return { code: identity.key, name: generic || medicine.name };
    },
    [rows],
  );
}
