import { today } from "../lib/dates";
import type { JfagyAllergen, JfagyDrug, Medicine } from "../api/masterClient";
import {
  drugIdentity,
  type DrugIdentity,
  EMPTY_INGREDIENT_INDEX,
  type IngredientIndex,
  sameIngredient,
} from "./ingredientIndex";

// JP Core AllergyIntolerance プロファイルと J-FAGY アレルゲンコードの URI 群。
const PROFILE_URL = "http://jpfhir.jp/fhir/core/StructureDefinition/JP_AllergyIntolerance";
// J-FAGY の CodeSystem は領域(メタコード3桁目)ごとに URI が分かれる。
const JFAGY_FOOD_SYSTEM = "http://jpfhir.jp/fhir/core/CodeSystem/JP_JfagyFoodAllergen_CS";
const JFAGY_MEDICATION_YCM_SYSTEM =
  "http://jpfhir.jp/fhir/core/CodeSystem/YCM/JP_JfagyMedicationAllergen_CS";
const JFAGY_MEDICATION_GCM_SYSTEM =
  "http://jpfhir.jp/fhir/core/CodeSystem/GCM/JP_JfagyMedicationAllergen_CS";
const JFAGY_NONFOOD_SYSTEM =
  "http://jpfhir.jp/fhir/core/CodeSystem/JP_JfagyNonFoodNonMedicationAllergen_CS";
const JFAGY_SYSTEMS = [
  JFAGY_FOOD_SYSTEM,
  JFAGY_MEDICATION_YCM_SYSTEM,
  JFAGY_MEDICATION_GCM_SYSTEM,
  JFAGY_NONFOOD_SYSTEM,
];

const CLINICAL_STATUS_SYSTEM = "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical";
const VERIFICATION_STATUS_SYSTEM =
  "http://terminology.hl7.org/CodeSystem/allergyintolerance-verification";

// 領域(メタコード3桁目)。F:食品、M:医薬品、N:非食品・非医薬品
export type AllergenDomain = "F" | "M" | "N";

export const DOMAIN_LABELS: Record<AllergenDomain, string> = {
  F: "食品",
  M: "医薬品",
  N: "非食品・非医薬品",
};

export function allergenDomain(jfagyCode: string | undefined): AllergenDomain | undefined {
  const domain = jfagyCode?.charAt(2);
  return domain === "F" || domain === "M" || domain === "N" ? domain : undefined;
}

export function allergenDomainLabel(jfagyCode: string | undefined): string {
  const domain = allergenDomain(jfagyCode);
  return domain ? DOMAIN_LABELS[domain] : "";
}

// 領域から AllergyIntolerance.category へのマッピング。
// 非食品・非医薬品(花粉・ハウスダスト・ラテックスなど)は environment とする。
const DOMAIN_CATEGORY: Record<AllergenDomain, "food" | "medication" | "environment"> = {
  F: "food",
  M: "medication",
  N: "environment",
};

export function allergyCategory(
  jfagyCode: string | undefined,
): "food" | "medication" | "environment" | undefined {
  const domain = allergenDomain(jfagyCode);
  return domain ? DOMAIN_CATEGORY[domain] : undefined;
}

const CATEGORY_LABELS: Record<string, string> = {
  food: "食品",
  medication: "医薬品",
  environment: "環境",
  biologic: "生物学的製剤",
};

export function categoryLabel(category: string | undefined): string {
  return category ? (CATEGORY_LABELS[category] ?? category) : "";
}

// 医薬品は先頭文字でコード種別が分かれる(Y:YJコード → YCM、G:一般名コード → GCM)。
function jfagySystem(jfagyCode: string): string {
  switch (allergenDomain(jfagyCode)) {
    case "F":
      return JFAGY_FOOD_SYSTEM;
    case "N":
      return JFAGY_NONFOOD_SYSTEM;
    case "M":
      return jfagyCode.startsWith("G") ? JFAGY_MEDICATION_GCM_SYSTEM : JFAGY_MEDICATION_YCM_SYSTEM;
    default:
      return JFAGY_FOOD_SYSTEM;
  }
}

