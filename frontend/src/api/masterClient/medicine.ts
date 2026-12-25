import { buildError, masterFetch, type MasterSearchResult } from "./core";
import { ruleCodeKind, type RuleCodeKind } from "../../fhir/ingredientIndex";
import { DOSE_CONVERSIONS_PATH } from "./ctcae";

export interface Medicine {
  id: number;
  medicine_code: string;
  name: string;
  name_kana: string | null;
  unit_code: string | null;
  unit_name: string | null;
  dosage_form: string | null;
  // 注射容量(mL)。注射薬でも大半は "0"(アンプル・粉末製剤)で、未設定と区別できない。
  injection_volume: string | null;
  yakka_code: string | null;
  price: string | null;
  generic_name_description: string | null;
  abolished_on: string | null;
  // 薬効分類（YJコード上4桁 = 薬効分類番号）。検索APIが JOIN で付与する。
  yakko_code: string | null;
  yakko_name: string | null;
  // 個別医薬品コード（YJコード）。検索APIが HOTコードマスタから付与する。
  yj_code: string | null;
  // 規制区分(0:該当しない 1:麻薬 2:毒薬 3:覚醒剤原料 5:向精神薬)。薬剤の印に使う。
  narcotic_category?: string | null;
  // 生物由来製品(1:該当)。
  biological_product_flag?: string | null;
  // 造影剤区分(0:該当しない 1:造影剤 2:造影の補助剤)。
  contrast_medium_category?: string | null;
  // 一般名処方(【般】〜)の候補。true のとき medicine_code はレセプト電算コードでは
  // なく一般名処方コード、name は一般名記載になる。銘柄検索の結果には付かない。
  generic?: boolean;
  // 院内フォーミュラリの推奨順位(1=第一選択)と群名。検索APIが付与する。載っていなければ null。
  formulary_rank?: number | null;
  formulary_group_name?: string | null;
  // 包装単位(枚・本など)。投与量換算マスタに包装単位の行がある薬に検索APIが付与する。用量の単位の初期値。
  package_unit?: string | null;
}

export interface MedicineType {
  id: number;
  code: string;
  name: string | null;
}

export type MedicineDoseConversionKind = "potency" | "volume" | "package" | "identity";

// 投与量の入力単位 → 医薬品マスタの薬価算定単位への換算。
// 入力値 ÷ factor = to_unit での数量（例: factor=20, to_unit="管" なら 20mL が 1管）。
export interface MedicineDoseConversion {
  id: number;
  medicine_code: string;
  from_unit: string;
  // decimal は JSON では文字列で返る。
  factor: string;
  to_unit: string;
  // explicit=規格単位に力価量が明示 / from_percent=濃度%から算出 /
  // volume=規格単位の容量から / identity=薬価算定単位が量そのもの / manual=手動登録
  source: string;
  // potency=力価 / volume=容量(mL) / package=包装単位(枚・本など) / identity=薬価算定単位そのもの
  kind: MedicineDoseConversionKind;
  needs_review: boolean;
  note: string | null;
  // 以下は一覧APIが医薬品マスタ・HOTコードマスタから JOIN で付与する。
  medicine_name: string | null;
  medicine_unit_name: string | null;
  dosage_form: string | null;
  standard_unit: string | null;
}

// 換算行を1件も持たない医薬品（手動メンテの対象）。
export interface UnmappedMedicine {
  id: number;
  medicine_code: string;
  name: string;
  unit_name: string | null;
  dosage_form: string | null;
  yakka_code: string | null;
  // HOTコードマスタの規格単位。空なら自動生成の材料そのものが無い。
  standard_unit: string | null;
}

export interface MedicineDoseConversionPayload {
  medicine_code: string;
  from_unit: string;
  factor: number;
  to_unit?: string | null;
  /** 省くと単位の表記から決まる(mL は容量、ほかは力価)。 */
  kind?: MedicineDoseConversionKind;
  note?: string | null;
  needs_review?: boolean;
}

