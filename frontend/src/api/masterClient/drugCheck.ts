import { buildError, masterFetch } from "./core";

// 薬剤チェックの施設マスタ(相互作用・用量と患者条件・病名・注射の配合変化と投与経路)。docs/drug-check-master-design.md
// 薬は成分マスタの成分(`I` + 成分の ID)か、YJ コードの先頭 4〜7 桁(7 桁 = 成分、4 桁 = 薬効分類)で指す。

export type DrugCheckSeverity = "contraindicated" | "caution";

export interface DrugInteraction {
  id: number;
  code_a: string;
  name_a: string;
  code_b: string;
  name_b: string;
  severity: DrugCheckSeverity;
  // 機序・症状・対処。
  note: string | null;
}

export type DrugInteractionPayload = Omit<DrugInteraction, "id">;

export interface DrugDoseRule {
  id: number;
  code: string;
  name: string;
  // 剤形区分(1:内用 4:注射 6:外用)。null ならすべての剤形。
  dosage_form: string | null;
  // 年齢 age_from 歳以上 age_to 歳未満。
  age_from: number | null;
  age_to: number | null;
  // 腎機能 renal_index が renal_below 未満。decimal は JSON では文字列で返る。
  renal_index: "egfr" | "ccr" | null;
  renal_below: string | null;
  max_single_dose: string | null;
  max_daily_dose: string | null;
  dose_unit: string | null;
  // 1 回量・1 日量・投与速度の上限が体重 1 kg あたり。
  per_kg: boolean;
  // 生涯の累積投与量の上限。化学療法の適用・次クール登録でだけ比べる(docs/chemo-regimen-design.md §8.23)。
  max_cumulative_dose: string | null;
  // 累積の上限が体表面積 1 m² あたり。
  cumulative_per_bsa: boolean;
  // 注射の投与速度の上限(dose_unit / 時)。per_kg なら体重 1 kg あたり。
  max_rate: string | null;
  // 注射の濃度の上限(dose_unit / concentration_per)。
  max_concentration: string | null;
  concentration_per: "L" | "mL" | null;
  // 投与日数の上限。処方の日数を持つ内服と比べる。
  max_days: number | null;
  severity: DrugCheckSeverity;
  message: string | null;
}

export type DrugDoseRulePayload = Omit<
  DrugDoseRule,
  "id" | "renal_below" | "max_single_dose" | "max_daily_dose" | "max_cumulative_dose" | "max_rate" | "max_concentration"
> & {
  renal_below: number | null;
  max_single_dose: number | null;
  max_daily_dose: number | null;
  max_cumulative_dose: number | null;
  max_rate: number | null;
  max_concentration: number | null;
};

/** 病名と薬の禁忌・注意。病名は ICD-10 の先頭 3〜5 文字(点なし)の前方一致。 */
export interface DrugDiseaseRule {
  id: number;
  code: string;
  name: string;
  disease_code: string;
  disease_name: string;
  severity: DrugCheckSeverity;
  note: string | null;
}

export type DrugDiseaseRulePayload = Omit<DrugDiseaseRule, "id">;

/** 注射の配合変化。同じ RP に入れたときだけ当てる。形は相互作用と同じで、note は変化・対処。 */
export type DrugIncompatibility = DrugInteraction;
export type DrugIncompatibilityPayload = DrugInteractionPayload;

/** 注射で投与できない・注意する経路。 */
export interface DrugRouteRule {
  id: number;
  code: string;
  name: string;
  // 投与経路のコード(IV は静脈内すべて)か `IV:one-shot`(静脈内のワンショットだけ)。
  routes: string[];
  severity: DrugCheckSeverity;
  note: string | null;
}

export type DrugRouteRulePayload = Omit<DrugRouteRule, "id">;

const INTERACTIONS_PATH = "/master/drug_interactions";
const INCOMPATIBILITIES_PATH = "/master/drug_incompatibilities";
const ROUTE_RULES_PATH = "/master/drug_route_rules";
const DOSE_RULES_PATH = "/master/drug_dose_rules";
const DISEASE_RULES_PATH = "/master/drug_disease_rules";

const JSON_HEADERS = { "Content-Type": "application/json" };

async function fetchAll<T>(path: string, q?: string): Promise<T[]> {
  const search = new URLSearchParams();
  if (q) search.set("q", q);
  const res = await masterFetch(`${path}?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as T[];
}

async function save<T>(path: string, id: number | undefined, payload: unknown): Promise<T> {
  const res = await masterFetch(id ? `${path}/${id}` : path, {
    method: id ? "PATCH" : "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as T;
}

async function remove(path: string, id: number): Promise<void> {
  const res = await masterFetch(`${path}/${id}`, { method: "DELETE" });
  if (!res.ok) throw await buildError(res);
}

export const fetchDrugInteractions = (q?: string) => fetchAll<DrugInteraction>(INTERACTIONS_PATH, q);
export const saveDrugInteraction = (id: number | undefined, payload: DrugInteractionPayload) =>
  save<DrugInteraction>(INTERACTIONS_PATH, id, payload);
export const deleteDrugInteraction = (id: number) => remove(INTERACTIONS_PATH, id);

export const fetchDrugDoseRules = (q?: string) => fetchAll<DrugDoseRule>(DOSE_RULES_PATH, q);
export const saveDrugDoseRule = (id: number | undefined, payload: DrugDoseRulePayload) =>
  save<DrugDoseRule>(DOSE_RULES_PATH, id, payload);
export const deleteDrugDoseRule = (id: number) => remove(DOSE_RULES_PATH, id);

export const fetchDrugDiseaseRules = (q?: string) => fetchAll<DrugDiseaseRule>(DISEASE_RULES_PATH, q);
export const saveDrugDiseaseRule = (id: number | undefined, payload: DrugDiseaseRulePayload) =>
  save<DrugDiseaseRule>(DISEASE_RULES_PATH, id, payload);
export const deleteDrugDiseaseRule = (id: number) => remove(DISEASE_RULES_PATH, id);

export const fetchDrugIncompatibilities = (q?: string) => fetchAll<DrugIncompatibility>(INCOMPATIBILITIES_PATH, q);
export const saveDrugIncompatibility = (id: number | undefined, payload: DrugIncompatibilityPayload) =>
  save<DrugIncompatibility>(INCOMPATIBILITIES_PATH, id, payload);
export const deleteDrugIncompatibility = (id: number) => remove(INCOMPATIBILITIES_PATH, id);

export const fetchDrugRouteRules = (q?: string) => fetchAll<DrugRouteRule>(ROUTE_RULES_PATH, q);
export const saveDrugRouteRule = (id: number | undefined, payload: DrugRouteRulePayload) =>
  save<DrugRouteRule>(ROUTE_RULES_PATH, id, payload);
export const deleteDrugRouteRule = (id: number) => remove(ROUTE_RULES_PATH, id);
