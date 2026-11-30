import { type PopulateVariable, populateVariableClient } from "../masterClient";
import { simpleMasterHooks } from "./radiotherapy";

// ---- 施設が定義する初期値式の変数 ----

export const populateVariableHooks = simpleMasterHooks<PopulateVariable>("populate_variables", populateVariableClient);

/** 式の評価と変数一覧に載せる変数(有効な行だけ、表示順)。 */
export function usePopulateVariables() {
  return populateVariableHooks.useOptions();
}
