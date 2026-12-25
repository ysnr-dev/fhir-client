import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type DoseUnits,
  type MedicineDoseConversionMap,
} from "../../fhir/doseConversionHelpers";
import {
  createMedicineDoseConversion,
  deleteMedicineDoseConversion,
  fetchMedicineSubstitutes,
  fetchMedicineTypeOptions,
  fetchMedicineUsageCategories,
  generateMedicineDoseConversions,
  fetchYakkaCodes,
  type MedicineDoseConversion,
  type MedicineDoseConversionKind,
  type MedicineDoseConversionPayload,
  searchMedicineDoseConversions,
  searchMedicines,
  searchMedicineUsages,
  searchUnmappedMedicines,
  updateMedicineDoseConversion,
  type Medicine,
} from "../masterClient";

export interface MedicineUsageFilters {
  basicUsageCategory?: string;
  detailedUsageCategory?: string;
  timingCategory?: string;
  doseCount?: string;
}

export interface MedicineDoseConversionFilters {
  name?: string;
  source?: string;
  kind?: MedicineDoseConversionKind | "";
  dosageForm?: string;
  needsReview?: boolean;
}

export const MASTER_SEARCH_PER = 10;
// 採用薬は一覧を見渡して選ぶので、1 ページに多く出す。
const ADOPTED_MEDICINE_PER = 50;
// メンテ画面は一覧をじっくり見る画面なので検索モーダルより多く出す。
const DOSE_CONVERSION_PER = 20;
// 換算行と未紐付け一覧はどちらも generate / CRUD で同時に変わるのでまとめて破棄する。
const DOSE_CONVERSIONS_KEY = ["master", "medicine_dose_conversions"];

export interface MedicineSearchConditions {
  name: string;
  /** 薬効分類番号(YJ コードの上 4 桁)の先頭の桁。空なら絞らない。 */
  yakkoCode: string;
  /** 薬効分類の名称(部分一致)。空なら絞らない。 */
  yakkoName: string;
  page: number;
  /** 剤形区分("4"=注射薬 など)。 */
  dosageForm?: string;
  contrastMedium?: boolean;
  /** 一般名(【般】〜)を探す。 */
  generic?: boolean;
  /** 院内採用薬だけを探す。 */
  adopted?: boolean;
  /** この薬と同じ成分・投与経路の薬を、規格違いから並べる。 */
  similarTo?: string;
  /** この日(YYYY-MM-DD)に使える薬だけを探す。 */
  availableOn?: string;
}

