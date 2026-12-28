import { addDays, diffDays, toFhirDateTime, today } from "../lib/dates";
import type { OrderContext } from "../orderContext";
import { orderProblem, type ProblemRef } from "./conditionHelpers";
import {
  categoryCoding,
  type CodeOption,
  displayOf,
  orderComment,
  orderDay,
  registrationAuthoredOn,
  transactionBundle,
  withVersionLock,
  careSettingOf,
  careSettingLabel,
  careSettingCategory,
} from "./shared";
import { ORDER_TYPE_SYSTEM, applyOrderContext } from "./orderHeader";
import { keepOrderCancelled } from "./rxTaskHelpers";
import {
  MEDICINE_CODE_SYSTEM,
  ORDER_IN_RP_SYSTEM,
  RP_NUMBER_SYSTEM,
  UNITS_OF_MEASURE_SYSTEM,
  YJ_CODE_SYSTEM,
  codingBySystem,
  identifierValue,
  medicineFromCoding,
  isPotencyDose,
  POTENCY_DOSE_TYPE,
  type MedicineLineDisplay,
  type MedicineLineValues,
  type PrescriptionSetting,
  emptyMedicineLine,
} from "./prescriptionHelpers";
import {
  INSULIN_UNIT,
  buildInsulinScaleExtension,
  filledInsulinScaleRows,
  insulinDoseRange,
  insulinQuantity,
  insulinScaleOf,
  insulinScaleSummary,
} from "./insulinScaleHelpers";

// 注射オーダー(JAHIS注射データ交換規約 / JP_MedicationRequest_Injection 参考)。
// 処方と同じく ServiceRequest(オーダーヘッダ) + 薬剤ごとの MedicationRequest で表現し、
// RP(剤グループ) = 同じルートから同時に投与する薬剤のまとまり(混注)とする。
//
// 用法は JP Core の JP_MedicationDosage_Injection に寄せて dosageInstruction に持つ:
//   - route:  投与経路。JP Core route-codes(HL7 Table 0162 ベース)
//   - site:   投与部位。JAMI標準用法規格 表13 外用部位コード(SS-MIX2 でも利用)
//   - method: 手技。JAMI詳細用法コード(2桁)の注射手技(30〜3Z)
//   - ライン: JP Core の JP_MedicationDosage_Line 拡張(公式コード表が無いためローカルコード)
//   - 投与速度: doseAndRate.rateQuantity(mL/h)
//   - 開始時刻: timing.event(複数可)
//   - 用法種別(点滴/ワンショット): 対応する標準コード表が存在しないためローカル拡張

// 処方の ServiceRequest と区別するためのオーダー種別(CodeSystem は
// orderHeader の ORDER_TYPE_SYSTEM を検体検査と共有する)。
export const INJECTION_ORDER_TYPE = { code: "injection", display: "注射" };

// 注射区分。処方区分(処方の CATEGORY_SYSTEM)と選択肢が違うので別のコードシステムにする。
const CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/injection-category";

// ---- 連日オーダー(期間展開) ----
//
// 注射は 1 施行(= 1 日)ごとに実施入力・払出・算定をするので、「◯日間」と指定された
// 注射は 1 日 1 オーダー(ServiceRequest + MedicationRequest)に展開して一括登録する
// (docs/injection-order-design.md §3)。展開した各日のオーダーは同じ requisition
// (uuid)で束ね、開始日を root 拡張に焼き付けて「何日目」かを出せるようにする。
// 束ねは requisition で検索する(api/queries/outpatient.ts の useInjectionSeriesLater)。
export const INJECTION_SERIES_SYSTEM = "http://fhir-client.local/Identifier/injection-series";
export const SERIES_START_EXT_URL =
  "http://fhir-client.local/StructureDefinition/injection-series-start";
// 実施パターン(毎日・N日ごと・曜日指定)。看護指示の頻度と同じく root 拡張の valueTiming
// で持つ(occurrence[x] は choice で occurrenceDateTime と併用できないため)。
export const SERIES_SCHEDULE_EXT_URL =
  "http://fhir-client.local/StructureDefinition/injection-series-schedule";
/** 一度に展開できるオーダー数の上限。 */
export const MAX_INJECTION_ORDERS = 14;
/** 開始日から終了日までに指定できる期間の上限(日)。曜日指定で長い期間を張れるようにする。 */
export const MAX_INJECTION_SPAN_DAYS = 90;

/** FHIR の Timing.repeat.dayOfWeek と同じコード。 */
export const DAY_OF_WEEK_OPTIONS: { code: string; label: string }[] = [
  { code: "mon", label: "月" },
  { code: "tue", label: "火" },
  { code: "wed", label: "水" },
  { code: "thu", label: "木" },
  { code: "fri", label: "金" },
  { code: "sat", label: "土" },
  { code: "sun", label: "日" },
];

/** 実施パターン。期間(開始日〜終了日)の中で、どの日にオーダーを立てるか。 */
export type InjectionSchedule =
  /** 毎日。 */
  | { kind: "daily" }
  /** N 日ごと(2 なら隔日)。開始日を 1 回目とする。 */
  | { kind: "interval"; intervalDays: number }
  /** 指定した曜日。 */
  | { kind: "weekly"; days: string[] };

export const DAILY_SCHEDULE: InjectionSchedule = { kind: "daily" };

export interface InjectionSeries {
  /** 同時に展開したオーダー群を束ねる uuid(ServiceRequest.requisition)。 */
  requisition: string;
  /** 展開の開始日(YYYY-MM-DD)。 */
  start: string;
  /** 展開の終了日。単日の束ねでは開始日と同じ。 */
  end: string;
  /** 実施パターン。パターンを持たないオーダー・単日のオーダーは毎日として扱う。 */
  schedule: InjectionSchedule;
}

// 束ねを FHIR の Timing にする。毎日は Timing で表現するものが無いので持たせない
// (拡張が無い = 毎日)。
function scheduleTiming(series: InjectionSeries): fhir4.Timing | null {
  const { schedule, start, end } = series;
  const bounds: fhir4.Period = { start, end };
  if (schedule.kind === "interval") {
    return { repeat: { boundsPeriod: bounds, period: schedule.intervalDays, periodUnit: "d" } };
  }
  if (schedule.kind === "weekly") {
    return {
      repeat: {
        boundsPeriod: bounds,
        period: 1,
        periodUnit: "wk",
        dayOfWeek: schedule.days as fhir4.TimingRepeat["dayOfWeek"],
      },
    };
  }
  return null;
}

function scheduleFromTiming(timing: fhir4.Timing | undefined): InjectionSchedule {
  const repeat = timing?.repeat;
  if (repeat?.dayOfWeek?.length) return { kind: "weekly", days: [...repeat.dayOfWeek] };
  if (repeat?.periodUnit === "d" && (repeat.period ?? 1) > 1) {
    return { kind: "interval", intervalDays: repeat.period ?? 1 };
  }
  return DAILY_SCHEDULE;
}

/** 保存済みの注射から連日オーダーの束ね情報を読む。単日で登録したものも 1 日の束ねを持つ。 */
export function injectionSeriesOf(sr: fhir4.ServiceRequest): InjectionSeries | null {
  const requisition =
    sr.requisition?.system === INJECTION_SERIES_SYSTEM ? sr.requisition.value : undefined;
  const start = sr.extension?.find((e) => e.url === SERIES_START_EXT_URL)?.valueDate;
  if (!requisition || !start) return null;
  const timing = sr.extension?.find((e) => e.url === SERIES_SCHEDULE_EXT_URL)?.valueTiming;
  return {
    requisition,
    start,
    end: timing?.repeat?.boundsPeriod?.end ?? start,
    schedule: scheduleFromTiming(timing),
  };
}

