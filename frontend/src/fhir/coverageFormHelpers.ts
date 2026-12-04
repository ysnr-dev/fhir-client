// 保険・公費の登録・編集(Coverage の組み立てと、フォーム・一覧への読み戻し)。
//
// 保険・各種の証・医療扶助の項目はオンライン資格確認の資格確認結果(OQS-IF-002)の資格情報に、
// 公費・医療費助成の項目は PMH の医療費助成情報結果(PMH-IF-002)に合わせる。
// 公費(国の公費負担医療)と医療費助成(自治体の助成)は制度が違うだけで、受給者証の項目は同じ。
// どの種類も 1 件を 1 つの Coverage にする(種類は type の coding)。切り替わるたびに新しい 1 件を足し、
// 古いものを残すことで履歴になる。
//
// 3 つの証は保険者がその保険の加入者に出すもので、有効期間だけが保険と別に切られる。
// そこで証は期間を自分で持ち、どの保険の証かを PARENT_COVERAGE_EXT_URL で指す。
//
// レセコン取込と同じ意味の項目(保険者番号・記号番号・有効期間・負担割合)は取込と同じ要素に置き、
// それ以外の項目は 1 つの extension(QUALIFICATION_EXT_URL)に持つ。
// レセコンから取り込んだ保険は標準の要素をレセコンが上書きするので、カルテが書くのは
// この extension だけ(再取込でも引き継がれる)。

import { addDays } from "../lib/dates";
import { newDraftKey } from "../lib/form";
import {
  coverageCopayPercent,
  coverageDisplayName,
  extensionValue,
  INSURED_NUMBER_EXT,
  INSURED_SUBNUMBER_EXT,
  INSURED_SYMBOL_EXT,
  INSURER_NUMBER_SYSTEM,
  PUBLIC_PAYER_NUMBER_SYSTEM,
  isImportedCoverage,
} from "./coverageHelpers";
import {
  APPLICABILITY_STATUSES,
  INSURED_CARD_CLASSIFICATIONS,
  LIMIT_CERTIFICATE_CLASSIFICATIONS,
  LIMIT_CERTIFICATE_FLAGS,
  MEDICAL_ASSISTANCE_CLASSIFICATION,
  MEDICAL_TREATMENT_TYPES,
  PRESCHOOL_CLASSIFICATIONS,
  REASONS_OF_LOSS,
  SINGLE_OR_COMBINED_USES,
  SPECIFIC_DISEASE_CATEGORIES,
  TICKET_TYPES,
} from "./oqsCodes";
import {
  ALWAYS_REIMBURSEMENT_FLAGS,
  BURDEN_DEFINITIONS,
  DESIGNATED_INSTITUTION_STATUSES,
  DIETARY_COST_BURDENS,
  FIRST_VISIT_ONLY_FLAGS,
  incomeSegmentsOf,
  MAX_COPAYMENT_TYPES,
  PRESENCE_FLAGS,
} from "./pmhCodes";
import { displayOf, type CodeOption } from "./shared";

/** 資格確認の項目を入れる extension。backend の CoverageImporter が再取込で引き継ぐ。 */
export const QUALIFICATION_EXT_URL = "http://fhir-client.local/StructureDefinition/coverage-qualification";

/** 証がぶら下がる保険(Coverage)への参照。 */
export const PARENT_COVERAGE_EXT_URL = "http://fhir-client.local/StructureDefinition/coverage-parent";

/** 保険・公費の種類(Coverage.type の coding)。 */
export const COVERAGE_KIND_SYSTEM = "http://fhir-client.local/CodeSystem/coverage-kind";

const COPAY_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/coverage-copay-type";
const RELATIONSHIP_SYSTEM = "http://terminology.hl7.org/CodeSystem/subscriber-relationship";

const CLASSIFICATION_KEY = "cardClassification";
const CERTIFICATION_NAME_KEY = "certificationName";
const INCOME_SEGMENT_KEY = "incomeSegment";
const REMARKS_KEY = "remarks";

export type CoverageKind =
  | "insurance"
  | "elderly-recipient"
  | "limit-application"
  | "specific-disease"
  | "public-expense"
  | "medical-subsidy"
  | "medical-assistance";

const COVERAGE_KINDS: readonly { code: CoverageKind; display: string }[] = [
  { code: "insurance", display: "保険" },
  { code: "elderly-recipient", display: "高齢受給者証" },
  { code: "limit-application", display: "限度額適用認定証" },
  { code: "specific-disease", display: "特定疾病療養受療証" },
  { code: "public-expense", display: "公費" },
  { code: "medical-subsidy", display: "医療費助成" },
  { code: "medical-assistance", display: "医療扶助" },
];

/** 保険にぶら下がる証。 */
export const CERTIFICATE_KINDS: readonly CoverageKind[] = [
  "elderly-recipient",
  "limit-application",
  "specific-disease",
];

/** 区画のタブ。証は保険のタブの中で、保険ごとに出す。 */
export const COVERAGE_TABS: readonly CoverageKind[] = [
  "insurance",
  "public-expense",
  "medical-subsidy",
  "medical-assistance",
];

/** 受給者証(PMH の医療費助成資格)で登録する種類。 */
const SUBSIDY_KINDS: readonly CoverageKind[] = ["public-expense", "medical-subsidy"];

export function isSubsidyKind(kind: CoverageKind): boolean {
  return SUBSIDY_KINDS.includes(kind);
}

export function coverageKindLabel(kind: CoverageKind): string {
  return displayOf(COVERAGE_KINDS, kind);
}

/** カードや画面の見出しに出す名称。保険は証の名前で呼ぶ。 */
export function coverageKindTitle(kind: CoverageKind): string {
  return kind === "insurance" ? "保険証" : coverageKindLabel(kind);
}

/** flag は該当するときだけ、選択肢の先頭のコードを持つ(チェックボックスで入れる)。 */
export type QualificationFieldKind = "text" | "textarea" | "date" | "month" | "code" | "flag" | "integer";

/** 資格確認の項目 1 つ。key は extension の url を兼ねる。 */
export interface QualificationField {
  key: string;
  label: string;
  kind: QualificationFieldKind;
  /** 選択肢。あれば種類によらずセレクトボックスで選ぶ。 */
  options?: readonly CodeOption[];
  maxLength?: number;
  /** 整数の項目の下限・上限。下限が無ければ 0。 */
  min?: number;
  max?: number;
}

