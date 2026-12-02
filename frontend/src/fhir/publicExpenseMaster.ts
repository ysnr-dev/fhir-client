// 国公費マスタ・地単公費マスタの行を、公費・医療費助成の登録フォームの値に読み替える。
//
// マスタは制度の決まり(誰が対象で、公費がどこまで負担するか)を持ち、フォームは受給者証 1 枚の内容
// (PMH の医療費助成情報結果の項目)を持つ。読み替えられるのは、受給者証名・発行自治体・所得区分・
// 償還払いかどうか・自己負担上限額。PMH の項目で表せない決まり(分数の負担割合、公費が負担する側の
// 上限、入院日数や受診回数で変わる額など)は値にせず、「上限額の未記載の条件」を「あり」にする。

import type {
  NationalPublicExpense,
  RegionalPublicExpense,
} from "../api/masterClient";
import {
  MAX_COPAYMENT_KEY,
  newCoverageEntry,
  type CoverageFormValues,
  type FieldValues,
} from "./coverageFormHelpers";
import { incomeSegmentsOf, usesHierarchySegments } from "./pmhCodes";
import { displayOf, type CodeOption } from "./shared";

/** 候補の表の 1 つのセル。label が列の見出しで、値の無い列は表に出さない。 */
export interface CandidateCell {
  label: string;
  value: string;
}

/** マスタの 1 行から読み替えた、フォームに入れる値。 */
export interface PublicExpenseCandidate {
  /** マスタの行の id。 */
  key: string;
  /** 制度の名称(受給者証名に入れる)。 */
  name: string;
  /** ほかの行と見分けるための内容(対象者の条件と負担)。候補の表の列になる。 */
  cells: CandidateCell[];
  /** 負担の項目。値の決まるものだけを持つ。 */
  fields: FieldValues;
  /** 自己負担上限額。 */
  maxCopayments: FieldValues[];
}

/** マスタの所得区分のうち、PMH の所得区分に無いもの(国が決めた標準の名称)。 */
const EXTRA_INCOME_SEGMENTS: readonly CodeOption[] = [
  { code: "E", display: "市町村民税所得割世帯合計額が564,000円以下" },
  { code: "F", display: "市町村民税所得割世帯合計額が564,000円超" },
  { code: "G", display: "中間所得1" },
  { code: "H", display: "中間所得2" },
  { code: "I", display: "一般所得1" },
  { code: "J", display: "一般所得2" },
  { code: "K", display: "上位所得" },
];

/** 所得区分を要件としない行のコード。 */
const NO_INCOME_SEGMENT = "1";

/** マスタの所得区分 → 小児慢性・難病の階層区分。 */
const HIERARCHY_SEGMENT_OF: Record<string, string> = { "5": "1", "3": "2", "4": "3", I: "4", J: "5", K: "6" };

/** 1 月当たりの上限額のうち、総医療費で額が変わる(高額療養費と同じ式に読み替える)もの。 */
const VARIABLE_MONTH_LIMITS = ["80100", "167400", "252600"];

const SCHOOLING_LABELS: Record<string, string> = {
  "1": "未就学",
  "2": "小学校まで",
  "3": "中学校まで",
  "4": "高校まで",
  "5": "大学などまで",
};

/** 候補の表に出す、自己負担上限額の種別の短い名前。 */
const COPAYMENT_TYPE_LABELS: Record<string, string> = { "01": "入院・外来", "02": "入院", "03": "外来" };

/** マスタから入れる負担の項目。制度を入れ直すときに、前の制度の値を残さないよう消す。 */
const MASTER_FIELD_KEYS = [
  "issuerLocalGovCode",
  "incomeSegment",
  "alwaysReimbursement",
  "maxCopaymentAggregated",
  "maxCopaymentUnlisted",
];

/** 入院のある種別(食事療養費の負担を持てる)。 */
const INPATIENT_TYPES = ["01", "02"];

