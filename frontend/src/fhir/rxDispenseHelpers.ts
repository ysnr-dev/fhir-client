import { toDateTimeInput, toFhirDateTime } from "./clinicalNoteHelpers";
import { toPackQuantity, type MedicineDoseConversionMap } from "./doseConversionHelpers";
import {
  hasDoseCount,
  hasDoseDays,
  medicationCodeableConcept,
  medicineFromCoding,
  UNITS_OF_MEASURE_SYSTEM,
  type PrescriptionFormValues,
  type RpValues,
} from "./prescriptionHelpers";
import { closeRxInquiryNoticeEntries } from "./rxInquiryHelpers";
import { buildRxTaskUpdate } from "./rxTaskHelpers";

// 調剤結果(MedicationDispense)の組み立て。処方一覧の「調剤登録」(RxDispenseModal)
// から使う。
//
// 処方明細(MedicationRequest)1 件につき MedicationDispense を 1 件作り、
// authorizingPrescription で紐付ける。フォームの値は処方オーダー編集と同じ
// PrescriptionFormValues(parsePrescriptionForm でオーダーから復元したもの)を使い、
// 薬局での銘柄変更・用量変更をそのまま載せる。
//
// 疑義照会は処方医との往復なので通知(Task rx-inquiry、fhir/rxInquiryHelpers.ts)で持つ。
// 進捗の Task.note は、その仕組みを入れる前に調剤登録で書いた照会の記録として読むだけ。

/** 調剤者。未ログインや医療従事者と紐付かないアカウントでは空。 */
export interface RxDispensePerformer {
  practitionerId: string;
  practitionerName: string;
}

/**
 * 調剤の初期値。処方の内容をそのまま写すが、力価(1750 mg)で出たオーダー(化学療法の内服)は
 * 換算マスタで製剤数(錠)に直し、単位も薬価算定単位に差し替える。調剤は製剤数で出すため。
 * 換算できなければ用量を空にして手入力してもらう。
 */
export function dispenseValuesFromOrder(
  values: PrescriptionFormValues,
  conversions: MedicineDoseConversionMap | undefined,
): PrescriptionFormValues {
  return {
    ...values,
    rps: values.rps.map((rp) => ({
      ...rp,
      medicines: rp.medicines.map((med) => {
        if (!med.medicine) return med;
        const code = med.medicine.medicine_code;
        const dose = Number(med.dose);
        const pack = dose > 0 ? toPackQuantity(dose, med.medicine.unit_name ?? "", code, conversions) : null;
        const packUnit = pack?.unit ?? conversions?.packUnits.get(code) ?? med.medicine.unit_name;
        return {
          ...med,
          dose: pack ? String(pack.value) : dose > 0 ? "" : med.dose,
          medicine: { ...med.medicine, unit_name: packUnit },
          potency: med.potency && packUnit === med.medicine.unit_name,
        };
      }),
    })),
  };
}

/**
 * 調剤数量。用量の意味が用法で変わる(処方オーダー登録の入力と同じ):
 * 内服の頓用は 1 回量 × 投与回数、頓用でない内服は 1 日量 × 投与日数、それ以外(外用など)は全量。
 */
function dispenseQuantity(rp: RpValues, dose: number): number {
  const usageCode = rp.usage?.usage_code;
  const times = hasDoseCount(usageCode, rp.usage?.basic_usage_category)
    ? Number(rp.doseCount)
    : hasDoseDays(usageCode, rp.usage?.basic_usage_category)
      ? Number(rp.doseDays)
      : 1;
  const value = dose * (times >= 1 ? times : 1);
  // 0.1 × 3 = 0.30000000000000004 のような浮動小数の端数を落とす。
  return Math.round(value * 1e6) / 1e6;
}

/**
 * 銘柄の変更(代替調剤)かどうか。処方時と違うコードで調剤したら変更。
 * 一般名処方は銘柄の指定がそもそも無いので、どの銘柄で調剤しても「変更」にしない。
 */