const QUALIFICATION_DATE_FIELDS: readonly QualificationField[] = [
  { key: "qualificationDate", label: "資格取得日", kind: "date" },
  { key: "disqualificationDate", label: "資格喪失日", kind: "date" },
  { key: "reasonOfLoss", label: "喪失事由", kind: "code", options: REASONS_OF_LOSS },
];

/**
 * 受給者証の項目。受給者証名・公費負担者番号・公費受給者番号・有効期間は Coverage の標準の要素と
 * フォームの固定の欄に置くので、ここには入れない。所得区分の選択肢は公費負担者番号で決まる
 * (kindFieldsOf)。
 */
const SUBSIDY_FIELDS: readonly QualificationField[] = [
  { key: "issuerLocalGovCode", label: "証発行地方公共団体コード", kind: "text", maxLength: 6 },
  { key: "segment", label: "区分", kind: "text", maxLength: 20 },
  { key: INCOME_SEGMENT_KEY, label: "所得区分", kind: "code", options: incomeSegmentsOf("") },
  {
    key: "designatedInstitution",
    label: "指定医療機関",
    kind: "code",
    options: DESIGNATED_INSTITUTION_STATUSES,
  },
  { key: "alwaysReimbursement", label: "常に償還払い", kind: "code", options: ALWAYS_REIMBURSEMENT_FLAGS },
  { key: "maxCopaymentAggregated", label: "上限額種別またぎの合算", kind: "code", options: PRESENCE_FLAGS },
  { key: "maxCopaymentUnlisted", label: "上限額の未記載の条件", kind: "code", options: PRESENCE_FLAGS },
  { key: REMARKS_KEY, label: "備考", kind: "textarea" },
];

/** 医療保険の負担割合(%)。1 割・2 割・3 割のどれか。 */
export const COPAY_PERCENT_OPTIONS: readonly CodeOption[] = [
  { code: "10", display: "10" },
  { code: "20", display: "20" },
  { code: "30", display: "30" },
];

/** 高齢受給者証(70〜74 歳)の負担割合(%)。2 割か 3 割。 */
const ELDERLY_COPAY_PERCENT_OPTIONS = COPAY_PERCENT_OPTIONS.filter((option) => option.code !== "10");

/** 特定疾病療養受療証の自己負担限度額(円)。2 万円は慢性腎不全の上位所得者だけ。 */
const SPECIFIC_DISEASE_BASE_SELF_PAY = "10000";
const SPECIFIC_DISEASE_SELF_PAY_OPTIONS: readonly CodeOption[] = [
  { code: SPECIFIC_DISEASE_BASE_SELF_PAY, display: "10,000" },
  { code: "20000", display: "20,000" },
];
/** 認定疾病のうち、人工透析を必要とする慢性腎不全。 */
const CHRONIC_RENAL_FAILURE_CATEGORY = "1";

/** 証区分のうち、標準負担額の減額を含まない限度額適用認定証。 */
const PLAIN_LIMIT_CLASSIFICATION = "01";
/** 適用区分のうち低所得のもの(オ・低所得Ⅰ/Ⅱ)。標準負担額の減額と長期入院該当日はこの区分だけが持つ。 */
const LOW_INCOME_LIMIT_FLAGS: readonly string[] = ["A05", "A06", "B05", "B06", "B07", "B08"];

/** 種類ごとの項目。有効期間は Coverage.period に置くので、ここには入れない。 */
export const KIND_FIELDS: Record<CoverageKind, readonly QualificationField[]> = {
  insurance: [
    { key: "insuredName", label: "被保険者氏名", kind: "text" },
    ...QUALIFICATION_DATE_FIELDS,
    { key: "cardIssuanceDate", label: "交付日", kind: "date" },
    { key: "preschoolClassification", label: "未就学", kind: "flag", options: PRESCHOOL_CLASSIFICATIONS },
  ],
  "elderly-recipient": [
    { key: "elderlyIssuanceDate", label: "交付日", kind: "date" },
    {
      key: "elderlyContributionRatio",
      label: "負担割合(%)",
      kind: "integer",
      options: ELDERLY_COPAY_PERCENT_OPTIONS,
      min: 1,
      max: 100,
    },
  ],
  "limit-application": [
    { key: "limitClassification", label: "証区分", kind: "code", options: LIMIT_CERTIFICATE_CLASSIFICATIONS },
    { key: "limitClassificationFlag", label: "適用区分", kind: "code", options: LIMIT_CERTIFICATE_FLAGS },
    { key: "limitIssuanceDate", label: "交付日", kind: "date" },
    { key: "limitLongTermDate", label: "長期入院該当日", kind: "date" },
  ],
  "specific-disease": [
    { key: "specificDiseaseCategory", label: "認定疾病", kind: "code", options: SPECIFIC_DISEASE_CATEGORIES },
    { key: "specificDiseaseIssuanceDate", label: "交付日", kind: "date" },
    {
      key: "specificDiseaseSelfPay",
      label: "自己負担限度額(円)",
      kind: "integer",
      options: SPECIFIC_DISEASE_SELF_PAY_OPTIONS,
    },
  ],
  "public-expense": SUBSIDY_FIELDS,
  "medical-subsidy": SUBSIDY_FIELDS,
  "medical-assistance": QUALIFICATION_DATE_FIELDS,
};

const MEDICAL_TICKET_FIELDS: readonly QualificationField[] = [
  { key: "ticketType", label: "券種別", kind: "code", options: TICKET_TYPES },
  { key: "treatmentMonth", label: "診療年月", kind: "month" },
  { key: "validDate", label: "有効開始日", kind: "date" },
  { key: "expirationDate", label: "有効終了日", kind: "date" },
  { key: "issueNumber", label: "交付番号", kind: "text" },
  { key: "treatmentType", label: "診療別", kind: "code", options: MEDICAL_TREATMENT_TYPES },
  { key: "singleOrCombinedUse", label: "単独・併用別", kind: "code", options: SINGLE_OR_COMBINED_USES },
  { key: "selfPayAmount", label: "本人支払額(円)", kind: "integer" },
  { key: "designatedInstitutionCode", label: "指定医療機関コード", kind: "text", maxLength: 10 },
  { key: "designatedInstitutionName", label: "指定医療機関名", kind: "text" },
  { key: "prescriptionIssuerCode", label: "処方箋発行元医療機関コード", kind: "text", maxLength: 10 },
  { key: "prescriptionIssuerName", label: "処方箋発行元医療機関名", kind: "text" },
  { key: "injuryName1", label: "傷病名1", kind: "text" },
  { key: "injuryName2", label: "傷病名2", kind: "text" },
  { key: "injuryName3", label: "傷病名3", kind: "text" },
  { key: "statusOfSocialInsurance", label: "社会保険", kind: "code", options: APPLICABILITY_STATUSES },
  { key: "statusOfInfection", label: "感染症法37条の2", kind: "code", options: APPLICABILITY_STATUSES },
  { key: "statusOfElderlyMedicalCare", label: "後期高齢者医療", kind: "code", options: APPLICABILITY_STATUSES },
  { key: "statusOfPrefecturalExpenses", label: "都道府県費", kind: "code", options: APPLICABILITY_STATUSES },
  { key: "districtContactName", label: "地区担当員名", kind: "text" },
  { key: "handlingContactName", label: "取扱担当者名", kind: "text" },
  { key: "remarks1", label: "備考1", kind: "text" },
  { key: "remarks2", label: "備考2", kind: "text" },
  { key: "remarks3", label: "備考3", kind: "text" },
];

