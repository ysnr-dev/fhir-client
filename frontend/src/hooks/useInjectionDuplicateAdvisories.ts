import { useMemo } from "react";
import { useActiveInjections } from "../api/queries";
import type { Advisory } from "../fhir/advisoryHelpers";
import { injectionDuplicateAdvisories } from "../fhir/injectionDuplicateHelpers";
import type { InjectionRpValues } from "../fhir/injectionHelpers";

const NONE: Advisory[] = [];

/**
 * 登録する注射と同じ注射が、同じ日に既にあるか(fhir/injectionDuplicateHelpers)。
 * from〜to はフォームの薬剤の照合と同じ期間を渡し、1 回の読み込みを共用する。
 * 患者が決まらない画面では patientId を空で呼ぶ。rps と dates は呼び出し側で useMemo する。
 */
export function useInjectionDuplicateAdvisories({
  patientId,
  from,
  to,
  rps,
  dates,
  excludeOrderId,
}: {
  patientId: string;
  from: string;
  to: string;
  rps: InjectionRpValues[];
  dates: string[];
  excludeOrderId?: string;
}) {
  const { dayRps, isLoading, error } = useActiveInjections(patientId || undefined, from, to);
  const advisories = useMemo(
    () =>
      dayRps.length > 0
        ? injectionDuplicateAdvisories(
            rps.map((rp) => ({
              codes: rp.medicines.map((m) => m.medicine?.medicine_code),
              names: rp.medicines.map((m) => m.medicine?.name ?? ""),
              times: rp.times.map((time) => time.start),
            })),
            dates,
            dayRps,
            excludeOrderId,
          )
        : NONE,
    [dayRps, rps, dates, excludeOrderId],
  );
  return { advisories, isLoading, error };
}