/**
 * 注射日(YYYY-MM-DD)。連日オーダーでは展開されたその日。occurrenceDateTime に持つ
 * (authoredOn はオーダー登録日時で、展開した全日で同じ値になる)。
 */
export function injectionDayOf(sr: fhir4.ServiceRequest): string {
  return orderDay(sr);
}

/** 保存済みの注射の注射区分(定時・臨時・緊急)のコード。無ければ空。 */
export function injectionCategoryOf(sr: fhir4.ServiceRequest): string {
  return categoryCoding(sr, CATEGORY_SYSTEM)?.code ?? "";
}

/** 連日オーダーの「N日目」(1 始まり)。束ね情報が無ければ null。 */
export function injectionSeriesDay(sr: fhir4.ServiceRequest): number | null {
  const series = injectionSeriesOf(sr);
  const date = injectionDayOf(sr);
  if (!series || !date) return null;
  return diffDays(series.start, date) + 1;
}

/** 実施パターンの短い表示(「毎日」「2日ごと」「月・水・金」)。 */
export function scheduleLabel(schedule: InjectionSchedule): string {
  if (schedule.kind === "interval") {
    return schedule.intervalDays === 2 ? "隔日" : `${schedule.intervalDays}日ごと`;
  }
  if (schedule.kind === "weekly") {
    const labels = DAY_OF_WEEK_OPTIONS.filter((o) => schedule.days.includes(o.code)).map(
      (o) => o.label,
    );
    return labels.length ? `毎週 ${labels.join("・")}` : "毎週";
  }
  return "毎日";
}

// カード・詳細に添える連日オーダーの要約(「連日 3日目(8/30〜)」「隔日(8/30〜)」)。
// 総日数は保存していない(後続日の削除で変わる)ので出さない。毎日のときだけ「N日目」を
// 出せる(間引きのあるパターンは開始日からの差が回数と一致しないため)。開始日そのものの
// オーダーは単日の注射と見分けが付かないので、毎日なら空にする。
export function injectionSeriesLabel(sr: fhir4.ServiceRequest): string {
  const series = injectionSeriesOf(sr);
  const day = injectionSeriesDay(sr);
  if (!series || day == null) return "";
  const [, m, d] = series.start.split("-");
  const from = `${Number(m)}/${Number(d)}〜`;
  if (series.schedule.kind === "daily") {
    return day === 1 ? "" : `連日 ${day}日目(${from})`;
  }
  return `${scheduleLabel(series.schedule)}(${from})`;
}

// 用法種別(点滴/ワンショット)。JAHIS・JP Core に対応するコード表が無いためローカル定義。
export const USAGE_TYPE_EXT_URL = "http://fhir-client.local/StructureDefinition/injection-usage-type";
export const USAGE_TYPE_SYSTEM = "http://fhir-client.local/CodeSystem/injection-usage-type";

// 投与経路。JP Core route-codes(HL7 Table 0162 ベース)のうち注射で使うもの。
// 放射線検査の造影剤(経口・注腸を含む)も同じコード表を使う。
export const ROUTE_SYSTEM = "http://jpfhir.jp/fhir/core/CodeSystem/route-codes";

// 投与部位。JAMI標準用法規格 表13 外用部位コード(urn:oid:1.2.392.200250.2.2.20.32)。
const SITE_SYSTEM = "urn:oid:1.2.392.200250.2.2.20.32";

// 手技。JAMI詳細用法コード(urn:oid:1.2.392.200250.2.2.20.40)の注射手技(30〜3Z)。
export const METHOD_SYSTEM = "urn:oid:1.2.392.200250.2.2.20.40";

// ライン。拡張 URL は JP Core の JP_MedicationDosage_Line、コードは公式表が無いためローカル。
export const LINE_EXT_URL = "http://jpfhir.jp/fhir/core/Extension/StructureDefinition/JP_MedicationDosage_Line";
export const LINE_SYSTEM = "http://fhir-client.local/CodeSystem/injection-line";

export type { CodeOption };

// 注射区分。入外区分(処方と共通の SETTING_OPTIONS)で選択肢が変わる。
export const CATEGORY_OPTIONS: Record<Exclude<PrescriptionSetting, "">, CodeOption[]> = {
  inpatient: [
    { code: "regular", display: "定時" },
    { code: "temporary", display: "臨時" },
    { code: "emergency", display: "緊急" },
  ],
  outpatient: [{ code: "outpatient", display: "外来" }],
};

export type InjectionUsageType = "drip" | "one-shot";

export const USAGE_TYPE_OPTIONS: { code: InjectionUsageType; display: string }[] = [
  { code: "drip", display: "点滴" },
  { code: "one-shot", display: "ワンショット" },
];

/** 点滴のときの投与経路の既定値。点滴はほぼ静脈内なので未選択なら入れる。 */
export const DRIP_DEFAULT_ROUTE = "IV";

export const ROUTE_OPTIONS: CodeOption[] = [
  { code: "IV", display: "静脈内" },
  { code: "IM", display: "筋肉内" },
  { code: "SC", display: "皮下" },
  { code: "ID", display: "皮内" },
  { code: "IA", display: "動脈内" },
  { code: "IT", display: "髄腔内" },
  { code: "IP", display: "腹腔内" },
];

// JAMI詳細用法コードの注射手技全 23 区分。
export const METHOD_OPTIONS: CodeOption[] = [
  { code: "30", display: "静脈注射" },
  { code: "31", display: "中心静脈注射" },
  { code: "32", display: "皮下注射" },
  { code: "33", display: "筋肉内注射" },
  { code: "34", display: "皮内注射" },
  { code: "35", display: "動脈注射" },
  { code: "3A", display: "硬膜外注射" },
  { code: "3B", display: "脳脊髄腔注射" },
  { code: "3C", display: "骨髄内注射" },
  { code: "3D", display: "関節腔内注射" },
  { code: "3E", display: "腱鞘内注射" },
  { code: "3F", display: "腱鞘周囲注射" },
  { code: "3G", display: "硝子体内注射" },
  { code: "3H", display: "結膜下注射" },
  { code: "3J", display: "テノン氏のう内注射" },
  { code: "3K", display: "耳茸内注射" },
  { code: "3L", display: "咽頭注射" },
  { code: "3M", display: "胸腔内注射" },
  { code: "3N", display: "痔核注射" },
  { code: "3P", display: "角膜内注射" },
  { code: "3Q", display: "球後注射" },
  { code: "3R", display: "腹腔内注射" },
  { code: "3Z", display: "局所・病巣内注射" },
];

// JAMI外用部位コードから注射でよく使う部位を抜粋(表示名はコード表のまま)。
export const SITE_OPTIONS: CodeOption[] = [
  { code: "74L", display: "左上腕" },
  { code: "74R", display: "右上腕" },
  { code: "75L", display: "左前腕" },
  { code: "75R", display: "右前腕" },
  { code: "72L", display: "左上肢" },
  { code: "72R", display: "右上肢" },
  { code: "92L", display: "左ふともも" },
  { code: "92R", display: "右ふともも" },
  { code: "8DL", display: "左臀部" },
  { code: "8DR", display: "右臀部" },
  { code: "8D0", display: "臀部" },
  { code: "890", display: "上腹部" },
  { code: "8A0", display: "下腹部" },
  { code: "91L", display: "左下肢" },
  { code: "91R", display: "右下肢" },
];