const MAX_COPAYMENT_FIELDS: readonly QualificationField[] = [
  { key: "type", label: "種別", kind: "code", options: MAX_COPAYMENT_TYPES },
  { key: "burdenDefinition", label: "負担定義", kind: "code", options: BURDEN_DEFINITIONS },
  { key: "firstVisitOnly", label: "初診のみ適用", kind: "code", options: FIRST_VISIT_ONLY_FLAGS },
  { key: "burdenRatioPerDay", label: "負担率・日(%)", kind: "integer", min: 1, max: 100 },
  { key: "burdenRatioPerMonth", label: "負担率・月(%)", kind: "integer", min: 1, max: 100 },
  { key: "burdenRatioPerTimes", label: "負担率・回(%)", kind: "integer", min: 1, max: 100 },
  { key: "amountPerDay", label: "金額・日(円)", kind: "integer" },
  { key: "amountPerMonth", label: "金額・月(円)", kind: "integer" },
  { key: "amountPerTimes", label: "金額・回(円)", kind: "integer" },
  { key: "maxTimesPerDay", label: "上限回数・日", kind: "integer", min: 1, max: 99 },
  { key: "maxTimesPerMonth", label: "上限回数・月", kind: "integer", min: 1, max: 99 },
  { key: "dietaryCostBurden", label: "食事療養費負担", kind: "code", options: DIETARY_COST_BURDENS },
  { key: "dietaryAmountPerDay", label: "食事療養助成額・日(円)", kind: "integer" },
];

/** 1 件の中に何件でも持てる項目の組。key は extension の url を兼ねる。 */
export interface EntryGroup {
  key: string;
  label: string;
  fields: readonly QualificationField[];
}

const MEDICAL_TICKET_GROUP: EntryGroup = {
  key: "medicalTicket",
  label: "医療券・調剤券",
  fields: MEDICAL_TICKET_FIELDS,
};
/** 自己負担上限額の組の key。 */
export const MAX_COPAYMENT_KEY = "maxCopayment";
const MAX_COPAYMENT_GROUP: EntryGroup = {
  key: MAX_COPAYMENT_KEY,
  label: "自己負担上限額",
  fields: MAX_COPAYMENT_FIELDS,
};
const SUBSIDY_ENTRY_GROUPS = [MAX_COPAYMENT_GROUP];

/** 種類ごとの、何件でも持てる項目の組。 */
export const KIND_ENTRY_GROUPS: Record<CoverageKind, readonly EntryGroup[]> = {
  insurance: [],
  "elderly-recipient": [],
  "limit-application": [],
  "specific-disease": [],
  "public-expense": SUBSIDY_ENTRY_GROUPS,
  "medical-subsidy": SUBSIDY_ENTRY_GROUPS,
  "medical-assistance": [MEDICAL_TICKET_GROUP],
};

/** フォームに出す種類ごとの項目。所得区分の選択肢を公費負担者番号から決める。 */
export function kindFieldsOf(kind: CoverageKind, insurerNumber: string): readonly QualificationField[] {
  if (!isSubsidyKind(kind)) return KIND_FIELDS[kind];
  return KIND_FIELDS[kind].map((field) =>
    field.key === INCOME_SEGMENT_KEY ? { ...field, options: incomeSegmentsOf(insurerNumber) } : field,
  );
}

/** 満年齢。生年月日が無ければ null。 */
export function ageOn(birthDate: string | undefined, day: string): number | null {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}/.test(birthDate)) return null;
  const years = Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return day.slice(5, 10) < birthDate.slice(5, 10) ? years - 1 : years;
}

/** 後期高齢者医療の保険者番号か(法別番号 39 の 8 桁。6 桁の番号は国保)。 */
export function isLateElderlyInsurer(insurerNumber: string): boolean {
  const number = insurerNumber.trim();
  return number.length === 8 && number.startsWith("39");
}

/** 低所得の適用区分か。 */
export function isLowIncomeLimitFlag(flag: string | undefined): boolean {
  return LOW_INCOME_LIMIT_FLAGS.includes(flag ?? "");
}

/** 標準負担額の減額を含む証区分か。 */
export function isReductionLimitClassification(classification: string | undefined): boolean {
  return Boolean(classification) && classification !== PLAIN_LIMIT_CLASSIFICATION;
}

/** 自己負担限度額が 1 万円に決まっている認定疾病か(慢性腎不全以外)。 */
export function hasFixedSpecificDiseaseSelfPay(category: string | undefined): boolean {
  return Boolean(category) && category !== CHRONIC_RENAL_FAILURE_CATEGORY;
}

/**
 * フォームに出す項目。入力済みの値と患者の年齢(分からなければ null)で、制度上あり得る項目と
 * 選択肢に絞る。登録済みの値は、絞った外にあっても選ばれたまま残す。
 */
