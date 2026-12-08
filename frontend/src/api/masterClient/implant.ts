import { buildError, masterFetch, type MasterSearchResult } from "./core";
import { simpleMasterClient, type SimpleMasterRow } from "./radiotherapy";

// ---- 植込み機器の種別マスタと院内の製品台帳(docs/implant-device-design.md §1.3・§3) ----

export const IMPLANT_KINDS = ["cardiac-rhythm", "cardiovascular", "orthopedic", "neuro", "sensory", "other"] as const;
export type ImplantKind = (typeof IMPLANT_KINDS)[number];

export const MRI_SAFETIES = ["safe", "conditional", "unsafe", "unknown"] as const;
export type MriSafety = (typeof MRI_SAFETIES)[number];

export interface ImplantType extends SimpleMasterRow {
  kind: ImplantKind;
  /** 製品台帳に無い製品を登録するときの MRI 対応の初期値。 */
  default_mri_safety: MriSafety | null;
  /** 種別に当たる JMDN コード(カンマ区切り)。 */
  jmdn_codes: string | null;
}

export const implantTypeClient = simpleMasterClient<ImplantType>("/master/implant_types");

export interface ImplantProduct {
  id: number;
  gtin: string;
  name: string;
  manufacturer: string | null;
  model_number: string | null;
  implant_type_code: string | null;
  mri_safety: MriSafety | null;
  mri_condition: string | null;
  material_code: string | null;
  updated_at: string;
}

/** 読み取った GTIN の製品。院内の製品台帳の値で、台帳に無いものは医療機器標準コードマスタから補う(MRI 対応は台帳だけが持つ)。 */
export interface ImplantProductLookup extends Omit<ImplantProduct, "id" | "updated_at"> {
  in_ledger: boolean;
}

export type ImplantProductPayload = Partial<Omit<ImplantProduct, "id" | "updated_at">> & { gtin: string };

async function sendJson<T>(url: string, method: string, payload: unknown): Promise<T> {
  const res = await masterFetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as T;
}

export const implantProductClient = {
  async search(params: { q?: string; per?: number }): Promise<MasterSearchResult<ImplantProduct>> {
    const search = new URLSearchParams();
    if (params.q) search.set("q", params.q);
    search.set("per", String(params.per ?? 500));
    const res = await masterFetch(`/master/implant_products?${search.toString()}`);
    if (!res.ok) throw await buildError(res);
    return (await res.json()) as MasterSearchResult<ImplantProduct>;
  },
  async lookup(gtin: string): Promise<ImplantProductLookup | null> {
    const res = await masterFetch(`/master/implant_products/lookup?${new URLSearchParams({ gtin }).toString()}`);
    if (!res.ok) throw await buildError(res);
    return ((await res.json()) as { item: ImplantProductLookup | null }).item;
  },
  /** 登録した機器の製品を GTIN ごとに作るか更新する(空の値は既存の値を消さない)。 */
  upsert: (items: ImplantProductPayload[]) =>
    sendJson<{ items: ImplantProduct[] }>("/master/implant_products/upsert", "POST", { items }),
  update: (id: number, payload: Partial<ImplantProductPayload>) =>
    sendJson<ImplantProduct>(`/master/implant_products/${id}`, "PATCH", payload),
  async remove(id: number): Promise<void> {
    const res = await masterFetch(`/master/implant_products/${id}`, { method: "DELETE" });
    if (!res.ok) throw await buildError(res);
  },
};
