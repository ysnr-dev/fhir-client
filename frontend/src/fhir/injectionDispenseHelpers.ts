import { toDateTimeInput, toFhirDateTime } from "./clinicalNoteHelpers";
import { isCountableInjectionUnit, toPackQuantity, type MedicineDoseConversionMap } from "./doseConversionHelpers";
import type { LineDose } from "./drugCheckHelpers";
import { groupInjectionByRp } from "./injectionHelpers";
import { buildInjectionTaskUpdate, withInjectionDispenseComments } from "./injectionTaskHelpers";
import { closeRxInquiryNoticeEntries } from "./rxInquiryHelpers";
import { insulinDoseRange, isInsulinMedicine } from "./insulinScaleHelpers";
import {
  ORDER_IN_RP_SYSTEM,
  RP_NUMBER_SYSTEM,
  identifierValue,
  medicationCodeableConcept,
  medicineFromCoding,
} from "./prescriptionHelpers";
import type { Medicine } from "../api/masterClient";

// 注射の払出(MedicationDispense)の組み立て。注射一覧の「払出登録」
// (InjectionDispenseModal)から使う。処方の調剤(rxDispenseHelpers)と同じ考え方:
//
// - 薬剤(MedicationRequest)1 件につき MedicationDispense を 1 件作り、
//   authorizingPrescription で紐付ける
// - 銘柄を変えて出したら substitution.wasSubstituted = true
// - 疑義照会はオーダー全体への記録なので、進捗の Task.note に持たせる
// - 払出済(in-progress)の Task と 1 つの transaction で書く
//
// 処方と違うのは数量の意味。注射は 1 日 1 オーダーで、RP の開始時刻の数だけ施用が
// あるので、払出数量の既定は「投与量 × その日の施用回数」(開始時刻が無ければ 1 回)。
// 瓶・管・袋などは施用のたびに新しく開けるので、1 回ぶんを切り上げてから回数を掛ける。
// インスリンは 1 本を何日も使い回し、その日に出すかは病棟の残りで決まるので、既定を入れない
// (出さなければ 0。0 の行は払出の記録を作らない)。
// 混注の準備(ミキシング)そのものは記録しない — 払い出した薬剤と数量が記録の対象で、
// 誰がいつ混ぜたかは実施記録(施用)側の関心事。

/** 払出者。未ログインや医療従事者と紐付かないアカウントでは空。 */
export interface InjectionDispensePerformer {
  practitionerId: string;
  practitionerName: string;
}

/** 払い出す薬剤 1 行。オーダーの薬剤行から作る。 */
export interface InjectionDispenseLine {
  medicationRequestId: string;
  rpNumber: number;
  orderInRp: number;
  /** 払い出す銘柄。オーダーの銘柄を初期値にし、代替調剤なら選び直す。 */
  medicine: Medicine;
  /** オーダーの銘柄(参考表示と代替判定)。 */
  ordered: { code: string; name: string; dose?: number; unit?: string };
  /** その日の施用回数(RP の開始時刻の数、無ければ 1)。 */
  times: number;
  /** 払出数量。 */
  quantity: string;
  /** 1 本を何回も使い回す薬(インスリン)。払出数量 0 を認める。 */
  reusable: boolean;
}

/** 銘柄を替えた行か。 */
export function isSubstitutedLine(line: InjectionDispenseLine): boolean {
  return line.medicine.medicine_code !== line.ordered.code;
}

/**
 * 用量上限と比べる量。力価や mL で出たオーダーは銘柄を替えても量が変わらないので投与量、
 * 瓶・管などで出たオーダーは替えた銘柄での払出数量から出す。
 */
export function dispenseLineDose(line: InjectionDispenseLine): LineDose | null {
  const { dose, unit } = line.ordered;
  if (!isCountableInjectionUnit(unit)) {
    return dose ? { daily: dose * line.times, single: dose, unit: unit ?? "" } : null;
  }
  const quantity = Number(line.quantity);
  return quantity > 0
    ? { daily: quantity, single: quantity / line.times, unit: line.medicine.unit_name ?? "" }
    : null;
}

/** その日の払出数量の既定。数えられる単位は 1 回ぶんを切り上げる。 */
export function defaultDispenseQuantity(perDose: number, unit: string, times: number): number {
  const single = isCountableInjectionUnit(unit) ? Math.max(1, Math.ceil(perDose - 1e-6)) : perDose;
  return Math.round(single * times * 1e6) / 1e6;
}

/** 払出数量の入力の不備。無ければ null。 */
export function dispenseQuantityError(line: InjectionDispenseLine): string | null {
  const quantity = Number(line.quantity);
  const valid = line.quantity.trim() !== "" && (quantity > 0 || (line.reusable && quantity === 0));
  return valid ? null : `${line.medicine.name}: 払出数量を入力してください。`;
}

/**
 * オーダーの薬剤から払出の初期行を作る。オーダーの銘柄を Medicine 型に起こすのは
 * medicineFromCoding(処方と同じ。コードと名称・単位だけの薄い値)。
 */
