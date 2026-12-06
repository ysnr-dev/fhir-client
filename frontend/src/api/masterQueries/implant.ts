import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  implantProductClient,
  implantTypeClient,
  type ImplantProduct,
  type ImplantProductPayload,
  type ImplantType,
} from "../masterClient";
import { simpleMasterHooks } from "./radiotherapy";

// ---- 植込み機器の種別マスタと院内の製品台帳 ----

export const implantTypeHooks = simpleMasterHooks<ImplantType>("implant_types", implantTypeClient);

/** 登録フォームと一覧が使う種別(有効な行だけ、表示順)。 */
export function useImplantTypes(): ImplantType[] {
  return implantTypeHooks.useOptions().items;
}

const PRODUCT_KEY = ["master", "implant_products"];

/** 製品台帳の一覧(マスタ画面)。 */
export function useImplantProducts(q: string) {
  return useQuery({
    queryKey: [...PRODUCT_KEY, "list", q],
    queryFn: () => implantProductClient.search({ q: q || undefined }),
    placeholderData: keepPreviousData,
  });
}

/** 読み取った GTIN を製品台帳で引く(無ければ null)。 */
export function useImplantProductLookup() {
  const queryClient = useQueryClient();
  return (gtin: string): Promise<ImplantProduct | null> =>
    queryClient.fetchQuery({
      queryKey: [...PRODUCT_KEY, "gtin", gtin],
      queryFn: async () => (await implantProductClient.search({ gtin: [gtin], per: 1 })).items[0] ?? null,
      staleTime: 60_000,
    });
}

export function useUpsertImplantProducts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (items: ImplantProductPayload[]) => implantProductClient.upsert(items),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PRODUCT_KEY }),
  });
}

export function useImplantProductMutations() {
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: PRODUCT_KEY });
  return {
    update: useMutation({
      mutationFn: ({ id, payload }: { id: number; payload: Partial<ImplantProductPayload> }) =>
        implantProductClient.update(id, payload),
      onSuccess,
    }),
    remove: useMutation({ mutationFn: (id: number) => implantProductClient.remove(id), onSuccess }),
  };
}
