import { type Advisory, advisoryKey, severityOf } from "./advisoryHelpers";
import type { RegimenLabCriterion } from "../api/masterClient";
import { diffDays, localDay } from "../lib/dates";
import {
  labJlac11CodeOf,
  labResultItemCodeOf,
  observationItemName,
  observationValueDisplay,
  qualitativeOutcomeOf,
} from "./labResultHelpers";
import { REGIMEN_EXPECTED_RESULT_OPTIONS } from "./regimenHelpers";
import { displayOf } from "./shared";

/**
 * 投与前チェック(レジメンの適応基準と直近の検査結果の突き合わせ)。
 *
 * レジメンマスタは適応基準を「検査項目(結果項目コードか JLAC11 の分析物 5 桁)+ 下限 / 上限か定性の期待値」
 * で持つ(`docs/chemo-regimen-design.md` §5・§8.37)。ここではそれを患者の直近の検査結果に当てて、
 * 適用フォーム・次クール登録フォームの上に出す表を組む。
 *
 * ［決定］基準外でも**登録は止めない**。減量して続ける、当日の再検を待つ、といった
 * 判断は医師のもので、システムが塞ぐものではない。読める形にすることだけを担う。
 */

const ANALYTE_LENGTH = 5;

/** 開始日から見て何日前までの結果を「直近」とみなすか(基準ごとの有効日数が無いとき)。これより古ければ印を出す。 */
const LAB_RESULT_STALE_DAYS = 7;

function analyteOf(observation: fhir4.Observation): string {
  const jlac = labJlac11CodeOf(observation);
  return jlac.length >= ANALYTE_LENGTH ? jlac.slice(0, ANALYTE_LENGTH) : "";
}

/**
 * 単位を「倍率 × 基本単位」に分ける。血算は「X10*3/μL」「10*9/L」のように倍率つきで
 * 報告されるので、そのままでは「/μL」で書かれた基準と比べられない(血小板 15.0 と
 * 100000 を直接比べてしまう)。倍率の表記は `10*n` と `10^n` だけを解釈する
 * (「1000/μL」のような書き方を取り違えないため)。
 */
interface ParsedUnit {
  factor: number;
  base: string;
}

export function parseUnit(unit: string): ParsedUnit {
  // 全角を半角にし、μ の異体字を u に寄せ、空白を落とす。単位は大文字小文字が
  // 意味を持つ場面があるが、比較はゆれの方が多いので小文字で行う。
  const normalized = unit
    .normalize("NFKC")
    .replace(/[μµ]/g, "u")
    .replace(/\s/g, "")
    .toLowerCase();
  const matched = normalized.match(/^x?10[*^](-?\d+)(.*)$/);
  if (!matched) return { factor: 1, base: normalized };
  return { factor: 10 ** Number(matched[1]), base: matched[2] };
}

/** 結果の値を基準の単位に換算する。基本単位が違えば換算しない(null)。 */
export function convertToUnit(value: number, from: string, to: string): number | null {
  if (!to || !from) return value;
  const a = parseUnit(from);
  const b = parseUnit(to);
  if (a.base !== b.base) return null;
  return (value * a.factor) / b.factor;
}

/**
 * 計算値で判定する基準行(CCr・eGFR・好中球数)の名寄せ。
 * 検査項目マスタに無い項目は名称だけで登録できる(§5)ので、名称から拾う。
 */
export type DerivedKey = "ccr" | "egfr" | "anc";

const DERIVED_PATTERNS: { key: DerivedKey; pattern: RegExp }[] = [
  { key: "ccr", pattern: /ccr|クレアチニンクリアランス|クレアチニン・クリアランス/i },
  { key: "egfr", pattern: /egfr|推算糸球体|糸球体濾過|糸球体ろ過/i },
  { key: "anc", pattern: /(?<!核)好中球(絶対|実)?数|(?<![a-z])anc(?![a-z])/i },
];

export function derivedKeyOf(itemName: string): DerivedKey | null {
  const name = itemName.normalize("NFKC");
  return DERIVED_PATTERNS.find((d) => d.pattern.test(name))?.key ?? null;
}

/** 計算値の既定の単位。基準の単位が空でも表示できるようにする。 */
const DERIVED_UNITS: Record<Exclude<DerivedKey, "anc">, string> = {
  ccr: "mL/分",
  egfr: "mL/分/1.73m²",
};

export type LabCheckStatus = "ok" | "out" | "unknown";