export function dispenseLinesFromOrder(
  mrs: fhir4.MedicationRequest[],
  /** 力価で出たオーダー(化学療法)を製剤数に直すための換算マップ。 */
  conversions?: MedicineDoseConversionMap,
): InjectionDispenseLine[] {
  const rps = groupInjectionByRp(mrs);
  const mrByKey = new Map<string, fhir4.MedicationRequest>();
  for (const mr of mrs) {
    const rp = identifierValue(mr, RP_NUMBER_SYSTEM) ?? "0";
    const order = identifierValue(mr, ORDER_IN_RP_SYSTEM) ?? "0";
    mrByKey.set(`${rp}-${order}`, mr);
  }
  return rps.flatMap((rp) => {
    const times = Math.max(1, rp.times.length);
    return rp.medicines.flatMap((med) => {
      const mr = mrByKey.get(`${rp.rpNumber}-${med.orderInRp}`);
      const restored = mr ? medicineFromCoding(mr) : null;
      if (!mr?.id || !restored) return [];
      // スケールのインスリンは施行しうる最大量で数える(足りなくならないように)。
      const dose = med.insulinScale
        ? (insulinDoseRange(med.insulinScale, med.dose ?? null)?.high ?? med.dose ?? 0)
        : (med.dose ?? 0);
      // 払出は製剤数(瓶・袋)で出す。力価(148.75 mg)で出たオーダーは換算マスタで製剤数に
      // 直し、単位も薬価算定単位に差し替える(MedicationDispense.quantity.unit になる)。
      // 換算できなければ数量を空にして手入力してもらう。
      const pack = dose > 0 ? toPackQuantity(dose, med.unit ?? "", med.code, conversions) : null;
      const packUnit = pack?.unit ?? conversions?.packUnits.get(med.code) ?? restored.unit_name;
      const medicine: Medicine = { ...restored, unit_name: packUnit };
      const reusable = isInsulinMedicine({ ...restored, unit_name: med.unit ?? restored.unit_name }, conversions);
      return [
        {
          medicationRequestId: mr.id,
          rpNumber: rp.rpNumber,
          orderInRp: med.orderInRp,
          medicine,
          ordered: { code: med.code, name: med.name, dose: med.dose, unit: med.unit },
          times,
          quantity: pack && !reusable ? String(defaultDispenseQuantity(pack.value, pack.unit, times)) : "",
          reusable,
        },
      ];
    });
  });
}

/**
 * 払出の transaction Bundle。薬剤ぶんの MedicationDispense と、払出済へ進めた
 * Task をまとめて書き込む。comments(RP 番号 → 払出コメント)は Task に持たせる。疑義照会の回答の通知(answeredNotices)は確認したものとして閉じる。
 */
export function buildInjectionDispenseBundle(
  lines: InjectionDispenseLine[],
  order: fhir4.ServiceRequest,
  task: fhir4.Task | undefined,
  answeredNotices: fhir4.Task[],
  performer: InjectionDispensePerformer,
  comments: Map<number, string> = new Map(),
): fhir4.Bundle {
  const now = toFhirDateTime(toDateTimeInput(new Date()));
  const patientReference = order.subject?.reference ?? "";
  const entries: fhir4.BundleEntry[] = [];

  for (const line of lines) {
    // 使い回す薬で新しく出さなかった行は、払い出していないので記録を作らない。
    if (line.reusable && Number(line.quantity) === 0) continue;
    const resource: fhir4.MedicationDispense = {
      resourceType: "MedicationDispense",
      status: "completed",
      medicationCodeableConcept: medicationCodeableConcept(line.medicine),
      subject: { reference: patientReference },
      authorizingPrescription: [{ reference: `MedicationRequest/${line.medicationRequestId}` }],
      whenHandedOver: now,
      substitution: { wasSubstituted: isSubstitutedLine(line) },
    };
    const quantity = Number(line.quantity);
    if (quantity > 0) {
      resource.quantity = {
        value: quantity,
        ...(line.medicine.unit_name ? { unit: line.medicine.unit_name } : {}),
      };
    }
    if (performer.practitionerId) {
      resource.performer = [
        {
          actor: {
            reference: `Practitioner/${performer.practitionerId}`,
            ...(performer.practitionerName ? { display: performer.practitionerName } : {}),
          },
        },
      ];
    }
    entries.push({ resource, request: { method: "POST", url: "MedicationDispense" } });
  }

  // 進捗を払出済へ。Task はステータスを最初に変えたときに作られるので、まだ無ければ作る。
  const taskResource = withInjectionDispenseComments(
    buildInjectionTaskUpdate(task, order, "in-progress"),
    comments,
  );
  entries.push({
    resource: taskResource,
    request: task?.id
      ? { method: "PUT", url: `Task/${task.id}` }
      : { method: "POST", url: "Task" },
  });

  if (performer.practitionerId) {
    entries.push(
      ...closeRxInquiryNoticeEntries(answeredNotices, {
        practitionerId: performer.practitionerId,
        display: performer.practitionerName,
      }),
    );
  }

  return { resourceType: "Bundle", type: "transaction", entry: entries };
}

/** 照会の仕組みを入れる前に、払出登録で Task.note に書いた疑義照会。無ければ空。 */
export function injectionTaskQueryNotes(task: fhir4.Task | undefined): string[] {
  return (task?.note ?? []).map((n) => n.text).filter(Boolean);
}
