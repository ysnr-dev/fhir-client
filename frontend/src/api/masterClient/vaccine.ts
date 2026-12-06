import { buildError, masterFetch, type MasterSearchResult } from "./core";
import { simpleMasterClient, type SimpleMasterRow } from "./radiotherapy";

// ---- 予防接種のワクチン種類と採用製品(docs/immunization-design.md §3) ----

export const VACCINE_PROGRAMS = ["routine-a", "routine-b", "temporary", "voluntary"] as const;
export type VaccineProgram = (typeof VACCINE_PROGRAMS)[number];

/** 種類ごとに施設が採用している製品。name・manufacturer は HOT コードマスタの写し。 */
export interface VaccineProduct {
  id: number;
  vaccine_type_id: number;
  /** HOT9。 */
  hot_code: string;
  name: string;
  manufacturer: string | null;
  enabled: boolean;
  display_order: number | null;
}

export interface VaccineType extends SimpleMasterRow {
  /** 登録フォームの初期値(接種区分・経路・接種量)。 */
  program: VaccineProgram | null;
  route: string | null;
  dose_ml: number | null;
  /** 標準の回数。 */
  doses: number | null;
  /** 年ごとに打つ種類(接種回数を通し番号にしない)。 */
  seasonal: boolean;
  /** 次の接種までの標準の間隔(日)。次回接種予定日の初期値に使う。 */
  interval_days: number | null;
  /** 注射の生ワクチン(次の注射の生ワクチンまで 27 日以上あける確認の対象)。 */
  live: boolean;
  /** 標準の接種時期(月齢。両端を含む)。接種スケジュール表に塗る。 */
  age_from_months: number | null;
  age_to_months: number | null;
  products: VaccineProduct[];
}

export const vaccineTypeClient = simpleMasterClient<VaccineType>("/master/vaccine_types");

type VaccineProductPayload = Pick<VaccineProduct, "vaccine_type_id" | "hot_code" | "name" | "manufacturer">;

export const vaccineProductClient = {
  async create(payload: VaccineProductPayload): Promise<VaccineProduct> {
    const res = await masterFetch("/master/vaccine_products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await buildError(res);
    return (await res.json()) as VaccineProduct;
  },
  async remove(id: number): Promise<void> {
    const res = await masterFetch(`/master/vaccine_products/${id}`, { method: "DELETE" });
    if (!res.ok) throw await buildError(res);
  },
};

/** HOT コードマスタのワクチン(採用製品に足す候補)。 */
export interface VaccineHotCode {
  id: number;
  hot_code: string;
  sales_name: string;
  standard_unit: string | null;
  manufacturer: string | null;
}

/** HOT コードマスタのうちワクチン・トキソイド・混合製剤を販売名で探す。 */
export async function searchVaccineHotCodes(salesName: string): Promise<MasterSearchResult<VaccineHotCode>> {
  const search = new URLSearchParams({ vaccine: "true", per: "50" });
  if (salesName) search.set("sales_name", salesName);
  const res = await masterFetch(`/master/hot_codes?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MasterSearchResult<VaccineHotCode>;
}