export interface LabCriterionCheck {
  criterion: RegimenLabCriterion;
  /** 基準の表示(「≦ 1.5」「≧ 1500」「1000〜3000」「陰性」)。 */
  range: string;
  /** 直近の値の表示。取れなければ空。 */
  value: string;
  unit: string;
  /** 採取日(計算値は元にした結果の採取日)。 */
  date: string;
  /** 検査結果ではなく計算値(CCr・eGFR・好中球数)か。 */
  derived: boolean;
  status: LabCheckStatus;
  /** 判定できなかった理由や計算の内訳。空なら注記なし。 */
  note: string;
  /** 開始日から見て古い結果か。 */
  stale: boolean;
}

export interface LabCheckSummary {
  /** 基準を外れている件数。 */
  out: number;
  /** 値が取れない件数(未検・計算不能)。 */
  missing: number;
  /** 値はあるが判定できない件数(単位違い・読み取れない定性)。 */
  unjudged: number;
  /** 古い結果の件数。 */
  stale: number;
}

/**
 * 適応基準の判定を共通の警告に写す。基準外があれば確認を要する。値が取れない・古いだけなら表示のみ。
 * 件数は入力中に動くので key には入れない(セッション中は同じ警告)。
 */
export function regimenLabAdvisory(summary: LabCheckSummary): Advisory | null {
  if (summary.out > 0) {
    return {
      key: advisoryKey("regimen-lab", "out"),
      kind: "regimen-lab",
      severity: severityOf("regimen-lab", true),
      message: `適応基準を外れる項目が ${summary.out} 件あります`,
    };
  }
  if (summary.missing > 0 || summary.unjudged > 0 || summary.stale > 0) {
    const parts = [
      summary.missing > 0 ? `値が取れない項目 ${summary.missing} 件` : "",
      summary.unjudged > 0 ? `判定できない項目 ${summary.unjudged} 件` : "",
      summary.stale > 0 ? `古い結果 ${summary.stale} 件` : "",
    ].filter(Boolean);
    return {
      key: advisoryKey("regimen-lab", "unknown"),
      kind: "regimen-lab",
      severity: severityOf("regimen-lab", false),
      message: `適応基準: ${parts.join(" / ")}`,
    };
  }
  return null;
}

/** 体重の変化を共通の警告に写す。注意の水準を超えたときだけ(確認を要する)。 */
export function regimenWeightAdvisory(change: BodyChange | null): Advisory | null {
  if (!change?.warn) return null;
  const sign = change.deltaKg > 0 ? "+" : "";
  return {
    key: advisoryKey("regimen-weight"),
    kind: "regimen-weight",
    severity: severityOf("regimen-weight", true),
    message: `体重が前回から ${sign}${change.deltaKg} kg(${Math.round(change.ratio * 100)}%)変わっています`,
  };
}