// 投与経路から手技が一意に決まる組み合わせ。静脈内(IV)だけは末梢の静脈注射(30)と
// 中心静脈注射(31)のどちらもありうるため入れない。
const ROUTE_METHODS: Record<string, string> = {
  IM: "33", // 筋肉内 → 筋肉内注射
  SC: "32", // 皮下 → 皮下注射
  ID: "34", // 皮内 → 皮内注射
  IA: "35", // 動脈内 → 動脈注射
  IT: "3B", // 髄腔内 → 脳脊髄腔注射
  IP: "3R", // 腹腔内 → 腹腔内注射
};

/**
 * 投与経路を選んだときの手技。経路から一意に決まるならその手技にする。決まらない
 * (静脈内・未選択)場合は今の手技を残すが、別の経路に固有の手技(経路を選び直す前に
 * 自動で入ったもの)なら経路と食い違うので落とす。
 */
export function methodForRoute(routeCode: string, currentMethod: string): string {
  const unique = ROUTE_METHODS[routeCode];
  if (unique) return unique;
  return Object.values(ROUTE_METHODS).includes(currentMethod) ? "" : currentMethod;
}

export const LINE_OPTIONS: CodeOption[] = [
  { code: "peripheral", display: "末梢ルート" },
  { code: "peripheral-side", display: "末梢ルート(側管)" },
  { code: "central", display: "中心静脈ルート" },
  { code: "central-side", display: "中心静脈ルート(側管)" },
];

function findCategoryDisplay(setting: PrescriptionSetting, code: string): string {
  if (!setting) return code;
  return displayOf(CATEGORY_OPTIONS[setting], code);
}

// 投与時間の選択肢。総投与量(mL)をこの時間で割って投与速度(mL/h)を出す。
export const INFUSION_HOURS_OPTIONS: { value: string; display: string }[] = [
  { value: "0.5", display: "30分" },
  { value: "1", display: "1時間" },
  { value: "1.5", display: "1時間30分" },
  { value: "2", display: "2時間" },
  { value: "3", display: "3時間" },
  { value: "4", display: "4時間" },
  { value: "5", display: "5時間" },
  { value: "6", display: "6時間" },
  { value: "8", display: "8時間" },
  { value: "12", display: "12時間" },
  { value: "24", display: "24時間" },
];

export interface RpDoseTotal {
  /** mL に換算できた薬剤の合計(mL)。 */
  ml: number;
  /** mL 換算できなかった薬剤の数(粉末バイアル等、容量がマスタに無いもの)。 */
  unconvertible: number;
}

import { toMilliliters, type MedicineDoseConversionMap } from "./doseConversionHelpers";
import type { InfusionContext, LineDose, RouteContext } from "./drugCheckHelpers";

/**
 * RP の総投与量(mL)。手入力の注射は投与量を薬価算定単位(管・瓶・袋…)で入れるが、
 * 化学療法レジメンから出た注射は力価(mg)や容量(mL)で持つ(§8.5)ので、行の単位
 * (`medicine.unit_name` = 保存済みなら `doseQuantity.unit`)を見て投与量換算マスタで
 * mL に揃えてから合計する(`toMilliliters`)。
 */
export function rpDoseTotal(
  medicines: Pick<MedicineLineValues, "medicine" | "dose">[],
  conversions: MedicineDoseConversionMap | undefined,
): RpDoseTotal {
  let ml = 0;
  let unconvertible = 0;
  for (const line of medicines) {
    const code = line.medicine?.medicine_code;
    const dose = Number(line.dose);
    if (!code || !line.dose || !Number.isFinite(dose)) continue;
    // インスリン(単位)は液量にすると 0.1 mL 未満で、総投与量に数えない。
    if (line.medicine?.unit_name === INSULIN_UNIT) continue;
    const converted = toMilliliters(dose, line.medicine?.unit_name, code, conversions);
    if (converted === null) unconvertible += 1;
    else ml += converted;
  }
  return { ml, unconvertible };
}

/**
 * 薬剤チェックの用量上限と比べる量(`drugCheckHelpers.LineDose`)。投与量が 1 回(1 施用)の量で、
 * 1 日量は施用の時刻の数を掛けたもの。時刻が未入力なら 1 日 1 回とみなす。
 */
export function injectionLineDose(
  rp: Pick<InjectionRpValues, "times">,
  line: Pick<MedicineLineValues, "medicine" | "dose">,
): LineDose | null {
  const dose = Number(line.dose);
  if (!line.medicine || !(dose > 0)) return null;
  const times = Math.max(rp.times.length, 1);
  return { daily: dose * times, single: dose, unit: line.medicine.unit_name ?? "" };
}

/** 薬剤チェックの投与速度・濃度の上限と比べる、RP の用法。用法の区分を選ぶまでは null。 */
export function injectionInfusion(
  rp: Pick<InjectionRpValues, "usageType" | "routeCode" | "rate" | "infusionHours">,
): InfusionContext | null {
  if (!rp.usageType) return null;
  return {
    oneShot: rp.usageType === "one-shot",
    routeCode: rp.routeCode,
    rate: Number(rp.rate) || null,
    hours: Number(rp.infusionHours) || null,
  };
}

