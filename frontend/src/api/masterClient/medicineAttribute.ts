import { buildError, masterFetch } from "./core";

// 薬剤付加情報(施設独自の薬剤の設定)。docs/lot-number-design.md
// 項目は backend の Master::MedicineAttribute::ATTRIBUTES が正典で、画面は definitions から列を組む。

/** 数量の値(DDD など)。 */
export interface MedicineAttributeQuantity {
  value: number;
  unit: string;
}

export type MedicineAttributeValue = boolean | number | string | string[] | MedicineAttributeQuantity | null;

export interface MedicineAttributeDefinition {
  key: string;
  label: string;
  /**
   * 画面の入力の種類。number は量(医薬品の単位を添える)、date は日付(YYYY-MM-DD)、medicine は医薬品コード、
   * usage は用法コード、departments は診療科コードの並び。
   */
  type: "boolean" | "enum" | "quantity" | "number" | "date" | "medicine" | "usage" | "departments";
  /** enum の選択肢。 */
  options?: { value: string; label: string }[];
  /** quantity の単位。 */
  units?: string[];
}

export interface MedicineAttribute {
  /** 行が無く既定で対象になっている薬は null。 */
  id: number | null;
  medicine_code: string;
  medicine_name: string | null;
  medicine_unit_name: string | null;
  /** 行に保存した値(未設定の項目は持たない)。 */
  settings: Record<string, MedicineAttributeValue>;
  /** 既定を含む実効値。 */
  effective: Record<string, MedicineAttributeValue>;
  /** 項目ごとに、その薬に設定できるか(特定抗菌薬・DDD は抗菌薬だけ)。 */
  applicable: Record<string, boolean>;
  /** 代替薬(settings.substitute_code)の名称。 */
  substitute_name: string | null;
  /** 用法の初期値(settings.default_usage_code)の名称。 */
  default_usage_name: string | null;
  note: string | null;
  registered: boolean;
}

export interface MedicineAttributeList {
  definitions: MedicineAttributeDefinition[];
  items: MedicineAttribute[];
}

export interface MedicineAttributePayload {
  medicine_code?: string;
  settings?: Record<string, MedicineAttributeValue>;
  note?: string | null;
}

/** 特定抗菌薬の区分。none は特定抗菌薬ではない。 */
export type AntimicrobialCategory = "none" | "notify" | "approve";

/** オーダー・実施入力が参照する項目の実効値。 */
export interface MedicineAttributeFlags {
  lot_required: boolean;
  antimicrobial_category: AntimicrobialCategory;
  ddd: MedicineAttributeQuantity | null;
  /** 院内採用薬。院内で調剤するオーダー(入院・外来の院内処方・注射)に使う薬。 */
  adopted: boolean;
  /** 採用中止日(YYYY-MM-DD)。この日から院内採用薬でなくなる。 */
  discontinued_on: string | null;
  /** 代替薬の医薬品コード。 */
  substitute_code: string | null;
  /** 用量の初期値(薬価算定単位での 1 回量。全量で処方する用法では全量)。 */
  default_dose: number | null;
  /** 用法の初期値(用法コード)。 */
  default_usage_code: string | null;
  /** その薬を使える最後の日(YYYY-MM-DD。医薬品マスタの廃止年月日・経過措置年月日)。期限が無ければ null。 */
  last_available_on?: string | null;
  no_crush: boolean;
  no_split: boolean;
  /** 処方・注射できる診療科コード。空ならすべての科。 */
  departments: string[];
}

export interface MedicineAdoptionImportResult {
  imported: number;
  /** 医薬品マスタに無いコードの行数。 */
  skipped: number;
}

const PATH = "/master/medicine_attributes";
const JSON_HEADERS = { "Content-Type": "application/json" };
const LOOKUP_CHUNK = 100;

/** includeDefaults で、行が無くても既定で項目が真になる薬(生物学的製剤の印がある薬)も並べる。 */
export async function fetchMedicineAttributes(includeDefaults: boolean): Promise<MedicineAttributeList> {
  const res = await masterFetch(`${PATH}${includeDefaults ? "?default=true" : ""}`);
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MedicineAttributeList;
}

export async function createMedicineAttribute(payload: MedicineAttributePayload): Promise<MedicineAttribute> {
  const res = await masterFetch(PATH, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(payload) });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MedicineAttribute;
}

export async function updateMedicineAttribute(id: number, payload: MedicineAttributePayload): Promise<MedicineAttribute> {
  const res = await masterFetch(`${PATH}/${id}`, {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MedicineAttribute;
}

export async function deleteMedicineAttribute(id: number): Promise<void> {
  const res = await masterFetch(`${PATH}/${id}`, { method: "DELETE" });
  if (!res.ok) throw await buildError(res);
}

/** 院内採用薬の一括取込(CSV。先頭の列が医薬品コード)。載っている薬を院内採用にする。 */
export async function importMedicineAdoption(file: File): Promise<MedicineAdoptionImportResult> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await masterFetch(`${PATH}/import_adoption`, { method: "POST", body: formData });
  if (!res.ok) throw await buildError(res);
  return (await res.json()) as MedicineAdoptionImportResult;
}

/** 医薬品コード → 項目の実効値。マスタに無いコードも既定(偽)で返る。 */
export async function lookupMedicineAttributes(
  medicineCodes: string[],
): Promise<Map<string, MedicineAttributeFlags>> {
  const codes = Array.from(new Set(medicineCodes.filter(Boolean)));
  const map = new Map<string, MedicineAttributeFlags>();
  for (let i = 0; i < codes.length; i += LOOKUP_CHUNK) {
    const chunk = codes.slice(i, i + LOOKUP_CHUNK);
    const res = await masterFetch(`${PATH}/lookup?medicine_code=${encodeURIComponent(chunk.join(","))}`);
    if (!res.ok) throw await buildError(res);
    const body = (await res.json()) as Record<string, MedicineAttributeFlags>;
    for (const [code, flags] of Object.entries(body)) map.set(code, flags);
  }
  return map;
}
