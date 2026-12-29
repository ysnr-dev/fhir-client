import type {
  DrugCheckSeverity,
  DrugDiseaseRule,
  DrugDoseRule,
  DrugIncompatibility,
  DrugInteraction,
  DrugRouteRule,
} from "../api/masterClient";
import { convertDose, type MedicineDoseConversionMap } from "./doseConversionHelpers";
import {
  type DrugIdentity,
  EMPTY_INGREDIENT_INDEX,
  type IngredientIndex,
  NO_RULE_DRUG_GROUPS,
  type RuleDrugGroups,
  ruleCodeKind,
  ruleCodeMatches,
  ruleComponents,
} from "./ingredientIndex";
import { ROUTE_OPTIONS, rpDoseTotal } from "./injectionHelpers";
import {
  activeIdentity,
  activeMedicationWhere,
  medicineIdentity,
  ongoingMedications,
  rpLabelOf,
  type ActiveMedication,
  type ActiveMedicationExclusions,
  type MedicationRp,
  type MedicationWarning,
} from "./medicationSafetyHelpers";

// 施設マスタによる薬剤チェック(docs/drug-check-master-design.md)。
//
//   相互作用  … 併用禁忌・併用注意。フォームの別の行と、投与中の処方・注射・持参薬が相手
//   用量規則  … 年齢・腎機能の条件と、1 回量・1 日量・投与日数の上限(体重あたりも可)
//               1 日量は同じ成分を含むフォームの行を足し合わせて比べる
//               累積の上限はここでは見ない(化学療法の適用で `regimenCheckHelpers` が積算する)
//               投与速度・濃度の上限は静脈内の注射だけ。同じ RP の液量と投与速度から 1 時間量と濃度を出して比べる
//   配合変化  … 注射の同じ RP(同じボトル・シリンジ)に入れた薬どうし
//   投与経路  … 注射の RP の経路(静脈内のワンショットを含む)
//   病名      … 患者の活動中の病名(ICD-10 の前方一致)との禁忌・注意
//
// 薬はマスタ側で YJ コードの先頭 4〜7 桁、成分マスタの成分(`I` + 成分の ID)、ATC 分類、薬剤群(`G:` + 群のコード)の
// いずれかで書く。YJ は薬剤行の成分キー(YJ 上 7 桁)の前方一致、成分と ATC 分類は薬剤行の成分で当て、
// 薬剤群は群の構成・除外で当てる(`ingredientIndex.ts`)。
// **登録は止めない**(`medicationSafetyHelpers` と同じ)。

/** 薬剤行の投与量。比べられない量(外用の総量、頓用の 1 日量など)は null。 */
export interface LineDose {
  /** 1 日量。 */
  daily: number | null;
  /** 1 回量。 */
  single: number | null;
  /** `daily` / `single` の単位(薬価算定単位か、レジメン由来の力価の単位)。 */
  unit: string;
}

export interface CheckedLine {
  medicine: MedicationRp["medicines"][number]["medicine"];
  dose?: LineDose | null;
  /** 投与日数。日数を持つ内服の行だけ。 */
  days?: number | null;
}

/** 注射の RP の投与経路。経路の規則と比べる。 */
export interface RouteContext {
  oneShot: boolean;
  /** 投与経路(IV など)。 */
  routeCode: string;
}

/** 注射の RP の用法。投与速度・濃度の上限と比べる。 */
export interface InfusionContext extends RouteContext {
  /** 投与速度(mL/h)。 */
  rate: number | null;
  /** 選んだ投与時間(h)。保存済みのオーダーは持たないので、投与速度と液量から出す。 */
  hours: number | null;
}

export interface CheckedRp extends Pick<MedicationRp, "label" | "orderKind"> {
  medicines: CheckedLine[];
  infusion?: InfusionContext | null;
  /** 投与速度の分からない画面(払出・実施で替えた薬)が渡す投与経路。`infusion` があれば要らない。 */
  route?: RouteContext | null;
}

/** 用量規則の条件に使う患者の値。分からないものは null。 */
export interface PatientFactors {
  age: number | null;
  weight: { value: number; date: string } | null;
  egfr: number | null;
  ccr: number | null;
}