export function formFieldsOf(
  kind: CoverageKind,
  values: CoverageFormValues,
  age: number | null,
): readonly QualificationField[] {
  const f = values.fields;
  const lowIncome = isLowIncomeLimitFlag(f.limitClassificationFlag);
  const narrowed = (field: QualificationField, allowed: (code: string) => boolean): QualificationField => ({
    ...field,
    options: field.options?.filter((option) => allowed(option.code) || option.code === f[field.key]),
  });

  return kindFieldsOf(kind, values.insurerNumber).flatMap((field) => {
    switch (field.key) {
      case "limitClassificationFlag": {
        if (age === null) return field;
        // 適用区分のコードは 70 歳未満が A、70 歳以上が B で始まる。
        const prefix = age >= 70 ? "B" : "A";
        return narrowed(field, (code) => code.startsWith(prefix));
      }
      case "limitClassification":
        return !f.limitClassificationFlag || lowIncome
          ? field
          : narrowed(field, (code) => code === PLAIN_LIMIT_CLASSIFICATION);
      case "limitLongTermDate":
        return lowIncome || f.limitLongTermDate ? field : [];
      case "specificDiseaseSelfPay":
        return hasFixedSpecificDiseaseSelfPay(f.specificDiseaseCategory)
          ? narrowed(field, (code) => code === SPECIFIC_DISEASE_BASE_SELF_PAY)
          : field;
      default:
        return field;
    }
  });
}

/** 項目を 1 つ変えたあとの値。変えた値で決まるほかの項目(認定疾病で決まる自己負担限度額)も入れる。 */
export function withFieldValue(fields: FieldValues, key: string, value: string): FieldValues {
  const next = { ...fields, [key]: value };
  if (key === "specificDiseaseCategory" && hasFixedSpecificDiseaseSelfPay(value)) {
    next.specificDiseaseSelfPay = SPECIFIC_DISEASE_BASE_SELF_PAY;
  }
  return next;
}

/** 登録する値。後期高齢者医療の保険は記号・枝番を持たず、本人だけ。 */
export function normalizedCoverageForm(kind: CoverageKind, values: CoverageFormValues): CoverageFormValues {
  if (kind !== "insurance" || !isLateElderlyInsurer(values.insurerNumber)) return values;
  return { ...values, symbol: "", branch: "", relationship: "self" };
}

/** 保険で選ぶ被保険者証区分。医療扶助は種類として別に持つので外す。 */
export const INSURANCE_CARD_CLASSIFICATIONS = INSURED_CARD_CLASSIFICATIONS.filter(
  (c) => c.code !== MEDICAL_ASSISTANCE_CLASSIFICATION,
);

export type CoverageStatus = "active" | "cancelled";

export const COVERAGE_STATUS_OPTIONS: { code: CoverageStatus; display: string }[] = [
  { code: "active", display: "有効" },
  { code: "cancelled", display: "失効" },
];

export const RELATIONSHIP_OPTIONS: readonly CodeOption[] = [
  { code: "self", display: "本人" },
  { code: "other", display: "家族" },
];

/** 項目の key → 入力欄の文字列。 */
export type FieldValues = Record<string, string>;

/** 何件でも持てる項目の組の 1 件。key は React の key。 */
export interface CoverageEntry {
  key: number;
  values: FieldValues;
}

export interface CoverageFormValues {
  status: CoverageStatus;
  /** 被保険者証区分(OQSCD010)。保険だけが持つ。 */
  classification: string;
  /** 保険者番号。公費・医療費助成・医療扶助では公費負担者番号。 */
  insurerNumber: string;
  insurerName: string;
  symbol: string;
  /** 被保険者証番号。公費・医療費助成・医療扶助では受給者番号。 */
  number: string;
  branch: string;
  relationship: string;
  /** 証の有効期間。医療扶助には無い(資格取得日・喪失日で持つ)。 */
  periodStart: string;
  periodEnd: string;
  copayPercent: string;
  /** 受給者証名。公費・医療費助成だけが持つ。 */
  certificationName: string;
  /** 種類ごとの項目(KIND_FIELDS)。 */
  fields: FieldValues;
  /** 何件でも持てる項目の組(KIND_ENTRY_GROUPS)。キーは組の key。 */
  entries: Record<string, CoverageEntry[]>;
  /** 証がぶら下がる保険の id。証だけが持つ。 */
  parentId: string;
}

export const emptyCoverageForm: CoverageFormValues = {
  status: "active",
  classification: "",
  insurerNumber: "",
  insurerName: "",
  symbol: "",
  number: "",
  branch: "",
  relationship: "",
  periodStart: "",
  periodEnd: "",
  copayPercent: "",
  certificationName: "",
  fields: {},
  entries: {},
  parentId: "",
};

export function newCoverageEntry(values: FieldValues = {}): CoverageEntry {
  return { key: newDraftKey(), values };
}

function qualificationOf(coverage: fhir4.Coverage): fhir4.Extension[] {
  return coverage.extension?.find((e) => e.url === QUALIFICATION_EXT_URL)?.extension ?? [];
}

/** 証がぶら下がる保険の id。証でないものと、保険に結び付いていない証は空文字。 */
export function parentCoverageId(coverage: fhir4.Coverage): string {
  const reference = coverage.extension?.find((e) => e.url === PARENT_COVERAGE_EXT_URL)?.valueReference
    ?.reference;
  return reference?.startsWith("Coverage/") ? reference.slice("Coverage/".length) : "";
}

/** Coverage の種類。レセコンから取り込んだものは種類の coding を持たず、保険として扱う。 */
export function coverageKindOf(coverage: fhir4.Coverage): CoverageKind {
  const code = coverage.type?.coding?.find((c) => c.system === COVERAGE_KIND_SYSTEM)?.code;
  return COVERAGE_KINDS.find((k) => k.code === code)?.code ?? "insurance";
}

function fieldExtension(field: QualificationField, text: string | undefined): fhir4.Extension | null {
  const value = text?.trim();
  if (!value) return null;

  switch (field.kind) {
    case "date":
      return { url: field.key, valueDate: value };
    case "code":
    case "flag":
      return { url: field.key, valueCode: value };
    case "integer": {
      const n = Number(value);
      return Number.isInteger(n) ? { url: field.key, valueInteger: n } : null;
    }
    default:
      return { url: field.key, valueString: value };
  }
}

function fieldExtensions(fields: readonly QualificationField[], values: FieldValues): fhir4.Extension[] {
  return fields.flatMap((field) => fieldExtension(field, values[field.key]) ?? []);
}

/** 被保険者証区分。医療扶助は種類から決まる。証は区分を持たない。 */
function classificationOf(values: CoverageFormValues, kind: CoverageKind): string {
  if (kind === "medical-assistance") return MEDICAL_ASSISTANCE_CLASSIFICATION;
  return kind === "insurance" ? values.classification : "";
}

/**
 * 資格確認の extension。入力が 1 つも無ければ作らない。レセコンから取り込んだものは
 * 受給者証名をレセコンの名称(type.text)で持つので、ここには入れない。
 */
