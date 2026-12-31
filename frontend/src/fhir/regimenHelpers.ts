import type {
  LabResultItem,
  Medicine,
  RegimenDetail,
  RegimenDoseBasis,
  RegimenDrugRole,
  RegimenEmeticRisk,
  RegimenExpectedResult,
  RegimenLabCategory,
  RegimenPayload,
  RegimenPurpose,
  RegimenSetting,
  RegimenStatus,
  RegimenStepUsageType,
} from "../api/masterClient";
import { inputText, newDraftKey, numOrNull, textOrNull } from "../lib/form";
import { doseTableFromDraft, draftFromDoseTable, type DoseTableLevelDraft } from "./regimenDoseTable";

// 化学療法レジメンマスタの選択肢と、画面の入力値(draft)と API の相互変換。
// React に依存しない。設計は docs/chemo-regimen-design.md。

export const REGIMEN_PURPOSE_OPTIONS: { code: RegimenPurpose; display: string }[] = [
  { code: "neoadjuvant", display: "術前補助" },
  { code: "adjuvant", display: "術後補助" },
  { code: "curative", display: "根治" },
  { code: "palliative", display: "緩和" },
  { code: "other", display: "その他" },
];

export const REGIMEN_SETTING_OPTIONS: { code: RegimenSetting; display: string }[] = [
  { code: "outpatient", display: "外来" },
  { code: "inpatient", display: "入院" },
  { code: "both", display: "外来・入院" },
];

export const REGIMEN_EMETIC_RISK_OPTIONS: { code: RegimenEmeticRisk; display: string }[] = [
  { code: "high", display: "高度" },
  { code: "moderate", display: "中等度" },
  { code: "low", display: "軽度" },
  { code: "minimal", display: "最小度" },
];

export const REGIMEN_STATUS_OPTIONS: { code: RegimenStatus; display: string }[] = [
  { code: "draft", display: "下書き" },
  { code: "approved", display: "承認済" },
  { code: "retired", display: "廃止" },
];

export const REGIMEN_STEP_USAGE_TYPE_OPTIONS: { code: RegimenStepUsageType; display: string }[] = [
  { code: "drip", display: "点滴" },
  { code: "one-shot", display: "ワンショット" },
  { code: "oral", display: "内服" },
];

export const REGIMEN_DRUG_ROLE_OPTIONS: { code: RegimenDrugRole; display: string }[] = [
  { code: "anticancer", display: "抗がん剤" },
  { code: "fluid", display: "補液・溶解液" },
  { code: "antiemetic", display: "制吐剤" },
  { code: "premedication", display: "前投薬" },
  { code: "supportive", display: "支持療法" },
  { code: "other", display: "その他" },
];

export const REGIMEN_DOSE_BASIS_OPTIONS: { code: RegimenDoseBasis; display: string }[] = [
  { code: "bsa", display: "体表面積(/m²)" },
  { code: "weight", display: "体重(/kg)" },
  { code: "auc", display: "AUC" },
  { code: "fixed", display: "固定量" },
  { code: "unit", display: "製剤単位" },
  { code: "table", display: "用量表" },
];

export const REGIMEN_LAB_CATEGORY_OPTIONS: { code: RegimenLabCategory; display: string }[] = [
  { code: "renal", display: "腎機能" },
  { code: "hepatic", display: "肝機能" },
  { code: "blood", display: "血液検査" },
  { code: "other", display: "その他" },
];

export const CTCAE_GRADE_OPTIONS = ["1", "2", "3", "4", "5"];

/** 算出基準ごとの投与量の単位表示(基準値・上限値の後ろに添える)。 */
export function doseUnitSuffix(basis: RegimenDoseBasis, doseUnit: string): string {
  switch (basis) {
    case "bsa":
      return `${doseUnit || "mg"}/m²`;
    case "weight":
      return `${doseUnit || "mg"}/kg`;
    case "auc":
      return doseUnit || "mg·min/mL";
    case "fixed":
      return `${doseUnit || "mg"}/body`;
    case "unit":
      return doseUnit;
    case "table":
      return `${doseUnit || "mg"}/回`;
    default:
      return doseUnit;
  }
}

/**
 * 投与量の基準の表示(「85 mg/m²」「AUC 5」「1 瓶」「用量表」)。基準値の無い薬剤は空。
 *
 * AUC は「AUC 5」で読むもので、単位を後ろに付けるものではない(`dose_unit` には
 * Calvert 式で出した**力価の単位**(mg)を入れる。換算マスタを引くのに要る)。
 */