/** 病名の照合に使う患者の病名 1 件。code は ICD-10(点なし)。 */
export interface PatientDiagnosis {
  code: string;
  name: string;
}

const SEVERITY_LABELS: Record<DrugCheckSeverity, string> = {
  contraindicated: "禁忌",
  caution: "注意",
};

/** 薬 2 つの組み合わせで書く規則の種類と、区分の表示名。 */
export type DrugPairKind = "interaction" | "compatibility";

export const DRUG_PAIR_SEVERITY_LABELS: Record<DrugPairKind, Record<DrugCheckSeverity, string>> = {
  interaction: { contraindicated: "併用禁忌", caution: "併用注意" },
  compatibility: { contraindicated: "配合不可", caution: "配合注意" },
};

export const DRUG_ROUTE_SEVERITY_LABELS: Record<DrugCheckSeverity, string> = {
  contraindicated: "投与不可",
  caution: "投与注意",
};

const ONE_SHOT_SUFFIX = ":one-shot";

/** 経路の規則に書ける経路。静脈内は、すべてとワンショットだけを分ける。 */
export const DRUG_ROUTE_OPTIONS: { code: string; display: string }[] = ROUTE_OPTIONS.flatMap(({ code, display }) =>
  code === "IV"
    ? [
        { code, display },
        { code: `${code}${ONE_SHOT_SUFFIX}`, display: `${display}（ワンショット）` },
      ]
    : [{ code, display }],
);

export function drugRouteDisplay(code: string): string {
  return DRUG_ROUTE_OPTIONS.find((option) => option.code === code)?.display ?? code;
}

const RENAL_LABELS: Record<"egfr" | "ccr", string> = { egfr: "eGFR", ccr: "CCr" };

function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

interface Partner {
  identity: DrugIdentity;
  name: string;
  /** どこにある薬か(「RP2」「投与中」「注射 2026-12-20〜2026-12-24」「持参薬」)。 */
  where: string;
}

/**
 * 1 つの薬剤行に対する、組み合わせの規則(相互作用・配合変化)の警告。相手は、相互作用ならフォームの別の行と
 * 投与中の薬、配合変化なら同じ RP の別の行。
 * 同じ相手(成分と場所)に当たった規則は 1 行にまとめ、区分は重い方を採り、補足に当たった規則をすべて並べる。
 */
function pairWarnings(
  kind: DrugPairKind,
  self: DrugIdentity,
  partners: Partner[],
  pairRules: DrugInteraction[] | DrugIncompatibility[],
  groups: RuleDrugGroups,
): MedicationWarning[] {
  const labels = DRUG_PAIR_SEVERITY_LABELS[kind];
  const hits = new Map<string, { partner: Partner; rules: DrugInteraction[] }>();

  for (const rule of pairRules) {
    const selfIsA = ruleCodeMatches(self, rule.code_a, groups);
    const selfIsB = ruleCodeMatches(self, rule.code_b, groups);
    if (!selfIsA && !selfIsB) continue;

    for (const partner of partners) {
      const hit =
        (selfIsA && ruleCodeMatches(partner.identity, rule.code_b, groups)) ||
        (selfIsB && ruleCodeMatches(partner.identity, rule.code_a, groups));
      if (!hit) continue;
      const key = `${partner.identity.key}:${partner.where}`;
      const entry = hits.get(key);
      if (!entry) hits.set(key, { partner, rules: [rule] });
      else if (!entry.rules.includes(rule)) entry.rules.push(rule);
    }
  }

  return [...hits.values()].map(({ partner, rules }) => {
    const contraindicated = rules.some((rule) => rule.severity === "contraindicated");
    const mixed = contraindicated && rules.some((rule) => rule.severity !== "contraindicated");
    const ordered = mixed ? [...rules].sort((a, b) => severityRank(a) - severityRank(b)) : rules;
    return {
      kind,
      text: `${labels[contraindicated ? "contraindicated" : "caution"]}: ${partner.name}（${partner.where}）`,
      high: contraindicated,
      detail: ordered
        .map((rule) => {
          const pair = `${rule.name_a} × ${rule.name_b}`;
          return [mixed ? `${labels[rule.severity]}: ${pair}` : pair, rule.note].filter(Boolean).join("\n");
        })
        .join("\n\n"),
    };
  });
}

