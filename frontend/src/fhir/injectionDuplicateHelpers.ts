import { type Advisory, advisoryKey, severityOf } from "./advisoryHelpers";
import { groupInjectionByRp, injectionDayOf } from "./injectionHelpers";
import { referenceId } from "./shared";

// 同じ注射の二重登録の照合(docs/injection-order-design.md §2.5)。
//
// 注射は生理食塩液・ブドウ糖・電解質が同じ日に別の RP・別のオーダーへ正当に並ぶので、成分ではなく
// 「同じ日に、同じ薬剤の組の RP が既にあるか」で見る。施用の時刻が重なる(どちらかに時刻が無いときも)なら
// 確認を求め、時刻が分かれていれば(朝と夕を別のオーダーで出したなど)表示だけにする。

/** 登録済みの注射の RP 1 つ(1 日分)。 */
export interface InjectionDayRp {
  orderId: string;
  day: string;
  /** 薬剤の組(`medicineSetKey`)。 */
  medicines: string;
  /** 施用の開始時刻。 */
  times: string[];
}

/** 照合する RP。 */
export interface InjectionDuplicateRp {
  codes: (string | null | undefined)[];
  names: string[];
  times: string[];
}

/** 薬剤の組を並び順に依らず比べるキー。選んでいない行・コードの無い薬があれば比べられないので空。 */
export function medicineSetKey(codes: (string | null | undefined)[]): string {
  if (codes.length === 0 || codes.some((code) => !code)) return "";
  return [...codes].sort().join(",");
}

export function injectionDayRps(
  orders: fhir4.ServiceRequest[],
  medicationRequests: fhir4.MedicationRequest[],
): InjectionDayRp[] {
  const byOrderId = new Map<string, fhir4.MedicationRequest[]>();
  for (const mr of medicationRequests) {
    const orderId = referenceId(mr.basedOn?.[0]?.reference);
    if (orderId) byOrderId.set(orderId, [...(byOrderId.get(orderId) ?? []), mr]);
  }
  return orders.flatMap((order) =>
    groupInjectionByRp(byOrderId.get(order.id ?? "") ?? []).map((rp) => ({
      orderId: order.id ?? "",
      day: injectionDayOf(order),
      medicines: medicineSetKey(rp.medicines.map((m) => m.code)),
      times: rp.times.map((time) => time.start).filter(Boolean),
    })),
  );
}

function daysLabel(days: string[]): string {
  const sorted = [...new Set(days)].sort();
  return sorted.length === 1 ? sorted[0] : `${sorted[0]}〜${sorted[sorted.length - 1]}（${sorted.length}日分）`;
}

/**
 * これから登録する RP(dates の各日に立つ)と同じ注射が既にあれば、RP の先頭の薬剤行に付ける警告を返す。
 * 編集中のオーダー自身(excludeOrderId)は相手にしない。
 */
export function injectionDuplicateAdvisories(
  rps: InjectionDuplicateRp[],
  dates: string[],
  existing: InjectionDayRp[],
  excludeOrderId?: string,
): Advisory[] {
  const candidates = existing.filter((rp) => rp.medicines && rp.orderId !== excludeOrderId && dates.includes(rp.day));
  return rps.flatMap((rp, rpIndex) => {
    const medicines = medicineSetKey(rp.codes);
    if (!medicines) return [];
    const times = rp.times.filter(Boolean);
    const overlaps = (other: InjectionDayRp) =>
      times.length === 0 || other.times.length === 0 || other.times.some((time) => times.includes(time));
    const same = candidates.filter((other) => other.medicines === medicines);

    return [true, false].flatMap((overlapping) => {
      const hits = same.filter((other) => overlaps(other) === overlapping);
      if (hits.length === 0) return [];
      const label = [daysLabel(hits.map((hit) => hit.day)), [...new Set(hits.flatMap((hit) => hit.times))].sort().join("、")]
        .filter(Boolean)
        .join(" ");
      const message = overlapping ? `同じ注射が登録済みです: ${label}` : `同じ薬剤の注射が別の時刻にあります: ${label}`;
      return [
        {
          key: advisoryKey("injection-duplicate", medicines, message),
          kind: "injection-duplicate" as const,
          severity: severityOf("injection-duplicate", overlapping),
          message,
          detail: rp.names.join("、"),
          scope: { rp: rpIndex, line: 0 },
        },
      ];
    });
  });
}
