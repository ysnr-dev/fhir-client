// 保険・公費の登録フォームの入力チェック。
//
// 誤り(errors)は登録させない。番号の桁と検証番号、必須の項目、日付の前後、値の範囲を見る。
// 警告(warnings)は確かめたうえで登録できる。同じ保険・受給者証の二重登録や期間の重なり、
// 患者の年齢と証の組み合わせを見る。レセコンから取り込んだものは、カルテで書き足す項目だけを見る。

import {
  ageOn,
  CERTIFICATE_KINDS,
  coverageKindLabel,
  coverageKindOf,
  coveragePeriodOf,
  hasFixedSpecificDiseaseSelfPay,
  isLateElderlyInsurer,
  isLowIncomeLimitFlag,
  isReductionLimitClassification,
  isSubsidyKind,
  KIND_ENTRY_GROUPS,
  kindFieldsOf,
  parseCoverageForm,
  type CoverageFormValues,
  type CoverageKind,
  type FieldValues,
  type QualificationField,
} from "./coverageFormHelpers";

export interface CoverageIssues {
  errors: string[];
  warnings: string[];
}

export interface CoverageValidationInput {
  kind: CoverageKind;
  values: CoverageFormValues;
  /** レセコンから取り込んだもの。標準の項目はレセコンが正本なので見ない。 */
  imported: boolean;
  /** 患者のほかの保険・公費(編集中のものを除く)。 */
  otherCoverages: fhir4.Coverage[];
  birthDate?: string;
  /** 公費負担者番号が制度のマスタに当たったか。当たる番号は検証番号が合わなくても通す(配布のマスタに例外がある)。 */
  payerNumberInMaster: boolean;
  /** 日付が無いときに年齢を見る日(YYYY-MM-DD)。 */
  today: string;
}

/** 生活保護の公費負担者番号の法別番号。 */
const PUBLIC_ASSISTANCE_LAW_NUMBER = "12";

/**
 * 保険者番号・公費負担者番号・公費受給者番号の検証番号(末尾 1 桁)が合っているか。
 * 本体の各桁に末尾から 2・1 を交互に掛け、積の各位の数字を足した和の下 1 桁を 10 から引く(10 なら 0)。
 */
export function hasValidCheckDigit(number: string): boolean {
  if (!/^\d{2,}$/.test(number)) return false;
  const body = number.slice(0, -1);
  const sum = [...body].reverse().reduce((total, digit, index) => {
    const product = Number(digit) * (index % 2 === 0 ? 2 : 1);
    return total + Math.floor(product / 10) + (product % 10);
  }, 0);
  return (10 - (sum % 10)) % 10 === Number(number.slice(-1));
}

/** 全国地方公共団体コード(6 桁)の検査数字が合っているか。 */
function hasValidLocalGovCode(code: string): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const sum = [...code.slice(0, 5)].reduce((total, digit, index) => total + Number(digit) * (6 - index), 0);
  return (11 - (sum % 11)) % 10 === Number(code[5]);
}

/** 2 つの期間が重なるか。空の端は限りが無い。 */
function overlaps(a: { start: string; end: string }, b: { start: string; end: string }): boolean {
  return (!a.end || !b.start || b.start <= a.end) && (!b.end || !a.start || a.start <= b.end);
}

function integerIssues(fields: readonly QualificationField[], values: FieldValues, where: string): string[] {
  return fields.flatMap((field) => {
    const text = (values[field.key] ?? "").trim();
    if (field.kind !== "integer" || !text) return [];
    const value = Number(text);
    const min = field.min ?? 0;
    const label = `${where}${field.label}`;
    if (!Number.isInteger(value)) return [`${label}は整数で入れてください。`];
    if (value < min || (field.max !== undefined && value > field.max)) {
      return [field.max === undefined ? `${label}は ${min} 以上にしてください。` : `${label}は ${min}〜${field.max} にしてください。`];
    }
    return [];
  });
}

function lengthIssues(fields: readonly QualificationField[], values: FieldValues, where: string): string[] {
  return fields.flatMap((field) =>
    field.maxLength && (values[field.key] ?? "").length > field.maxLength
      ? [`${where}${field.label}は ${field.maxLength} 文字以内にしてください。`]
      : [],
  );
}