function severityRank(rule: { severity: DrugCheckSeverity }): number {
  return rule.severity === "contraindicated" ? 0 : 1;
}

/**
 * RP の投与経路に当たる規則の警告。`IV` は静脈内すべて、`IV:one-shot` は静脈内のワンショットだけに当たる。
 * 複数の規則が当たったら 1 行にまとめ、区分は重い方を採る。
 */
function routeWarnings(
  self: DrugIdentity,
  route: RouteContext,
  routeRules: DrugRouteRule[],
  groups: RuleDrugGroups,
): MedicationWarning[] {
  const oneShotCode = `${route.routeCode}${ONE_SHOT_SUFFIX}`;
  const hits = routeRules
    .filter((rule) => ruleCodeMatches(self, rule.code, groups))
    .map((rule) => ({
      rule,
      code: rule.routes.includes(route.routeCode)
        ? route.routeCode
        : route.oneShot && rule.routes.includes(oneShotCode)
          ? oneShotCode
          : null,
    }))
    .filter((hit) => hit.code !== null)
    .sort((a, b) => severityRank(a.rule) - severityRank(b.rule));
  if (hits.length === 0) return [];
  const [{ rule, code }] = hits;
  return [
    {
      kind: "route",
      text: `${DRUG_ROUTE_SEVERITY_LABELS[rule.severity]}の経路: ${drugRouteDisplay(code!)}`,
      high: rule.severity === "contraindicated",
      detail: hits
        .map((hit) => [`${hit.rule.name}（${drugRouteDisplay(hit.code!)}）`, hit.rule.note].filter(Boolean).join("\n"))
        .join("\n\n"),
    },
  ];
}

function ageConditionText(rule: DrugDoseRule): string {
  if (rule.age_from !== null && rule.age_to !== null) return `${rule.age_from} 歳以上 ${rule.age_to} 歳未満`;
  if (rule.age_from !== null) return `${rule.age_from} 歳以上`;
  if (rule.age_to !== null) return `${rule.age_to} 歳未満`;
  return "";
}

/** 規則の条件を患者に当てた結果。当てはまらなければ null(その規則は出さない)。 */
export type ConditionResult =
  | { status: "met"; label: string }
  | { status: "unknown"; label: string; missing: string };

export function evaluateConditions(rule: DrugDoseRule, patient: PatientFactors): ConditionResult | null {
  const labels: string[] = [];
  const missing: string[] = [];

  const ageText = ageConditionText(rule);
  if (ageText) {
    if (patient.age === null) {
      missing.push("年齢");
      labels.push(ageText);
    } else {
      if (rule.age_from !== null && patient.age < rule.age_from) return null;
      if (rule.age_to !== null && patient.age >= rule.age_to) return null;
      labels.push(`${patient.age} 歳（${ageText}）`);
    }
  }

  if (rule.renal_index && rule.renal_below !== null) {
    const name = RENAL_LABELS[rule.renal_index];
    const below = Number(rule.renal_below);
    const value = patient[rule.renal_index];
    const text = `${name} ${formatNumber(below)} 未満`;
    if (value === null) {
      missing.push(name);
      labels.push(text);
    } else {
      if (value >= below) return null;
      labels.push(`${name} ${formatNumber(value)}（${formatNumber(below)} 未満）`);
    }
  }

  const label = labels.join("・");
  return missing.length > 0
    ? { status: "unknown", label, missing: missing.join("・") }
    : { status: "met", label };
}

/**
 * 規則の剤形の指定に当たるか。保存済みのオーダーから起こした行(編集・DO・監査)は剤形区分を持たないので、
 * コードの 5〜7 桁(001〜399 内用・400〜699 注射・700〜999 外用)から補う。
 */