// ---- 医薬品からのアレルゲン組み立て ----
//
// J-FAGY の医薬品領域はコード表に個別コードを持たず、メタコード3桁 + 既存の
// 医薬品コード体系で組み立てる。銘柄名は YCM+YJコード(12桁)、剤形・規格・銘柄
// 不明は GCM+一般名コード(規格・銘柄部 ZZZ)を使う。

const JFAGY_YCM_PREFIX = "YCM";

function simpleAllergen(jfagyCode: string, name: string): JfagyAllergen {
  return {
    id: 0,
    jfagy_code: jfagyCode,
    name,
    name_kana: null,
    name_en: null,
    level: null,
    main_flag: null,
    guideline: null,
  };
}

// YJコード未登録(HOTコードマスタに無い)の医薬品はコードを組み立てられないため null。
export function allergenFromMedicine(medicine: Medicine): JfagyAllergen | null {
  if (!medicine.yj_code) return null;
  return simpleAllergen(JFAGY_YCM_PREFIX + medicine.yj_code, medicine.name);
}

/** YJ コードと名称から銘柄指定のアレルゲンを作る(実施記録の造影剤など、医薬品マスタの行を持たないとき)。 */
export function allergenFromYjCode(yjCode: string, name: string): JfagyAllergen | null {
  return yjCode ? simpleAllergen(JFAGY_YCM_PREFIX + yjCode, name) : null;
}

// 剤形・規格・銘柄不明コードマスタの jfagy_code は GCM プレフィックス込みで配布される。
export function allergenFromJfagyDrug(drug: JfagyDrug): JfagyAllergen {
  return simpleAllergen(drug.jfagy_code, drug.name);
}

export const CLINICAL_STATUS_OPTIONS = [
  { code: "active", display: "活動性(現在もあり)" },
  { code: "inactive", display: "非活動性" },
  { code: "resolved", display: "解消済み" },
] as const;

export type AllergyClinicalStatus = (typeof CLINICAL_STATUS_OPTIONS)[number]["code"];

export function clinicalStatusDisplay(code: string | undefined): string {
  return CLINICAL_STATUS_OPTIONS.find((o) => o.code === code)?.display ?? "";
}

// entered-in-error は削除で表現するため選択肢に含めない。
export const VERIFICATION_STATUS_OPTIONS = [
  { code: "confirmed", display: "確定" },
  { code: "unconfirmed", display: "未確定" },
  { code: "refuted", display: "否定" },
] as const;

export type AllergyVerificationStatus = (typeof VERIFICATION_STATUS_OPTIONS)[number]["code"];

export function verificationStatusDisplay(code: string | undefined): string {
  return VERIFICATION_STATUS_OPTIONS.find((o) => o.code === code)?.display ?? "";
}

export const TYPE_OPTIONS = [
  { code: "", display: "未指定" },
  { code: "allergy", display: "アレルギー" },
  { code: "intolerance", display: "不耐症" },
] as const;

export type AllergyType = (typeof TYPE_OPTIONS)[number]["code"];

export function typeDisplay(code: string | undefined): string {
  return TYPE_OPTIONS.find((o) => o.code === code)?.display ?? "";
}

export const CRITICALITY_OPTIONS = [
  { code: "", display: "未指定" },
  { code: "low", display: "低" },
  { code: "high", display: "高" },
  { code: "unable-to-assess", display: "評価不能" },
] as const;

export type AllergyCriticality = (typeof CRITICALITY_OPTIONS)[number]["code"];

export function criticalityDisplay(code: string | undefined): string {
  return CRITICALITY_OPTIONS.find((o) => o.code === code)?.display ?? "";
}

