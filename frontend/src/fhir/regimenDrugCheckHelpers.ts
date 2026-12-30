import type { RegimenStep } from "../api/masterClient";
import { addDays } from "../lib/dates";
import { injectionInfusion, injectionLineDose } from "./injectionHelpers";
import type { LineDose } from "./drugCheckHelpers";
import { hasFraction, prescriptionCheckRpOf, prescriptionDispensing, type MedicationCheckRp } from "./prescriptionCheckHelpers";
import type { PrescriptionSetting } from "./prescriptionHelpers";
import { injectionRpOf, isUnusedStrength, oralRpOf, planPacks, type RegimenStepPlan } from "./regimenOrderHelpers";

// レジメンの適用・次クール登録を、処方・注射と同じ薬剤チェック(`useMedicationWarnings`)に渡す形にする
// (docs/chemo-regimen-design.md §8.33)。ステップ 1 つが RP 1 つで、添字は画面のステップ・薬剤の行と同じ。

const MINUTES_PER_DAY = 24 * 60;

/** ステップを投与する日の範囲(相対日)。内服は開始日から投与日数ぶん、注射はその日だけ。 */
function stepPeriods(step: RegimenStep): { from: number; to: number }[] {
  const length = step.usage_type === "oral" ? Math.max(step.dose_days ?? 1, 1) : 1;
  return step.days.map((from) => ({ from, to: from + length - 1 }));
}

/**
 * 同じ日に入るステップの組(ステップの添字)。どれかのステップが始まる日ごとに、その日に投与するステップを集める。
 * 内服の途中の日に入る注射も、その内服と同じ組になる。
 */
export function regimenDayGroups(steps: readonly Pick<RegimenStepPlan, "step">[]): number[][] {
  const starts = [...new Set(steps.flatMap(({ step }) => step.days))].sort((a, b) => a - b);
  const groups = new Map<string, number[]>();
  for (const day of starts) {
    const group = steps.flatMap(({ step }, index) =>
      stepPeriods(step).some(({ from, to }) => from <= day && day <= to) ? [index] : [],
    );
    groups.set(group.join(","), group);
  }
  return [...groups.values()];
}

/** 登録するクールのうち、最後に投与する日。投与中の薬と照合する期間の終わりに使う。 */
export function regimenEndDate(
  steps: readonly Pick<RegimenStepPlan, "step">[],
  startDate: string,
  cycleDays: number,
  cycleCount: number,
): string {
  if (!startDate) return "";
  const last = Math.max(1, ...steps.flatMap(({ step }) => stepPeriods(step).map(({ to }) => to)));
  return addDays(startDate, cycleDays * (cycleCount - 1) + last - 1);
}

/** 1 日を超える持続点滴の 1 日量は、総量を時間で割った 24 時間ぶん。 */
function perDay(dose: LineDose | null, minutes: number | null): LineDose | null {
  if (!dose || dose.daily === null || !minutes || minutes <= MINUTES_PER_DAY) return dose;
  return { ...dose, daily: (dose.daily * MINUTES_PER_DAY) / minutes };
}

/** ステップを薬剤チェックに渡す RP にする。休薬の薬剤と使わない規格は、行を残して薬だけを抜く(添字をずらさない)。 */
export function regimenCheckRps(
  steps: RegimenStepPlan[],
  setting: PrescriptionSetting,
  prescriptionCategory: string,
): MedicationCheckRp[] {
  return steps.map((plan, index) => {
    const oral = plan.step.usage_type === "oral";
    const rp = oral ? oralCheckRp(plan) : injectionCheckRp(plan);
    return {
      ...rp,
      label: `ステップ ${index + 1}`,
      orderKind: oral ? "prescription" : "injection",
      dispensing: oral ? prescriptionDispensing(setting, prescriptionCategory) : "internal",
      medicines: rp.medicines.map((line, i) => {
        const { drug, withheld } = plan.drugs[i];
        const given = !withheld && !isUnusedStrength(plan.drugs, plan.drugs[i]);
        const medicine = line.medicine && given ? { ...line.medicine, yakka_code: drug.yakka_code } : null;
        return { ...line, medicine };
      }),
    };
  });
}

function injectionCheckRp(plan: RegimenStepPlan): MedicationCheckRp {
  const rp = injectionRpOf(plan);
  const minutes = plan.step.usage_type === "drip" ? plan.step.infusion_minutes : null;
  return {
    medicines: rp.medicines.map((m) => ({ medicine: m.medicine, dose: perDay(injectionLineDose(rp, m), minutes) })),
    infusion: injectionInfusion({ ...rp, infusionHours: minutes ? String(minutes / 60) : "" }),
  };
}

/** 内服の量は 1 日量。力価で入れた薬の端数は、製剤数(錠)に直した 1 回量で見る。 */
function oralCheckRp(plan: RegimenStepPlan): MedicationCheckRp {
  const rp = prescriptionCheckRpOf(oralRpOf(plan), "daily");
  return {
    ...rp,
    medicines: rp.medicines.map((line, i) => {
      const { daily, single } = line.dose ?? {};
      const packs = Number(planPacks(plan.drugs[i]));
      return { ...line, fractional: Boolean(daily && single) && hasFraction([(packs * single!) / daily!]) };
    }),
  };
}