function dosageFormMatches(rule: DrugDoseRule, drug: DosedLine): boolean {
  if (!rule.dosage_form) return true;
  const known = drug.line.medicine!.dosage_form;
  if (known) return known === rule.dosage_form;
  const route = Number(drug.identity.key.slice(4, 7));
  if (!route) return false;
  return rule.dosage_form === (route < 400 ? "1" : route < 700 ? "4" : "6");
}

/** 上限を比べる薬剤行。 */
interface DosedLine {
  identity: DrugIdentity;
  line: CheckedLine;
}

/**
 * 行の量を規則の単位に直す。配合剤に成分・ATC 分類・薬剤群の規則が当たるときは、当たった成分の含量(成分マスタ)で
 * 数える。それ以外は製剤としての換算(投与量換算マスタ)。直せなければ null。
 */
function ruleAmount(
  rule: DrugDoseRule,
  drug: DosedLine,
  value: number,
  conversions: MedicineDoseConversionMap | undefined,
  groups: RuleDrugGroups,
): number | null {
  const unit = rule.dose_unit ?? "";
  const medicineCode = drug.line.medicine!.medicine_code;
  const doseUnit = drug.line.dose!.unit;
  const hit = ruleComponents(drug.identity, rule.code, groups);
  if (drug.identity.components.length <= 1 || hit.length === 0) {
    return convertDose(value, doseUnit, medicineCode, unit, conversions);
  }
  if (hit.some((c) => c.amount === null || c.amountUnit !== unit)) return null;
  // 配合剤は薬価算定単位(錠)で入力する。換算行があるときだけ製剤数に直す。
  const packUnit = conversions?.packUnits.get(medicineCode);
  const packs = packUnit ? convertDose(value, doseUnit, medicineCode, packUnit, conversions) : value;
  return packs === null ? null : packs * hit.reduce((sum, c) => sum + c.amount!, 0);
}

/**
 * 1 日量を足し合わせる相手か。成分で書いた規則はその成分を含む行すべて、群(薬効分類・ATC 分類・薬剤群)で
 * 書いた規則は成分ごとの上限なので同じ成分の行だけ。
 */
function sharesDailyLimit(rule: DrugDoseRule, self: DosedLine, other: DosedLine, groups: RuleDrugGroups): boolean {
  if (!ruleCodeMatches(other.identity, rule.code, groups)) return false;
  if (!dosageFormMatches(rule, other)) return false;
  const sameComponent = () => {
    const ids = ruleComponents(self.identity, rule.code, groups).map((c) => c.id);
    return ruleComponents(other.identity, rule.code, groups).some((c) => ids.includes(c.id));
  };
  switch (ruleCodeKind(rule.code)) {
    case "ingredient":
      return true;
    case "atc":
      return sameComponent();
    case "yj":
      return other.identity.key === self.identity.key;
    // 群の構成が YJ コードで名指しした薬には成分が無いので、同じ薬(上 7 桁)かで比べる。
    case "group":
      return sameComponent() || other.identity.key === self.identity.key;
  }
}

/**
 * 規則の上限と行の投与量を比べる。比べられる上限が無ければ空。1 日量は、同じ成分を含むフォームの
 * 他の行(`others`)と足し合わせて比べる。1 回量は行ごと。
 */
