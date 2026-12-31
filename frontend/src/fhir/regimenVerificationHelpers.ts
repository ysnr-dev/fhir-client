import type { RegimenDetail, RegimenDrug, RegimenStep } from "../api/masterClient";
import { diffDays } from "../lib/dates";
import { sortAdverseEventsForReview, type AdverseEventRecord } from "./adverseEventHelpers";
import { doseBasisLabel } from "./regimenHelpers";
import {
  DOSE_OVER_TOLERANCE,
  DOSE_ROUNDING_TOLERANCE,
  dayOrderBodyOf,
  dosesByStrength,
  isDayOrderDone,
  matchPreviousDoses,
  medicationNameOf,
  orderedDoseOf,
  planDose,
  previousCycleOf,
  regimenDoseOf,
  toAmountUnit,
  withheldOnDay,
  type DoseFactorMap,
  type PreviousCycle,
  type PreviousDose,
  type RegimenApplication,
  type RegimenDayOrder,
} from "./regimenOrderHelpers";

// 化学療法の日オーダーの処方監査(docs/chemo-regimen-design.md §8.37)。オーダーに載っている量を
// レジメンマスタの基準から計算し直した量・前クールの量と並べ、前回の投与からの間隔を出す。

/** 監査の表の 1 行(薬剤 1 件)。 */
export interface VerificationDose {
  key: string;
  name: string;
  /** レジメンの基準(「85 mg/m²」)。レジメンに無い薬剤は空。 */
  basis: string;
  /** 基準・このクールの体格・率から計算し直した量。出せなければ空。 */
  expected: string;
  /** 計算の式(「85 mg/m² × 1.68 m² × 80%」)か、計算できない理由。基準そのままの薬剤は空。 */
  formula: string;
  /** オーダーに載っている量。休薬なら空。 */
  current: string;
  /** 投与率(%)。レジメンに無い薬剤は null。 */
  ratio: number | null;
  /** 計算し直した量との差(0.1 = 10% 多い)。端数の調整の範囲なら null。 */
  deviation: number | null;
  /** 監査で確かめる量か(計算と 10% を超えて違う・標準量を 10% を超えて上回る・上限を超える)。 */
  warn: boolean;
  /** 前クールの量。前クールに無ければ空、休薬なら「休薬」。 */
  previous: string;
  /** 前クールからの変化(-0.2 = 20% 減)。比べられないか、変わっていなければ null。 */
  change: number | null;
  withheld: boolean;
}

interface Quantity {
  value: number;
  unit: string;
}

function quantityLabel(quantity: Quantity | null): string {
  return quantity ? `${Math.round(quantity.value * 100) / 100} ${quantity.unit}`.trim() : "";
}

/** 記録の量を `unit` に揃える。揃えられなければオーダーに載っている形のまま返す。 */
function quantityOf(dose: PreviousDose, unit: string, factors: DoseFactorMap): Quantity | null {
  const recorded = dose.amount !== null ? { value: dose.amount, unit: dose.unit } : null;
  const source = dose.ordered ?? recorded;
  if (!source) return null;
  const value = toAmountUnit(source.value, source.unit, dose.medicineCode, unit, factors);
  return value === null ? source : { value, unit };
}

function relativeChange(value: Quantity | null, base: Quantity | null): number | null {
  if (!value || !base || value.unit !== base.unit || base.value <= 0) return null;
  return (value.value - base.value) / base.value;
}

function doseRow(
  { step, drug, mr }: { step: RegimenStep; drug: RegimenDrug; mr: fhir4.MedicationRequest | undefined },
  dose: PreviousDose,
  previous: PreviousDose | undefined,
  body: { bsa: number | null; weight: number | null },
  factors: DoseFactorMap,
): VerificationDose {
  const plan = planDose(
    step,
    drug,
    { ...body, gfr: dose.gfr?.value ?? null, gfrSource: dose.gfr?.source },
    factors,
    { ratio: dose.ratio, level: dose.level },
  );
  // 量を直接直した用量表の薬剤は、どの段階と比べるかが決まらない。
  const comparable = drug.dose_basis !== "table" || dose.level === plan.level;
  const byPack = drug.dose_basis === "unit" && plan.input === "pack";
  const unit = byPack ? plan.packUnit : plan.unit;
  const planned = Number(byPack ? plan.packs : plan.amount);
  const expected = comparable && planned > 0 ? { value: planned, unit } : null;
  const current = dose.withheld ? null : quantityOf(dose, unit, factors);
  const deviation = relativeChange(current, expected);
  const max = drug.dose_max !== null && drug.dose_basis !== "table" ? Number(drug.dose_max) : null;
  const before = previous && !previous.withheld ? quantityOf(previous, unit, factors) : null;
  const change = relativeChange(current, before);
  const basis = doseBasisLabel(drug.dose_basis, drug.dose_value && Number(drug.dose_value), drug.dose_unit ?? "");
  const formula = expected ? plan.basis : comparable ? plan.manualReason : "量を直接入力しています";
  return {
    key: String(drug.id),
    name: (mr && medicationNameOf(mr)) || drug.resolved_name || drug.medicine_code,
    basis,
    expected: quantityLabel(expected),
    formula: formula === basis ? "" : formula,
    current: quantityLabel(current),
    ratio: dose.ratio,
    deviation: deviation !== null && Math.abs(deviation) > DOSE_ROUNDING_TOLERANCE ? deviation : null,
    warn:
      !dose.withheld &&
      ((deviation !== null && Math.abs(deviation) > DOSE_OVER_TOLERANCE) ||
        dose.ratio > 100 * (1 + DOSE_OVER_TOLERANCE) ||
        (max !== null && current !== null && current.unit === plan.unit && current.value > max)),
    previous: previous?.withheld ? "休薬" : quantityLabel(before),
    change: change !== null && Math.abs(change) >= 0.005 ? change : null,
    withheld: dose.withheld,
  };
}