export function doseBasisLabel(
  basis: RegimenDoseBasis,
  value: number | string | null,
  doseUnit: string,
): string {
  if (basis === "table") return "用量表";
  if (value === null) return "";
  if (basis === "auc") return `AUC ${value}`;
  return `${value} ${doseUnitSuffix(basis, doseUnit)}`;
}

/** 「1, 8, 15」→ [1, 8, 15]。数字以外はそのまま NaN として残し、検証で弾く。 */
export function parseDays(text: string): number[] {
  return text
    .split(/[,、\s]+/)
    .filter((t) => t !== "")
    .map((t) => Number(t));
}

export function formatDays(days: number[]): string {
  return days.join(", ");
}

// ---- 画面の入力値 ----

export interface RegimenDrugDraft {
  key: number;
  drugRole: RegimenDrugRole;
  /** 薬剤マスタから選んだ薬剤。名称・単位は表示用。 */
  medicine: { code: string; name: string; unitName: string } | null;
  /** 薬価基準から削除・経過措置になった薬剤の注記(承認できない。§8.17)。空なら現行品。 */
  medicineRetirement: string;
  doseBasis: RegimenDoseBasis;
  doseValue: string;
  doseUnit: string;
  doseMax: string;
  /** 用量表。算出基準が用量表のときだけ使う。 */
  doseTable: DoseTableLevelDraft[];
  note: string;
}

/**
 * 薬価基準からの削除・経過措置の注記。現行品なら空。
 *
 * 日付欄は「なし」を 99999999 や 0 で表す(空欄にならない)ので、8 桁の実在する
 * 日付だけを見る。backend の承認時の検証(`retirement_date`)と同じ規則。
 */
function retirementDate(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!/^\d{8}$/.test(raw) || raw === "99999999") return "";
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

export function medicineRetirementNote(drug: {
  abolished_on: string | null;
  /** 医薬品検索の結果(Medicine)は経過措置日を持たないので任意。 */
  transitional_measure_on?: string | null;
}): string {
  const abolished = retirementDate(drug.abolished_on);
  if (abolished) return `${abolished} 削除`;
  const transitional = retirementDate(drug.transitional_measure_on);
  return transitional ? `${transitional} 経過措置` : "";
}

export interface RegimenStepDraft {
  key: number;
  name: string;
  /** 投与日のカンマ区切り文字列。保存時に parseDays で配列にする。 */
  daysText: string;
  usageType: RegimenStepUsageType;
  routeCode: string;
  methodCode: string;
  lineCode: string;
  infusionMinutes: string;
  rate: string;
  deviceNote: string;
  usage: { code: string; name: string } | null;
  doseDays: string;
  note: string;
  drugs: RegimenDrugDraft[];
}

export interface RegimenIndicationDraft {
  key: number;
  managementNumber: string;
  name: string;
  icd10: string;
}

export interface RegimenLabCriterionDraft {
  key: number;
  category: RegimenLabCategory;
  resultItemCode: string;
  analyteCode: string;
  itemName: string;
  unit: string;
  lowerLimit: string;
  upperLimit: string;
  expectedResult: RegimenExpectedResult | "";
  validDays: string;
  note: string;
}

export interface RegimenAdverseEventDraft {
  key: number;
  term: string;
  grade: string;
  note: string;
}

export interface RegimenDraft {
  regimenCode: string;
  name: string;
  shortName: string;
  nameKana: string;
  departmentCode: string;
  departmentName: string;
  purpose: RegimenPurpose | "";
  setting: RegimenSetting | "";
  treatmentDays: string;
  restDays: string;
  plannedCycles: string;
  emeticRisk: RegimenEmeticRisk | "";
  status: RegimenStatus;
  /** 承認日・承認者はサーバーが入れる(画面は表示だけ)。 */
  approvedOn: string;
  approvedBy: string;
  /** 複製元のレジメンコード。複製したときにサーバーが入れる。 */
  copiedFromCode: string;
  indicationNote: string;
  discontinuationCriteria: string;
  doseReductionCriteria: string;
  referencesNote: string;
  validFrom: string;
  validTo: string;
  displayOrder: string;
  note: string;
  indications: RegimenIndicationDraft[];
  steps: RegimenStepDraft[];
  labCriteria: RegimenLabCriterionDraft[];
  adverseEvents: RegimenAdverseEventDraft[];
}