export function useMedicineSearch(conditions: MedicineSearchConditions, enabled: boolean) {
  const { name, yakkoCode, yakkoName, page, dosageForm, contrastMedium, generic, adopted, similarTo, availableOn } =
    conditions;
  return useQuery({
    queryKey: [
      "master",
      "medicines",
      name,
      yakkoCode,
      yakkoName,
      dosageForm ?? "",
      contrastMedium ? "contrast" : "",
      generic ? "generic" : "",
      adopted ? "adopted" : "",
      similarTo ?? "",
      availableOn ?? "",
      page,
    ],
    queryFn: () =>
      searchMedicines({
        name: name || undefined,
        yakko_code: yakkoCode || undefined,
        yakko_name: yakkoName || undefined,
        dosage_form: dosageForm || undefined,
        contrast_medium: contrastMedium || undefined,
        generic: generic || undefined,
        adopted: adopted || undefined,
        similar_to: similarTo || undefined,
        available_on: availableOn || undefined,
        page,
        per: adopted ? ADOPTED_MEDICINE_PER : MASTER_SEARCH_PER,
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** 投与開始日に使えない薬の代替薬(医薬品コード → 代替薬)。処方の DO・セットの展開が開いたときに 1 度引く。 */
export function useMedicineSubstitutes(medicineCodes: string[], on: string, internal: boolean, enabled: boolean) {
  const codes = Array.from(new Set(medicineCodes)).sort();
  return useQuery({
    queryKey: ["master", "medicines", "substitutes", codes, on, internal],
    queryFn: () => fetchMedicineSubstitutes(codes, on, internal),
    enabled: enabled && codes.length > 0 && Boolean(on),
  });
}

// 薬効分類の選択プルダウン用（全件・薬効分類番号順）。変化しないので無期限キャッシュ。
export function useMedicineTypeOptions(enabled: boolean) {
  return useQuery({
    queryKey: ["master", "medicine_types", "options"],
    queryFn: fetchMedicineTypeOptions,
    staleTime: Infinity,
    enabled,
  });
}

export function useMedicineUsageSearch(
  usageName: string,
  filters: MedicineUsageFilters,
  page: number,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["master", "medicine_usages", usageName, filters, page],
    queryFn: () =>
      searchMedicineUsages({
        usage_name: usageName || undefined,
        basic_usage_category: filters.basicUsageCategory || undefined,
        detailed_usage_category: filters.detailedUsageCategory || undefined,
        timing_category: filters.timingCategory || undefined,
        dose_count: filters.doseCount || undefined,
        page,
        per: MASTER_SEARCH_PER,
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useMedicineUsageCategories(enabled: boolean) {
  return useQuery({
    queryKey: ["master", "medicine_usages", "categories"],
    queryFn: fetchMedicineUsageCategories,
    staleTime: Infinity,
    enabled,
  });
}

export function useMedicineDoseConversionSearch(
  filters: MedicineDoseConversionFilters,
  page: number,
) {
  return useQuery({
    queryKey: [...DOSE_CONVERSIONS_KEY, "list", filters, page],
    queryFn: () =>
      searchMedicineDoseConversions({
        name: filters.name || undefined,
        source: filters.source || undefined,
        kind: filters.kind || undefined,
        dosage_form: filters.dosageForm || undefined,
        needs_review: filters.needsReview || undefined,
        page,
        per: DOSE_CONVERSION_PER,
      }),
    placeholderData: keepPreviousData,
  });
}

// 換算行を1件も持たない医薬品の一覧（手動メンテの対象）。
export function useUnmappedMedicineSearch(
  filters: MedicineDoseConversionFilters,
  page: number,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...DOSE_CONVERSIONS_KEY, "unmapped", filters, page],
    queryFn: () =>
      searchUnmappedMedicines({
        name: filters.name || undefined,
        dosage_form: filters.dosageForm || undefined,
        kind: filters.kind || undefined,
        page,
        per: DOSE_CONVERSION_PER,
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useGenerateMedicineDoseConversions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: generateMedicineDoseConversions,
    retry: false,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DOSE_CONVERSIONS_KEY });
    },
  });
}

export function useCreateMedicineDoseConversion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: MedicineDoseConversionPayload) => createMedicineDoseConversion(payload),
    retry: false,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DOSE_CONVERSIONS_KEY });
    },
  });
}

export function useUpdateMedicineDoseConversion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: number;
      payload: Partial<MedicineDoseConversionPayload>;
    }) => updateMedicineDoseConversion(id, payload),
    retry: false,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DOSE_CONVERSIONS_KEY });
    },
  });
}

export function useDeleteMedicineDoseConversion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteMedicineDoseConversion(id),
    retry: false,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DOSE_CONVERSIONS_KEY });
    },
  });
}

/** レセプト電算コード → 薬価基準コード(`fetchYakkaCodes`)。コードが無ければ引かない。 */
export function useYakkaCodes(medicineCodes: string[]) {
  const codes = Array.from(new Set(medicineCodes)).sort();
  return useQuery({
    queryKey: ["master", "medicines", "yakka-codes", codes],
    queryFn: () => fetchYakkaCodes(codes),
    staleTime: Infinity,
    enabled: codes.length > 0,
  });
}

/**
 * 造影剤区分を持つ医薬品(造影剤と補助剤)の全件。放射線オーダーの造影剤アレルギーの照合に使う。
 * 200 件ほどなのでページを辿って読み切る。
 */
export function useContrastMedicines(enabled: boolean) {
  return useQuery({
    queryKey: ["master", "medicines", "contrast-all"],
    queryFn: async () => {
      const per = 100;
      const items: Medicine[] = [];
      for (let page = 1; ; page++) {
        const result = await searchMedicines({ contrast_medium: true, page, per });
        items.push(...result.items);
        if (items.length >= result.total || result.items.length < per) break;
      }
      return items;
    },
    staleTime: Infinity,
    enabled,
  });
}