/** 資格確認の項目(カルテで書き足す項目)の誤り。取り込んだものも見る。 */
function qualificationErrors(kind: CoverageKind, values: CoverageFormValues): string[] {
  const f = values.fields;
  const fields = kindFieldsOf(kind, values.insurerNumber);
  const errors = [...integerIssues(fields, f, ""), ...lengthIssues(fields, f, "")];

  if (f.qualificationDate && f.disqualificationDate && f.disqualificationDate <= f.qualificationDate) {
    errors.push("資格喪失日は資格取得日より後にしてください。");
  }
  if (f.issuerLocalGovCode && !hasValidLocalGovCode(f.issuerLocalGovCode)) {
    errors.push("証発行地方公共団体コードは検査数字の合う 6 桁の数字で入れてください。");
  }

  for (const group of KIND_ENTRY_GROUPS[kind]) {
    (values.entries[group.key] ?? []).forEach((entry, index) => {
      const where = `${group.label}(${index + 1} 件目)の`;
      errors.push(...integerIssues(group.fields, entry.values, where), ...lengthIssues(group.fields, entry.values, where));
      const { validDate, expirationDate } = entry.values;
      if (validDate && expirationDate && expirationDate < validDate) {
        errors.push(`${where}有効終了日は有効開始日以降にしてください。`);
      }
    });
  }
  return errors;
}

/** 保険者番号・公費負担者番号の誤り。 */
function payerNumberErrors(label: string, number: string, digits: readonly number[], checked: boolean): string[] {
  if (!number) return [`${label}を入れてください。`];
  if (!/^\d+$/.test(number) || !digits.includes(number.length)) {
    return [`${label}は ${digits.join(" 桁か ")} 桁の半角数字で入れてください。`];
  }
  return checked && !hasValidCheckDigit(number) ? [`${label}の検証番号(末尾の桁)が合いません。`] : [];
}

/** カルテで登録するもの(取り込んだものでないもの)の標準の項目の誤り。 */
function standardErrors(input: CoverageValidationInput): string[] {
  const { kind, values } = input;
  const insurerNumber = values.insurerNumber.trim();
  const number = values.number.trim();
  const errors: string[] = [];

  // 医療扶助は有効期間の欄を持たない(資格の期間で持つ)。
  if (kind !== "medical-assistance" && values.periodStart && values.periodEnd && values.periodEnd < values.periodStart) {
    errors.push("有効終了日は有効開始日以降にしてください。");
  }

  if (kind === "insurance") {
    errors.push(...payerNumberErrors("保険者番号", insurerNumber, [6, 8], true));
    if (!number) errors.push("番号を入れてください。");
    if (values.symbol.length > 20) errors.push("記号は 20 文字以内にしてください。");
    if (number.length > 20) errors.push("番号は 20 文字以内にしてください。");
    if (values.branch && !/^\d{2}$/.test(values.branch)) errors.push("枝番は 2 桁の半角数字で入れてください。");
    const copay = values.copayPercent.trim();
    if (copay && !(Number.isInteger(Number(copay)) && Number(copay) >= 0 && Number(copay) <= 100)) {
      errors.push("負担割合は 0〜100 の整数で入れてください。");
    }
  }

  if (kind === "medical-assistance") {
    errors.push(...payerNumberErrors("公費負担者番号", insurerNumber, [8], true));
    if (insurerNumber && !insurerNumber.startsWith(PUBLIC_ASSISTANCE_LAW_NUMBER)) {
      errors.push("医療扶助の公費負担者番号は法別番号 12 で始まります。");
    }
    if (!number) errors.push("受給者番号を入れてください。");
    else if (!/^\d{7}$/.test(number)) errors.push("受給者番号は 7 桁の半角数字で入れてください。");
  }

  if (isSubsidyKind(kind)) {
    errors.push(...payerNumberErrors("公費負担者番号", insurerNumber, [8], !input.payerNumberInMaster));
    if (number && !/^\d{1,30}$/.test(number)) errors.push("公費受給者番号は 30 桁以内の半角数字で入れてください。");
    const name = values.certificationName.trim();
    if (!name) errors.push("受給者証名を入れてください。");
    else if (name.length > 100) errors.push("受給者証名は 100 文字以内にしてください。");
  }

  if (CERTIFICATE_KINDS.includes(kind)) {
    if (!values.parentId) errors.push("保険を選んでください。");
    const required: Partial<Record<CoverageKind, [string, string]>> = {
      "elderly-recipient": ["elderlyContributionRatio", "負担割合"],
      "limit-application": ["limitClassificationFlag", "適用区分"],
      "specific-disease": ["specificDiseaseCategory", "認定疾病"],
    };
    const need = required[kind];
    if (need && !values.fields[need[0]]) errors.push(`${need[1]}を入れてください。`);

    const f = values.fields;
    if (f.limitClassificationFlag && !isLowIncomeLimitFlag(f.limitClassificationFlag)) {
      if (isReductionLimitClassification(f.limitClassification)) {
        errors.push("標準負担額の減額を含む証区分は、低所得の適用区分のものです。");
      }
      if (f.limitLongTermDate) errors.push("長期入院該当日は、低所得の適用区分のものです。");
    }
    if (
      hasFixedSpecificDiseaseSelfPay(f.specificDiseaseCategory) &&
      f.specificDiseaseSelfPay &&
      Number(f.specificDiseaseSelfPay) !== 10000
    ) {
      errors.push("自己負担限度額が 20,000 円になるのは、人工透析を必要とする慢性腎不全だけです。");
    }
  }
  return errors;
}