/** 自己負担上限額の中身(これが 1 つも無い上限額は登録しない)。 */
const COPAYMENT_CONTENT_KEYS = [
  "burdenRatioPerMonth",
  "amountPerDay",
  "amountPerMonth",
  "amountPerTimes",
  "dietaryAmountPerDay",
];

function incomeSegmentName(code: string, customName = ""): string {
  if (!code || code === NO_INCOME_SEGMENT) return "";
  return customName || displayOf([...incomeSegmentsOf(""), ...EXTRA_INCOME_SEGMENTS], code);
}

/**
 * フォームの所得区分に入れるコード。PMH の所得区分で E 以降は自治体ごとに意味が決まるので、
 * マスタの E 以降(標準の名称・自治体の独自定義)は入れない。
 */
function formIncomeSegment(code: string, payerNumber: string): string {
  if (usesHierarchySegments(payerNumber)) return HIERARCHY_SEGMENT_OF[code] ?? "";
  return incomeSegmentsOf(payerNumber).some((option) => option.code === code) ? code : "";
}

/** 患者の状態の条件(該当・非該当のどちらかを要件とするものだけ値を持つ)。 */
function patientStateCells(row: {
  high_cost_long_term: string;
  severe_patient: string;
  severe_continuous: string;
  ventilator: string;
}): CandidateCell[] {
  const states: [string, string][] = [
    ["高額かつ長期", row.high_cost_long_term],
    ["重症患者認定", row.severe_patient],
    ["重度かつ継続", row.severe_continuous],
    ["人工呼吸器等装着者", row.ventilator],
  ];
  return states.map(([label, value]) => ({
    label,
    value: value === "1" ? "該当" : value === "0" ? "非該当" : "",
  }));
}

/** 自己負担上限額 1 件を、候補の表に出す短い文にする。 */
function maxCopaymentLabel(values: FieldValues): string {
  const suffixed = (value: string | undefined, unit: string) => (value ? `${value}${unit}` : "");
  return [
    COPAYMENT_TYPE_LABELS[values.type] ?? "",
    values.firstVisitOnly === "1" ? "初診のみ" : "",
    suffixed(values.burdenRatioPerMonth, "%"),
    suffixed(values.amountPerTimes, "円/回"),
    suffixed(values.amountPerDay, "円/日"),
    suffixed(values.amountPerMonth, "円/月"),
    values.maxTimesPerMonth ? `月${values.maxTimesPerMonth}回まで` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function burdenCell(maxCopayments: FieldValues[]): CandidateCell {
  return { label: "負担", value: maxCopayments.map(maxCopaymentLabel).join("、") };
}

function withValues(fields: FieldValues): FieldValues {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ""));
}

// ---- 国公費マスタ ----

function nationalMaxCopayment(row: NationalPublicExpense): FieldValues | null {
  const inpatient = row.inpatient === "1";
  const outpatient = row.outpatient === "1";
  const type = inpatient && outpatient ? "01" : inpatient ? "02" : outpatient ? "03" : "";
  if (!type) return null;

  const ratio = Number(row.patient_ratio_30) || 0;
  const limited = row.income_limit === "1" && row.limit_amount !== "";
  return withValues({
    type,
    // 国の公費の負担割合は総医療費に対する割合で決まっている。
    burdenDefinition: "1",
    firstVisitOnly: "0",
    burdenRatioPerMonth: ratio > 0 ? String(ratio) : "",
    // 本人負担が無く上限も無い制度は、自己負担なし(0 円)。
    amountPerMonth: limited ? row.limit_amount : ratio === 0 ? "0" : "",
    dietaryCostBurden: inpatient ? row.dietary_range : "",
  });
}