function limitWarnings(
  rule: DrugDoseRule,
  condition: string,
  self: DosedLine,
  others: DosedLine[],
  patient: PatientFactors,
  conversions: MedicineDoseConversionMap | undefined,
  groups: RuleDrugGroups,
): MedicationWarning[] {
  const dose = self.line.dose;
  const unit = rule.dose_unit ?? "";
  const prefix = condition ? ` ${condition}` : "";
  const limits: { kind: "1日量" | "1回量"; max: number; amount: number | null }[] = [];
  if (rule.max_daily_dose !== null && dose?.daily != null) {
    limits.push({ kind: "1日量", max: Number(rule.max_daily_dose), amount: dose.daily });
  }
  if (rule.max_single_dose !== null && dose?.single != null) {
    limits.push({ kind: "1回量", max: Number(rule.max_single_dose), amount: dose.single });
  }
  if (limits.length === 0 || !dose) return [];

  const perKgSuffix = rule.per_kg ? "/kg" : "";
  if (rule.per_kg && !patient.weight) {
    return [
      {
        kind: "dose",
        text: `体重が無いため上限 ${limits.map((l) => `${l.kind} ${formatNumber(l.max)}${unit}/kg`).join("・")} を確認できません`,
        high: false,
        detail: rule.message ?? undefined,
      },
    ];
  }

  const isCombination = self.identity.components.length > 1;
  const warnings: MedicationWarning[] = [];
  for (const limit of limits) {
    const own = ruleAmount(rule, self, limit.amount!, conversions, groups);
    if (own === null) {
      warnings.push({
        kind: "dose",
        text: `${dose.unit} を ${unit} に換算できず、${limit.kind}の上限 ${formatNumber(limit.max)}${unit}${perKgSuffix} を確認できません`,
        high: false,
        detail: isCombination
          ? "成分マスタに含量が無い配合剤です。"
          : "投与量換算マスタに換算行を登録すると確認できます。",
      });
      continue;
    }
    // 換算できない行は足さない(その行には「確認できません」が出る)。
    const added =
      limit.kind === "1日量"
        ? others
            .filter((other) => other.line.dose?.daily != null && sharesDailyLimit(rule, self, other, groups))
            .map((other) => ruleAmount(rule, other, other.line.dose!.daily!, conversions, groups))
            .filter((amount): amount is number => amount !== null)
        : [];
    const amount = added.reduce((sum, value) => sum + value, own);
    const weight = rule.per_kg ? patient.weight!.value : 1;
    const max = limit.max * weight;
    // 換算の丸めで上限ちょうどが超過に見えないよう、わずかな誤差は許す。
    if (amount <= max * 1.0001) continue;

    const basis = rule.per_kg
      ? `${formatNumber(limit.max)}${unit}/kg × ${formatNumber(weight)}kg（${patient.weight!.date}）`
      : "";
    const total = added.length > 0 ? `（${added.length + 1} 剤の合計）` : "";
    warnings.push({
      kind: "dose",
      text: `上限超過${prefix}: ${limit.kind} ${formatNumber(amount)}${unit}${total} > ${formatNumber(max)}${unit}`,
      high: true,
      detail: [basis, rule.message].filter(Boolean).join("\n") || undefined,
    });
  }
  return warnings;
}

/** 投与日数の上限と行の日数を比べる。 */
function daysWarnings(rule: DrugDoseRule, condition: string, days: number | null | undefined): MedicationWarning[] {
  if (rule.max_days === null || days == null || days <= rule.max_days) return [];
  const prefix = condition ? ` ${condition}` : "";
  return [
    {
      kind: "days-limit",
      text: `投与日数の上限超過${prefix}: ${days}日 > ${rule.max_days}日`,
      high: true,
      detail: rule.message ?? undefined,
    },
  ];
}

/** 投与速度・濃度の上限を比べる RP の用法。 */
interface InfusionCheck extends InfusionContext {
  /** RP の液量(mL)。 */
  ml: number;
  /** 液量に数えられなかった薬剤の数。 */
  unconvertible: number;
  /** 同じ RP(同じボトル)の他の行。 */
  others: DosedLine[];
}

/** 速度・濃度の比較で許す誤差。投与速度は小数第 1 位で保存するので、上限ちょうどが超過に見えないようにする。 */
const INFUSION_TOLERANCE = 1.005;

/** ワンショットがかけられる時間(分)の目安。上限を守るのにこれより長くかかる量は超過とする。 */
const ONE_SHOT_MINUTES = 10;