function qualificationExtension(values: CoverageFormValues, kind: CoverageKind, imported: boolean): fhir4.Extension[] {
  const classification = classificationOf(values, kind);
  const named = isSubsidyKind(kind) && !imported;
  const extension: fhir4.Extension[] = [
    ...(classification ? [{ url: CLASSIFICATION_KEY, valueCode: classification }] : []),
    ...(named ? stringExtension(CERTIFICATION_NAME_KEY, values.certificationName) : []),
    ...fieldExtensions(KIND_FIELDS[kind], values.fields),
  ];

  for (const group of KIND_ENTRY_GROUPS[kind]) {
    for (const entry of values.entries[group.key] ?? []) {
      const fields = fieldExtensions(group.fields, entry.values);
      if (fields.length > 0) extension.push({ url: group.key, extension: fields });
    }
  }

  return extension.length > 0 ? [{ url: QUALIFICATION_EXT_URL, extension }] : [];
}

function withoutUrls(extensions: fhir4.Extension[] | undefined, urls: string[]): fhir4.Extension[] {
  return (extensions ?? []).filter((e) => !urls.includes(e.url));
}

function stringExtension(url: string, text: string): fhir4.Extension[] {
  const value = text.trim();
  return value ? [{ url, valueString: value }] : [];
}

/** `publicPayer` は公費(医療扶助を含む)。番号の体系が保険者番号ではなく公費負担者番号になる。 */
function payorOf(values: CoverageFormValues, publicPayer: boolean): fhir4.Reference {
  const number = values.insurerNumber.trim();
  const name = values.insurerName.trim();
  // payor は 1..* が必須。番号が無いとき(証は保険者を持たない)も名称だけで満たす。
  if (!number) return { display: name || "保険者不明" };
  return {
    identifier: { system: publicPayer ? PUBLIC_PAYER_NUMBER_SYSTEM : INSURER_NUMBER_SYSTEM, value: number },
    ...(name ? { display: name } : {}),
  };
}

function costOf(values: CoverageFormValues): fhir4.CoverageCostToBeneficiary[] | undefined {
  const text = values.copayPercent.trim();
  const percent = Number(text);
  if (!text || !Number.isFinite(percent)) return undefined;
  return [
    {
      type: { coding: [{ system: COPAY_TYPE_SYSTEM, code: "copaypct" }] },
      valueQuantity: { value: percent, unit: "%", system: "http://unitsofmeasure.org", code: "%" },
    },
  ];
}

function typeOf(values: CoverageFormValues, kind: CoverageKind): fhir4.CodeableConcept {
  const display = displayOf(COVERAGE_KINDS, kind);
  const name =
    kind === "insurance"
      ? displayOf(INSURED_CARD_CLASSIFICATIONS, values.classification)
      : isSubsidyKind(kind)
        ? values.certificationName.trim()
        : "";
  return {
    coding: [{ system: COVERAGE_KIND_SYSTEM, code: kind, display }],
    text: name || display,
  };
}

/**
 * フォームの値から Coverage を作る。`base` は編集元。
 *
 * レセコンから取り込んだものは、資格確認の extension だけを差し替えて残りを元のまま返す。
 * カルテで登録したものは全体を組み直す。証はフォームで選んだ保険にぶら下げる。
 */
export function buildCoverage(
  values: CoverageFormValues,
  patientId: string,
  kind: CoverageKind,
  base?: fhir4.Coverage,
): fhir4.Coverage {
  const imported = Boolean(base && isImportedCoverage(base));
  const qualification = qualificationExtension(values, kind, imported);

  if (base && imported) {
    const extension = [...withoutUrls(base.extension, [QUALIFICATION_EXT_URL]), ...qualification];
    return { ...base, extension: extension.length > 0 ? extension : undefined };
  }

  const insurance = kind === "insurance";
  const assistance = kind === "medical-assistance";
  // 記号・番号を持たず、受給者番号で表す種類。
  const recipient = assistance || isSubsidyKind(kind);
  const number = values.number.trim();
  const parentId = CERTIFICATE_KINDS.includes(kind) ? values.parentId : "";
  const period = { start: values.periodStart || undefined, end: values.periodEnd || undefined };
  const extension = [
    ...withoutUrls(base?.extension, [
      QUALIFICATION_EXT_URL,
      PARENT_COVERAGE_EXT_URL,
      INSURED_SYMBOL_EXT,
      INSURED_NUMBER_EXT,
      INSURED_SUBNUMBER_EXT,
    ]),
    ...(insurance
      ? [
          ...stringExtension(INSURED_SYMBOL_EXT, values.symbol),
          ...stringExtension(INSURED_NUMBER_EXT, values.number),
          ...stringExtension(INSURED_SUBNUMBER_EXT, values.branch),
        ]
      : []),
    ...(parentId
      ? [{ url: PARENT_COVERAGE_EXT_URL, valueReference: { reference: `Coverage/${parentId}` } }]
      : []),
    ...qualification,
  ];

  return {
    ...base,
    resourceType: "Coverage",
    status: values.status,
    type: typeOf(values, kind),
    beneficiary: { reference: `Patient/${patientId}` },
    relationship:
      insurance && values.relationship
        ? { coding: [{ system: RELATIONSHIP_SYSTEM, code: values.relationship }] }
        : undefined,
    subscriberId: recipient && number ? number : undefined,
    period: !assistance && (period.start || period.end) ? period : undefined,
    payor: [payorOf(values, recipient)],
    costToBeneficiary: insurance ? costOf(values) : undefined,
    extension: extension.length > 0 ? extension : undefined,
  };
}

function extensionText(extension: fhir4.Extension): string {
  if (extension.valueInteger !== undefined) return String(extension.valueInteger);
  return extension.valueString ?? extension.valueDate ?? extension.valueCode ?? "";
}

function fieldValues(fields: readonly QualificationField[], extensions: fhir4.Extension[] | undefined): FieldValues {
  const values: FieldValues = {};
  for (const field of fields) {
    const found = extensions?.find((e) => e.url === field.key);
    if (found) values[field.key] = extensionText(found);
  }
  return values;
}

