import { rpEndDate } from "./medicationScheduleHelpers";
import { isRegimenDayOrder } from "./orderHeader";
import { groupByRp } from "./prescriptionHelpers";

// 医薬品を選ぶモーダルが、検索の前に並べる「患者の薬」。その患者に出した処方・注射の薬を、薬ごとに 1 行にまとめる。

/** オーダー 1 件の薬 1 剤。 */
export interface PatientMedicineLine {
  orderId: string;
  /** 注射の連日の束ね(無ければオーダーの id)。 */
  seriesId: string;
  /** レセ電コード、一般名処方なら一般名処方コード。 */
  code: string;
  generic: boolean;
  /** 投与開始日・注射日。 */
  startDate: string;
  /** 投与の終わる日。日数を持たない薬は投与開始日。 */
  endDate: string;
}

export interface PatientMedicine {
  code: string;
  generic: boolean;
}

/**
 * オーダーから薬を読む。約束処方の構成薬は単独で選ぶ薬ではないので除き、
 * 化学療法レジメンの日オーダーはレジメンの適用から出すものなので除く。
 */
export function patientMedicineLines(
  orders: fhir4.ServiceRequest[],
  medicationRequests: fhir4.MedicationRequest[],
): PatientMedicineLine[] {
  const byOrder = new Map<string, fhir4.MedicationRequest[]>();
  for (const request of medicationRequests) {
    for (const { reference } of request.basedOn ?? []) {
      if (reference) byOrder.set(reference, [...(byOrder.get(reference) ?? []), request]);
    }
  }
  return orders.flatMap((order) => {
    const startDate = (order.occurrenceDateTime ?? "").slice(0, 10);
    if (!order.id || !startDate || isRegimenDayOrder(order)) return [];
    const orderId = order.id;
    const seriesId = order.requisition?.value ?? orderId;
    return groupByRp(byOrder.get(`ServiceRequest/${orderId}`) ?? []).flatMap((rp) => {
      const endDate = rpEndDate(startDate, rp) ?? startDate;
      return rp.medicines
        .filter((line) => line.code && !line.promised)
        .map((line) => ({ orderId, seriesId, code: line.code, generic: Boolean(line.generic), startDate, endDate }));
    });
  });
}

/** 薬ごとに 1 行にまとめ、onDate に投与中の薬、最後に出した日の新しい薬の順に並べる。 */
export function patientMedicines(lines: PatientMedicineLine[], onDate: string): PatientMedicine[] {
  const byCode = new Map<string, PatientMedicine & { lastDate: string; endDate: string }>();
  for (const { code, generic, startDate, endDate } of lines) {
    const current = byCode.get(code);
    if (!current) {
      byCode.set(code, { code, generic, lastDate: startDate, endDate });
      continue;
    }
    if (startDate > current.lastDate) current.lastDate = startDate;
    if (endDate > current.endDate) current.endDate = endDate;
  }
  return [...byCode.values()]
    .sort(
      (a, b) =>
        Number(b.endDate >= onDate) - Number(a.endDate >= onDate) || b.lastDate.localeCompare(a.lastDate),
    )
    .map(({ code, generic }) => ({ code, generic }));
}