/** 国公費マスタの 1 行を読み替える。 */
export function nationalCandidate(row: NationalPublicExpense, payerNumber: string): PublicExpenseCandidate {
  const maxCopayment = nationalMaxCopayment(row);
  const maxCopayments = maxCopayment ? [maxCopayment] : [];
  const unlisted =
    Boolean(row.limit_note || row.other_limit_note) ||
    row.count_sheet === "1" ||
    row.special_calc === "1" ||
    row.per_diem === "1" ||
    (row.income_limit === "1" && row.limit_amount === "");

  return {
    key: String(row.id),
    name: row.name,
    cells: [
      { label: "所得区分", value: incomeSegmentName(row.income_segment) },
      ...patientStateCells(row),
      { label: "境界層", value: row.borderline === "1" ? "該当" : "" },
      burdenCell(maxCopayments),
    ],
    fields: withValues({
      incomeSegment: formIncomeSegment(row.income_segment, payerNumber),
      alwaysReimbursement: row.subsidy_method === "2" ? "1" : "0",
      // 上限額管理票で管理する制度は、病院・薬局・訪問看護をまたいで上限額を合算する。
      maxCopaymentAggregated: row.limit_sheet === "1" ? "1" : "0",
      maxCopaymentUnlisted: unlisted ? "1" : "0",
    }),
    maxCopayments,
  };
}

// ---- 地単公費マスタ ----

/** 入院・外来それぞれの助成(自己負担)の範囲と上限額。 */
interface RegionalSide {
  range: string;
  fixedAmount: string;
  ratio: string;
  limitPerVisit: string;
  limitPerDay: string;
  limitPerMonth: string;
  /** 1 回・1 日当たりの上限額を適用する、月の上限回数・日数。 */
  limitCounts: string[];
  /** PMH の項目で表せない条件が付いている。 */
  conditional: boolean;
}

/** 開始が 2 以降、または終了のある範囲(途中で額が変わる)。 */
function isPartialRange(from: string, to: string): boolean {
  return to !== "" || Number(from) > 1;
}

function inpatientSide(row: RegionalPublicExpense): RegionalSide {
  return {
    range: row.inpatient_range,
    fixedAmount: row.inpatient_fixed_amount,
    ratio: row.inpatient_ratio,
    limitPerVisit: "",
    limitPerDay: row.inpatient_limit_per_day,
    limitPerMonth: row.inpatient_limit_per_month,
    limitCounts: [],
    conditional:
      row.first_admission_only === "1" ||
      row.inpatient_limit_per_month_multiple !== "" ||
      isPartialRange(row.inpatient_day_from, row.inpatient_day_to) ||
      isPartialRange(row.admission_month_from, row.admission_month_to),
  };
}

function outpatientSide(row: RegionalPublicExpense): RegionalSide {
  return {
    range: row.outpatient_range,
    fixedAmount: row.outpatient_fixed_amount,
    ratio: row.outpatient_ratio,
    limitPerVisit: row.outpatient_limit_per_visit,
    limitPerDay: row.outpatient_limit_per_day,
    limitPerMonth: row.outpatient_limit_per_month,
    limitCounts: [row.outpatient_visit_limit_count, row.outpatient_day_limit_count].filter(Boolean),
    conditional:
      row.outpatient_limit_per_month_multiple !== "" ||
      isPartialRange(row.visit_count_from, row.visit_count_to),
  };
}

/** 入院分と外来分を合算する行。上限額は外来分の欄に入っている。 */
function combinedSide(row: RegionalPublicExpense): RegionalSide {
  const inpatient = inpatientSide(row);
  const outpatient = outpatientSide(row);
  return {
    ...outpatient,
    range: outpatient.range || inpatient.range,
    conditional:
      inpatient.conditional ||
      outpatient.conditional ||
      (inpatient.range !== "" && outpatient.range !== "" && inpatient.range !== outpatient.range),
  };
}

interface RegionalMaxCopayment {
  values: FieldValues | null;
  unlisted: boolean;
}