/** 投与速度・濃度の上限と比べる。静脈内の注射だけ。同じ RP の同じ成分の行は足し合わせる。 */
function infusionWarnings(
  rule: DrugDoseRule,
  condition: string,
  self: DosedLine,
  infusion: InfusionCheck,
  patient: PatientFactors,
  conversions: MedicineDoseConversionMap | undefined,
  groups: RuleDrugGroups,
): MedicationWarning[] {
  const single = self.line.dose?.single;
  if (single == null || infusion.routeCode !== "IV") return [];

  const unit = rule.dose_unit ?? "";
  const maxRate = rule.max_rate === null ? null : Number(rule.max_rate);
  const maxConcentration = rule.max_concentration === null ? null : Number(rule.max_concentration);
  const rateLimit = maxRate === null ? "" : `投与速度の上限 ${formatNumber(maxRate)}${unit}${rule.per_kg ? "/kg" : ""}/h`;
  const concentrationUnit = `${unit}/${rule.concentration_per ?? ""}`;
  const concentrationLimit =
    maxConcentration === null ? "" : `濃度の上限 ${formatNumber(maxConcentration)}${concentrationUnit}`;
  const prefix = condition ? ` ${condition}` : "";
  const unknown = (reason: string, limit: string, detail = rule.message ?? undefined): MedicationWarning => ({
    kind: "dose",
    text: `${reason}、${limit} を確認できません`,
    high: false,
    detail,
  });

  const own = ruleAmount(rule, self, single, conversions, groups);
  if (own === null) {
    return [
      unknown(
        `${self.line.dose!.unit} を ${unit} に換算できず`,
        [rateLimit, concentrationLimit].filter(Boolean).join("・"),
        "投与量換算マスタに換算行を登録すると確認できます。",
      ),
    ];
  }
  const added = infusion.others
    .filter((other) => other.line.dose?.single != null && sharesDailyLimit(rule, self, other, groups))
    .map((other) => ruleAmount(rule, other, other.line.dose!.single!, conversions, groups))
    .filter((amount): amount is number => amount !== null);
  const amount = added.reduce((sum, value) => sum + value, own);
  const total = added.length > 0 ? `（${added.length + 1} 剤の合計）` : "";
  const volumeNote =
    infusion.unconvertible > 0 ? `液量の分からない薬剤 ${infusion.unconvertible} 件は液量に数えていません。` : "";
  const exceeded = (text: string, ...details: string[]): MedicationWarning => ({
    kind: "dose",
    text: `上限超過${prefix}: ${text}`,
    high: true,
    detail: [...details, rule.message].filter(Boolean).join("\n") || undefined,
  });
  const warnings: MedicationWarning[] = [];

  if (maxRate !== null) {
    const hours = infusion.hours ?? (infusion.rate && infusion.ml > 0 ? infusion.ml / infusion.rate : null);
    if (rule.per_kg && !patient.weight) {
      warnings.push(unknown("体重が無いため", rateLimit));
    } else {
      const max = maxRate * (rule.per_kg ? patient.weight!.value : 1);
      const basis = rule.per_kg
        ? `${formatNumber(maxRate)}${unit}/kg/h × ${formatNumber(patient.weight!.value)}kg（${patient.weight!.date}）`
        : "";
      if (infusion.oneShot) {
        const minutes = (amount / max) * 60;
        const needed = `${formatNumber(amount)}${unit}${total} は ${Math.ceil(minutes - 0.01)} 分以上かけて投与（上限 ${formatNumber(max)}${unit}/h）`;
        warnings.push(
          minutes > ONE_SHOT_MINUTES * INFUSION_TOLERANCE
            ? exceeded(`ワンショット ${needed}`, basis)
            : {
                kind: "dose",
                text: needed,
                high: false,
                detail: [basis, rule.message].filter(Boolean).join("\n") || undefined,
              },
        );
      } else if (hours === null) {
        warnings.push(unknown(infusion.rate ? "液量が分からず" : "投与速度が無いため", rateLimit));
      } else if (amount / hours > max * INFUSION_TOLERANCE) {
        warnings.push(
          exceeded(
            `投与速度 ${formatNumber(amount / hours)}${unit}/h${total} > ${formatNumber(max)}${unit}/h`,
            basis,
            infusion.hours === null ? volumeNote : "",
          ),
        );
      }
    }
  }

  if (maxConcentration !== null) {
    const volume = rule.concentration_per === "L" ? infusion.ml / 1000 : infusion.ml;
    if (volume <= 0) {
      warnings.push(unknown("液量が分からず", concentrationLimit));
    } else if (amount / volume > maxConcentration * INFUSION_TOLERANCE) {
      warnings.push(
        exceeded(
          `濃度 ${formatNumber(amount / volume)}${concentrationUnit}${total} > ${formatNumber(maxConcentration)}${concentrationUnit}`,
          `液量 ${formatNumber(infusion.ml)}mL`,
          volumeNote,
        ),
      );
    }
  }
  return warnings;
}

