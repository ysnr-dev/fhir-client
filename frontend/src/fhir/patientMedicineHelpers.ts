import type { Medicine } from "../api/masterClient";
import { rpEndDate } from "./medicationScheduleHelpers";
import { ingredientKey } from "./medicationSafetyHelpers";
import { isRegimenDayOrder } from "./orderHeader";
import { groupByRp } from "./prescriptionHelpers";

// 患者に出した処方・注射の薬。医薬品を選ぶモーダルが検索の前に並べる「患者の薬」と、
// 用法を選ぶモーダルが先頭に並べる「患者の用法」にまとめる。

/** オーダー 1 件の薬 1 剤。 */
export interface PatientMedicineLine {
  orderId: string;
  /** 注射の連日の束ね(無ければオーダーの id)。 */
  seriesId: string;
  /** レセ電コード、一般名処方なら一般名処方コード。 */
  code: string;
  name: string;
  yjCode?: string;
  generic: boolean;
  /** 処方の用法コード。 */
  usageCode?: string;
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
        .map((line) => ({
          orderId,
          seriesId,
          code: line.code,
          name: line.name,
          yjCode: line.yjCode,
          generic: Boolean(line.generic),
          usageCode: rp.usageCode,
          startDate,
          endDate,
        }));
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

export interface PatientUsage {
  usageCode: string;
  /** 選ぼうとしている薬(成分が同じ薬を含む)を、onDate までで最後にこの用法で出した日。前回の用法でなければ空。 */
  previousDate: string;
  /** onDate にこの用法で投与中の薬の名前。 */
  activeMedicines: string[];
}

function isSameIngredient(line: PatientMedicineLine, medicine: Medicine): boolean {
  if (line.code === medicine.medicine_code) return true;
  const key = ingredientKey(medicine);
  return key !== null && key === ingredientKey({ yj_code: line.yjCode, medicine_code: line.code, generic: line.generic });
}

/** 患者の用法。medicines を前回出した用法、onDate に投与中の薬の多い用法の順に並べる。 */
export function patientUsages(lines: PatientMedicineLine[], medicines: Medicine[], onDate: string): PatientUsage[] {
  const byUsage = new Map<string, { previousDate: string; active: Map<string, string> }>();
  const entryOf = (usageCode: string) => {
    const entry = byUsage.get(usageCode) ?? { previousDate: "", active: new Map<string, string>() };
    byUsage.set(usageCode, entry);
    return entry;
  };
  for (const medicine of medicines) {
    const own = lines.filter(
      (line) => line.usageCode && line.startDate <= onDate && isSameIngredient(line, medicine),
    );
    const lastDate = own.reduce((last, line) => (line.startDate > last ? line.startDate : last), "");
    for (const line of own) {
      if (line.usageCode && line.startDate === lastDate) entryOf(line.usageCode).previousDate = lastDate;
    }
  }
  for (const line of lines) {
    if (line.usageCode && line.startDate <= onDate && onDate <= line.endDate) {
      entryOf(line.usageCode).active.set(line.code, line.name);
    }
  }
  return [...byUsage]
    .map(([usageCode, { previousDate, active }]) => ({ usageCode, previousDate, activeMedicines: [...active.values()] }))
    .sort(
      (a, b) =>
        Number(Boolean(b.previousDate)) - Number(Boolean(a.previousDate)) ||
        b.activeMedicines.length - a.activeMedicines.length,
    );
}