export interface MedicineDoseConversionGenerateResult {
  created: number;
  medicines: number;
  skipped: number;
  unmapped: number;
  needs_review: number;
  /** 既存の医薬品に後から足した mL 行の数(点滴の総投与量を出すための補完)。 */
  volume_filled: number;
  /** 薬価算定単位の言い換え(瓶 → 本)で足した包装単位の行の数。 */
  package_filled: number;
}

export interface MedicineUsage {
  id: number;
  usage_code: string;
  basic_usage_category_code: string | null;
  basic_usage_category: string | null;
  detailed_usage_category_code: string | null;
  detailed_usage_category: string | null;
  timing_category_code: string | null;
  timing_category: string | null;
  usage_name: string;
}

export async function searchMedicines(params: {
  name?: string;
  /** レセプト電算コード(generic なら一般名処方コード)の完全一致。カンマ区切りで複数指定できる。 */
  medicine_code?: string;
  /** 薬効分類番号の先頭 1〜4 桁。 */
  yakko_code?: string;
  /** 薬効分類の名称(部分一致)。 */
  yakko_name?: string;
  dosage_form?: string;
  /** true なら造影剤とその補助剤(発泡顆粒・腸管洗浄剤)だけ。放射線検査で使う。 */
  contrast_medium?: boolean;
  /** true なら銘柄ではなく一般名処方(【般】〜)の候補を返す。院外処方の一般名処方で使う。 */
  generic?: boolean;
  /** 院内採用薬(薬剤付加情報)だけに絞る。 */
  adopted?: boolean;
  /** この薬(レセプト電算コードか一般名処方コード)と同じ成分・投与経路の薬に絞り、規格違いから並べる。 */
  similar_to?: string;
  /** この日(YYYY-MM-DD)にもう使えない薬(廃止・経過措置の期限切れ)を外す。オーダーの投与開始日を渡す。 */
  available_on?: string;
  page?: number;
  per?: number;
}): Promise<MasterSearchResult<Medicine>> {
  const search = new URLSearchParams();
  if (params.name) search.set("name", params.name);
  if (params.medicine_code) search.set("medicine_code", params.medicine_code);
  if (params.yakko_code) search.set("yakko_code", params.yakko_code);
  if (params.yakko_name) search.set("yakko_name", params.yakko_name);
  if (params.dosage_form) search.set("dosage_form", params.dosage_form);
  if (params.contrast_medium) search.set("contrast_medium", "true");
  if (params.generic) search.set("generic", "true");
  if (params.adopted) search.set("adopted", "true");
  if (params.similar_to) search.set("similar_to", params.similar_to);
  if (params.available_on) search.set("available_on", params.available_on);
  if (params.page) search.set("page", String(params.page));
  if (params.per) search.set("per", String(params.per));

  const res = await masterFetch(`/master/medicines?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MasterSearchResult<Medicine>;
}

/** 使えなくなった薬の置き換え先。reason は採用中止日を迎えた(discontinued)か、医薬品の廃止日を過ぎた(abolished)か。 */
export interface MedicineSubstitute {
  reason: "discontinued" | "abolished";
  medicine: Medicine;
}

/**
 * 投与開始日(on)に使えない薬の代替薬(薬剤付加情報)。置き換える薬だけが 医薬品コード → 代替薬 で返る。
 * internal は院内で調剤するオーダーか(真なら採用中止日も見る)。
 */
export async function fetchMedicineSubstitutes(
  medicineCodes: string[],
  on: string,
  internal: boolean,
): Promise<Map<string, MedicineSubstitute>> {
  const search = new URLSearchParams({ medicine_code: medicineCodes.join(","), on });
  if (internal) search.set("internal", "true");
  const res = await masterFetch(`/master/medicines/substitutes?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return new Map(Object.entries((await res.json()) as Record<string, MedicineSubstitute>));
}

const YAKKA_LOOKUP_CHUNK = 100;

/**
 * レセプト電算コード → 薬価基準コード。保存済みのオーダーは YJ コードを持たない薬
 * (統一名収載品など)の成分が分からないので、医薬品マスタを引き直して補う。
 * マスタに無いコードは入らない。
 */
export async function fetchYakkaCodes(medicineCodes: string[]): Promise<Map<string, string>> {
  const codes = Array.from(new Set(medicineCodes.filter(Boolean)));
  const map = new Map<string, string>();
  for (let i = 0; i < codes.length; i += YAKKA_LOOKUP_CHUNK) {
    const chunk = codes.slice(i, i + YAKKA_LOOKUP_CHUNK);
    const result = await searchMedicines({ medicine_code: chunk.join(","), per: YAKKA_LOOKUP_CHUNK });
    for (const medicine of result.items) {
      if (medicine.yakka_code) map.set(medicine.medicine_code, medicine.yakka_code);
    }
  }
  return map;
}

/**
 * 薬の群に当たる医薬品コード(廃止された薬も含む)。群は薬効分類(YJ コードの先頭 2〜4 桁)・ATC 分類・
 * 成分(`I` + 成分の ID)・薬剤群(`G:` + 群のコード)のどれでも書け、和をとる。データ抽出の「薬の群で指定」を
 * 実行時に展開する。
 */
export async function fetchMedicineCodesByClass(classCodes: string[]): Promise<string[]> {
  const byKind: Record<RuleCodeKind, string[]> = { yj: [], atc: [], ingredient: [], group: [] };
  for (const code of classCodes) byKind[ruleCodeKind(code)].push(code);
  const search = new URLSearchParams();
  if (byKind.yj.length > 0) search.set("yakko_prefix", byKind.yj.join(","));
  if (byKind.atc.length > 0) search.set("atc_prefix", byKind.atc.join(","));
  if (byKind.ingredient.length > 0) {
    search.set("ingredient_id", byKind.ingredient.map((code) => code.slice(1)).join(","));
  }
  if (byKind.group.length > 0) search.set("drug_group", byKind.group.map((code) => code.slice(2)).join(","));
  const res = await masterFetch(`/master/medicines/codes?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return ((await res.json()) as { codes: string[] }).codes;
}

// 薬効分類の選択プルダウン用。全件を薬効分類番号順で返す（ページングなし）。
export async function fetchMedicineTypeOptions(): Promise<MedicineType[]> {
  const res = await masterFetch("/master/medicine_types/options");
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MedicineType[];
}

export async function searchMedicineUsages(params: {
  /** 用法コードの完全一致。 */
  usage_code?: string;
  usage_name?: string;
  basic_usage_category?: string;
  detailed_usage_category?: string;
  timing_category?: string;
  dose_count?: string;
  page?: number;
  per?: number;
}): Promise<MasterSearchResult<MedicineUsage>> {
  const search = new URLSearchParams();
  if (params.usage_code) search.set("usage_code", params.usage_code);
  if (params.usage_name) search.set("usage_name", params.usage_name);
  if (params.basic_usage_category) search.set("basic_usage_category", params.basic_usage_category);
  if (params.detailed_usage_category)
    search.set("detailed_usage_category", params.detailed_usage_category);
  if (params.timing_category) search.set("timing_category", params.timing_category);
  if (params.dose_count) search.set("dose_count", params.dose_count);
  if (params.page) search.set("page", String(params.page));
  if (params.per) search.set("per", String(params.per));

  const res = await masterFetch(`/master/medicine_usages?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MasterSearchResult<MedicineUsage>;
}

export interface MedicineUsageCategories {
  basic_usage_categories: string[];
  detailed_usage_categories: string[];
  timing_categories: string[];
  dose_counts: string[];
}

export async function fetchMedicineUsageCategories(): Promise<MedicineUsageCategories> {
  const res = await masterFetch("/master/medicine_usages/categories");
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MedicineUsageCategories;
}

// 検査項目選択モーダルの段階的絞り込み(区分名称 → 大項目 → 材料 → 測定法)。
export interface JlacItemDrilldown {
  category_name?: string;
  major_item?: string;
  jlac11_specimen?: string;
  jlac11_method?: string;
}

export function appendDrilldown(search: URLSearchParams, drilldown: JlacItemDrilldown): void {
  if (drilldown.category_name) search.set("category_name", drilldown.category_name);
  if (drilldown.major_item) search.set("major_item", drilldown.major_item);
  if (drilldown.jlac11_specimen) search.set("jlac11_specimen", drilldown.jlac11_specimen);
  if (drilldown.jlac11_method) search.set("jlac11_method", drilldown.jlac11_method);
}

export async function searchMedicineDoseConversions(params: {
  name?: string;
  /** 医薬品コード。カンマ区切りで複数指定できる。 */
  medicine_code?: string;
  from_unit?: string;
  source?: string;
  kind?: MedicineDoseConversionKind;
  dosage_form?: string;
  needs_review?: boolean;
  page?: number;
  per?: number;
}): Promise<MasterSearchResult<MedicineDoseConversion>> {
  const search = new URLSearchParams();
  if (params.name) search.set("name", params.name);
  if (params.medicine_code) search.set("medicine_code", params.medicine_code);
  if (params.from_unit) search.set("from_unit", params.from_unit);
  if (params.source) search.set("source", params.source);
  if (params.kind) search.set("kind", params.kind);
  if (params.dosage_form) search.set("dosage_form", params.dosage_form);
  if (params.needs_review) search.set("needs_review", "true");
  if (params.page) search.set("page", String(params.page));
  if (params.per) search.set("per", String(params.per));

  const res = await masterFetch(`${DOSE_CONVERSIONS_PATH}?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MasterSearchResult<MedicineDoseConversion>;
}

export async function searchUnmappedMedicines(params: {
  name?: string;
  dosage_form?: string;
  /** 指定すると、その種類の換算行を持たない医薬品を返す。 */
  kind?: MedicineDoseConversionKind;
  page?: number;
  per?: number;
}): Promise<MasterSearchResult<UnmappedMedicine>> {
  const search = new URLSearchParams();
  if (params.name) search.set("name", params.name);
  if (params.dosage_form) search.set("dosage_form", params.dosage_form);
  if (params.kind) search.set("kind", params.kind);
  if (params.page) search.set("page", String(params.page));
  if (params.per) search.set("per", String(params.per));

  const res = await masterFetch(`${DOSE_CONVERSIONS_PATH}/unmapped?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MasterSearchResult<UnmappedMedicine>;
}

// 未紐付けの医薬品にだけ換算行を作る。既存行（手動メンテ分を含む）は上書きしない。
export async function generateMedicineDoseConversions(): Promise<MedicineDoseConversionGenerateResult> {
  const res = await masterFetch(`${DOSE_CONVERSIONS_PATH}/generate`, { method: "POST" });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MedicineDoseConversionGenerateResult;
}

export async function createMedicineDoseConversion(
  payload: MedicineDoseConversionPayload,
): Promise<MedicineDoseConversion> {
  const res = await masterFetch(DOSE_CONVERSIONS_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MedicineDoseConversion;
}

export async function updateMedicineDoseConversion(
  id: number,
  payload: Partial<MedicineDoseConversionPayload>,
): Promise<MedicineDoseConversion> {
  const res = await masterFetch(`${DOSE_CONVERSIONS_PATH}/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MedicineDoseConversion;
}

export async function deleteMedicineDoseConversion(id: number): Promise<void> {
  const res = await masterFetch(`${DOSE_CONVERSIONS_PATH}/${id}`, { method: "DELETE" });
  if (!res.ok) throw await buildError(res);
}