export interface AllergyFormValues {
  allergen: JfagyAllergen | null;
  type: AllergyType;
  criticality: AllergyCriticality;
  clinicalStatus: AllergyClinicalStatus;
  verificationStatus: AllergyVerificationStatus;
  onsetDate: string;
  recordedDate: string;
  // 症状(反応)の自由記載。reaction[0].manifestation[0].text に格納する。
  reaction: string;
  note: string;
}

export function emptyAllergyForm(): AllergyFormValues {
  return {
    allergen: null,
    type: "allergy",
    criticality: "",
    clinicalStatus: "active",
    verificationStatus: "confirmed",
    onsetDate: "",
    recordedDate: today(),
    reaction: "",
    note: "",
  };
}

export function buildAllergy(
  values: AllergyFormValues,
  patientId: string,
  allergyId?: string,
): fhir4.AllergyIntolerance {
  const allergen = values.allergen;
  const category = allergyCategory(allergen?.jfagy_code);

  const allergy: fhir4.AllergyIntolerance = {
    resourceType: "AllergyIntolerance",
    meta: { profile: [PROFILE_URL] },
    clinicalStatus: {
      coding: [
        {
          system: CLINICAL_STATUS_SYSTEM,
          code: values.clinicalStatus,
          display: clinicalStatusDisplay(values.clinicalStatus),
        },
      ],
    },
    verificationStatus: {
      coding: [
        {
          system: VERIFICATION_STATUS_SYSTEM,
          code: values.verificationStatus,
          display: verificationStatusDisplay(values.verificationStatus),
        },
      ],
    },
    code: allergen
      ? {
          coding: [
            { system: jfagySystem(allergen.jfagy_code), code: allergen.jfagy_code, display: allergen.name },
          ],
          text: allergen.name,
        }
      : undefined,
    patient: { reference: `Patient/${patientId}` },
  };

  if (allergyId) allergy.id = allergyId;
  if (values.type) allergy.type = values.type;
  if (category) allergy.category = [category];
  if (values.criticality) allergy.criticality = values.criticality;
  // FHIR の dateTime は日付のみ(YYYY-MM-DD)を許容し、fhir-server もそのまま受理する。
  if (values.onsetDate) allergy.onsetDateTime = values.onsetDate;
  if (values.recordedDate) allergy.recordedDate = values.recordedDate;
  if (values.reaction) allergy.reaction = [{ manifestation: [{ text: values.reaction }] }];
  if (values.note) allergy.note = [{ text: values.note }];

  return allergy;
}

// ---- 一覧・詳細表示のための parse ----

export interface AllergySummary {
  id: string;
  name: string;
  categoryLabel: string;
  typeLabel: string;
  criticalityLabel: string;
  clinicalStatusLabel: string;
  verificationStatusLabel: string;
  onsetDate: string;
  recordedDate: string;
  reaction: string;
  note: string;
  jfagyCode: string;
}

export function summarizeAllergy(allergy: fhir4.AllergyIntolerance): AllergySummary {
  const jfagyCoding = allergy.code?.coding?.find((c) => JFAGY_SYSTEMS.includes(c.system ?? ""));
  return {
    id: allergy.id ?? "",
    name: allergy.code?.text ?? jfagyCoding?.display ?? allergy.code?.coding?.[0]?.display ?? "",
    categoryLabel: categoryLabel(allergy.category?.[0]),
    typeLabel: typeDisplay(allergy.type),
    criticalityLabel: criticalityDisplay(allergy.criticality),
    clinicalStatusLabel: clinicalStatusDisplay(allergy.clinicalStatus?.coding?.[0]?.code),
    verificationStatusLabel: verificationStatusDisplay(
      allergy.verificationStatus?.coding?.[0]?.code,
    ),
    onsetDate: allergy.onsetDateTime?.slice(0, 10) ?? "",
    recordedDate: allergy.recordedDate?.slice(0, 10) ?? "",
    reaction: allergy.reaction?.[0]?.manifestation?.[0]?.text ?? "",
    note: allergy.note?.[0]?.text ?? "",
    jfagyCode: jfagyCoding?.code ?? "",
  };
}