/** 医薬品の換算行を全件読む(1 薬に力価・容量・包装単位の行があり、薬の数より多い)。 */
async function fetchDoseConversions(codes: string[]): Promise<MedicineDoseConversion[]> {
  const per = 100;
  const items: MedicineDoseConversion[] = [];
  for (let page = 1; ; page++) {
    const result = await searchMedicineDoseConversions({ medicine_code: codes.join(","), page, per });
    items.push(...result.items);
    if (items.length >= result.total || result.items.length < per) break;
  }
  return items;
}

/**
 * 医薬品コード → 入力単位(mg・g・mL…)→ 1 [薬価算定単位] あたりの量と、薬価算定単位。
 * 化学療法の投与量(mg/m² から出した mg)を製剤数に直す払出、注射の総投与量・経過表の
 * 水分出納(製剤数・力価 → mL)が使う。mL 行も含めて全単位を引く。
 */
export function useMedicineDoseFactors(medicineCodes: string[]) {
  const codes = Array.from(new Set(medicineCodes)).sort();

  return useQuery({
    queryKey: ["master", "medicine_dose_conversions", "all-units", codes],
    queryFn: async (): Promise<MedicineDoseConversionMap> => {
      const factors = new Map<string, Map<string, number>>();
      const packUnits = new Map<string, string>();
      const packageUnits = new Map<string, Set<string>>();
      for (const row of await fetchDoseConversions(codes)) {
        const factor = Number(row.factor);
        if (!(factor > 0)) continue;
        const byUnit = factors.get(row.medicine_code) ?? new Map<string, number>();
        byUnit.set(row.from_unit, factor);
        factors.set(row.medicine_code, byUnit);
        if (row.to_unit) packUnits.set(row.medicine_code, row.to_unit);
        if (row.kind === "package") {
          packageUnits.set(row.medicine_code, (packageUnits.get(row.medicine_code) ?? new Set()).add(row.from_unit));
        }
      }
      return { factors, packUnits, packageUnits };
    },
    staleTime: Infinity,
    enabled: codes.length > 0,
  });
}

/** useMedicineDoseUnits の中身。選んだ直後の薬の単位を、フォームの読み込みを待たずに引くときにも使う。 */
export async function fetchMedicineDoseUnits(codes: string[]): Promise<Map<string, DoseUnits>> {
  const byCode = new Map<string, DoseUnits>();
  for (const row of await fetchDoseConversions(codes)) {
    const factor = Number(row.factor);
    const kind = row.kind;
    if (!(factor > 0) || kind === "identity") continue;
    const entry = byCode.get(row.medicine_code) ?? { packUnit: row.to_unit, units: new Map() };
    entry.units.set(row.from_unit, { factor, kind });
    byCode.set(row.medicine_code, entry);
  }
  return byCode;
}

/**
 * 医薬品コード → 処方・注射の用量に選べる単位(力価・容量・包装単位)。薬価算定単位のほかに
 * 換算行を持たない医薬品は入らない(薬価算定単位だけで入れる)。
 */
export function useMedicineDoseUnits(medicineCodes: string[]) {
  const codes = Array.from(new Set(medicineCodes)).sort();

  return useQuery({
    queryKey: ["master", "medicine_dose_conversions", "dose-units", codes],
    queryFn: () => fetchMedicineDoseUnits(codes),
    staleTime: Infinity,
    enabled: codes.length > 0,
  });
}

// 検体検査オーダーのマスタ群 ------------------------------------------------

// オーダー項目・パネル構成は同じ詳細画面で同時に変わるのでまとめて破棄する。
export const LAB_ORDER_ITEMS_KEY = ["master", "lab_order_items"];
export const LAB_RESULT_ITEMS_KEY = ["master", "lab_result_items"];
export const LAB_SPECIMENS_KEY = ["master", "lab_specimens"];
export const LAB_CONTAINERS_KEY = ["master", "lab_containers"];