function hasInfusionLimit(rule: DrugDoseRule): boolean {
  return rule.max_rate !== null || rule.max_concentration !== null;
}

/** 行のオーダーで比べる上限(1 回量・1 日量・日数)を持つか。 */
function hasLineLimit(rule: DrugDoseRule): boolean {
  return rule.max_single_dose !== null || rule.max_daily_dose !== null || rule.max_days !== null;
}

/**
 * このオーダーでは比べるものが無い規則。累積の上限だけの規則と、用法の分からない画面(処方・払出など)での
 * 投与速度・濃度の上限だけの規則。
 */
function isIrrelevantRule(rule: DrugDoseRule, infusion: InfusionCheck | null): boolean {
  if (hasLineLimit(rule)) return false;
  if (hasInfusionLimit(rule)) return infusion === null;
  return rule.max_cumulative_dose !== null;
}

function doseRuleWarnings(
  self: DosedLine,
  others: DosedLine[],
  infusion: InfusionCheck | null,
  doseRules: DrugDoseRule[],
  patient: PatientFactors,
  conversions: MedicineDoseConversionMap | undefined,
  groups: RuleDrugGroups,
): MedicationWarning[] {
  const { line } = self;
  const warnings: MedicationWarning[] = [];

  for (const rule of doseRules) {
    if (!ruleCodeMatches(self.identity, rule.code, groups)) continue;
    if (!dosageFormMatches(rule, self)) continue;
    if (isIrrelevantRule(rule, infusion)) continue;

    const condition = evaluateConditions(rule, patient);
    if (!condition) continue;

    if (condition.status === "unknown") {
      warnings.push({
        kind: "dose",
        text: `${condition.missing}が無いため確認できません: ${condition.label}の${SEVERITY_LABELS[rule.severity]}`,
        high: false,
        detail: rule.message ?? undefined,
      });
      continue;
    }

    const hasDoseLimit = rule.max_daily_dose !== null || rule.max_single_dose !== null;
    if (hasDoseLimit) {
      warnings.push(...limitWarnings(rule, condition.label, self, others, patient, conversions, groups));
    }
    if (rule.max_days !== null) {
      warnings.push(...daysWarnings(rule, condition.label, line.days));
    }
    if (infusion && hasInfusionLimit(rule)) {
      warnings.push(...infusionWarnings(rule, condition.label, self, infusion, patient, conversions, groups));
    }
    if (!hasLineLimit(rule) && !hasInfusionLimit(rule)) {
      warnings.push({
        kind: "dose",
        text: `${SEVERITY_LABELS[rule.severity]} ${condition.label}: ${rule.message ?? ""}`,
        high: rule.severity === "contraindicated",
      });
    }
  }
  return warnings;
}

/** 病名との禁忌・注意。同じ規則は当たった病名ごとに 1 回。 */
function diseaseWarnings(
  self: DrugIdentity,
  diagnoses: PatientDiagnosis[],
  diseaseRules: DrugDiseaseRule[],
  groups: RuleDrugGroups,
): MedicationWarning[] {
  const warnings: MedicationWarning[] = [];
  for (const rule of diseaseRules) {
    if (!ruleCodeMatches(self, rule.code, groups)) continue;
    for (const diagnosis of diagnoses) {
      if (!diagnosis.code.startsWith(rule.disease_code)) continue;
      warnings.push({
        kind: "disease",
        text: `病名${SEVERITY_LABELS[rule.severity]}: ${diagnosis.name}`,
        high: rule.severity === "contraindicated",
        detail: [`${rule.name} × ${rule.disease_name}`, rule.note].filter(Boolean).join("\n"),
      });
    }
  }
  return warnings;
}