// ---- 編集フォームへの復元 ----
//
// FHIR リソースにはマスタの全項目(カナ・英名など)は保存されていないため、フォーム上で
// 再選択されない限り、コード・名称のみを持つ簡易オブジェクトとして復元する。

function allergenFromCode(code: fhir4.CodeableConcept | undefined): JfagyAllergen | null {
  const coding =
    code?.coding?.find((c) => JFAGY_SYSTEMS.includes(c.system ?? "")) ?? code?.coding?.[0];
  if (!coding?.code) return null;
  return simpleAllergen(coding.code, coding.display ?? code?.text ?? "");
}

function optionCode<T extends string>(
  options: readonly { code: T }[],
  code: string | undefined,
  fallback: T,
): T {
  return options.some((o) => o.code === code) ? (code as T) : fallback;
}

export function parseAllergyForm(allergy: fhir4.AllergyIntolerance): AllergyFormValues {
  return {
    allergen: allergenFromCode(allergy.code),
    type: optionCode(TYPE_OPTIONS, allergy.type, ""),
    criticality: optionCode(CRITICALITY_OPTIONS, allergy.criticality, ""),
    clinicalStatus: optionCode(
      CLINICAL_STATUS_OPTIONS,
      allergy.clinicalStatus?.coding?.[0]?.code,
      "active",
    ),
    verificationStatus: optionCode(
      VERIFICATION_STATUS_OPTIONS,
      allergy.verificationStatus?.coding?.[0]?.code,
      "confirmed",
    ),
    onsetDate: allergy.onsetDateTime?.slice(0, 10) ?? "",
    recordedDate: allergy.recordedDate?.slice(0, 10) ?? "",
    reaction: allergy.reaction?.[0]?.manifestation?.[0]?.text ?? "",
    note: allergy.note?.[0]?.text ?? "",
  };
}

// ---- 薬剤とアレルギーの照合(docs/order-common-backlog.md §3) ----
//
// 患者のアレルギーは銘柄指定(YCM + YJ コード 12 桁)と成分指定(GCM + 剤形・規格・銘柄不明コード)の
// 2 系統で登録される。銘柄は YJ コードの完全一致で見る。
//
// 成分は上 7 桁(薬効分類 4 桁 + 成分 3 桁)で見る。剤形・規格・銘柄不明コードは
// 「GCM1149019C1ZZZ ロキソプロフェンナトリウム水和物」のように 8〜9 桁目に剤形の記号を
// 持つが、実際の YJ コード(ロキソニン錠は 1149019F1030)や一般名処方コード(1149019F1ZZZ)
// の剤形とは一致しないことがあるので、剤形以降は照合に使わない。
// 銘柄だけを見ると成分で登録されたアレルギーを取りこぼす。

/** 成分部(薬効分類 4 桁 + 成分 3 桁)の長さ。 */
const INGREDIENT_LENGTH = 7;
const BRAND_PREFIX = "YCM";
const GENERIC_PREFIX = "GCM";

export interface MedicationAllergenCodes {
  /** 銘柄指定(YCM + YJ コード)。 */
  brand: string;
  /** 成分(薬効分類 4 桁 + 成分 3 桁)。 */
  ingredient: string;
}

/**
 * 医薬品のコードから、照合に使う JFAGY のアレルゲンコードを作る。YJ コードのほか、
 * 同じ桁構造の一般名処方コードや薬価基準コードも渡せる(成分の照合だけが効く)。
 */
export function medicationAllergenCodes(code: string | null | undefined): MedicationAllergenCodes | null {
  const trimmed = (code ?? "").trim();
  if (trimmed.length < INGREDIENT_LENGTH) return null;
  return { brand: `${BRAND_PREFIX}${trimmed}`, ingredient: trimmed.slice(0, INGREDIENT_LENGTH) };
}