/** 日オーダー 1 件の薬剤ごとの投与量。レジメンの並びで出し、レジメンに無い薬剤は後ろに足す。 */
export function verificationDoses(
  order: RegimenDayOrder,
  regimen: RegimenDetail,
  previous: Pick<PreviousCycle, "doses"> | null,
  application: RegimenApplication | null,
  factors: DoseFactorMap,
): VerificationDose[] {
  // このオーダーだけを 1 クールとして読み、薬剤ごとの量にする。休薬はこの日に投与しない薬剤だけ。
  const only = { ...order, ref: { ...order.ref, withheld: withheldOnDay(order.ref) } };
  const matched = matchPreviousDoses(regimen, previousCycleOf([only], order.ref.cycle + 1)?.doses ?? []);
  const matchedBefore = matchPreviousDoses(regimen, previous?.doses ?? []);
  const cycleBody = dayOrderBodyOf(order.ref, order.medicationRequests, application);
  const body = { bsa: cycleBody?.bsa ?? null, weight: cycleBody?.weight ?? null };

  const shown = new Set<fhir4.MedicationRequest>();
  const rows = regimen.steps.flatMap((step) => {
    const doses = dosesByStrength(step, matched);
    const before = dosesByStrength(step, matchedBefore);
    return step.drugs.flatMap((drug) => {
      const dose = doses.get(drug.id);
      if (!dose) return [];
      const mr = order.medicationRequests.find((m) => !shown.has(m) && regimenDoseOf(m)?.drugId === dose.drugId);
      if (mr) shown.add(mr);
      return [doseRow({ step, drug, mr }, dose, before.get(drug.id), body, factors)];
    });
  });
  const extra = order.medicationRequests
    .filter((mr) => !shown.has(mr))
    .map((mr, index): VerificationDose => ({
      key: mr.id ?? `extra-${index}`,
      name: medicationNameOf(mr),
      basis: "",
      expected: "",
      formula: "レジメンに無い薬剤",
      current: quantityLabel(orderedDoseOf(mr)),
      ratio: null,
      deviation: null,
      warn: false,
      previous: "",
      change: null,
      withheld: false,
    }));
  return [...rows, ...extra];
}

/** 前回の投与からの間隔。 */
export interface DoseInterval {
  previous: RegimenDayOrder;
  /** 前回の投与日からの日数。 */
  days: number;
  /** レジメンどおりの日数。 */
  planned: number;
  /** 前回の投与を終えているか(終えていなければ予定日からの間隔)。 */
  done: boolean;
}

/** 抗がん剤を含む日オーダーか。 */
function hasAnticancer(order: RegimenDayOrder, regimen: RegimenDetail | undefined): boolean {
  const drugs = regimen?.steps.flatMap((step) => step.drugs) ?? [];
  const roles = new Map(drugs.map((drug) => [drug.id, drug.drug_role]));
  return order.medicationRequests.some((mr) => roles.get(regimenDoseOf(mr)?.drugId ?? 0) === "anticancer");
}

/**
 * 同じ適用の中の、前回の投与からの間隔。中止した日は数えず、抗がん剤を投与した日があればその日から数える
 * (制吐剤だけの日を前回にしない)。
 */
export function intervalFromPrevious(
  order: RegimenDayOrder,
  orders: RegimenDayOrder[],
  regimen: RegimenDetail | undefined,
  cycleDays: number,
): DoseInterval | null {
  const position = (o: RegimenDayOrder) => (o.ref.cycle - 1) * cycleDays + o.ref.day;
  const earlier = orders.filter(
    (o) => o.status !== "cancelled" && o.date < order.date && position(o) < position(order),
  );
  const anticancer = earlier.filter((o) => hasAnticancer(o, regimen));
  const candidates = anticancer.length > 0 ? anticancer : earlier;
  if (candidates.length === 0) return null;
  const previous = candidates.reduce((latest, o) => (o.date > latest.date ? o : latest));
  return {
    previous,
    days: diffDays(previous.date, order.date),
    planned: position(order) - position(previous),
    done: isDayOrderDone(previous, order.date),
  };
}

/** 監査で見る有害事象。前クールとこのクールの記録と、それより前から続いているもの(投与日までに発現したもの)。 */
export function adverseEventsForVerification(
  records: AdverseEventRecord[],
  order: Pick<RegimenDayOrder, "ref" | "date">,
): AdverseEventRecord[] {
  const { regimenSrId, cycle } = order.ref;
  return sortAdverseEventsForReview(
    records.filter(
      (r) =>
        r.treatmentSrId === regimenSrId &&
        r.onset.slice(0, 10) <= order.date &&
        (r.cycle === cycle || r.cycle === cycle - 1 || !r.resolved),
    ),
  );
}