function wasSubstituted(
  original: fhir4.MedicationRequest | undefined,
  medicineCode: string,
): boolean {
  const originalMedicine = original ? medicineFromCoding(original) : null;
  if (!originalMedicine || originalMedicine.generic) return false;
  return originalMedicine.medicine_code !== medicineCode;
}

/**
 * 処方医の処方から変えた行か(銘柄・用量・用法・日数・回数)。調剤登録で照合する行を決める。
 * ordered は調剤の初期値(dispenseValuesFromOrder)。
 */
export function isChangedDispenseLine(
  values: PrescriptionFormValues,
  ordered: PrescriptionFormValues,
  rpIndex: number,
  lineIndex: number,
): boolean {
  const [rp, orderedRp] = [values.rps[rpIndex], ordered.rps[rpIndex]];
  const [line, orderedLine] = [rp?.medicines[lineIndex], orderedRp?.medicines[lineIndex]];
  if (!line?.medicine) return false;
  if (!orderedLine?.medicine) return true;
  return (
    line.medicine.medicine_code !== orderedLine.medicine.medicine_code ||
    // 換算できずに空で始まった用量は、処方どおりの量を手で入れるだけなので変更と数えない。
    (orderedLine.dose !== "" && Number(line.dose) !== Number(orderedLine.dose)) ||
    rp.usage?.usage_code !== orderedRp.usage?.usage_code ||
    Number(rp.doseDays) !== Number(orderedRp.doseDays) ||
    Number(rp.doseCount) !== Number(orderedRp.doseCount)
  );
}

/**
 * 調剤結果の transaction Bundle。明細ぶんの MedicationDispense と、調剤済へ進めた
 * Task をまとめて書き込む。疑義照会の回答の通知(answeredNotices)は確認したものとして閉じる。
 */
export function buildRxDispenseBundle(
  values: PrescriptionFormValues,
  order: fhir4.ServiceRequest,
  task: fhir4.Task | undefined,
  originalMedicationRequests: fhir4.MedicationRequest[],
  answeredNotices: fhir4.Task[],
  performer: RxDispensePerformer,
): fhir4.Bundle {
  const now = toFhirDateTime(toDateTimeInput(new Date()));
  const patientReference = order.subject?.reference ?? "";
  const originalById = new Map(
    originalMedicationRequests.map((mr) => [mr.id ?? "", mr] as const),
  );

  const entries: fhir4.BundleEntry[] = [];

  for (const rp of values.rps) {
    for (const medLine of rp.medicines) {
      // parsePrescriptionForm で復元した行なので、id は元の MedicationRequest。
      if (!medLine.id || !medLine.medicine) continue;

      const resource: fhir4.MedicationDispense = {
        resourceType: "MedicationDispense",
        status: "completed",
        medicationCodeableConcept: medicationCodeableConcept(medLine.medicine),
        subject: { reference: patientReference },
        authorizingPrescription: [{ reference: `MedicationRequest/${medLine.id}` }],
        whenHandedOver: now,
        substitution: {
          wasSubstituted: wasSubstituted(originalById.get(medLine.id), medLine.medicine.medicine_code),
        },
      };

      const dose = Number(medLine.dose);
      if (dose > 0) {
        resource.quantity = {
          value: dispenseQuantity(rp, dose),
          ...(medLine.medicine.unit_name ? { unit: medLine.medicine.unit_name } : {}),
        };
      }
      if (rp.usage?.basic_usage_category === "内服" && Number(rp.doseDays) >= 1) {
        resource.daysSupply = {
          value: Number(rp.doseDays),
          unit: "日",
          system: UNITS_OF_MEASURE_SYSTEM,
          code: "d",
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
  }

  // 進捗を調剤済へ。Task はステータスを最初に変えたときに作られるので、まだ無ければ作る。
  const taskResource = buildRxTaskUpdate(task, order, "in-progress");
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

/** 照会の仕組みを入れる前に、調剤登録で Task.note に書いた疑義照会。無ければ空。 */
export function rxTaskQueryNotes(task: fhir4.Task | undefined): string[] {
  return (task?.note ?? []).map((n) => n.text).filter(Boolean);
}