export function parseCoverageForm(coverage: fhir4.Coverage): CoverageFormValues {
  const kind = coverageKindOf(coverage);
  const qualification = qualificationOf(coverage);
  const copay = coverageCopayPercent(coverage);
  const identified = Boolean(coverage.payor?.[0]?.identifier);
  const imported = isImportedCoverage(coverage);

  return {
    status: coverage.status === "active" ? "active" : "cancelled",
    classification: qualification.find((e) => e.url === CLASSIFICATION_KEY)?.valueCode ?? "",
    insurerNumber: coverage.payor?.[0]?.identifier?.value ?? "",
    // カルテで登録したものの、番号の無い payor の名称は必須を満たすための埋め草。入力欄には戻さない。
    insurerName: identified || imported ? (coverage.payor?.[0]?.display ?? "") : "",
    // レセコンから取り込んだ公費は、レセコンの名称を受給者証名とする。
    certificationName: imported
      ? (coverage.type?.text ?? "")
      : (qualification.find((e) => e.url === CERTIFICATION_NAME_KEY)?.valueString ?? ""),
    symbol: extensionValue(coverage, INSURED_SYMBOL_EXT) ?? "",
    number: extensionValue(coverage, INSURED_NUMBER_EXT) ?? coverage.subscriberId ?? "",
    branch: extensionValue(coverage, INSURED_SUBNUMBER_EXT) ?? "",
    relationship:
      coverage.relationship?.coding?.find((c) => c.system === RELATIONSHIP_SYSTEM)?.code ?? "",
    periodStart: coverage.period?.start ?? "",
    periodEnd: coverage.period?.end ?? "",
    copayPercent: copay === null ? "" : String(copay),
    fields: fieldValues(KIND_FIELDS[kind], qualification),
    entries: Object.fromEntries(
      KIND_ENTRY_GROUPS[kind].map((group) => [
        group.key,
        qualification
          .filter((e) => e.url === group.key)
          .map((e) => newCoverageEntry(fieldValues(group.fields, e.extension))),
      ]),
    ),
    parentId: parentCoverageId(coverage),
  };
}

/**
 * 履歴の中での状態。開始前・期限切れは、status が有効のまま有効期間の前・後にあるもの。
 * いま使えるのは current だけ。
 */
export type CoverageState = "current" | "upcoming" | "expired" | "cancelled";

const STATE_LABELS: Record<CoverageState, string> = {
  current: "",
  upcoming: "開始前",
  expired: "期限切れ",
  cancelled: "失効",
};

export function coverageStateLabel(state: CoverageState): string {
  return STATE_LABELS[state];
}

/** カードに出す項目 1 つ(項目名と値)。 */
export interface CoverageItem {
  label: string;
  value: string;
  /** その証でまず読む値(負担割合・適用区分など)。大きく出す。 */
  primary?: boolean;
  /** 値が長い項目(医療券・調剤券、自己負担上限額、備考など)。カードの幅いっぱいを 1 行で使う。 */
  full?: boolean;
  /** 有効期間の過ぎた医療券・調剤券。カードの履歴に畳む。 */
  past?: boolean;
}

/** カード 1 枚(証 1 件)。 */
export interface CoverageCardRow {
  id: string;
  kind: CoverageKind;
  /** 保険の名称(国保など)、受給者証名。証は種類の名前が見出しになるので空。 */
  name: string;
  items: CoverageItem[];
  start: string;
  end: string;
  state: CoverageState;
  imported: boolean;
}

function optionLabel(fields: readonly QualificationField[], key: string, values: FieldValues): string {
  return displayOf(fields.find((f) => f.key === key)?.options ?? [], values[key]);
}

function range(start: string | undefined, end: string | undefined): string {
  return start || end ? `${start ?? ""} 〜 ${end ?? ""}` : "";
}

function suffixed(value: string | undefined, unit: string): string {
  return value ? `${value}${unit}` : "";
}

type TicketTiming = "current" | "upcoming" | "past";

const TICKET_TIMING_ORDER: Record<TicketTiming, number> = { current: 0, upcoming: 1, past: 2 };

/**
 * 医療券・調剤券が今日使えるか。有効開始日・終了日が無ければ診療年月の月初から月末までとみなす
 * (月末は「YYYY-MM-31」として文字列で比べる。31 日の無い月でも翌月 1 日より前になる)。
 * どちらも無いものは判断できないので使えるものとして出す。
 */
function ticketTiming(values: FieldValues, today: string): TicketTiming {
  const month = values.treatmentMonth ?? "";
  const start = values.validDate || (month ? `${month}-01` : "");
  const end = values.expirationDate || (month ? `${month}-31` : "");
  if (end && end < today) return "past";
  if (start && start > today) return "upcoming";
  return "current";
}

/** 医療券・調剤券を、使えるもの・開始前・期限切れの順に、それぞれ新しい順に並べる。 */
function ticketItems(entries: CoverageEntry[], today: string): CoverageItem[] {
  const newest = (values: FieldValues) => values.validDate || values.treatmentMonth || "";
  return entries
    .map((entry) => ({ values: entry.values, timing: ticketTiming(entry.values, today) }))
    .sort(
      (a, b) =>
        TICKET_TIMING_ORDER[a.timing] - TICKET_TIMING_ORDER[b.timing] ||
        newest(b.values).localeCompare(newest(a.values)),
    )
    .map(({ values, timing }) => ticketItem(values, timing));
}

function ticketItem(values: FieldValues, timing: TicketTiming): CoverageItem {
  return {
    label: optionLabel(MEDICAL_TICKET_FIELDS, "ticketType", values) || "医療券・調剤券",
    full: true,
    past: timing === "past",
    value: [
      timing === "upcoming" ? "開始前" : "",
      values.treatmentMonth ? `${values.treatmentMonth} 診療分` : "",
      range(values.validDate, values.expirationDate),
      optionLabel(MEDICAL_TICKET_FIELDS, "treatmentType", values),
      optionLabel(MEDICAL_TICKET_FIELDS, "singleOrCombinedUse", values),
      values.selfPayAmount ? `本人支払額 ${values.selfPayAmount}円` : "",
      [values.injuryName1, values.injuryName2, values.injuryName3].filter(Boolean).join("、"),
    ]
      .filter(Boolean)
      .join(" / ") || "(内容未入力)",
  };
}

function labeled(label: string, value: string | undefined, unit: string): string {
  return value ? `${label} ${value}${unit}` : "";
}

