import { buildError, masterFetch, type MasterSearchResult } from "./core";

// ---- 国公費マスタ・地単公費マスタ(医療費助成の制度マスタ) ----
//
// 配布 CSV の項目をそのまま持つ参照表。コード値・金額・日付(YYYYMMDD)は配布どおりの文字列で、
// 値の無い項目は空文字。ここには公費・医療費助成の登録で使う項目だけを書く。

/** 国公費マスタ(国の公費負担医療の制度)の 1 行。 */
export interface NationalPublicExpense {
  id: number;
  law_number: string;
  /** 給付・事業名。 */
  name: string;
  inpatient: string;
  outpatient: string;
  dietary_range: string;
  /** 助成方法(1: 現物給付、2: 償還払い)。 */
  subsidy_method: string;
  /** 医療保険の負担割合が 3 割・2 割・1 割のときの本人負担割合(%)。 */
  patient_ratio_30: string;
  patient_ratio_20: string;
  patient_ratio_10: string;
  income_segment: string;
  high_cost_long_term: string;
  severe_patient: string;
  severe_continuous: string;
  ventilator: string;
  borderline: string;
  /** 所得額による上限の有無。 */
  income_limit: string;
  limit_amount: string;
  per_diem: string;
  limit_note: string;
  other_limit_note: string;
  /** 上限額管理票の有無。 */
  limit_sheet: string;
  count_sheet: string;
  special_calc: string;
}

/** 地単公費マスタ(自治体の医療費助成の制度)の 1 行。 */
export interface RegionalPublicExpense {
  id: number;
  name: string;
  prefecture_code: string;
  city_code: string;
  payer_number: string;
  subdivision_code: string;
  age_from_basis: string;
  age_from: string;
  age_until_basis: string;
  age_until: string;
  inpatient: string;
  outpatient: string;
  social_insurance: string;
  national_insurance: string;
  late_elderly: string;
  single_parent_target: string;
  income_segment: string;
  income_segment_name: string;
  high_cost_long_term: string;
  severe_patient: string;
  severe_continuous: string;
  ventilator: string;
  schooling: string;
  multi_child: string;
  multi_child_count: string;
  multi_child_order: string;
  scope_combination: string;
  scope_and_items: string;
  scope_or_items: string;
  /** 0: 助成条件(公費が負担する分)、1: 自己負担条件(患者が負担する分)。 */
  condition_kind: string;
  first_visit_only: string;
  first_admission_only: string;
  admission_month_from: string;
  admission_month_to: string;
  visit_count_from: string;
  visit_count_to: string;
  inpatient_range: string;
  inpatient_fixed_amount: string;
  inpatient_ratio: string;
  outpatient_range: string;
  outpatient_fixed_amount: string;
  outpatient_ratio: string;
  dietary_range: string;
  /** 0: 公費負担上限額、1: 自己負担上限額。 */
  limit_kind: string;
  /** 入院分と外来分の上限額を合算するか。合算するときは外来分の欄に入る。 */
  limit_combined: string;
  inpatient_limit_per_day: string;
  inpatient_day_from: string;
  inpatient_day_to: string;
  inpatient_limit_per_month: string;
  inpatient_limit_per_month_multiple: string;
  outpatient_limit_per_visit: string;
  outpatient_visit_limit_count: string;
  outpatient_limit_per_day: string;
  outpatient_day_limit_count: string;
  outpatient_limit_per_month: string;
  outpatient_limit_per_month_multiple: string;
  dietary_limit_per_day: string;
  dietary_limit_per_month: string;
}

export interface PublicExpenseLookupParams {
  payerNumber: string;
  /** 制度が有効かを見る日(YYYY-MM-DD)。 */
  on: string;
  /** 患者の生年月日。地単公費の年齢の条件に使う。 */
  birthDate?: string;
}

async function lookup<T>(path: string, params: PublicExpenseLookupParams): Promise<T[]> {
  const search = new URLSearchParams({ payer_number: params.payerNumber, on: params.on });
  if (params.birthDate) search.set("birth_date", params.birthDate);

  const res = await masterFetch(`${path}?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return ((await res.json()) as MasterSearchResult<T>).items;
}

/** 公費負担者番号に当たる国公費マスタの行。 */
export function lookupNationalPublicExpenses(params: PublicExpenseLookupParams) {
  return lookup<NationalPublicExpense>("/master/national_public_expenses", params);
}

/** 公費負担者番号に当たる地単公費マスタの行。 */
export function lookupRegionalPublicExpenses(params: PublicExpenseLookupParams) {
  return lookup<RegionalPublicExpense>("/master/regional_public_expenses", params);
}