/** 成分指定(GCM)のアレルゲンコードから成分部を取り出す。銘柄指定や食品などは null。 */
export function allergenIngredient(jfagyCode: string | undefined): string | null {
  if (!jfagyCode?.startsWith(GENERIC_PREFIX)) return null;
  const ingredient = jfagyCode.slice(GENERIC_PREFIX.length, GENERIC_PREFIX.length + INGREDIENT_LENGTH);
  return ingredient.length === INGREDIENT_LENGTH ? ingredient : null;
}

/** 成分指定(GCM)のアレルゲンが、薬と同じ成分を含むか。 */
function matchesAllergenIngredient(
  jfagyCode: string | undefined,
  drug: DrugIdentity,
  ingredients: IngredientIndex,
): boolean {
  if (!jfagyCode || !allergenIngredient(jfagyCode)) return false;
  const allergen = drugIdentity(jfagyCode.slice(GENERIC_PREFIX.length), ingredients);
  return Boolean(allergen) && sameIngredient(allergen!, drug);
}

export interface AllergyMatch {
  allergyId: string;
  /** 銘柄一致(その薬そのもの)か、成分一致(同じ成分の別銘柄)か。 */
  kind: "brand" | "generic";
  /** アレルゲンの名前。 */
  name: string;
  /** 重篤度のラベル。 */
  criticalityLabel: string;
  /** 重篤度が「高」か(強く出す判定に使う)。 */
  high: boolean;
  /** タイプが不耐症か(未指定はアレルギーとして出す)。 */
  intolerance: boolean;
  reaction: string;
}

/**
 * 医薬品 1 件に当たるアレルギーを探す。
 *
 * ［決定］**否定(refuted)は外す**。「疑ったが違った」記録なので、警告に出すと
 * 本当の警告が埋もれる。`clinicalStatus` の絞り込みは呼び出し側(`useActiveAllergies`)に任せる。
 */
export function matchMedicationAllergies(
  code: string | null | undefined,
  allergies: fhir4.AllergyIntolerance[],
  /** 成分マスタ。渡すと、薬効分類が違う同じ成分・配合剤の中の成分にも当たる。 */
  ingredients: IngredientIndex = EMPTY_INGREDIENT_INDEX,
): AllergyMatch[] {
  const codes = medicationAllergenCodes(code);
  if (!codes) return [];
  const drug = drugIdentity(code, ingredients);
  if (!drug) return [];
  const matches: AllergyMatch[] = [];
  for (const allergy of allergies) {
    if (allergy.verificationStatus?.coding?.[0]?.code === "refuted") continue;
    const summary = summarizeAllergy(allergy);
    const kind =
      summary.jfagyCode === codes.brand
        ? "brand"
        : matchesAllergenIngredient(summary.jfagyCode, drug, ingredients)
          ? "generic"
          : null;
    if (!kind) continue;
    matches.push({
      allergyId: summary.id,
      kind,
      name: summary.name,
      criticalityLabel: summary.criticalityLabel,
      high: allergy.criticality === "high",
      intolerance: allergy.type === "intolerance",
      reaction: summary.reaction,
    });
  }
  return matches;
}

/** 警告の見出し。タイプが不耐症なら「不耐症」、それ以外は「アレルギー」。 */
export function allergyMatchHeading(match: AllergyMatch): string {
  return match.intolerance ? "不耐症" : "アレルギー";
}

/** 「アスピリン(高)」。警告の 1 行に出す。 */
export function allergyMatchLabel(match: AllergyMatch): string {
  const suffix = match.kind === "generic" ? "・同成分" : "";
  return match.criticalityLabel ? `${match.name}（${match.criticalityLabel}${suffix}）` : `${match.name}${suffix}`;
}