function maxCopaymentItem(values: FieldValues): CoverageItem {
  return {
    label: optionLabel(MAX_COPAYMENT_FIELDS, "type", values) || "自己負担上限額",
    full: true,
    value: [
      optionLabel(MAX_COPAYMENT_FIELDS, "burdenDefinition", values),
      values.firstVisitOnly === "1" ? optionLabel(MAX_COPAYMENT_FIELDS, "firstVisitOnly", values) : "",
      labeled("負担率", values.burdenRatioPerDay, "%/日"),
      labeled("負担率", values.burdenRatioPerMonth, "%/月"),
      labeled("負担率", values.burdenRatioPerTimes, "%/回"),
      suffixed(values.amountPerDay, "円/日"),
      suffixed(values.amountPerMonth, "円/月"),
      suffixed(values.amountPerTimes, "円/回"),
      labeled("上限", values.maxTimesPerDay, "回/日"),
      labeled("上限", values.maxTimesPerMonth, "回/月"),
      values.dietaryCostBurden
        ? `食事療養費 ${optionLabel(MAX_COPAYMENT_FIELDS, "dietaryCostBurden", values)}`
        : "",
      labeled("食事療養助成額", values.dietaryAmountPerDay, "円/日"),
    ]
      .filter(Boolean)
      .join(" / ") || "(内容未入力)",
  };
}

function subsidyItems(values: CoverageFormValues, fields: readonly QualificationField[]): CoverageItem[] {
  const f = values.fields;
  const entriesOf = (group: EntryGroup) => values.entries[group.key] ?? [];
  return [
    { label: "公費負担者番号", value: values.insurerNumber },
    { label: "受給者番号", value: values.number },
    { label: "有効期間", value: range(values.periodStart, values.periodEnd) },
    { label: "発行自治体コード", value: f.issuerLocalGovCode ?? "" },
    { label: "区分", value: f.segment ?? "" },
    { label: "所得区分", value: displayOf(incomeSegmentsOf(values.insurerNumber), f[INCOME_SEGMENT_KEY]) },
    { label: "指定医療機関", value: optionLabel(fields, "designatedInstitution", f) },
    { label: "常に償還払い", value: optionLabel(fields, "alwaysReimbursement", f) },
    { label: "種別またぎの合算", value: optionLabel(fields, "maxCopaymentAggregated", f) },
    { label: "未記載の条件", value: optionLabel(fields, "maxCopaymentUnlisted", f) },
    ...entriesOf(MAX_COPAYMENT_GROUP).map((entry) => maxCopaymentItem(entry.values)),
    { label: "備考", value: f[REMARKS_KEY] ?? "", full: true },
  ];
}

/**
 * 使える最後の日。有効終了日と、資格喪失日の前日の早い方。資格喪失日はその日から資格が無い日
 * (健康保険の喪失日・生活保護の廃止日)なので、当日はもう使えない。
 */
function lastUsableDay(periodEnd: string, disqualificationDate: string | undefined): string {
  const beforeLoss = disqualificationDate ? addDays(disqualificationDate, -1) : "";
  if (!periodEnd || !beforeLoss) return periodEnd || beforeLoss;
  return periodEnd < beforeLoss ? periodEnd : beforeLoss;
}

/**
 * 使える期間(開始日と最後の日。どちらも空なら限りが無い)。医療扶助は証の有効期間を持たないので資格の期間で見る
 * (レセコンから取り込んだものは有効期間を持つ)。
 */
export function coveragePeriodOf(kind: CoverageKind, values: CoverageFormValues): { start: string; end: string } {
  const f = values.fields;
  const start = kind === "medical-assistance" ? f.qualificationDate || values.periodStart : values.periodStart;
  return { start, end: lastUsableDay(values.periodEnd, f.disqualificationDate) };
}

/** Coverage をカード 1 枚にする。`today` は期限切れの判定に使う日付(YYYY-MM-DD)。 */
export function coverageCardRow(coverage: fhir4.Coverage, today: string): CoverageCardRow {
  const kind = coverageKindOf(coverage);
  const values = parseCoverageForm(coverage);
  const fields = KIND_FIELDS[kind];
  const f = values.fields;
  const assistance = kind === "medical-assistance";
  const imported = isImportedCoverage(coverage);
  const { start, end } = coveragePeriodOf(kind, values);
  const tickets = assistance ? (values.entries[MEDICAL_TICKET_GROUP.key] ?? []) : [];
  const period: CoverageItem = { label: "有効期間", value: range(values.periodStart, values.periodEnd) };
  const qualification: CoverageItem[] = [
    { label: "資格取得日", value: f.qualificationDate ?? "" },
    { label: "資格喪失日", value: f.disqualificationDate ?? "" },
    { label: "喪失事由", value: optionLabel(fields, "reasonOfLoss", f) },
  ];

  let items: CoverageItem[];
  switch (kind) {
    case "insurance":
      items = [
        { label: "負担割合", value: suffixed(values.copayPercent, "%"), primary: true },
        period,
        { label: "被保険者証区分", value: displayOf(INSURED_CARD_CLASSIFICATIONS, values.classification) },
        { label: "保険者番号", value: values.insurerNumber },
        {
          label: "記号・番号・枝番",
          value: [values.symbol, values.number, values.branch].filter(Boolean).join("・"),
        },
        { label: "本人・家族", value: displayOf(RELATIONSHIP_OPTIONS, values.relationship) },
        { label: "被保険者氏名", value: f.insuredName ?? "" },
        ...qualification,
        { label: "交付日", value: f.cardIssuanceDate ?? "" },
        { label: "未就学", value: optionLabel(fields, "preschoolClassification", f) },
      ];
      break;
    case "elderly-recipient":
      items = [
        { label: "負担割合", value: suffixed(f.elderlyContributionRatio, "%"), primary: true },
        period,
        { label: "交付日", value: f.elderlyIssuanceDate ?? "" },
      ];
      break;
    case "limit-application":
      items = [
        { label: "適用区分", value: optionLabel(fields, "limitClassificationFlag", f), primary: true },
        period,
        { label: "証区分", value: optionLabel(fields, "limitClassification", f) },
        { label: "交付日", value: f.limitIssuanceDate ?? "" },
        { label: "長期入院該当日", value: f.limitLongTermDate ?? "" },
      ];
      break;
    case "specific-disease":
      items = [
        { label: "自己負担限度額", value: suffixed(f.specificDiseaseSelfPay, "円"), primary: true },
        period,
        { label: "認定疾病", value: optionLabel(fields, "specificDiseaseCategory", f) },
        { label: "交付日", value: f.specificDiseaseIssuanceDate ?? "" },
      ];
      break;
    case "public-expense":
    case "medical-subsidy":
      items = subsidyItems(values, fields);
      break;
    case "medical-assistance":
      items = [
        { label: "公費負担者番号", value: values.insurerNumber },
        { label: "受給者番号", value: values.number },
        // 取り込んだものの payor の名称はレセコンの公費の名称で、福祉事務所ではない。
        { label: "福祉事務所", value: imported ? "" : values.insurerName },
        ...(imported ? [period] : []),
        ...qualification,
        ...ticketItems(tickets, today),
      ];
      break;
  }

  const state: CoverageState =
    coverage.status !== "active"
      ? "cancelled"
      : end && end < today
        ? "expired"
        : start && start > today
          ? "upcoming"
          : "current";

  // 医療扶助は、今日使える医療券・調剤券が無いことを見出しに出す。
  if (assistance && state === "current" && !tickets.some((ticket) => ticketTiming(ticket.values, today) === "current")) {
    items.unshift({ label: "医療券・調剤券", value: "有効なものなし", primary: true });
  }

  return {
    id: coverage.id ?? "",
    kind,
    name: cardName(kind, coverage, values, imported),
    items: items.filter((item) => item.value),
    start,
    end,
    state,
    imported,
  };
}

