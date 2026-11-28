import { useMemo } from "react";
import { useRadOrdersSince } from "../api/queries";
import type { Advisory } from "../fhir/advisoryHelpers";
import {
  RAD_DUPLICATE_DAYS,
  radDuplicateAdvisories,
  type RadDuplicateItem,
} from "../fhir/radSafetyHelpers";
import { addDays, today } from "../lib/dates";

const NONE: Advisory[] = [];

/**
 * 重複撮影の注意(docs/rad-backlog.md B-3)。撮影日の RAD_DUPLICATE_DAYS 日前から先の、同じ患者の
 * 放射線検査オーダーと、選んだ撮影項目を種別と部位で照合する。日付未定のオーダーは今日を基準にする。
 * 患者が決まらない画面では patientId を空で呼ぶ。
 */
export function useRadDuplicateAdvisories(patientId: string, items: RadDuplicateItem[], date: string): Advisory[] {
  const wanted = items.some((item) => item.modalityCode && item.bodyPartCode);
  const from = addDays(date || today(), -RAD_DUPLICATE_DAYS);
  const to = addDays(date || today(), RAD_DUPLICATE_DAYS);
  const orders = useRadOrdersSince(wanted ? patientId : "", from);

  return useMemo(() => {
    if (!orders.data) return NONE;
    // 先の予定は、撮影日から同じ日数のぶんだけ見る(日付未定のオーダーは相手にしない)。
    const near = orders.data.filter((order) => order.day && order.day <= to);
    return radDuplicateAdvisories(items, near);
  }, [orders.data, items, to]);
}
