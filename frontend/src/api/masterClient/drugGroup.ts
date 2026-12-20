import { buildError, masterFetch } from "./core";

// 薬剤群(複数の成分に名前を付けたもの)。docs/drug-group-design.md

/** 構成・除外の 1 件。`code` は薬剤チェックの規則と同じ書き方、`name` は画面に出すための控え。 */
export interface DrugGroupEntry {
  code: string;
  name: string;
}

/** アレルギーの系統としての扱い。同じ系統の薬に出す警告の重さ(`none` は系統として扱わない)。 */
export type DrugGroupAllergyCheck = "none" | "info" | "warning";

export interface DrugGroup {
  id: number;
  /** 式やチャート定義が持つコード(英小文字・数字・ハイフン)。作成後は変えられない。 */
  code: string;
  name: string;
  members: DrugGroupEntry[];
  /** `members` に当たった薬のうち外すもの。 */
  excludes: DrugGroupEntry[];
  note: string | null;
  display_order: number | null;
  allergy_check: DrugGroupAllergyCheck;
  /** アレルギーの交差に注意する群のコード。向きは問わない(片方に書けば両側で当たる)。 */
  allergy_cross_groups: string[];
}

export type DrugGroupPayload = Omit<DrugGroup, "id">;

/** 構成・除外に当たる医薬品(今日の世代)。 */
export interface DrugGroupPreview {
  items: {
    medicine_code: string;
    name: string;
    /** YJ コード。無ければ薬価基準コード。 */
    yj_code: string | null;
    /** 成分マスタの成分名。載っていない薬は空。 */
    ingredients: string[];
  }[];
  /** 上限を超えて一部だけを返した。 */
  truncated: boolean;
}

const PATH = "/master/drug_groups";
const JSON_HEADERS = { "Content-Type": "application/json" };

export async function fetchDrugGroups(q?: string): Promise<DrugGroup[]> {
  const search = new URLSearchParams();
  if (q) search.set("q", q);
  const res = await masterFetch(`${PATH}?${search.toString()}`);
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as DrugGroup[];
}

export async function saveDrugGroup(id: number | undefined, payload: DrugGroupPayload): Promise<DrugGroup> {
  const res = await masterFetch(id ? `${PATH}/${id}` : PATH, {
    method: id ? "PATCH" : "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as DrugGroup;
}

export async function deleteDrugGroup(id: number): Promise<void> {
  const res = await masterFetch(`${PATH}/${id}`, { method: "DELETE" });
  if (!res.ok) throw await buildError(res);
}

export async function previewDrugGroup(
  entries: Pick<DrugGroup, "members" | "excludes">,
): Promise<DrugGroupPreview> {
  const res = await masterFetch(`${PATH}/preview`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(entries),
  });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as DrugGroupPreview;
}