/** カードの見出しの下に大きく出す名称。保険は保険者の名称、公費・医療費助成は受給者証名。 */
function cardName(kind: CoverageKind, coverage: fhir4.Coverage, values: CoverageFormValues, imported: boolean) {
  if (kind === "insurance") return values.insurerName || coverageDisplayName(coverage);
  if (isSubsidyKind(kind)) return values.certificationName;
  return kind === "medical-assistance" && imported ? coverageDisplayName(coverage) : "";
}

function byCurrentThenNewest(a: CoverageCardRow, b: CoverageCardRow): number {
  return Number(b.state === "current") - Number(a.state === "current") || b.start.localeCompare(a.start);
}

/** 保険の中の、ある種類の証の置き場。 */
export interface CertificateSlot {
  kind: CoverageKind;
  /** いま使える証。無ければ未登録として出す。 */
  current: CoverageCardRow[];
  /** 開始前・期限切れ・失効の証。新しい順。 */
  past: CoverageCardRow[];
}

/** 保険 1 件と、その保険の証。 */
export interface InsuranceGroup {
  insurance: CoverageCardRow;
  /** 高齢受給者証・限度額適用認定証・特定疾病療養受療証の順。 */
  slots: CertificateSlot[];
}

export interface CoverageOverview {
  /** いま使える保険と開始前の保険。いま使えるものを先に、開始日の新しい順。 */
  insurances: InsuranceGroup[];
  /** 期限切れ・失効の保険。新しい順。 */
  pastInsurances: InsuranceGroup[];
  /** 保険に結び付いていない証(指す先の保険が見つからないものを含む)。 */
  orphanCertificates: CoverageCardRow[];
  /** 保険のタブ以外の、タブの種類ごとのカード。いま使えるものを先に、新しい順。 */
  standalone: Partial<Record<CoverageKind, CoverageCardRow[]>>;
}

/** 患者の Coverage を、保険とその証・タブごとのカードに組み直す。 */
export function coverageOverview(coverages: fhir4.Coverage[], today: string): CoverageOverview {
  const rowsOf = (kind: CoverageKind) =>
    coverages
      .filter((coverage) => coverageKindOf(coverage) === kind)
      .map((coverage) => coverageCardRow(coverage, today))
      .sort(byCurrentThenNewest);

  const insurances = rowsOf("insurance");
  const insuranceIds = new Set(insurances.map((row) => row.id));
  const certificates = coverages
    .filter((coverage) => CERTIFICATE_KINDS.includes(coverageKindOf(coverage)))
    .map((coverage) => ({ parentId: parentCoverageId(coverage), row: coverageCardRow(coverage, today) }))
    .sort((a, b) => byCurrentThenNewest(a.row, b.row));

  const groups = insurances.map((insurance): InsuranceGroup => {
    const own = certificates.filter((c) => c.parentId === insurance.id).map((c) => c.row);
    return {
      insurance,
      slots: CERTIFICATE_KINDS.map((kind) => {
        const ofKind = own.filter((row) => row.kind === kind);
        return {
          kind,
          current: ofKind.filter((row) => row.state === "current"),
          past: ofKind.filter((row) => row.state !== "current"),
        };
      }),
    };
  });

  const usable = (group: InsuranceGroup) => isUsableOrUpcoming(group.insurance.state);
  return {
    insurances: groups.filter(usable),
    pastInsurances: groups.filter((group) => !usable(group)),
    orphanCertificates: certificates
      .filter((c) => !insuranceIds.has(c.parentId))
      .sort((a, b) => CERTIFICATE_KINDS.indexOf(a.row.kind) - CERTIFICATE_KINDS.indexOf(b.row.kind))
      .map((c) => c.row),
    standalone: Object.fromEntries(
      COVERAGE_TABS.filter((kind) => kind !== "insurance").map((kind) => [kind, rowsOf(kind)]),
    ),
  };
}

function isUsableOrUpcoming(state: CoverageState): boolean {
  return state === "current" || state === "upcoming";
}

/** 証をぶら下げる保険の選択肢。いま使える・開始前の保険を先に、過去の保険をあとに並べる。 */
export function insuranceChoices(coverages: fhir4.Coverage[], today: string): CodeOption[] {
  const { insurances, pastInsurances } = coverageOverview(coverages, today);
  return [...insurances, ...pastInsurances].map(({ insurance }) => ({
    code: insurance.id,
    display: [insurance.name, range(insurance.start, insurance.end), coverageStateLabel(insurance.state)]
      .filter(Boolean)
      .join(" "),
  }));
}

/**
 * 患者のいま使える保険の負担割合(%)。高齢受給者証があればその割合。分からなければ undefined。
 * 国公費の本人負担割合を選ぶのに使う。
 */
export function currentCopayPercent(coverages: fhir4.Coverage[], today: string): number | undefined {
  const group = coverageOverview(coverages, today).insurances.find(({ insurance }) => insurance.state === "current");
  if (!group) return undefined;
  const byId = new Map(coverages.map((coverage) => [coverage.id ?? "", coverage]));
  const elderly = group.slots.find((slot) => slot.kind === "elderly-recipient")?.current[0];
  const elderlyCoverage = elderly && byId.get(elderly.id);
  const elderlyRatio = elderlyCoverage && parseCoverageForm(elderlyCoverage).fields.elderlyContributionRatio;
  if (elderlyRatio) return Number(elderlyRatio);
  const insurance = byId.get(group.insurance.id);
  return (insurance && coverageCopayPercent(insurance)) ?? undefined;
}