/**
 * フォームの全薬剤行ぶんの施設マスタの警告を、`rps` と同じ形([RP][薬剤])で返す。
 * YJ コードを持たない薬剤は成分キーが無いので照合できず黙って通る(重複投与と同じ制約)。
 */
export function buildDrugCheckWarnings(
  args: {
    rps: CheckedRp[];
    active: ActiveMedication[];
    interactions: DrugInteraction[];
    doseRules: DrugDoseRule[];
    diseaseRules?: DrugDiseaseRule[];
    diagnoses?: PatientDiagnosis[];
    /** 注射の配合変化。同じ RP の行どうしで見るので、処方では渡さない。 */
    incompatibilities?: DrugIncompatibility[];
    /** 注射の投与経路の規則。RP の経路が分かるときだけ見る。 */
    routeRules?: DrugRouteRule[];
    patient: PatientFactors;
    conversions: MedicineDoseConversionMap | undefined;
    /** 成分マスタ。渡さなければ成分の ID で書いた規則は当たらない。 */
    ingredients?: IngredientIndex;
    /** 薬剤群マスタ。渡さなければ薬剤群で書いた規則は当たらない。 */
    drugGroups?: RuleDrugGroups;
  } & ActiveMedicationExclusions,
): MedicationWarning[][][] {
  const {
    rps,
    active,
    interactions,
    doseRules,
    diseaseRules = [],
    diagnoses = [],
    incompatibilities = [],
    routeRules = [],
    patient,
    conversions,
    ingredients = EMPTY_INGREDIENT_INDEX,
    drugGroups = NO_RULE_DRUG_GROUPS,
  } = args;

  const formLines = rps.flatMap((rp, rpIndex) =>
    rp.medicines.flatMap((line, medIndex) => {
      const identity = medicineIdentity(line.medicine, ingredients);
      return identity && line.medicine
        ? [{ rpIndex, medIndex, identity, line, name: line.medicine.name }]
        : [];
    }),
  );
  const ongoing: Partner[] = ongoingMedications(active, args).map((a) => ({
    identity: activeIdentity(a, ingredients),
    name: a.name,
    where: activeMedicationWhere(a),
  }));

  return rps.map((rp, rpIndex) => {
    const volume = rp.infusion
      ? rpDoseTotal(
          rp.medicines.map((line) => ({ medicine: line.medicine, dose: String(line.dose?.single ?? "") })),
          conversions,
        )
      : null;
    return rp.medicines.map((line, medIndex) => {
      const self = medicineIdentity(line.medicine, ingredients);
      if (!self || !line.medicine) return [];

      const otherLines = formLines.filter((l) => l.rpIndex !== rpIndex || l.medIndex !== medIndex);
      const partners: Partner[] = [
        ...otherLines.map((l) => ({ identity: l.identity, name: l.name, where: rpLabelOf(rps, l.rpIndex) })),
        ...ongoing,
      ];
      const infusion =
        rp.infusion && volume
          ? { ...rp.infusion, ...volume, others: otherLines.filter((l) => l.rpIndex === rpIndex) }
          : null;
      const route = rp.infusion ?? rp.route;
      // 処方の RP は同時に飲むまとまりで、混ぜる薬ではない。
      const mixed = otherLines
        .filter((l) => l.rpIndex === rpIndex && rp.orderKind !== "prescription")
        .map((l) => ({ identity: l.identity, name: l.name, where: "同じ RP" }));
      return [
        ...pairWarnings("interaction", self, partners, interactions, drugGroups),
        ...pairWarnings("compatibility", self, mixed, incompatibilities, drugGroups),
        ...(route ? routeWarnings(self, route, routeRules, drugGroups) : []),
        ...doseRuleWarnings({ identity: self, line }, otherLines, infusion, doseRules, patient, conversions, drugGroups),
        ...diseaseWarnings(self, diagnoses, diseaseRules, drugGroups),
      ];
    });
  });
}