export function emptyRegimenDraft(): RegimenDraft {
  return {
    regimenCode: "",
    name: "",
    shortName: "",
    nameKana: "",
    departmentCode: "",
    departmentName: "",
    purpose: "",
    setting: "",
    treatmentDays: "",
    restDays: "",
    plannedCycles: "",
    emeticRisk: "",
    status: "draft",
    approvedOn: "",
    approvedBy: "",
    copiedFromCode: "",
    indicationNote: "",
    discontinuationCriteria: "",
    doseReductionCriteria: "",
    referencesNote: "",
    validFrom: "",
    validTo: "",
    displayOrder: "",
    note: "",
    indications: [],
    steps: [],
    labCriteria: [],
    adverseEvents: [],
  };
}

export function emptyStepDraft(usageType: RegimenStepUsageType = "drip"): RegimenStepDraft {
  return {
    key: newDraftKey(),
    name: "",
    daysText: "1",
    usageType,
    routeCode: usageType === "oral" ? "" : "IV",
    methodCode: "",
    lineCode: "",
    infusionMinutes: "",
    rate: "",
    deviceNote: "",
    usage: null,
    doseDays: "",
    note: "",
    drugs: [],
  };
}

export function emptyDrugDraft(): RegimenDrugDraft {
  return {
    key: newDraftKey(),
    drugRole: "anticancer",
    medicine: null,
    medicineRetirement: "",
    doseBasis: "bsa",
    doseValue: "",
    doseUnit: "mg",
    doseMax: "",
    doseTable: [],
    note: "",
  };
}

/**
 * 薬効分類番号(薬価基準収載医薬品コードの上 4 桁)から、薬剤の種類と算出基準の既定を決める。
 * 長い接頭辞から順に見る(2391 は 239 より先)。
 */
const ROLE_BY_YAKKO: { prefix: string; role: RegimenDrugRole; basis: RegimenDoseBasis }[] = [
  // 2391 鎮吐剤(5-HT3 拮抗薬・NK1 拮抗薬)。1 回量が決まっているので固定量。
  { prefix: "2391", role: "antiemetic", basis: "fixed" },
  // 245 副腎ホルモン剤(デキサメタゾンなど)。化学療法では制吐の前投薬として使う。
  { prefix: "245", role: "premedication", basis: "fixed" },
  // 331 血液代用剤(生理食塩液・リンゲル液)、323 糖類剤、325 たん白アミノ酸製剤。
  { prefix: "331", role: "fluid", basis: "unit" },
  { prefix: "323", role: "fluid", basis: "unit" },
  { prefix: "325", role: "fluid", basis: "unit" },
  // 42 腫瘍用薬(421 アルキル化剤 / 422 代謝拮抗剤 / 423 抗腫瘍性抗生物質 / 424 植物成分 / 429 その他)。
  { prefix: "42", role: "anticancer", basis: "bsa" },
];

/** 輸液バッグ・ボトルか(注射容量 100mL 以上で、袋・瓶・キットの包装)。 */
function isInfusionFluid(medicine: Medicine): boolean {
  const volume = Number(medicine.injection_volume ?? "") || 0;
  const unit = medicine.unit_name ?? "";
  return volume >= 100 && ["袋", "瓶", "キット"].some((u) => unit.includes(u));
}

export interface DrugDefaults {
  drugRole: RegimenDrugRole;
  doseBasis: RegimenDoseBasis;
  doseValue: string;
  doseUnit: string;
}

/**
 * レジメンに薬剤を足したときの種類・算出基準の既定。
 *
 * ［決定］**薬効分類を先に見る**。「注射容量 100 mL 以上の袋・瓶・キットなら補液、
 * それ以外は抗がん剤」の推定だけでは、50 mL の制吐剤バッグが抗がん剤(体表面積あたり)に
 * なる。容量での判定は、薬効分類が分からない薬剤の補助にとどめる(名称の「点滴静注用」では
 * 判定しない。レボホリナート点滴静注用のような主薬も点滴になるため)。どちらも後から直せる。
 */
