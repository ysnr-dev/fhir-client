import { today } from "../lib/dates";
import type { DrugGroup, JfagyAllergen, JfagyDrug, Medicine } from "../api/masterClient";
import {
  drugGroupMatches,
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

// 薬の系統(薬剤群)のローカル体系。コードは薬剤群マスタの code。backend の Master::DrugGroup::FHIR_SYSTEM と同じ。
const DRUG_GROUP_SYSTEM = "http://fhir-client.local/CodeSystem/drug-group";
// J-FAGY に系統のコードは無く、「コードを指定できないとき」のダミーコードで表す。表示名は固定の文字列。
const JFAGY_MEDICATION_DUMMY_CODE = "D9M000000000";
const JFAGY_MEDICATION_DUMMY_DISPLAY = "医薬品ダミーコード";

/** J-FAGY の医薬品ダミーコードか(系統の登録と、コードの無い薬の登録)。 */
export function isMedicationDummyCode(jfagyCode: string): boolean {
  return jfagyCode === JFAGY_MEDICATION_DUMMY_CODE;
}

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

/** 登録するアレルゲン。系統で指定したときは、J-FAGY のダミーコードに薬剤群のコードを添える。 */
export interface Allergen extends JfagyAllergen {
  drug_group_code?: string;
}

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

/** 薬の系統(薬剤群)をアレルゲンにする。名称は登録した時点の群の名前。 */
export function allergenFromDrugGroup(group: Pick<DrugGroup, "code" | "name">): Allergen {
  return { ...simpleAllergen(JFAGY_MEDICATION_DUMMY_CODE, group.name), drug_group_code: group.code };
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
  allergen: Allergen | null;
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

function allergenCoding(allergen: Allergen): fhir4.Coding[] {
  const code = allergen.jfagy_code;
  const display = isMedicationDummyCode(code) ? JFAGY_MEDICATION_DUMMY_DISPLAY : allergen.name;
  return [
    { system: jfagySystem(code), code, display },
    ...(allergen.drug_group_code
      ? [{ system: DRUG_GROUP_SYSTEM, code: allergen.drug_group_code, display: allergen.name }]
      : []),
  ];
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
    code: allergen ? { coding: allergenCoding(allergen), text: allergen.name } : undefined,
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
  /** 系統で登録したときの薬剤群のコード。 */
  drugGroupCode: string;
}

function allergyDrugGroupCoding(code: fhir4.CodeableConcept | undefined): fhir4.Coding | undefined {
  return code?.coding?.find((c) => c.system === DRUG_GROUP_SYSTEM);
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
    drugGroupCode: allergyDrugGroupCoding(allergy.code)?.code ?? "",
  };
}

// ---- 編集フォームへの復元 ----
//
// FHIR リソースにはマスタの全項目(カナ・英名など)は保存されていないため、フォーム上で
// 再選択されない限り、コード・名称のみを持つ簡易オブジェクトとして復元する。

function allergenFromCode(code: fhir4.CodeableConcept | undefined): Allergen | null {
  const coding =
    code?.coding?.find((c) => JFAGY_SYSTEMS.includes(c.system ?? "")) ?? code?.coding?.[0];
  if (!coding?.code) return null;
  // ダミーコードの表示名は固定なので、アレルゲンの名前は text が持つ。
  if (isMedicationDummyCode(coding.code)) {
    const allergen = simpleAllergen(coding.code, code?.text ?? coding.display ?? "");
    const groupCode = allergyDrugGroupCoding(code)?.code;
    return groupCode ? { ...allergen, drug_group_code: groupCode } : allergen;
  }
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
// 患者のアレルギーは銘柄(YCM + YJ コード 12 桁)・成分(GCM + 剤形・規格・銘柄不明コード)・系統(薬剤群)の
// どれかで登録される。登録した銘柄そのものは YJ コードの完全一致で見て、銘柄・成分の登録は同じ成分の別銘柄にも当てる。
// 系統の登録は群に入る薬すべてに当てる。登録した薬と同じ系統の薬への推定は `allergyClassHelpers.ts`。
//
// 成分は上 7 桁(薬効分類 4 桁 + 成分 3 桁)で見る。剤形・規格・銘柄不明コードは
// 「GCM1149019C1ZZZ ロキソプロフェンナトリウム水和物」のように 8〜9 桁目に剤形の記号を
// 持つが、実際の YJ コード(ロキソニン錠は 1149019F1030)や一般名処方コード(1149019F1ZZZ)
// の剤形とは一致しないことがあるので、剤形以降は照合に使わない。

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

/** 銘柄指定(YCM)・成分指定(GCM)のアレルゲンコードから医薬品のコードを取り出す。食品やダミーコードなどは null。 */
export function allergenDrugCode(jfagyCode: string | undefined): string | null {
  const prefix = [BRAND_PREFIX, GENERIC_PREFIX].find((p) => jfagyCode?.startsWith(p));
  return prefix ? jfagyCode!.slice(prefix.length) : null;
}

/** 医薬品のアレルゲンコードの成分部(上 7 桁)。 */
export function allergenIngredient(jfagyCode: string | undefined): string | null {
  return medicationAllergenCodes(allergenDrugCode(jfagyCode))?.ingredient ?? null;
}

/** 否定(refuted)のアレルギーか。「疑ったが違った」記録なので、警告にも患者帯にも出さない。 */
export function isRefutedAllergy(allergy: fhir4.AllergyIntolerance): boolean {
  return allergy.verificationStatus?.coding?.[0]?.code === "refuted";
}

export interface AllergyMatch {
  allergyId: string;
  /** 銘柄一致(登録した薬そのもの)・成分一致(同じ成分の薬)・系統一致(登録した系統に入る薬)。 */
  kind: "brand" | "generic" | "group";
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
 * 使えたと記録された薬か(同じ成分の否定の記録がある)。系統での一致と推定はこの薬に出さない
 * (「セフェム系アレルギーだがセファゾリンは使えた」を、セファゾリンの否定で表す)。
 */
export function isToleratedDrug(
  drug: DrugIdentity,
  allergies: fhir4.AllergyIntolerance[],
  ingredients: IngredientIndex,
): boolean {
  return allergies.some((allergy) => {
    if (!isRefutedAllergy(allergy)) return false;
    const allergen = drugIdentity(allergenDrugCode(summarizeAllergy(allergy).jfagyCode), ingredients);
    return allergen !== null && sameIngredient(allergen, drug);
  });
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
  /** 薬剤群マスタ。系統で登録したアレルギーの照合に使う。読み込み前は null。 */
  drugGroups: readonly DrugGroup[] | null = null,
): AllergyMatch[] {
  const codes = medicationAllergenCodes(code);
  if (!codes) return [];
  const drug = drugIdentity(code, ingredients);
  if (!drug) return [];
  const tolerated = isToleratedDrug(drug, allergies, ingredients);
  const matches: AllergyMatch[] = [];
  for (const allergy of allergies) {
    if (isRefutedAllergy(allergy)) continue;
    const summary = summarizeAllergy(allergy);
    const allergen = drugIdentity(allergenDrugCode(summary.jfagyCode), ingredients);
    const group = summary.drugGroupCode && !tolerated
      ? drugGroups?.find((g) => g.code === summary.drugGroupCode)
      : undefined;
    const kind =
      summary.jfagyCode === codes.brand
        ? "brand"
        : allergen && sameIngredient(allergen, drug)
          ? "generic"
          : group && drugGroupMatches(drug, group)
            ? "group"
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

const MATCH_KIND_LABELS: Record<AllergyMatch["kind"], string> = { brand: "", generic: "同成分", group: "系統" };

/** 「アスピリン（高・同成分）」。警告の 1 行に出す。 */
export function allergyMatchLabel(match: AllergyMatch): string {
  const notes = [match.criticalityLabel, MATCH_KIND_LABELS[match.kind]].filter(Boolean).join("・");
  return notes ? `${match.name}（${notes}）` : match.name;
}