function regionalMaxCopayment(row: RegionalPublicExpense, type: string, side: RegionalSide): RegionalMaxCopayment {
  // 自己負担条件の行は患者が負担する分を、助成条件の行は公費が負担する分を決めている。
  const patientSide = row.condition_kind === "1";
  const selfLimit = row.limit_kind === "1";
  const limits: FieldValues = withValues({
    amountPerTimes: side.limitPerVisit,
    amountPerDay: side.limitPerDay,
    amountPerMonth: side.limitPerMonth,
  });
  const hasLimits = Object.keys(limits).length > 0;
  let unlisted = side.conditional;
  // 自治体の助成は医療保険の一部負担金を対象にする。
  const values: FieldValues = { type, burdenDefinition: "2", firstVisitOnly: "0" };

  if (row.first_visit_only === "1") {
    if (patientSide) values.firstVisitOnly = "1";
    else unlisted = true;
  }

  if (selfLimit) {
    if (VARIABLE_MONTH_LIMITS.includes(limits.amountPerMonth ?? "")) {
      delete limits.amountPerMonth;
      unlisted = true;
    }
    Object.assign(values, limits);
    if (side.limitCounts.length > 0) values.maxTimesPerMonth = side.limitCounts[0];
    if (side.limitCounts.length > 1) unlisted = true;
  } else if (hasLimits) {
    unlisted = true;
  }

  switch (side.range) {
    case "":
    case "9":
      break;
    case "0":
      // 全額を助成し、上限額の定めも無ければ自己負担なし(0 円)。
      if (!patientSide && !hasLimits) values.amountPerMonth = "0";
      break;
    case "1":
      if (!patientSide || !side.fixedAmount) unlisted = true;
      else if (values.amountPerTimes && values.amountPerTimes !== side.fixedAmount) unlisted = true;
      else values.amountPerTimes = side.fixedAmount;
      break;
    case "2":
    case "3":
      if (!patientSide || !side.ratio) {
        unlisted = true;
        break;
      }
      values.burdenRatioPerMonth = side.ratio;
      // 2 は公費対象点数(総医療費)に対する割合、3 は一部負担金に対する割合。
      if (side.range === "2") values.burdenDefinition = "1";
      break;
    case "4":
      // 自己負担額(上限額の欄)を除いた残りを助成する。
      if (patientSide) unlisted = true;
      break;
    default:
      unlisted = true;
  }

  if (INPATIENT_TYPES.includes(type)) {
    if (row.dietary_range) values.dietaryCostBurden = row.dietary_range;
    if (selfLimit && row.dietary_limit_per_day) values.dietaryAmountPerDay = row.dietary_limit_per_day;
  }

  const hasContent = COPAYMENT_CONTENT_KEYS.some((key) => values[key]);
  return { values: hasContent ? values : null, unlisted };
}

function regionalMaxCopayments(row: RegionalPublicExpense): RegionalMaxCopayment[] {
  const inpatient = row.inpatient === "1";
  const outpatient = row.outpatient === "1";
  if (inpatient && outpatient && row.limit_combined === "1") {
    return [regionalMaxCopayment(row, "01", combinedSide(row))];
  }
  return [
    ...(inpatient ? [regionalMaxCopayment(row, "02", inpatientSide(row))] : []),
    ...(outpatient ? [regionalMaxCopayment(row, "03", outpatientSide(row))] : []),
  ];
}

/** 都道府県の全国地方公共団体コード(都道府県番号 + 000 + 検査数字)。 */
function prefectureGovCode(prefectureCode: string): string {
  if (!/^\d{2}$/.test(prefectureCode)) return "";
  const body = `${prefectureCode}000`;
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (6 - index), 0);
  return `${body}${(11 - (sum % 11)) % 10}`;
}

function ageRangeLabel(row: RegionalPublicExpense): string {
  const from = row.age_from_basis !== "0" && row.age_from !== "" ? `${row.age_from}歳以上` : "";
  const until = row.age_until_basis !== "0" && row.age_until !== "" ? `${row.age_until}歳未満` : "";
  return from + until;
}