export function defaultDrugSettings(medicine: Medicine, usageType: RegimenStepUsageType): DrugDefaults {
  const fallback: DrugDefaults = { drugRole: "anticancer", doseBasis: "bsa", doseValue: "", doseUnit: "mg" };
  const asFluid: DrugDefaults = {
    drugRole: "fluid",
    doseBasis: "unit",
    doseValue: "1",
    doseUnit: medicine.unit_name ?? "",
  };

  const yakko = medicine.yakko_code || (medicine.yakka_code ?? "").slice(0, 4);
  const matched = yakko ? ROLE_BY_YAKKO.find((r) => yakko.startsWith(r.prefix)) : undefined;
  if (matched) {
    if (matched.basis === "unit") return asFluid;
    return { drugRole: matched.role, doseBasis: matched.basis, doseValue: "", doseUnit: "mg" };
  }
  // 薬効分類が分からない薬剤は、注射のときだけ容量で補液を拾う。
  if (usageType !== "oral" && isInfusionFluid(medicine)) return asFluid;
  return fallback;
}

/** 定性の基準の選択肢。 */
export const REGIMEN_EXPECTED_RESULT_OPTIONS: { code: RegimenExpectedResult; display: string }[] = [
  { code: "negative", display: "陰性" },
  { code: "positive", display: "陽性" },
];

const MAX_LAB_VALID_DAYS = 36500;

/** 検査結果項目マスタから選んだ項目を基準の行に写す。項目の型に合わない側の基準は空に戻す。 */
export function labCriterionPatchOf(item: LabResultItem): Partial<RegimenLabCriterionDraft> {
  const numeric = item.data_type === "PQ";
  return {
    resultItemCode: item.result_item_code,
    analyteCode: item.jlac11_code?.slice(0, 5) ?? "",
    itemName: item.name,
    unit: numeric ? (item.display_unit ?? "") : "",
    ...(numeric ? { expectedResult: "" } : { lowerLimit: "", upperLimit: "" }),
  };
}

export function emptyLabCriterionDraft(): RegimenLabCriterionDraft {
  return {
    key: newDraftKey(),
    category: "blood",
    resultItemCode: "",
    analyteCode: "",
    itemName: "",
    unit: "",
    lowerLimit: "",
    upperLimit: "",
    expectedResult: "",
    validDays: "",
    note: "",
  };
}

export function emptyAdverseEventDraft(): RegimenAdverseEventDraft {
  return { key: newDraftKey(), term: "", grade: "", note: "" };
}

export function draftFromRegimen(detail: RegimenDetail): RegimenDraft {
  return {
    regimenCode: detail.regimen_code,
    name: detail.name,
    shortName: inputText(detail.short_name),
    nameKana: inputText(detail.name_kana),
    departmentCode: inputText(detail.department_code),
    departmentName: inputText(detail.department_name),
    purpose: detail.purpose ?? "",
    setting: detail.setting ?? "",
    treatmentDays: inputText(detail.treatment_days),
    restDays: inputText(detail.rest_days),
    plannedCycles: inputText(detail.planned_cycles),
    emeticRisk: detail.emetic_risk ?? "",
    status: detail.status,
    approvedOn: inputText(detail.approved_on),
    approvedBy: inputText(detail.approved_by),
    copiedFromCode: inputText(detail.copied_from_code),
    indicationNote: inputText(detail.indication_note),
    discontinuationCriteria: inputText(detail.discontinuation_criteria),
    doseReductionCriteria: inputText(detail.dose_reduction_criteria),
    referencesNote: inputText(detail.references_note),
    validFrom: inputText(detail.valid_from),
    validTo: inputText(detail.valid_to),
    displayOrder: inputText(detail.display_order),
    note: inputText(detail.note),
    indications: detail.indications.map((i) => ({
      key: newDraftKey(),
      managementNumber: i.management_number,
      name: i.name,
      icd10: inputText(i.icd10),
    })),
    steps: detail.steps.map((s) => ({
      key: newDraftKey(),
      name: inputText(s.name),
      daysText: formatDays(s.days),
      usageType: s.usage_type,
      routeCode: inputText(s.route_code),
      methodCode: inputText(s.method_code),
      lineCode: inputText(s.line_code),
      infusionMinutes: inputText(s.infusion_minutes),
      rate: inputText(s.rate),
      deviceNote: inputText(s.device_note),
      usage: s.usage_code ? { code: s.usage_code, name: s.usage?.usage_name ?? "" } : null,
      doseDays: inputText(s.dose_days),
      note: inputText(s.note),
      drugs: s.drugs.map((d) => ({
        key: newDraftKey(),
        drugRole: d.drug_role,
        medicine: {
          code: d.medicine_code,
          name: d.resolved_name ?? "(マスタ未取込のコード)",
          unitName: d.resolved_unit_name ?? "",
        },
        medicineRetirement: medicineRetirementNote(d),
        doseBasis: d.dose_basis,
        doseValue: inputText(d.dose_value),
        doseUnit: inputText(d.dose_unit),
        doseMax: inputText(d.dose_max),
        doseTable: draftFromDoseTable(d.dose_table),
        note: inputText(d.note),
      })),
    })),
    labCriteria: detail.lab_criteria.map((c) => ({
      key: newDraftKey(),
      category: c.category,
      resultItemCode: inputText(c.result_item_code),
      analyteCode: inputText(c.analyte_code),
      itemName: c.item_name,
      unit: inputText(c.unit),
      lowerLimit: inputText(c.lower_limit),
      upperLimit: inputText(c.upper_limit),
      expectedResult: c.expected_result ?? "",
      validDays: inputText(c.valid_days),
      note: inputText(c.note),
    })),
    adverseEvents: detail.adverse_events.map((a) => ({
      key: newDraftKey(),
      term: a.term,
      grade: inputText(a.grade),
      note: inputText(a.note),
    })),
  };
}

