// 保険・公費の登録・編集(Coverage の組み立てと、フォーム・一覧への読み戻し)。
//
// 項目はオンライン資格確認の資格確認結果(OQS-IF-002)の資格情報に合わせる。
// 保険・高齢受給者証・限度額適用認定証・特定疾病療養受療証・医療扶助は、それぞれ 1 件を
// 1 つの Coverage にする(種類は type の coding)。切り替わるたびに新しい 1 件を足し、
// 古いものを残すことで履歴になる。
//
// 3 つの証は保険者がその保険の加入者に出すもので、有効期間だけが保険と別に切られる。
// そこで証は期間を自分で持ち、どの保険の証かを PARENT_COVERAGE_EXT_URL で指す。
//
// レセコン取込と同じ意味の項目(保険者番号・記号番号・有効期間・負担割合)は取込と同じ要素に置き、
// それ以外の項目は 1 つの extension(QUALIFICATION_EXT_URL)に持つ。
// レセコンから取り込んだ保険は標準の要素をレセコンが上書きするので、カルテが書くのは
// この extension だけ(再取込でも引き継がれる)。

import { newDraftKey } from "../lib/form";
import {
  coverageCopayPercent,
  coverageDisplayName,
  extensionValue,
  INSURED_NUMBER_EXT,
  INSURED_SUBNUMBER_EXT,
  INSURED_SYMBOL_EXT,
  INSURER_NUMBER_SYSTEM,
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
const MEDICAL_TICKET_KEY = "medicalTicket";

export type CoverageKind =
  | "insurance"
  | "elderly-recipient"
  | "limit-application"
  | "specific-disease"
  | "medical-assistance";

const COVERAGE_KINDS: readonly { code: CoverageKind; display: string }[] = [
  { code: "insurance", display: "保険" },
  { code: "elderly-recipient", display: "高齢受給者証" },
  { code: "limit-application", display: "限度額適用認定証" },
  { code: "specific-disease", display: "特定疾病療養受療証" },
  { code: "medical-assistance", display: "医療扶助" },
];

/** 保険にぶら下がる証。 */
export const CERTIFICATE_KINDS: readonly CoverageKind[] = [
  "elderly-recipient",
  "limit-application",
  "specific-disease",
];

/** 区画のタブ。証は保険のタブの中で、保険ごとに出す。 */
export const COVERAGE_TABS: readonly CoverageKind[] = ["insurance", "medical-assistance"];

export function coverageKindLabel(kind: CoverageKind): string {
  return displayOf(COVERAGE_KINDS, kind);
}

export type QualificationFieldKind = "text" | "date" | "month" | "code" | "integer";

/** 資格確認の項目 1 つ。key は extension の url を兼ねる。 */
export interface QualificationField {
  key: string;
  label: string;
  kind: QualificationFieldKind;
  options?: readonly CodeOption[];
}

const QUALIFICATION_DATE_FIELDS: readonly QualificationField[] = [
  { key: "qualificationDate", label: "資格取得日", kind: "date" },
  { key: "disqualificationDate", label: "資格喪失日", kind: "date" },
  { key: "reasonOfLoss", label: "喪失事由", kind: "code", options: REASONS_OF_LOSS },
];

/** 種類ごとの項目。有効期間は Coverage.period に置くので、ここには入れない。 */
export const KIND_FIELDS: Record<CoverageKind, readonly QualificationField[]> = {
  insurance: [
    { key: "insuredName", label: "被保険者氏名", kind: "text" },
    ...QUALIFICATION_DATE_FIELDS,
    { key: "cardIssuanceDate", label: "交付日", kind: "date" },
    { key: "preschoolClassification", label: "未就学区分", kind: "code", options: PRESCHOOL_CLASSIFICATIONS },
  ],
  "elderly-recipient": [
    { key: "elderlyIssuanceDate", label: "交付日", kind: "date" },
    { key: "elderlyContributionRatio", label: "負担割合(%)", kind: "integer" },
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
    { key: "specificDiseaseSelfPay", label: "自己負担限度額(円)", kind: "integer" },
  ],
  "medical-assistance": QUALIFICATION_DATE_FIELDS,
};

export const MEDICAL_TICKET_FIELDS: readonly QualificationField[] = [
  { key: "ticketType", label: "券種別", kind: "code", options: TICKET_TYPES },
  { key: "treatmentMonth", label: "診療年月", kind: "month" },
  { key: "validDate", label: "有効開始日", kind: "date" },
  { key: "expirationDate", label: "有効終了日", kind: "date" },
  { key: "issueNumber", label: "交付番号", kind: "text" },
  { key: "treatmentType", label: "診療別", kind: "code", options: MEDICAL_TREATMENT_TYPES },
  { key: "singleOrCombinedUse", label: "単独・併用別", kind: "code", options: SINGLE_OR_COMBINED_USES },
  { key: "selfPayAmount", label: "本人支払額(円)", kind: "integer" },
  { key: "designatedInstitutionCode", label: "指定医療機関コード", kind: "text" },
  { key: "designatedInstitutionName", label: "指定医療機関名", kind: "text" },
  { key: "prescriptionIssuerCode", label: "処方箋発行元医療機関コード", kind: "text" },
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

/** 医療券・調剤券の 1 件。key は React の key。 */
export interface CoverageEntry {
  key: number;
  values: FieldValues;
}

export interface CoverageFormValues {
  status: CoverageStatus;
  /** 被保険者証区分(OQSCD010)。保険だけが持つ。 */
  classification: string;
  /** 保険者番号。医療扶助では公費負担者番号。 */
  insurerNumber: string;
  insurerName: string;
  symbol: string;
  /** 被保険者証番号。医療扶助では受給者番号。 */
  number: string;
  branch: string;
  relationship: string;
  /** 証の有効期間。医療扶助には無い(資格取得日・喪失日で持つ)。 */
  periodStart: string;
  periodEnd: string;
  copayPercent: string;
  /** 種類ごとの項目(KIND_FIELDS)。 */
  fields: FieldValues;
  medicalTickets: CoverageEntry[];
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
  fields: {},
  medicalTickets: [],
};

export function newCoverageEntry(values: FieldValues = {}): CoverageEntry {
  return { key: newDraftKey(), values };
}

function qualificationOf(coverage: fhir4.Coverage): fhir4.Extension[] {
  return coverage.extension?.find((e) => e.url === QUALIFICATION_EXT_URL)?.extension ?? [];
}

/** 証がぶら下がる保険の id。保険・医療扶助と、保険に結び付いていない証は空文字。 */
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

/** 資格確認の extension。入力が 1 つも無ければ作らない。 */
function qualificationExtension(values: CoverageFormValues, kind: CoverageKind): fhir4.Extension[] {
  const classification = classificationOf(values, kind);
  const extension: fhir4.Extension[] = [
    ...(classification ? [{ url: CLASSIFICATION_KEY, valueCode: classification }] : []),
    ...fieldExtensions(KIND_FIELDS[kind], values.fields),
  ];

  if (kind === "medical-assistance") {
    for (const ticket of values.medicalTickets) {
      const fields = fieldExtensions(MEDICAL_TICKET_FIELDS, ticket.values);
      if (fields.length > 0) extension.push({ url: MEDICAL_TICKET_KEY, extension: fields });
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

function payorOf(values: CoverageFormValues): fhir4.Reference {
  const number = values.insurerNumber.trim();
  const name = values.insurerName.trim();
  // payor は 1..* が必須。番号が無いとき(証は保険者を持たない)も名称だけで満たす。
  if (!number) return { display: name || "保険者不明" };
  return {
    identifier: { system: INSURER_NUMBER_SYSTEM, value: number },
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
  return {
    coding: [{ system: COVERAGE_KIND_SYSTEM, code: kind, display }],
    text: kind === "insurance" ? displayOf(INSURED_CARD_CLASSIFICATIONS, values.classification) : display,
  };
}

/**
 * フォームの値から Coverage を作る。`base` は編集元。
 *
 * レセコンから取り込んだ保険は、資格確認の extension だけを差し替えて残りを元のまま返す。
 * カルテで登録したものは全体を組み直す。`parentId` は証を足す先の保険で、登録のときだけ渡す
 * (編集では元の参照をそのまま残す)。
 */
export function buildCoverage(
  values: CoverageFormValues,
  patientId: string,
  kind: CoverageKind,
  base?: fhir4.Coverage,
  parentId?: string,
): fhir4.Coverage {
  const qualification = qualificationExtension(values, kind);

  if (base && isImportedCoverage(base)) {
    const extension = [...withoutUrls(base.extension, [QUALIFICATION_EXT_URL]), ...qualification];
    return { ...base, extension: extension.length > 0 ? extension : undefined };
  }

  const insurance = kind === "insurance";
  const assistance = kind === "medical-assistance";
  const number = values.number.trim();
  const period = { start: values.periodStart || undefined, end: values.periodEnd || undefined };
  const extension = [
    ...withoutUrls(base?.extension, [
      QUALIFICATION_EXT_URL,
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
    // 医療扶助は記号・番号を持たず、受給者番号で表す。
    subscriberId: assistance && number ? number : undefined,
    period: !assistance && (period.start || period.end) ? period : undefined,
    payor: [payorOf(values)],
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
  const qualification = qualificationOf(coverage);
  const copay = coverageCopayPercent(coverage);
  const identified = Boolean(coverage.payor?.[0]?.identifier);

  return {
    status: coverage.status === "active" ? "active" : "cancelled",
    classification: qualification.find((e) => e.url === CLASSIFICATION_KEY)?.valueCode ?? "",
    insurerNumber: coverage.payor?.[0]?.identifier?.value ?? "",
    // カルテで登録したものの、番号の無い payor の名称は必須を満たすための埋め草。入力欄には戻さない。
    insurerName: identified || isImportedCoverage(coverage) ? (coverage.payor?.[0]?.display ?? "") : "",
    symbol: extensionValue(coverage, INSURED_SYMBOL_EXT) ?? "",
    number: extensionValue(coverage, INSURED_NUMBER_EXT) ?? coverage.subscriberId ?? "",
    branch: extensionValue(coverage, INSURED_SUBNUMBER_EXT) ?? "",
    relationship:
      coverage.relationship?.coding?.find((c) => c.system === RELATIONSHIP_SYSTEM)?.code ?? "",
    periodStart: coverage.period?.start ?? "",
    periodEnd: coverage.period?.end ?? "",
    copayPercent: copay === null ? "" : String(copay),
    fields: fieldValues(KIND_FIELDS[coverageKindOf(coverage)], qualification),
    medicalTickets: qualification
      .filter((e) => e.url === MEDICAL_TICKET_KEY)
      .map((e) => newCoverageEntry(fieldValues(MEDICAL_TICKET_FIELDS, e.extension))),
  };
}

/** 履歴の中での状態。期限切れは status が有効のまま有効期間を過ぎたもの。 */
export type CoverageState = "current" | "expired" | "cancelled";

const STATE_LABELS: Record<CoverageState, string> = { current: "", expired: "期限切れ", cancelled: "失効" };

export function coverageStateLabel(state: CoverageState): string {
  return STATE_LABELS[state];
}

/** カードに出す項目 1 つ(項目名と値)。 */
export interface CoverageItem {
  label: string;
  value: string;
  /** その証でまず読む値(負担割合・適用区分など)。大きく出す。 */
  primary?: boolean;
  /** 値が長い項目(医療券・調剤券)。カードの幅いっぱいを 1 行で使う。 */
  full?: boolean;
}

/** カード 1 枚(証 1 件)。 */
export interface CoverageCardRow {
  id: string;
  kind: CoverageKind;
  /** 保険の名称(国保など)。証は種類の名前が見出しになるので空。 */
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

function ticketItem(values: FieldValues): CoverageItem {
  return {
    label: optionLabel(MEDICAL_TICKET_FIELDS, "ticketType", values) || "医療券・調剤券",
    full: true,
    value: [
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

/** Coverage をカード 1 枚にする。`today` は期限切れの判定に使う日付(YYYY-MM-DD)。 */
export function coverageCardRow(coverage: fhir4.Coverage, today: string): CoverageCardRow {
  const kind = coverageKindOf(coverage);
  const values = parseCoverageForm(coverage);
  const fields = KIND_FIELDS[kind];
  const f = values.fields;
  const assistance = kind === "medical-assistance";
  // 医療扶助は証の有効期間を持たないので、資格の期間で並べる。
  const start = assistance ? (f.qualificationDate ?? "") : values.periodStart;
  const end = assistance ? (f.disqualificationDate ?? "") : values.periodEnd;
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
        { label: "保険者番号", value: values.insurerNumber },
        {
          label: "記号・番号・枝番",
          value: [values.symbol, values.number, values.branch].filter(Boolean).join("・"),
        },
        { label: "本人・家族", value: displayOf(RELATIONSHIP_OPTIONS, values.relationship) },
        { label: "被保険者氏名", value: f.insuredName ?? "" },
        ...qualification,
        { label: "交付日", value: f.cardIssuanceDate ?? "" },
        { label: "未就学区分", value: optionLabel(fields, "preschoolClassification", f) },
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
    case "medical-assistance":
      items = [
        { label: "公費負担者番号", value: values.insurerNumber },
        { label: "受給者番号", value: values.number },
        { label: "福祉事務所", value: values.insurerName },
        ...qualification,
        ...values.medicalTickets.map((ticket) => ticketItem(ticket.values)),
      ];
      break;
  }

  const state: CoverageState =
    coverage.status !== "active" ? "cancelled" : end && end < today ? "expired" : "current";

  return {
    id: coverage.id ?? "",
    kind,
    name: kind === "insurance" ? coverageDisplayName(coverage) : "",
    items: items.filter((item) => item.value),
    start,
    end,
    state,
    imported: isImportedCoverage(coverage),
  };
}

function byCurrentThenNewest(a: CoverageCardRow, b: CoverageCardRow): number {
  return Number(b.state === "current") - Number(a.state === "current") || b.start.localeCompare(a.start);
}

/** 保険の中の、ある種類の証の置き場。 */
export interface CertificateSlot {
  kind: CoverageKind;
  /** いま使える証。無ければ未登録として出す。 */
  current: CoverageCardRow[];
  /** 期限切れ・失効の証。新しい順。 */
  past: CoverageCardRow[];
}

/** 保険 1 件と、その保険の証。 */
export interface InsuranceGroup {
  insurance: CoverageCardRow;
  /** 高齢受給者証・限度額適用認定証・特定疾病療養受療証の順。 */
  slots: CertificateSlot[];
}

export interface CoverageOverview {
  /** いま使える保険。開始日の新しい順。 */
  insurances: InsuranceGroup[];
  /** 期限切れ・失効の保険。新しい順。 */
  pastInsurances: InsuranceGroup[];
  /** 保険に結び付いていない証(指す先の保険が見つからないものを含む)。 */
  orphanCertificates: CoverageCardRow[];
  medicalAssistances: CoverageCardRow[];
}

/** 患者の Coverage を、保険とその証・医療扶助に組み直す。 */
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

  return {
    insurances: groups.filter((group) => group.insurance.state === "current"),
    pastInsurances: groups.filter((group) => group.insurance.state !== "current"),
    orphanCertificates: certificates
      .filter((c) => !insuranceIds.has(c.parentId))
      .sort((a, b) => CERTIFICATE_KINDS.indexOf(a.row.kind) - CERTIFICATE_KINDS.indexOf(b.row.kind))
      .map((c) => c.row),
    medicalAssistances: rowsOf("medical-assistance"),
  };
}