/** 地単公費マスタの 1 行を読み替える。 */
export function regionalCandidate(row: RegionalPublicExpense): PublicExpenseCandidate {
  const results = regionalMaxCopayments(row);
  const maxCopayments = results.flatMap((result) => (result.values ? [result.values] : []));
  const singleParent =
    row.single_parent_target === "0" ? "児童" : row.single_parent_target === "1" ? "監護者" : "";

  return {
    key: String(row.id),
    name: row.name,
    cells: [
      { label: "区分", value: row.subdivision_code },
      { label: "所得区分", value: incomeSegmentName(row.income_segment, row.income_segment_name) },
      { label: "年齢", value: ageRangeLabel(row) },
      { label: "対象", value: singleParent },
      { label: "就学", value: SCHOOLING_LABELS[row.schooling] ?? "" },
      ...patientStateCells(row),
      burdenCell(maxCopayments),
    ],
    fields: withValues({
      issuerLocalGovCode: row.city_code || prefectureGovCode(row.prefecture_code),
      incomeSegment: formIncomeSegment(row.income_segment, row.payer_number),
      // 地単公費マスタの助成方法は現物給付だけ(上限額を超えた分だけ償還払いになる制度を含む)。
      alwaysReimbursement: "0",
      maxCopaymentUnlisted: results.some((result) => result.unlisted) ? "1" : "0",
    }),
    maxCopayments,
  };
}

// ---- フォームへの反映 ----

/** 候補の表の列。制度の名称は候補の間で違うときだけ、ほかの列はどれかの候補が値を持つときだけ出す。 */
export function candidateColumns(candidates: PublicExpenseCandidate[]): { showName: boolean; labels: string[] } {
  const labels = (candidates[0]?.cells ?? [])
    .map((cell) => cell.label)
    .filter((label) => candidates.some((c) => c.cells.some((cell) => cell.label === label && cell.value)));
  return { showName: candidates.some((c) => c.name !== candidates[0]?.name), labels };
}

/** マスタから入れた値を消す。自己負担上限額は、候補を選んで入れたときだけ消す。 */
export function clearMasterValues(values: CoverageFormValues, withMaxCopayments: boolean): CoverageFormValues {
  return {
    ...values,
    certificationName: "",
    fields: Object.fromEntries(
      Object.entries(values.fields).filter(([key]) => !MASTER_FIELD_KEYS.includes(key)),
    ),
    entries: withMaxCopayments ? { ...values.entries, [MAX_COPAYMENT_KEY]: [] } : values.entries,
  };
}

/** 候補を 1 つ選んだときの反映。負担の項目と自己負担上限額は候補の内容に入れ替える。 */
export function applyCandidate(values: CoverageFormValues, candidate: PublicExpenseCandidate): CoverageFormValues {
  const cleared = clearMasterValues(values, true);
  return {
    ...cleared,
    certificationName: candidate.name || values.certificationName,
    fields: { ...cleared.fields, ...candidate.fields },
    entries: {
      ...cleared.entries,
      [MAX_COPAYMENT_KEY]: candidate.maxCopayments.map((entry) => newCoverageEntry(entry)),
    },
  };
}

/** 候補が複数あって選ぶ前の反映。どの候補でも同じになる値だけを入れる。 */
export function applyCommonValues(
  values: CoverageFormValues,
  candidates: PublicExpenseCandidate[],
): CoverageFormValues {
  const [first, ...rest] = candidates;
  if (!first) return values;

  const sameName = rest.every((other) => other.name === first.name);
  const commonFields = Object.fromEntries(
    Object.entries(first.fields).filter(([key, value]) => rest.every((other) => other.fields[key] === value)),
  );
  return {
    ...values,
    certificationName: sameName && first.name ? first.name : values.certificationName,
    fields: { ...values.fields, ...commonFields },
  };
}
