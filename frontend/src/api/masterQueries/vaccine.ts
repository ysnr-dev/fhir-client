import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  searchVaccineHotCodes,
  type VaccineProduct,
  type VaccineType,
  vaccineProductClient,
  vaccineTypeClient,
} from "../masterClient";
import { simpleMasterHooks } from "./radiotherapy";

// ---- 予防接種のワクチン種類と採用製品 ----

export const vaccineTypeHooks = simpleMasterHooks<VaccineType>("vaccine_types", vaccineTypeClient);

/** 登録フォーム・接種歴・定期検査の規則が使う種類(有効な行だけ、表示順。採用製品つき)。 */
export function useVaccineTypes(): VaccineType[] {
  return vaccineTypeHooks.useOptions().items;
}

/** 無効にした種類も含む全件。過去の接種記録の種類を引く確認(生ワクチンの間隔など)に使う。 */
export function useAllVaccineTypes() {
  return vaccineTypeHooks.useList();
}

/** 採用製品に足す候補(HOT コードマスタのワクチン)。 */
export function useVaccineHotCodes(salesName: string) {
  return useQuery({
    queryKey: ["master", "hot_codes", "vaccine", salesName],
    queryFn: () => searchVaccineHotCodes(salesName),
    placeholderData: keepPreviousData,
  });
}

export function useVaccineProductMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["master", "vaccine_types"] });
  return {
    add: useMutation({
      mutationFn: (payload: Pick<VaccineProduct, "vaccine_type_id" | "hot_code" | "name" | "manufacturer">) =>
        vaccineProductClient.create(payload),
      retry: false,
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: number) => vaccineProductClient.remove(id),
      retry: false,
      onSuccess: invalidate,
    }),
  };
}