/**
 * 承認済・廃止のレジメンで送る値。内容は凍結されているので**運用の項目だけ**にする
 * (子を送ると backend が「内容の変更」とみなして弾く。§8.17)。
 */
export function operationalPayloadFromDraft(draft: RegimenDraft): RegimenPayload {
  return {
    status: draft.status,
    valid_from: textOrNull(draft.validFrom),
    valid_to: textOrNull(draft.validTo),
    display_order: numOrNull(draft.displayOrder),
  };
}

export function payloadFromDraft(draft: RegimenDraft): RegimenPayload {
  return {
    regimen_code: draft.regimenCode.trim() || undefined,
    name: draft.name.trim(),
    short_name: textOrNull(draft.shortName),
    name_kana: textOrNull(draft.nameKana),
    department_code: textOrNull(draft.departmentCode),
    department_name: textOrNull(draft.departmentName),
    purpose: draft.purpose || null,
    setting: draft.setting || null,
    treatment_days: numOrNull(draft.treatmentDays),
    rest_days: numOrNull(draft.restDays),
    planned_cycles: numOrNull(draft.plannedCycles),
    emetic_risk: draft.emeticRisk || null,
    status: draft.status,
    indication_note: textOrNull(draft.indicationNote),
    discontinuation_criteria: textOrNull(draft.discontinuationCriteria),
    dose_reduction_criteria: textOrNull(draft.doseReductionCriteria),
    references_note: textOrNull(draft.referencesNote),
    valid_from: textOrNull(draft.validFrom),
    valid_to: textOrNull(draft.validTo),
    display_order: numOrNull(draft.displayOrder),
    note: textOrNull(draft.note),
    indications: draft.indications.map((i) => ({
      management_number: i.managementNumber,
      name: i.name,
      icd10: textOrNull(i.icd10),
    })),
    steps: draft.steps.map((s) => {
      const oral = s.usageType === "oral";
      return {
        name: textOrNull(s.name),
        days: parseDays(s.daysText),
        usage_type: s.usageType,
        route_code: oral ? null : textOrNull(s.routeCode),
        method_code: oral ? null : textOrNull(s.methodCode),
        line_code: oral ? null : textOrNull(s.lineCode),
        infusion_minutes: s.usageType === "drip" ? numOrNull(s.infusionMinutes) : null,
        rate: s.usageType === "drip" ? numOrNull(s.rate) : null,
        device_note: oral ? null : textOrNull(s.deviceNote),
        usage_code: oral ? (s.usage?.code ?? null) : null,
        dose_days: oral ? numOrNull(s.doseDays) : null,
        note: textOrNull(s.note),
        drugs: s.drugs.map((d) => ({
          drug_role: d.drugRole,
          medicine_code: d.medicine?.code ?? "",
          dose_basis: d.doseBasis,
          dose_value: d.doseBasis === "table" ? null : numOrNull(d.doseValue),
          dose_unit: textOrNull(d.doseUnit),
          dose_max: d.doseBasis === "table" ? null : numOrNull(d.doseMax),
          dose_table: d.doseBasis === "table" ? doseTableFromDraft(d.doseTable) : null,
          note: textOrNull(d.note),
        })),
      };
    }),
    lab_criteria: draft.labCriteria.map((c) => ({
      category: c.category,
      result_item_code: textOrNull(c.resultItemCode),
      analyte_code: textOrNull(c.analyteCode),
      item_name: c.itemName.trim(),
      unit: textOrNull(c.unit),
      lower_limit: numOrNull(c.lowerLimit),
      upper_limit: numOrNull(c.upperLimit),
      expected_result: c.expectedResult || null,
      valid_days: numOrNull(c.validDays),
      note: textOrNull(c.note),
    })),
    adverse_events: draft.adverseEvents.map((a) => ({
      term: a.term.trim(),
      grade: numOrNull(a.grade),
      note: textOrNull(a.note),
    })),
  };
}

