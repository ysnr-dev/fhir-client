import {
  NO_RULE_DRUG_GROUPS,
  ruleCodeMatches,
  type IngredientIndex,
  type RuleDrugGroups,
} from "./ingredientIndex";
import { isHighRiskMedicine, medicineIdentity, type IngredientSource } from "./medicationSafetyHelpers";

// 注射のダブルチェック(docs/injection-order-design.md §6.7)。施設設定で指定した薬を施用する実施入力では、
// 実施者とは別の確認者を必須にする。確認者は実施記録のハブ(Procedure)の performer に役割 verifier で残す。

/** 施設設定 injection_double_check。 */
export interface InjectionDoubleCheckSettings {
  /** ハイリスク薬(`HIGH_RISK_CODE_PREFIXES`)すべてを対象にする。 */
  high_risk: boolean;
  /** 個別に足す薬。コードは薬剤チェックの規則と同じ書き方(成分・YJ コード・ATC 分類・薬剤群)。 */
  medicines: { code: string; name: string }[];
}

export const DEFAULT_INJECTION_DOUBLE_CHECK: InjectionDoubleCheckSettings = { high_risk: false, medicines: [] };

/** 確認者を求める薬か。コードを持たない薬は判定できないので求めない。 */
export function needsInjectionDoubleCheck(
  medicine: IngredientSource,
  settings: InjectionDoubleCheckSettings,
  ingredients: IngredientIndex,
  groups: RuleDrugGroups = NO_RULE_DRUG_GROUPS,
): boolean {
  if (settings.high_risk && isHighRiskMedicine(medicine)) return true;
  const identity = medicineIdentity(medicine, ingredients);
  return identity !== null && settings.medicines.some(({ code }) => ruleCodeMatches(identity, code, groups));
}

// ---- 施設設定の入力 ----

/** 入力中の行。行を消しても入力欄の状態がずれないよう key を持つ。 */
export interface DoubleCheckMedicineRow {
  key: string;
  code: string;
  name: string;
}

export interface DoubleCheckDraft {
  high_risk: boolean;
  medicines: DoubleCheckMedicineRow[];
}

export function doubleCheckDraftOf(settings: InjectionDoubleCheckSettings): DoubleCheckDraft {
  return { ...settings, medicines: settings.medicines.map((medicine) => ({ key: medicine.code, ...medicine })) };
}

/** 保存する値。空の行は落とし、コードは薬剤チェックの規則と同じ表記(薬剤群のほかは大文字)にそろえる。 */
export function doubleCheckSettingsOf(draft: DoubleCheckDraft): InjectionDoubleCheckSettings {
  return {
    high_risk: draft.high_risk,
    medicines: draft.medicines
      .map(({ code, name }) => ({ code: code.trim(), name: name.trim() }))
      .filter(({ code, name }) => code || name)
      .map(({ code, name }) => ({ code: code.startsWith("G:") ? code : code.toUpperCase(), name })),
  };
}
