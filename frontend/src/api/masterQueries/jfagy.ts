import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { searchJfagyAllergens, searchJfagyDrugs } from "../masterClient";
import { MASTER_SEARCH_PER } from "./medicine";

export interface JfagyAllergenFilters {
  // 領域(F:食品、M:医薬品、N:非食品・非医薬品)
  domain?: string;
  // 階層プレフィックス(例: J9FA=農産食品の配下)
  codePrefix?: string;
  // 主要品目(MAINFLAG=1)のみ
  mainOnly?: boolean;
}

// アレルゲン選択は結果を木で並べるので、ページの区切りで枝が切れにくいよう 1 ページを API の上限まで取る。
const JFAGY_ALLERGEN_TREE_PER = 100;

export function useJfagyAllergenSearch(
  name: string,
  filters: JfagyAllergenFilters,
  page: number,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["master", "jfagy_allergens", name, filters, page],
    queryFn: () =>
      searchJfagyAllergens({
        name: name || undefined,
        domain: filters.domain || undefined,
        code_prefix: filters.codePrefix || undefined,
        main_only: filters.mainOnly || undefined,
        page,
        per: JFAGY_ALLERGEN_TREE_PER,
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useJfagyDrugSearch(name: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: ["master", "jfagy_drugs", name, page],
    queryFn: () => searchJfagyDrugs({ name: name || undefined, page, per: MASTER_SEARCH_PER }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

// 分類の木の群。レベル2(食品の群・非食品の群)を表示順のまま全件取得する。
export function useJfagyAllergenGroups(enabled: boolean) {
  return useQuery({
    queryKey: ["master", "jfagy_allergens", "groups"],
    queryFn: () => searchJfagyAllergens({ level: "2", per: 100 }),
    staleTime: Infinity,
    enabled,
  });
}

// 分類の木で群を開いたときの種類。群(先頭4桁)の配下のレベル3を表示順のまま取得する。
export function useJfagyAllergenKinds(groupPrefix: string, enabled: boolean) {
  return useQuery({
    queryKey: ["master", "jfagy_allergens", "kinds", groupPrefix],
    queryFn: () => searchJfagyAllergens({ code_prefix: groupPrefix, level: "3", per: 100 }),
    staleTime: Infinity,
    enabled,
  });
}