/** 1 クールの日数(投与期間 + 休薬期間)。どちらも空なら 0。 */
export function cycleDaysOf(draft: Pick<RegimenDraft, "treatmentDays" | "restDays">): number {
  return (numOrNull(draft.treatmentDays) ?? 0) + (numOrNull(draft.restDays) ?? 0);
}

/**
 * 保存前の検証。サーバーの検証と二重になるものは持たず、画面でしか分からないもの
 * (薬剤未選択・投与日の書式・クール外の投与日)だけを見る。問題なければ null。
 */
export function validateRegimenDraft(draft: RegimenDraft): string | null {
  if (!draft.name.trim()) return "レジメン名を入力してください";
  const cycle = cycleDaysOf(draft);
  for (const [index, step] of draft.steps.entries()) {
    const label = `ステップ ${index + 1}${step.name ? `(${step.name})` : ""}`;
    const days = parseDays(step.daysText);
    if (days.length === 0) return `${label} の投与日を入力してください`;
    if (days.some((d) => !Number.isInteger(d) || d < 1)) {
      return `${label} の投与日は 1 以上の整数をカンマ区切りで入力してください`;
    }
    if (new Set(days).size !== days.length) return `${label} の投与日に同じ日が重複しています`;
    if (cycle > 0 && days.some((d) => d > cycle)) {
      return `${label} の投与日が 1 クール(${cycle} 日)を超えています`;
    }
    if (step.usageType === "oral" && !step.usage) return `${label} の用法を選択してください`;
    if (step.drugs.length === 0) return `${label} に薬剤がありません`;
    for (const [drugIndex, drug] of step.drugs.entries()) {
      if (!drug.medicine) return `${label} の薬剤 ${drugIndex + 1} を選択してください`;
      if (drug.doseBasis === "table") continue;
      const value = numOrNull(drug.doseValue);
      if (drug.doseValue.trim() !== "" && (value === null || value <= 0)) {
        return `${label} の ${drug.medicine.name} の基準値は正の数で入力してください`;
      }
      const max = numOrNull(drug.doseMax);
      if (drug.doseMax.trim() !== "" && (max === null || max <= 0)) {
        return `${label} の ${drug.medicine.name} の上限値は正の数で入力してください`;
      }
      if (value !== null && max !== null && max < value) {
        return `${label} の ${drug.medicine.name} の上限値は基準値以上にしてください`;
      }
    }
  }
  for (const [index, c] of draft.labCriteria.entries()) {
    if (!c.itemName.trim()) return `検査基準 ${index + 1} の検査項目を入力してください`;
    const lower = numOrNull(c.lowerLimit);
    const upper = numOrNull(c.upperLimit);
    if (lower !== null && upper !== null && lower >= upper) {
      return `検査基準 ${index + 1}(${c.itemName})の上限は下限より大きくしてください`;
    }
    if (c.expectedResult && (lower !== null || upper !== null)) {
      return `検査基準 ${index + 1}(${c.itemName})は、定性か下限・上限のどちらか一方を入力してください`;
    }
    const validDays = numOrNull(c.validDays);
    if (validDays !== null && (!Number.isInteger(validDays) || validDays < 1 || validDays > MAX_LAB_VALID_DAYS)) {
      return `検査基準 ${index + 1}(${c.itemName})の有効日数は 1〜${MAX_LAB_VALID_DAYS} の整数で入力してください`;
    }
  }
  for (const [index, a] of draft.adverseEvents.entries()) {
    if (!a.term.trim()) return `副作用 ${index + 1} の用語を入力してください`;
  }
  return null;
}

