import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IMPLANT_CATEGORY,
  IMPLANT_CATEGORY_SYSTEM,
  implantRecallRows,
  parseImplantBundle,
  type ImplantRecallRow,
  type ImplantRecord,
} from "../../fhir/implantHelpers";
import { implantProductClient, type ImplantProductPayload } from "../masterClient";
import { postBundle, searchResource } from "../fhirClient";
import { searchAllPages } from "./core";

// ---- 植込み機器の台帳(docs/implant-device-design.md) ----

export const IMPLANT_CATEGORY_TOKEN = `${IMPLANT_CATEGORY_SYSTEM}|${IMPLANT_CATEGORY.code}`;

function resourcesOf(bundle: fhir4.Bundle): fhir4.Resource[] {
  return (bundle.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
}

/**
 * 患者の植込み機器の台帳(誤登録を除く全件)。機器は `_include=Procedure:focal-device` で同じ応答に添う。
 * 1 患者で有限なので、体内にあるものへの絞り込みは画面側。
 */
export function usePatientImplants(patientId: string | undefined) {
  return useQuery({
    queryKey: ["Procedure", "search", patientId, "implant"],
    queryFn: () => fetchPatientImplants(patientId as string),
    enabled: Boolean(patientId),
  });
}

export async function fetchPatientImplants(patientId: string): Promise<ImplantRecord[]> {
  const params = new URLSearchParams();
  params.set("patient", `Patient/${patientId}`);
  params.set("category", IMPLANT_CATEGORY_TOKEN);
  params.set("status:not", "entered-in-error");
  params.append("_include", "Procedure:focal-device");
  params.set("_sort", "-date");
  params.set("_count", "500");
  const { data } = await searchResource<fhir4.Procedure>("Procedure", params, { strict: true });
  return parseImplantBundle(resourcesOf(data));
}

/** 編集フォームが読む植込みの Procedure と機器(版を持つ)。 */
export function useImplantRecord(procedureId: string | undefined) {
  return useQuery({
    queryKey: ["Procedure", procedureId, "implant"],
    queryFn: async (): Promise<ImplantRecord | null> => {
      const params = new URLSearchParams();
      params.set("_id", procedureId as string);
      params.append("_include", "Procedure:focal-device");
      const { data } = await searchResource<fhir4.Procedure>("Procedure", params, { strict: true });
      return parseImplantBundle(resourcesOf(data))[0] ?? null;
    },
    enabled: Boolean(procedureId),
  });
}

function invalidateImplants(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ["Procedure", "search"] });
  queryClient.invalidateQueries({ queryKey: ["Procedure"] });
  queryClient.invalidateQueries({ queryKey: ["Device"] });
}

/**
 * 登録・編集の transaction を送り、製品を院内の製品台帳に覚えさせる。台帳の更新に失敗しても
 * 機器の記録は保存済みなので、記録の保存は成功として扱う(次の読み取りで初期値が入らないだけ)。
 */
export function useSaveImplant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ bundle, products }: { bundle: fhir4.Bundle; products: ImplantProductPayload[] }) => {
      const result = await postBundle(bundle);
      if (products.length > 0) {
        try {
          await implantProductClient.upsert(products);
        } catch {
          // 製品台帳は初期値のための控え。記録の保存を失敗にしない。
        }
      }
      return result;
    },
    onSuccess: () => {
      invalidateImplants(queryClient);
      queryClient.invalidateQueries({ queryKey: ["master", "implant_products"] });
    },
  });
}

/** 植込みの削除。Procedure と Device を 1 つの transaction で消す(中継が削除の来歴を添える)。 */
export function useDeleteImplant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (record: ImplantRecord) =>
      postBundle({
        resourceType: "Bundle",
        type: "transaction",
        entry: [`Procedure/${record.id}`, ...(record.deviceId ? [`Device/${record.deviceId}`] : [])].map((url) => ({
          request: { method: "DELETE", url },
        })),
      }),
    onSuccess: () => invalidateImplants(queryClient),
  });
}

/** 取り出し・取り出し取消。読んだ Procedure を書き換えたものを 1 件 PUT する(版は postBundle が添える)。 */
export function useUpdateImplantProcedure() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (procedure: fhir4.Procedure) =>
      postBundle({
        resourceType: "Bundle",
        type: "transaction",
        entry: [
          {
            fullUrl: `Procedure/${procedure.id}`,
            resource: procedure,
            request: { method: "PUT", url: `Procedure/${procedure.id}` },
          },
        ],
      }),
    onSuccess: () => invalidateImplants(queryClient),
  });
}

export interface ImplantRecallCriteria {
  gtin: string;
  lot: string;
  serial: string;
  productName: string;
  /** ロットを完全一致で引く(回収の連絡はロット単位なので既定は完全一致)。 */
  exactLot: boolean;
}

export function hasImplantRecallCriteria(criteria: ImplantRecallCriteria): boolean {
  return Boolean(criteria.gtin || criteria.lot || criteria.serial || criteria.productName);
}

/**
 * 回収時の逆引き(docs/implant-device-design.md §4.6)。機器を GTIN・ロット・シリアル・製品名で引き、
 * 植え込んだ記録と患者を添える。対象の患者が欠けた一覧は使えないので、読み切れなければ失敗にする。
 */
export function useImplantRecallSearch(criteria: ImplantRecallCriteria) {
  return useQuery({
    queryKey: ["Device", "search", "implant-recall", criteria],
    queryFn: async (): Promise<ImplantRecallRow[]> => {
      const params = new URLSearchParams();
      if (criteria.gtin) params.set("udi-di:exact", criteria.gtin);
      if (criteria.lot) params.set(criteria.exactLot ? "lot-number:exact" : "lot-number", criteria.lot);
      if (criteria.serial) params.set("serial-number:exact", criteria.serial);
      if (criteria.productName) params.set("device-name", criteria.productName);
      params.append("_revinclude", "Procedure:focal-device");
      params.append("_include", "Device:patient");
      const { bundles } = await searchAllPages<fhir4.Device>("Device", params, {
        page: 200,
        maxPages: 10,
        complete: true,
        strict: true,
      });
      return implantRecallRows(bundles.flatMap(resourcesOf));
    },
    enabled: hasImplantRecallCriteria(criteria),
  });
}