/** 保存済みの注射の、RP 番号ごとの投与経路。用法を変えない画面(払出・実施)での照合に使う。 */
export function injectionRoutesByRp(mrs: fhir4.MedicationRequest[]): Map<number, RouteContext> {
  return new Map(
    mrs.map((mr): [number, RouteContext] => {
      const dosage = mr.dosageInstruction?.[0];
      return [
        Number(identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0"),
        {
          routeCode: dosage?.route?.coding?.[0]?.code ?? "",
          oneShot: extensionCoding(dosage?.extension, USAGE_TYPE_EXT_URL)?.code === "one-shot",
        },
      ];
    }),
  );
}

/** 総投与量(mL)と投与時間から投与速度(mL/h)を求める。表示・保存とも小数第 1 位まで。 */
export function infusionRate(totalMl: number, hours: string): string {
  const h = Number(hours);
  if (!totalMl || !h) return "";
  return String(Math.round((totalMl / h) * 10) / 10);
}

/**
 * 1 回の施用にかかる時間(h)。終了時刻の初期値を出すのに使う。
 * 投与時間を選んでいればそれ、なければ総投与量と投与速度から求める。
 * どちらも出せなければ undefined(終了時刻は自動で埋めない)。
 */
export function infusionDurationHours(
  infusionHours: string,
  totalMl: number,
  rate: string,
): number | undefined {
  const chosen = Number(infusionHours);
  if (infusionHours && Number.isFinite(chosen) && chosen > 0) return chosen;
  const rateValue = Number(rate);
  if (!totalMl || !rate || !Number.isFinite(rateValue) || rateValue <= 0) return undefined;
  return totalMl / rateValue;
}

/**
 * 開始時刻(HH:mm)に時間(h)を足した終了時刻(HH:mm)。日をまたいでも時刻だけを返す
 * (日付は「終了が開始以下なら翌日」の規則で決まる)。24 時間以上は 24 で丸めた
 * 残りになる(点滴を 1 日以上続けるオーダーはその日ごとに立てる運用のため)。
 */
export function infusionEndTime(startTime: string, durationHours: number): string {
  if (!startTime || !Number.isFinite(durationHours) || durationHours <= 0) return "";
  const [hh, mm] = startTime.split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return "";
  const total = Math.round(hh * 60 + mm + durationHours * 60);
  const minutes = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * 1 回の施用の時刻(HH:mm)。日付は注射日を使う。
 *
 * 終了時刻は任意(ワンショットや、いつ終わるか決めない点滴では空)。開始以下の
 * 終了は**翌日**として扱う(夜からの持続点滴は日をまたぐのが普通なので、
 * 前後関係のエラーにはしない)。24 時間ちょうどは開始と同じ時刻になる。
 */
export interface InjectionTimeValues {
  start: string;
  end: string;
}

export interface InjectionRpValues {
  usageType: InjectionUsageType | "";
  routeCode: string;
  siteCode: string;
  methodCode: string;
  lineCode: string;
  /** 投与速度(mL/h)。点滴のときのみ使用。infusionHours を選んでいる間は自動計算値で埋まる。 */
  rate: string;
  /**
   * 投与時間。総投与量から投与速度を自動計算するための入力で、FHIR には保存しない
   * (保存するのは計算結果の投与速度)。空なら投与速度を直接入力する。
   */
  infusionHours: string;
  /** 施用の時刻。複数設定可能。 */
  times: InjectionTimeValues[];
  usageComment: string;
  medicines: MedicineLineValues[];
}

export interface InjectionFormValues {
  setting: PrescriptionSetting;
  category: string;
  /** 注射日(occurrenceDateTime)。連日オーダーではその開始日。 */
  startDate: string;
  /** 期間の終了日。新規登録でのみ意味を持ち、編集では注射日と同じ(1 日分を直す)。 */
  endDate: string;
  /** 実施パターン。新規登録でのみ意味を持つ。 */
  schedule: InjectionSchedule;
  comment: string;
  // 対象プロブレム(POMR)。null なら特定の問題に紐付かない注射。
  problem: ProblemRef | null;
  rps: InjectionRpValues[];
  /** 保存済みオーダーの束ね情報。編集時に引き継ぎ、新規・DO では null(登録時に採番)。 */
  series: InjectionSeries | null;
}

/** 入外区分に対応する注射区分。選択肢が 1 つだけならそれを既定にする。 */
export function defaultCategory(setting: PrescriptionSetting): string {
  const options = setting ? CATEGORY_OPTIONS[setting] : [];
  return options.length === 1 ? options[0].code : "";
}

export const emptyInjectionRp: InjectionRpValues = {
  usageType: "",
  routeCode: "",
  siteCode: "",
  methodCode: "",
  lineCode: "",
  rate: "",
  infusionHours: "",
  times: [],
  usageComment: "",
  medicines: [{ ...emptyMedicineLine }],
};

export function emptyInjectionForm(
  problem: ProblemRef | null = null,
  setting: PrescriptionSetting = "outpatient",
): InjectionFormValues {
  return {
    setting,
    category: defaultCategory(setting),
    startDate: today(),
    endDate: today(),
    schedule: DAILY_SCHEDULE,
    comment: "",
    problem,
    rps: [{ ...emptyInjectionRp, times: [], medicines: [{ ...emptyMedicineLine }] }],
    series: null,
  };
}

// ---- FHIR dateTime との相互変換 ----
//
// 開始時刻はフォーム上は時刻(HH:mm)だけを持ち、日付は注射日を使う。FHIR の dateTime は
// 時刻を持つならタイムゾーンが必須なので、実行環境のオフセットを付けて保存する。

/** FHIR の dateTime から時刻(HH:mm)だけを取り出す。 */
function toLocalTime(fhirDateTime: string): string {
  return fhirDateTime.slice(11, 16);
}

/**
 * 施用の予定期間(開始・終了)。開始は timing.event と同じ値で、これで組を突き合わせる
 * (配列の位置で対応させると、終了の無い施用が混ざったときにずれる)。
 */
const SCHEDULED_PERIOD_EXT_URL =
  "http://fhir-client.local/StructureDefinition/injection-scheduled-period";

/** 終了時刻が開始以下なら翌日。夜からの持続点滴は日をまたぐのが普通。 */
function scheduledEndDay(day: string, time: InjectionTimeValues): string {
  return time.end > time.start ? day : addDays(day, 1);
}

/** 開始の FHIR dateTime → 終了の FHIR dateTime。拡張が無ければ undefined。 */
function scheduledEndByStart(dosage: fhir4.Dosage | undefined): Map<string, string> {
  const result = new Map<string, string>();
  for (const extension of dosage?.extension ?? []) {
    if (extension.url !== SCHEDULED_PERIOD_EXT_URL) continue;
    const start = extension.extension?.find((e) => e.url === "start")?.valueDateTime;
    const end = extension.extension?.find((e) => e.url === "end")?.valueDateTime;
    if (start && end) result.set(start, end);
  }
  return result;
}

/** 施用の予定時刻を読み出す。終了は拡張から、開始と組にして拾う。 */
function scheduledTimes(dosage: fhir4.Dosage | undefined): InjectionTimeValues[] {
  const endByStart = scheduledEndByStart(dosage);
  return (dosage?.timing?.event ?? []).map((start) => ({
    start: toLocalTime(start),
    end: toLocalTime(endByStart.get(start) ?? ""),
  }));
}

/** 「10:00〜12:00」。終了が翌日に回るときは「10:00〜翌02:00」。 */
export function injectionTimeLabel(time: InjectionTimeValues): string {
  if (!time.end) return time.start;
  return `${time.start}〜${time.end > time.start ? "" : "翌"}${time.end}`;
}

/** 施用の時刻を「10:00〜12:00、20:30〜翌02:30」の形にまとめる。 */
export function injectionTimesLabel(times: InjectionTimeValues[]): string {
  return times.map(injectionTimeLabel).join("、");
}

// ---- FHIR リソースの組み立て ----

// ServiceRequest が注射オーダーかどうか。category のオーダー種別だけを見る。
export function isInjectionServiceRequest(sr: fhir4.ServiceRequest): boolean {
  return (sr.category ?? []).some((category) =>
    category.coding?.some(
      (c) => c.system === ORDER_TYPE_SYSTEM && c.code === INJECTION_ORDER_TYPE.code,
    ),
  );
}

function usageTypeDisplay(code: string): string {
  return USAGE_TYPE_OPTIONS.find((o) => o.code === code)?.display ?? code;
}

// カルテカードなどに出す用法 1 行の要約(「点滴 静脈内 左前腕 100mL/h」)。
function usageSummaryText(rp: InjectionRpValues): string {
  return [
    rp.usageType ? usageTypeDisplay(rp.usageType) : "",
    rp.methodCode ? displayOf(METHOD_OPTIONS, rp.methodCode) : "",
    rp.routeCode ? displayOf(ROUTE_OPTIONS, rp.routeCode) : "",
    rp.siteCode ? displayOf(SITE_OPTIONS, rp.siteCode) : "",
    rp.lineCode ? displayOf(LINE_OPTIONS, rp.lineCode) : "",
    rp.usageType === "drip" && rp.rate ? `${rp.rate}mL/h` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function buildInjectionMedicationRequest(
  rp: InjectionRpValues,
  medLine: MedicineLineValues,
  rpNumber: number,
  orderInRp: number,
  patientId: string,
  /** 注射日。開始時刻の日付に使う。 */
  day: string,
  /** 登録日時。ヘッダの ServiceRequest と同じ値。 */
  authoredOn: string,
  serviceRequestReference: string,
  requester: OrderContext,
): fhir4.MedicationRequest {
  const dosageInstruction: fhir4.Dosage = {
    text: usageSummaryText(rp) || undefined,
  };

  if (rp.usageType) {
    dosageInstruction.extension = [
      {
        url: USAGE_TYPE_EXT_URL,
        valueCodeableConcept: {
          coding: [
            {
              system: USAGE_TYPE_SYSTEM,
              code: rp.usageType,
              display: usageTypeDisplay(rp.usageType),
            },
          ],
        },
      },
    ];
  }
  if (rp.lineCode) {
    dosageInstruction.extension = [
      ...(dosageInstruction.extension ?? []),
      {
        url: LINE_EXT_URL,
        valueCodeableConcept: {
          coding: [
            { system: LINE_SYSTEM, code: rp.lineCode, display: displayOf(LINE_OPTIONS, rp.lineCode) },
          ],
        },
      },
    ];
  }

  if (rp.times.length) {
    // 開始時刻は timing.event に置く(実施入力・カルテのカードが読んでいる)。
    dosageInstruction.timing = {
      event: rp.times.map((time) => toFhirDateTime(`${day}T${time.start}`)),
    };
    // 終了予定時刻は FHIR に置き場所が無い(timing.event は時点の配列で、
    // repeat.duration は施用ごとに違う長さを表せない)ので、開始と組にした
    // ローカル拡張で持つ。終了を入れた施用のぶんだけ足す。
    const periods = rp.times
      .filter((time) => time.end)
      .map((time) => ({
        url: SCHEDULED_PERIOD_EXT_URL,
        extension: [
          { url: "start", valueDateTime: toFhirDateTime(`${day}T${time.start}`) },
          { url: "end", valueDateTime: toFhirDateTime(`${scheduledEndDay(day, time)}T${time.end}`) },
        ],
      }));
    if (periods.length) {
      dosageInstruction.extension = [...(dosageInstruction.extension ?? []), ...periods];
    }
  }
  if (rp.routeCode) {
    dosageInstruction.route = {
      coding: [
        { system: ROUTE_SYSTEM, code: rp.routeCode, display: displayOf(ROUTE_OPTIONS, rp.routeCode) },
      ],
    };
  }
  if (rp.siteCode) {
    dosageInstruction.site = {
      coding: [
        { system: SITE_SYSTEM, code: rp.siteCode, display: displayOf(SITE_OPTIONS, rp.siteCode) },
      ],
    };
  }
  if (rp.methodCode) {
    dosageInstruction.method = {
      coding: [
        {
          system: METHOD_SYSTEM,
          code: rp.methodCode,
          display: displayOf(METHOD_OPTIONS, rp.methodCode),
        },
      ],
    };
  }

  const doseAndRate: fhir4.DosageDoseAndRate = {};
  const insulinUnit = medLine.medicine?.unit_name === INSULIN_UNIT;
  if (medLine.dose) {
    if (medLine.potency && !insulinUnit) doseAndRate.type = POTENCY_DOSE_TYPE;
    doseAndRate.doseQuantity = insulinUnit
      ? insulinQuantity(Number(medLine.dose))
      : { value: Number(medLine.dose), unit: medLine.medicine?.unit_name ?? undefined };
  }
  // スケールは薬剤ごとの指示(insulinScaleHelpers の冒頭コメント)。
  const scale = medLine.insulinScale ? filledInsulinScaleRows(medLine.insulinScale) : [];
  if (medLine.insulinScale && scale.length > 0) {
    const base = medLine.dose ? Number(medLine.dose) : null;
    dosageInstruction.extension = [
      ...(dosageInstruction.extension ?? []),
      buildInsulinScaleExtension(medLine.insulinScale),
    ];
    dosageInstruction.text = [dosageInstruction.text, insulinScaleSummary(medLine.insulinScale, base)]
      .filter(Boolean)
      .join(" ");
    const range = insulinDoseRange(medLine.insulinScale, base);
    if (base === null && range) {
      doseAndRate.doseRange = { low: insulinQuantity(range.low), high: insulinQuantity(range.high) };
    }
  }
  // 投与速度は用法(RP)の値だが、FHIR 上は各 MedicationRequest に持つしかないので
  // 同じ RP の全薬剤に同じ値を入れる(用法コードなどと同じ扱い)。
  if (rp.usageType === "drip" && rp.rate) {
    doseAndRate.rateQuantity = {
      value: Number(rp.rate),
      unit: "mL/h",
      system: UNITS_OF_MEASURE_SYSTEM,
      code: "mL/h",
    };
  }
  if (doseAndRate.doseQuantity || doseAndRate.doseRange || doseAndRate.rateQuantity) {
    dosageInstruction.doseAndRate = [doseAndRate];
  }

  if (rp.usageComment) {
    dosageInstruction.additionalInstruction = [{ text: rp.usageComment }];
  }

  const resource: fhir4.MedicationRequest = {
    resourceType: "MedicationRequest",
    status: "active",
    intent: "order",
    identifier: [
      { system: RP_NUMBER_SYSTEM, value: String(rpNumber) },
      { system: ORDER_IN_RP_SYSTEM, value: String(orderInRp) },
    ],
    medicationCodeableConcept: medLine.medicine
      ? {
          coding: [
            {
              system: MEDICINE_CODE_SYSTEM,
              code: medLine.medicine.medicine_code,
              display: medLine.medicine.name,
            },
            ...(medLine.medicine.yj_code
              ? [
                  {
                    system: YJ_CODE_SYSTEM,
                    code: medLine.medicine.yj_code,
                    display: medLine.medicine.name,
                  },
                ]
              : []),
          ],
          text: medLine.medicine.name,
        }
      : undefined,
    subject: { reference: `Patient/${patientId}` },
    authoredOn,
    basedOn: [{ reference: serviceRequestReference }],
    dosageInstruction: [dosageInstruction],
  };

  if (medLine.id) resource.id = medLine.id;

  applyOrderContext(resource, requester);

  if (medLine.comment) {
    resource.note = [{ text: medLine.comment }];
  }

  return resource;
}

// 処方の buildPrescriptionTransactionBundle と同じ構成。orderDetail の拡張 URL も共用する。
const ORDER_DETAIL_MR_EXT_URL =
  "http://fhir-client.local/StructureDefinition/prescription-medication-request";

// 1 日分(ServiceRequest 1 本 + 薬剤の MedicationRequest)の transaction entry を組む。
// 連日オーダーは日ごとにこれを呼んで entry を 1 つの Bundle に連ねる。
function buildInjectionDayEntries(
  values: InjectionFormValues,
  patientId: string,
  requester: OrderContext,
  // 登録日時。新規は全日で同じ値(1 回の登録)、更新は各日の元の SR から引き継ぐ。
  authoredOn: string,
  series: InjectionSeries,
  serviceRequestId?: string,
  originalMedicationRequestIds?: string[],
): fhir4.BundleEntry[] {
  const day = values.startDate;
  const seriesTiming = scheduleTiming(series);
  const serviceRequestReference = serviceRequestId
    ? `ServiceRequest/${serviceRequestId}`
    : `urn:uuid:${crypto.randomUUID()}`;

  const orderDetail: fhir4.CodeableConcept[] = [];
  const medicationEntries: fhir4.BundleEntry[] = [];
  const keptMedicationRequestIds = new Set<string>();

  values.rps.forEach((rp, rpIndex) => {
    const rpNumber = rpIndex + 1;
    rp.medicines.forEach((medLine, medIndex) => {
      const orderInRp = medIndex + 1;
      const resource = buildInjectionMedicationRequest(
        rp,
        medLine,
        rpNumber,
        orderInRp,
        patientId,
        day,
        authoredOn,
        serviceRequestReference,
        requester,
      );

      const fullUrl = medLine.id ? `MedicationRequest/${medLine.id}` : `urn:uuid:${crypto.randomUUID()}`;
      if (medLine.id) keptMedicationRequestIds.add(medLine.id);

      medicationEntries.push({
        fullUrl,
        resource,
        request: medLine.id
          ? { method: "PUT", url: `MedicationRequest/${medLine.id}` }
          : { method: "POST", url: "MedicationRequest" },
      });
      orderDetail.push({
        extension: [
          {
            url: ORDER_DETAIL_MR_EXT_URL,
            valueReference: { reference: fullUrl },
          },
        ],
        text: `RP${rpNumber}-${orderInRp}`,
      });
    });
  });

  const serviceRequest: fhir4.ServiceRequest = {
    resourceType: "ServiceRequest",
    status: "active",
    intent: "order",
    // 読み出し側(summarizeInjectionServiceRequest)は system で引くので順序には依存しない。
    category: [
      {
        coding: [{ system: ORDER_TYPE_SYSTEM, ...INJECTION_ORDER_TYPE }],
      },
      ...careSettingCategory(values.setting),
      {
        coding: [
          {
            system: CATEGORY_SYSTEM,
            code: values.category,
            display: findCategoryDisplay(values.setting, values.category),
          },
        ],
      },
    ],
    subject: { reference: `Patient/${patientId}` },
    authoredOn,
    // 注射日。1 日 1 オーダーなので、カルテのカードも注射一覧もこの日で引く。
    occurrenceDateTime: day,
    orderDetail,
    requisition: { system: INJECTION_SERIES_SYSTEM, value: series.requisition },
    extension: [
      { url: SERIES_START_EXT_URL, valueDate: series.start },
      // 実施パターンは束ね全体の性質なので、展開した全日に同じものを焼き付ける。
      ...(seriesTiming ? [{ url: SERIES_SCHEDULE_EXT_URL, valueTiming: seriesTiming }] : []),
    ],
  };

  if (serviceRequestId) serviceRequest.id = serviceRequestId;
  if (values.problem) {
    serviceRequest.reasonReference = [
      {
        reference: `Condition/${values.problem.conditionId}`,
        display: values.problem.display,
      },
    ];
  }
  applyOrderContext(serviceRequest, requester);
  if (values.comment) {
    serviceRequest.note = [{ text: values.comment }];
  }

  const removedMedicationRequestEntries: fhir4.BundleEntry[] = (originalMedicationRequestIds ?? [])
    .filter((id) => !keptMedicationRequestIds.has(id))
    .map((id) => ({ request: { method: "DELETE", url: `MedicationRequest/${id}` } }));

  return [
    {
      fullUrl: serviceRequestReference,
      resource: serviceRequest,
      request: serviceRequestId
        ? { method: "PUT", url: `ServiceRequest/${serviceRequestId}` }
        : { method: "POST", url: "ServiceRequest" },
    },
    ...medicationEntries,
    ...removedMedicationRequestEntries,
  ];
}

/** YYYY-MM-DD の曜日コード(Timing.repeat.dayOfWeek と同じ)。 */
export function dayOfWeekCode(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  // getDay() は 0=日曜。DAY_OF_WEEK_OPTIONS は月曜始まりなので 1 つずらす。
  return DAY_OF_WEEK_OPTIONS[(new Date(y, m - 1, d).getDay() + 6) % 7].code;
}

/** 注射の期間。 */
type InjectionPeriod = Pick<InjectionFormValues, "startDate" | "endDate">;

/**
 * フォームで注射日を選び直したあとの期間。1 日だけの注射は 1 日のまま動かす。複数日の注射は
 * 終了日を残し、注射日が終了日を越えるときだけ注射日にそろえる。
 */
export function moveInjectionStart({ startDate, endDate }: InjectionPeriod, date: string): InjectionPeriod {
  const keepsEnd = endDate > startDate && endDate >= date;
  return { startDate: date, endDate: keepsEnd ? endDate : date };
}

/** 日数を変えずに期間を動かす。セット・パスの適用で、注射日を外からまとめて入れるときに使う。 */
export function shiftInjectionPeriod({ startDate, endDate }: InjectionPeriod, date: string): InjectionPeriod {
  const days = startDate && endDate > startDate ? diffDays(startDate, endDate) : 0;
  return { startDate: date, endDate: days > 0 ? addDays(date, days) : date };
}

// 期間(注射日〜終了日)を実施パターンで間引いた、オーダーを立てる日付。開始日は
// パターンの起点なので、毎日・N 日ごとでは必ず入る(曜日指定では曜日が合うときだけ)。
// 曜日指定で期間に該当する日が無ければ空(フォームは登録前に NO_INJECTION_DATE_MESSAGE で弾く)。
export function injectionDates(
  values: Pick<InjectionFormValues, "startDate" | "endDate" | "schedule">,
): string[] {
  const start = values.startDate;
  if (!start) return [];
  const end = values.endDate && values.endDate > start ? values.endDate : start;
  const span = Math.min(diffDays(start, end), MAX_INJECTION_SPAN_DAYS);
  const schedule = values.schedule;

  const dates: string[] = [];
  for (let i = 0; i <= span && dates.length < MAX_INJECTION_ORDERS; i++) {
    const date = addDays(start, i);
    if (schedule.kind === "interval") {
      if (i % Math.max(Math.trunc(schedule.intervalDays) || 1, 1) !== 0) continue;
    } else if (schedule.kind === "weekly") {
      if (!schedule.days.includes(dayOfWeekCode(date))) continue;
    }
    dates.push(date);
  }
  return dates;
}

/** 期間と実施パターンに合う日が 1 日も無いときの文言。 */
export const NO_INJECTION_DATE_MESSAGE = "期間内に指定した曜日の日がありません。";

// 新規登録。投与日数ぶんを 1 日 1 オーダーに展開し、同じ requisition で束ねて
// 1 つの transaction で登録する(全日成功か全日失敗か)。
export function buildInjectionBundle(
  values: InjectionFormValues,
  patientId: string,
  requester: OrderContext,
): fhir4.Bundle {
  const dates = injectionDates(values);
  // 空の transaction を送って「登録できた」ことにしない。
  if (dates.length === 0) throw new Error(NO_INJECTION_DATE_MESSAGE);
  const series: InjectionSeries = {
    requisition: crypto.randomUUID(),
    start: values.startDate,
    // 実際に展開した最後の日を終了日にする(上限で打ち切ったときに入力値と食い違わない)。
    end: dates[dates.length - 1],
    schedule: values.schedule,
  };
  // 登録日時は 1 回の登録で展開した全日に同じ値を入れる(同じ操作で出したオーダー)。
  const authoredOn = registrationAuthoredOn();
  return transactionBundle(
    dates.flatMap((date) =>
      buildInjectionDayEntries({ ...values, startDate: date }, patientId, requester, authoredOn, series),
    ),
  );
}

/**
 * 束ねの継続で足す日付。束ねの最終日の翌日から終了日までを、束ねのパターンで間引く。
 * N 日ごとは束ねの開始日を起点に数える(継続しても間隔がずれない)。上限は新規登録と同じ
 * 14 件・最終日から 90 日。
 */
export function injectionExtensionDates(
  series: Pick<InjectionSeries, "start" | "schedule">,
  lastDay: string,
  endDate: string,
): string[] {
  if (!lastDay || !endDate || endDate <= lastDay) return [];
  const span = Math.min(diffDays(lastDay, endDate), MAX_INJECTION_SPAN_DAYS);
  const { schedule } = series;
  const dates: string[] = [];
  for (let i = 1; i <= span && dates.length < MAX_INJECTION_ORDERS; i++) {
    const date = addDays(lastDay, i);
    if (schedule.kind === "interval") {
      const step = Math.max(Math.trunc(schedule.intervalDays) || 1, 1);
      if (diffDays(series.start, date) % step !== 0) continue;
    } else if (schedule.kind === "weekly") {
      if (!schedule.days.includes(dayOfWeekCode(date))) continue;
    }
    dates.push(date);
  }
  return dates;
}

/**
 * 既存の束ねへ日を足す(継続)。足す日は同じ requisition・開始日・パターンで組むので、
 * 「連日 N日目」は開始日との差のまま続番になる。束ねの終了日は足した日にだけ新しい値を
 * 焼き付ける(既存の日は書き換えない。終了日は表示にも展開にも使っていない)。
 * values は束ねの最終日の内容(薬剤行の id を落としたもの)。
 */
export function buildInjectionSeriesExtendBundle(
  values: InjectionFormValues,
  patientId: string,
  requester: OrderContext,
  series: InjectionSeries,
  dates: string[],
): fhir4.Bundle {
  const extended: InjectionSeries = { ...series, end: dates[dates.length - 1] ?? series.end };
  const authoredOn = registrationAuthoredOn();
  const rps = values.rps.map((rp) => ({
    ...rp,
    medicines: rp.medicines.map(({ id: _id, ...rest }) => rest),
  }));
  return transactionBundle(
    dates.flatMap((date) =>
      buildInjectionDayEntries(
        { ...values, rps, startDate: date, endDate: date },
        patientId,
        requester,
        authoredOn,
        extended,
      ),
    ),
  );
}

/**
 * 単日(束ねない)の注射 1 件ぶんの transaction entry。化学療法レジメンの適用が、
 * 相対日を実日付に展開した 1 日ずつをこれで組み、束ねの印(requisition)は
 * レジメン側のものに差し替える(regimenOrderHelpers.ts)。
 */
export function buildInjectionSingleDayEntries(
  values: InjectionFormValues,
  patientId: string,
  requester: OrderContext,
  authoredOn: string,
): fhir4.BundleEntry[] {
  const series: InjectionSeries = {
    requisition: crypto.randomUUID(),
    start: values.startDate,
    end: values.startDate,
    schedule: DAILY_SCHEDULE,
  };
  return buildInjectionDayEntries(values, patientId, requester, authoredOn, series);
}

// 1 日分の更新。束ね情報は保存済みのものを引き継ぐ(束ねを持たなければ単日の束ねを作る)。
// 元の ServiceRequest を受け取るのは、id のほかに登録日時(authoredOn)を引き継ぐため。
export function buildInjectionUpdateBundle(
  values: InjectionFormValues,
  patientId: string,
  original: fhir4.ServiceRequest,
  originalMedicationRequestIds: string[],
  requester: OrderContext,
): fhir4.Bundle {
  if (!original.id) throw new Error("更新する注射に id がありません");
  // 束ね情報は保存済みのものをそのまま戻す(1 日分の更新でパターン・期間は変えない)。
  const series = values.series ?? {
    requisition: crypto.randomUUID(),
    start: values.startDate,
    end: values.startDate,
    schedule: DAILY_SCHEDULE,
  };
  return withVersionLock(
    transactionBundle(
      keepOrderCancelled(
        original,
        buildInjectionDayEntries(
          values,
          patientId,
          requester,
          registrationAuthoredOn(original),
          series,
          original.id,
          originalMedicationRequestIds,
        ),
      ),
    ),
    original,
  );
}

/** 連日オーダーの 1 日分(ヘッダと薬剤、あればその日の進捗 Task)。 */
export interface InjectionDayTarget {
  serviceRequest: fhir4.ServiceRequest;
  medicationRequests: fhir4.MedicationRequest[];
  /** 進捗の Task。まだ誰も触っていない日には無い。 */
  task?: fhir4.Task;
  /** 実施記録(実施せず も含む)がある日。編集で薬剤を差し替えると記録の指す先が無くなる。 */
  performed?: boolean;
}

// 「この日以降」の一括更新。targets(編集中の日と、同じ束ねの後続日)に、同じ内容
// (注射日だけは各日のもの)を書き込む。どの日も読んだ時点の版で楽観ロックをかける。各日の MedicationRequest は差し替え
// (id を持つ薬剤行は編集中の日のものなので後続日では新規扱いにし、元の行は消す)。
export function buildInjectionSeriesUpdateBundle(
  values: InjectionFormValues,
  patientId: string,
  targets: InjectionDayTarget[],
  requester: OrderContext,
): fhir4.Bundle {
  const fallback: InjectionSeries = {
    requisition: crypto.randomUUID(),
    start: values.startDate,
    end: values.startDate,
    schedule: DAILY_SCHEDULE,
  };
  const bundle = transactionBundle(
    targets.flatMap((target) => {
      const sr = target.serviceRequest;
      const date = injectionDayOf(sr) || values.startDate;
      const own = date === values.startDate;
      const dayValues: InjectionFormValues = own
        ? { ...values, startDate: date }
        : {
            ...values,
            startDate: date,
            rps: values.rps.map((rp) => ({
              ...rp,
              medicines: rp.medicines.map(({ id: _id, ...rest }) => rest),
            })),
          };
      const originalIds = target.medicationRequests
        .map((mr) => mr.id)
        .filter((id): id is string => Boolean(id));
      return keepOrderCancelled(
        sr,
        buildInjectionDayEntries(
          dayValues,
          patientId,
          requester,
          // 登録日時は各日の元の値を保つ(一括更新は編集であって登録し直しではない)。
          registrationAuthoredOn(sr),
          injectionSeriesOf(sr) ?? values.series ?? fallback,
          sr.id,
          originalIds,
        ),
      );
    }),
  );
  return withVersionLock(bundle, ...targets.map((target) => target.serviceRequest));
}

/** 複数日のオーダーをまとめて削除する(処方の削除 Bundle と同じ組み立てを日数ぶん連ねる)。 */
export function buildInjectionSeriesDeleteBundle(serviceRequestIds: string[]): fhir4.Bundle {
  return transactionBundle(
    serviceRequestIds.flatMap((id) => [
      { request: { method: "DELETE" as const, url: `ServiceRequest/${id}` } },
      { request: { method: "DELETE" as const, url: `MedicationRequest?based-on=ServiceRequest/${id}` } },
    ]),
  );
}

// 既存の注射を DO(流用)して新規登録するためのフォーム値に変換する。処方の DO と同じく
// id を落として新規登録(POST)にし、注射日は当日にする。開始時刻は時刻だけを持ち
// 日付は注射日から決まるので、そのまま引き継げる。入外区分もいまの患者の状態に合わせ、
// DO 元と変わるなら注射区分は選び直させる(選択肢が 1 つの外来はそれを入れる)。
export function buildDoInjectionForm(
  values: InjectionFormValues,
  setting: PrescriptionSetting,
): InjectionFormValues {
  return {
    ...values,
    setting,
    category: setting === values.setting ? values.category : defaultCategory(setting),
    startDate: today(),
    endDate: today(),
    schedule: DAILY_SCHEDULE,
    series: null,
    rps: values.rps.map((rp) => ({
      ...rp,
      medicines: rp.medicines.map(({ id: _id, ...rest }) => rest),
    })),
  };
}

// ---- 一覧・カルテ表示のための parse ----

export interface InjectionRpDisplay {
  rpNumber: number;
  usageTypeDisplay?: string;
  routeDisplay?: string;
  siteDisplay?: string;
  methodDisplay?: string;
  lineDisplay?: string;
  /** 投与速度(mL/h)。 */
  rate?: number;
  /** 施用の時刻(HH:mm)。終了は予定していれば入る。 */
  times: InjectionTimeValues[];
  usageComment?: string;
  medicines: MedicineLineDisplay[];
}

function extensionCoding(
  extensions: fhir4.Extension[] | undefined,
  url: string,
): fhir4.Coding | undefined {
  return extensions?.find((e) => e.url === url)?.valueCodeableConcept?.coding?.[0];
}

/** カード・実施入力に出す用法 1 行(「点滴 | 静脈注射 | 静脈内 | 100mL/h」)。 */
export function injectionUsageSummary(rp: InjectionRpDisplay): string {
  return [
    rp.usageTypeDisplay,
    rp.methodDisplay,
    rp.routeDisplay,
    rp.siteDisplay,
    rp.lineDisplay,
    rp.rate != null ? `${rp.rate}mL/h` : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

/** 投与量の単位。スケールのみのインスリンは doseQuantity を持たないので doseRange から読む。 */
function doseUnitOf(dosage: fhir4.Dosage | undefined): string | undefined {
  const doseAndRate = dosage?.doseAndRate?.[0];
  return doseAndRate?.doseQuantity?.unit ?? doseAndRate?.doseRange?.high?.unit;
}

export function groupInjectionByRp(mrs: fhir4.MedicationRequest[]): InjectionRpDisplay[] {
  const groups = new Map<number, InjectionRpDisplay>();

  for (const mr of mrs) {
    const rpNumber = Number(identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0");
    const orderInRp = Number(identifierValue(mr, ORDER_IN_RP_SYSTEM) ?? "0");
    const dosage = mr.dosageInstruction?.[0];

    let group = groups.get(rpNumber);
    if (!group) {
      const doseAndRate = dosage?.doseAndRate?.[0];
      group = {
        rpNumber,
        usageTypeDisplay: extensionCoding(dosage?.extension, USAGE_TYPE_EXT_URL)?.display,
        routeDisplay: dosage?.route?.coding?.[0]?.display,
        siteDisplay: dosage?.site?.coding?.[0]?.display,
        methodDisplay: dosage?.method?.coding?.[0]?.display,
        lineDisplay: extensionCoding(dosage?.extension, LINE_EXT_URL)?.display,
        rate: doseAndRate?.rateQuantity?.value,
        times: scheduledTimes(dosage),
        usageComment: dosage?.additionalInstruction?.[0]?.text,
        medicines: [],
      };
      groups.set(rpNumber, group);
    }

    const medicineCoding = codingBySystem(mr.medicationCodeableConcept?.coding, MEDICINE_CODE_SYSTEM);
    const yjCoding = codingBySystem(mr.medicationCodeableConcept?.coding, YJ_CODE_SYSTEM);

    group.medicines.push({
      orderInRp,
      code: medicineCoding?.code ?? "",
      name: medicineCoding?.display ?? mr.medicationCodeableConcept?.text ?? "",
      yjCode: yjCoding?.code ?? undefined,
      dose: dosage?.doseAndRate?.[0]?.doseQuantity?.value,
      unit: doseUnitOf(dosage),
      potency: isPotencyDose(dosage?.doseAndRate?.[0]) || undefined,
      comment: mr.note?.[0]?.text,
      insulinScale: insulinScaleOf(dosage),
    });
  }

  const result = Array.from(groups.values());
  result.forEach((g) => g.medicines.sort((a, b) => a.orderInRp - b.orderInRp));
  result.sort((a, b) => a.rpNumber - b.rpNumber);
  return result;
}

export interface InjectionSummary {
  settingDisplay: string;
  categoryDisplay: string;
}

// category はオーダー種別・入外区分・注射区分の 3 つを持つので、処方(添字で引く
// summarizeServiceRequest)と違い system で引く(shared の categoryCoding を使う)。
export function summarizeInjectionServiceRequest(sr: fhir4.ServiceRequest): InjectionSummary {
  return {
    settingDisplay: careSettingLabel(sr),
    categoryDisplay: categoryCoding(sr, CATEGORY_SYSTEM)?.display ?? "",
  };
}

export const injectionComment = orderComment;
// 注射が対象としているプロブレム。処方と同じく reasonReference の Condition 参照を拾う。
export const injectionProblem = orderProblem;

// ---- 編集フォームへの復元 ----

export function parseInjectionForm(
  sr: fhir4.ServiceRequest,
  mrs: fhir4.MedicationRequest[],
): InjectionFormValues {
  const rpGroups = new Map<
    number,
    InjectionRpValues & { medicinesByOrder: Map<number, MedicineLineValues> }
  >();

  for (const mr of mrs) {
    const rpNumber = Number(identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0");
    const orderInRp = Number(identifierValue(mr, ORDER_IN_RP_SYSTEM) ?? "0");
    const dosage = mr.dosageInstruction?.[0];

    let group = rpGroups.get(rpNumber);
    if (!group) {
      const doseAndRate = dosage?.doseAndRate?.[0];
      group = {
        usageType: (extensionCoding(dosage?.extension, USAGE_TYPE_EXT_URL)?.code ??
          "") as InjectionUsageType | "",
        routeCode: dosage?.route?.coding?.[0]?.code ?? "",
        siteCode: dosage?.site?.coding?.[0]?.code ?? "",
        methodCode: dosage?.method?.coding?.[0]?.code ?? "",
        lineCode: extensionCoding(dosage?.extension, LINE_EXT_URL)?.code ?? "",
        rate:
          doseAndRate?.rateQuantity?.value != null ? String(doseAndRate.rateQuantity.value) : "",
        // 投与時間は保存していないので、編集時は投与速度を直接入力する状態に戻す。
        infusionHours: "",
        times: scheduledTimes(dosage),
        usageComment: dosage?.additionalInstruction?.[0]?.text ?? "",
        medicines: [],
        medicinesByOrder: new Map(),
      };
      rpGroups.set(rpNumber, group);
    }

    const doseValue = dosage?.doseAndRate?.[0]?.doseQuantity?.value;
    const medicine = medicineFromCoding(mr);
    const unit = doseUnitOf(dosage);
    group.medicinesByOrder.set(orderInRp, {
      id: mr.id,
      medicine: medicine && !medicine.unit_name && unit ? { ...medicine, unit_name: unit } : medicine,
      dose: doseValue != null ? String(doseValue) : "",
      comment: mr.note?.[0]?.text ?? "",
      insulinScale: insulinScaleOf(dosage),
      ...(isPotencyDose(dosage?.doseAndRate?.[0]) ? { potency: true } : {}),
    });
  }

  const rps: InjectionRpValues[] = Array.from(rpGroups.entries())
    .sort(([a], [b]) => a - b)
    .map(([, group]) => ({
      usageType: group.usageType,
      routeCode: group.routeCode,
      siteCode: group.siteCode,
      methodCode: group.methodCode,
      lineCode: group.lineCode,
      rate: group.rate,
      infusionHours: group.infusionHours,
      times: group.times,
      usageComment: group.usageComment,
      medicines: Array.from(group.medicinesByOrder.entries())
        .sort(([a], [b]) => a - b)
        .map(([, medLine]) => medLine),
    }));

  return {
    setting: careSettingOf(sr),
    category: categoryCoding(sr, CATEGORY_SYSTEM)?.code ?? "",
    startDate: injectionDayOf(sr) || today(),
    endDate: injectionDayOf(sr) || today(),
    schedule: injectionSeriesOf(sr)?.schedule ?? DAILY_SCHEDULE,
    comment: injectionComment(sr),
    problem: injectionProblem(sr),
    rps: rps.length
      ? rps
      : [{ ...emptyInjectionRp, times: [], medicines: [{ ...emptyMedicineLine }] }],
    series: injectionSeriesOf(sr),
  };
}
