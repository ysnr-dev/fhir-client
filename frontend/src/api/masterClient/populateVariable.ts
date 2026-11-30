import { simpleMasterClient } from "./radiotherapy";
import type { PopulateVariable } from "../../fhir/populateCustomVariables";

// ---- 施設が定義する初期値式の変数(docs/features/templates.md「施設の変数」) ----

export type { PopulateVariable } from "../../fhir/populateCustomVariables";

export const populateVariableClient = simpleMasterClient<PopulateVariable>("/master/populate_variables");