function limitOf(value: string | null): number | null {
  if (value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function fmt(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function criterionRangeLabel(criterion: RegimenLabCriterion): string {
  if (criterion.expected_result) return displayOf(REGIMEN_EXPECTED_RESULT_OPTIONS, criterion.expected_result);
  const lower = limitOf(criterion.lower_limit);
  const upper = limitOf(criterion.upper_limit);
  const unit = criterion.unit ?? "";
  const suffix = unit ? ` ${unit}` : "";
  if (lower !== null && upper !== null) return `${fmt(lower)}〜${fmt(upper)}${suffix}`;
  if (lower !== null) return `≧ ${fmt(lower)}${suffix}`;
  if (upper !== null) return `≦ ${fmt(upper)}${suffix}`;
  return "—";
}

function newestFirst(observations: fhir4.Observation[]): fhir4.Observation[] {
  return [...observations].sort((a, b) => (b.effectiveDateTime ?? "").localeCompare(a.effectiveDateTime ?? ""));
}

/**
 * 基準の項目の結果か。結果項目コードを持つ基準は、同じ分析物の別の項目(定性と定量など)を拾わないよう
 * コードで当て、施設コードの無い結果だけ分析物で当てる。
 */
function isResultOf(observation: fhir4.Observation, criterion: RegimenLabCriterion): boolean {
  const itemCode = labResultItemCodeOf(observation);
  if (criterion.result_item_code && itemCode) return itemCode === criterion.result_item_code;
  return Boolean(criterion.analyte_code) && analyteOf(observation) === criterion.analyte_code;
}

interface NumericResult {
  value: number;
  unit: string;
  date: string;
  /** 計算値の内訳。 */
  note: string;
}

/** 直近の数値の結果(複数あれば採取日の新しいもの)。 */
function latestNumeric(observations: fhir4.Observation[], criterion: RegimenLabCriterion): NumericResult | null {
  const found = newestFirst(observations).find(
    (o) => isResultOf(o, criterion) && o.valueQuantity?.value !== undefined,
  );
  if (found?.valueQuantity?.value === undefined) return null;
  return {
    value: found.valueQuantity.value,
    unit: found.valueQuantity.unit ?? "",
    date: localDay(found.effectiveDateTime),
    note: "",
  };
}

const WBC_ANALYTE = "B1002";
const ANC_UNIT = "/μL";

/** 白血球分画の項目。seed の結果項目コードか、施設で付けた名称で見分ける。 */
const NEUTROPHIL_ITEMS = {
  total: { code: "160191510-01", name: /^好中球(比率|百分率)?$/ },
  segmented: { code: "", name: /^分葉核(好中)?球$/ },
  band: { code: "160008210-01", name: /^桿状核(好中)?球$/ },
};

/** 白血球分画の値(%)。 */
function fractionOf(observations: fhir4.Observation[], item: { code: string; name: RegExp }): number | null {
  const found = observations.find((o) => {
    if (o.valueQuantity?.value === undefined || parseUnit(o.valueQuantity.unit ?? "").base !== "%") return false;
    const name = observationItemName(o).normalize("NFKC").replace(/\s|\(%\)|%/g, "");
    return (item.code !== "" && labResultItemCodeOf(o) === item.code) || item.name.test(name);
  });
  return found?.valueQuantity?.value ?? null;
}

/**
 * 好中球数 = 白血球数 × 好中球の割合。**同じ採血**(採取日時が同じ結果)の組だけで計算し、いちばん新しい組を採る。
 * 「好中球」があればそれを全体の割合とみなし、桿状核球は足さない(多く見積もらないため)。無ければ
 * 分葉核球 + 桿状核球で出す。
 */
function neutrophilCount(observations: fhir4.Observation[]): NumericResult | string {
  const counts = newestFirst(observations).filter(
    (o) => analyteOf(o) === WBC_ANALYTE && o.valueQuantity?.value !== undefined,
  );
  if (counts.length === 0) return "未検";
  for (const wbc of counts) {
    const drawn = observations.filter((o) => o.effectiveDateTime === wbc.effectiveDateTime);
    const total = fractionOf(drawn, NEUTROPHIL_ITEMS.total);
    const segmented = fractionOf(drawn, NEUTROPHIL_ITEMS.segmented);
    const band = fractionOf(drawn, NEUTROPHIL_ITEMS.band) ?? 0;
    const percent = total ?? (segmented === null ? null : segmented + band);
    if (percent === null) continue;
    const { value = 0, unit = "" } = wbc.valueQuantity ?? {};
    const count = unit ? convertToUnit(value, unit, ANC_UNIT) : null;
    if (count === null) return `白血球数の単位(${unit || "なし"})から計算できません`;
    const parts = total !== null ? `好中球 ${total}%` : `分葉核 ${segmented}% + 桿状核 ${band}%`;
    return {
      value: Math.round((count * percent) / 100),
      unit: ANC_UNIT,
      date: localDay(wbc.effectiveDateTime),
      note: `白血球数 ${value} ${unit} × ${parts}`,
    };
  }
  return "同じ採血の好中球の分画がありません";
}

export interface DerivedValues {
  ccr: number | null;
  egfr: number | null;
  /** 計算の元にしたクレアチニンの採取日。 */
  date: string;
  /** 算出できなかった理由(CCr / eGFR で共通に使える文言)。 */
  unavailable: string;
}

/** 計算値の結果。計算できなければ理由の文字列。 */
function derivedResult(
  key: DerivedKey,
  observations: fhir4.Observation[],
  derived: DerivedValues,
): NumericResult | string {
  if (key === "anc") return neutrophilCount(observations);
  const value = derived[key];
  if (value === null) return derived.unavailable || "算出できません";
  return { value, unit: DERIVED_UNITS[key], date: derived.date, note: "" };
}

/** 定性の基準の判定。値から陽性・陰性を読めなければ判定しない。 */
function checkQualitative(
  criterion: RegimenLabCriterion,
  observations: fhir4.Observation[],
  base: LabCriterionCheck,
  staleOn: (date: string) => boolean,
): LabCriterionCheck {
  const found = newestFirst(observations).find(
    (o) => isResultOf(o, criterion) && observationValueDisplay(o).value !== "",
  );
  if (!found) return { ...base, note: "未検" };
  const { value, unit } = observationValueDisplay(found);
  const date = localDay(found.effectiveDateTime);
  const read = { ...base, value, unit, date, stale: staleOn(date) };
  const outcome = found.valueQuantity ? "" : qualitativeOutcomeOf(value);
  if (!outcome) return { ...read, note: "陽性・陰性を読み取れないため判定していません" };
  return { ...read, status: outcome === criterion.expected_result ? "ok" : "out" };
}

/**
 * 適応基準 1 行ぶんの判定。
 *
 * 単位が食い違うとき(基準「/μL」に対し結果「X10*3/μL」など)は換算する。基本単位まで
 * 違うときは**判定しない** — 桁を取り違えた判定は基準外を見落とすより危ない。
 */
function checkOne(
  criterion: RegimenLabCriterion,
  observations: fhir4.Observation[],
  derived: DerivedValues,
  startDate: string,
): LabCriterionCheck {
  const base: LabCriterionCheck = {
    criterion,
    range: criterionRangeLabel(criterion),
    value: "",
    unit: criterion.unit ?? "",
    date: "",
    derived: false,
    status: "unknown",
    note: "",
    stale: false,
  };
  const staleOn = (date: string) =>
    Boolean(date && startDate) && diffDays(date, startDate) > validDaysOf(criterion);

  const coded = Boolean(criterion.result_item_code || criterion.analyte_code);
  if (criterion.expected_result) {
    return coded
      ? checkQualitative(criterion, observations, base, staleOn)
      : { ...base, note: "検査項目が特定できません" };
  }

  // 計算値の項目は、検査結果として届いていればそれを使い、無いか計算値の方が新しければ計算値を使う。
  const key = derivedKeyOf(criterion.item_name);
  const measured = coded ? latestNumeric(observations, criterion) : null;
  const calculated = key && (!coded || key === "anc") ? derivedResult(key, observations, derived) : null;
  const useCalculated =
    calculated !== null && (measured === null || (typeof calculated !== "string" && calculated.date > measured.date));
  const found = useCalculated ? calculated : measured;
  if (found === null) return { ...base, note: coded ? "未検" : "検査項目が特定できません" };
  if (typeof found === "string") return { ...base, derived: true, note: found };

  const read = {
    ...base,
    value: fmt(found.value),
    unit: found.unit,
    date: found.date,
    derived: useCalculated,
    note: found.note,
    stale: staleOn(found.date),
  };
  // eGFR・CCr は計算式で単位が決まるので、基準の単位の書き方(mL/min など)に合わせて出すだけにする。
  const fixedUnit = useCalculated && key !== "anc";
  const value = criterion.unit && !fixedUnit ? convertToUnit(found.value, found.unit, criterion.unit) : found.value;
  if (value === null) return { ...read, note: `単位が異なるため判定していません(基準 ${criterion.unit})` };

  const shown = { ...read, value: fmt(value), unit: criterion.unit || found.unit };
  const lower = limitOf(criterion.lower_limit);
  const upper = limitOf(criterion.upper_limit);
  if (lower === null && upper === null) return { ...shown, note: "基準の設定なし" };
  const out = (lower !== null && value < lower) || (upper !== null && value > upper);
  return { ...shown, status: out ? "out" : "ok" };
}

/** 結果を使える日数。基準ごとに決めていなければ既定。 */
export function validDaysOf(criterion: Pick<RegimenLabCriterion, "valid_days">): number {
  return criterion.valid_days ?? LAB_RESULT_STALE_DAYS;
}

export function checkLabCriteria(
  criteria: RegimenLabCriterion[],
  observations: fhir4.Observation[],
  derived: DerivedValues,
  startDate: string,
): LabCriterionCheck[] {
  return criteria.map((criterion) => checkOne(criterion, observations, derived, startDate));
}

function hasLimit(criterion: RegimenLabCriterion): boolean {
  return Boolean(criterion.expected_result || criterion.lower_limit || criterion.upper_limit);
}

export function summarizeLabChecks(checks: LabCriterionCheck[]): LabCheckSummary {
  return {
    out: checks.filter((c) => c.status === "out").length,
    missing: checks.filter((c) => c.value === "").length,
    unjudged: checks.filter((c) => c.value !== "" && c.status === "unknown" && hasLimit(c.criterion)).length,
    stale: checks.filter((c) => c.stale).length,
  };
}

/**
 * 体格の変化(次クール登録で前回と比べる)。体重が大きく動いていれば投与量を
 * 出し直す必要があるので、注意を出して医師に確かめさせる。
 */
export const WEIGHT_CHANGE_WARN_RATIO = 0.1;

export interface BodyChange {
  /** 前回からの体重の変化(kg)。 */
  deltaKg: number;
  /** 変化の割合(0.1 = 10%)。 */
  ratio: number;
  /** 注意を出す水準を超えたか。 */
  warn: boolean;
}

export function compareWeight(previous: number | null, current: number | null): BodyChange | null {
  if (!previous || !current || previous <= 0) return null;
  const deltaKg = Math.round((current - previous) * 10) / 10;
  const ratio = Math.abs(current - previous) / previous;
  return { deltaKg, ratio, warn: ratio >= WEIGHT_CHANGE_WARN_RATIO };
}