interface OtherCoverage {
  kind: CoverageKind;
  values: CoverageFormValues;
  period: { start: string; end: string };
}

/** 同じものの二重登録・期間の重なり・年齢との組み合わせの警告。 */
function warningsOf(input: CoverageValidationInput): string[] {
  const { kind, values } = input;
  const period = coveragePeriodOf(kind, values);
  const others: OtherCoverage[] = input.otherCoverages
    .filter((coverage) => coverage.status === "active")
    .map((coverage) => {
      const otherKind = coverageKindOf(coverage);
      const otherValues = parseCoverageForm(coverage);
      return { kind: otherKind, values: otherValues, period: coveragePeriodOf(otherKind, otherValues) };
    });
  const overlapping = others.filter((other) => other.kind === kind && overlaps(other.period, period));
  const warnings: string[] = [];
  const label = coverageKindLabel(kind);
  const sameNumbers = (other: OtherCoverage) =>
    other.values.insurerNumber === values.insurerNumber.trim() && other.values.number === values.number.trim();

  if (values.status === "active") {
    if (kind === "insurance") {
      if (overlapping.some(sameNumbers)) warnings.push("同じ保険者番号・番号の保険が登録されています。");
      else if (overlapping.length > 0) warnings.push("有効期間の重なる保険がほかにあります。");
    } else if (CERTIFICATE_KINDS.includes(kind)) {
      if (overlapping.some((other) => other.values.parentId === values.parentId)) {
        warnings.push(`同じ保険に、有効期間の重なる${label}がほかにあります。`);
      }
    } else if (overlapping.some(sameNumbers)) {
      warnings.push(`同じ公費負担者番号・受給者番号の${label}が登録されています。`);
    }
  }

  const age = ageOn(input.birthDate, period.start || input.today);
  const parentCoverage = values.parentId
    ? input.otherCoverages.find((coverage) => coverage.id === values.parentId)
    : undefined;
  const parent = parentCoverage ? parseCoverageForm(parentCoverage) : undefined;
  const parentLateElderly = parent ? isLateElderlyInsurer(parent.insurerNumber) : false;

  if (kind === "insurance") {
    const lateElderly = isLateElderlyInsurer(values.insurerNumber);
    if (lateElderly && age !== null && age < 65) warnings.push(`後期高齢者医療の保険ですが、患者は ${age} 歳です。`);
    if (!lateElderly && age !== null && age >= 75) warnings.push(`患者は ${age} 歳で、後期高齢者医療の対象です。`);
  }
  if (kind === "elderly-recipient") {
    if (parentLateElderly) warnings.push("後期高齢者医療の保険には高齢受給者証がありません。");
    else if (age !== null && (age < 70 || age >= 75)) warnings.push(`高齢受給者証は 70〜74 歳のものですが、患者は ${age} 歳です。`);
  }
  if (kind === "limit-application" && age !== null) {
    const flag = values.fields.limitClassificationFlag ?? "";
    if (flag.startsWith("A") && age >= 70) warnings.push(`適用区分は 70 歳未満のものですが、患者は ${age} 歳です。`);
    if (flag.startsWith("B") && age < 70) warnings.push(`適用区分は 70 歳以上のものですが、患者は ${age} 歳です。`);
  }
  if ((kind === "public-expense" || kind === "medical-assistance") && /^\d{7}$/.test(values.number.trim())) {
    if (!hasValidCheckDigit(values.number.trim())) warnings.push("受給者番号の検証番号(末尾の桁)が合いません。");
  }
  if (CERTIFICATE_KINDS.includes(kind) && parent) {
    const parentPeriod = coveragePeriodOf("insurance", parent);
    const outside =
      (parentPeriod.start && period.start && period.start < parentPeriod.start) ||
      (parentPeriod.end && period.end && period.end > parentPeriod.end);
    if (outside) warnings.push(`${label}の有効期間が保険の有効期間の外にかかっています。`);
  }
  return warnings;
}

export function validateCoverageForm(input: CoverageValidationInput): CoverageIssues {
  const errors = [
    ...(input.imported ? [] : standardErrors(input)),
    ...qualificationErrors(input.kind, input.values),
  ];
  return { errors, warnings: errors.length > 0 ? [] : warningsOf(input) };
}
