import { localDay } from "../lib/dates";
import { departmentOf } from "./orderHeader";
import {
  entryLabel,
  isRadServiceRequest,
  orderEntries,
  radOrderItemRequests,
  radOrderItems,
  type RadOrderItemLine,
} from "./radOrderHelpers";
import {
  DOSE_FIELD_LIST,
  doseFieldsForModalities,
  doseKeyOf,
  radRetakeReasonCode,
  type DoseField,
  type DoseKey,
} from "./radResultHelpers";
import { conceptLabel, quantityLabel, referenceIdOfType } from "./shared";

// 放射線検査の実施 1 回を 1 行にした記録。患者ごとの線量履歴・施設の線量集計・照射録が
// 同じ行から組む(docs/rad-result-design.md §8)。

/** 実施記録の期間読み(api/queries/performExtract)の結果のうち、ここで使う部分。 */
export interface RadPerformSource {
  hubs: fhir4.Procedure[];
  administrations: Map<string, fhir4.MedicationAdministration[]>;
  observations: Map<string, fhir4.Observation[]>;
  serviceRequests: fhir4.ServiceRequest[];
  patients: Map<string, fhir4.Patient>;
}

export interface RadPerformRecord {
  /** ハブの Procedure id。 */
  id: string;
  orderId: string;
  patient?: fhir4.Patient;
  /** 実施日時(FHIR の dateTime)。 */
  performedAt: string;
  /** 実施日(施設の暦)。 */
  day: string;
  performerName: string;
  /** 指示した医師(オーダーの依頼医)と依頼科。 */
  requesterName: string;
  departmentName: string;
  locationId: string;
  locationName: string;
  /** 再撮影の理由コード。再撮影が無ければ空。 */
  retakeReasonCode: string;
  /** 撮影項目(セットの構成項目を含む平坦な一覧)。 */
  items: RadOrderItemLine[];
  /** 撮影内容の表示(モダリティ + 項目名)。 */
  itemLabels: string[];
  modalityCodes: string[];
  doses: Partial<Record<DoseKey, number>>;
  /** 造影剤。「イオパミロン注300 100mL」の形。 */
  contrasts: string[];
}

/** 実施記録の期間読みの結果を、実施 1 回 1 行(新しい順)にする。 */
export function radPerformRecords(source: RadPerformSource): RadPerformRecord[] {
  const headers = new Map<string, fhir4.ServiceRequest>();
  for (const request of source.serviceRequests) {
    if (request.id && isRadServiceRequest(request) && !request.basedOn?.length) {
      headers.set(request.id, request);
    }
  }

  const records = source.hubs.map((hub): RadPerformRecord => {
    const hubId = hub.id ?? "";
    const orderId =
      (hub.basedOn ?? [])
        .map((reference) => referenceIdOfType(reference.reference, "ServiceRequest"))
        .find(Boolean) ?? "";
    const order = headers.get(orderId);
    const items = order
      ? radOrderItems(order, radOrderItemRequests(source.serviceRequests, orderId))
      : [];

    const doses: Partial<Record<DoseKey, number>> = {};
    for (const observation of source.observations.get(hubId) ?? []) {
      const key = doseKeyOf(observation);
      const value = observation.valueQuantity?.value;
      if (key && typeof value === "number") doses[key] = value;
    }

    const performedAt = hub.performedDateTime ?? hub.performedPeriod?.start ?? "";
    return {
      id: hubId,
      orderId,
      patient: source.patients.get(hub.subject?.reference?.split("/").pop() ?? ""),
      performedAt,
      day: performedAt ? localDay(performedAt) : "",
      performerName: hub.performer?.[0]?.actor?.display ?? "",
      requesterName: order?.requester?.display ?? "",
      departmentName: order ? departmentOf(order).departmentName : "",
      locationId: referenceIdOfType(hub.location?.reference, "Location"),
      locationName: hub.location?.display ?? "",
      retakeReasonCode: radRetakeReasonCode(hub),
      items,
      itemLabels: orderEntries(items).map(entryLabel),
      modalityCodes: [...new Set(items.map((item) => item.modalityCode).filter(Boolean))],
      doses,
      contrasts: (source.administrations.get(hubId) ?? [])
        .map((administration) =>
          [
            conceptLabel(administration.medicationCodeableConcept),
            quantityLabel(administration.dosage?.dose),
          ]
            .filter(Boolean)
            .join(" "),
        )
        .filter(Boolean),
    };
  });

  return records.sort((a, b) => b.performedAt.localeCompare(a.performedAt));
}

/** 線量を 1 つでも記録している実施か。 */
export function hasDose(record: RadPerformRecord): boolean {
  return Object.keys(record.doses).length > 0;
}

/** 線量の欄が出る検査(CT・血管撮影・透視・核医学)の実施か。 */
export function expectsDose(record: RadPerformRecord): boolean {
  return doseFieldsForModalities(record.modalityCodes).length > 0;
}

/** 記録のどれかに値がある線量項目(定義順)。表の列を必要なぶんだけにする。 */
export function doseFieldsIn(records: RadPerformRecord[]): DoseField[] {
  return DOSE_FIELD_LIST.filter((field) => records.some((record) => record.doses[field.key] != null));
}

/** 線量項目ごとの合計。患者の期間累積に使う。 */
export function doseTotals(records: RadPerformRecord[]): Partial<Record<DoseKey, number>> {
  const totals: Partial<Record<DoseKey, number>> = {};
  for (const record of records) {
    for (const [key, value] of Object.entries(record.doses) as [DoseKey, number][]) {
      totals[key] = (totals[key] ?? 0) + value;
    }
  }
  return totals;
}

/** 線量の表示。小数は 2 桁までで、末尾の 0 は出さない。 */
export function doseValueLabel(value: number | undefined): string {
  return value == null ? "" : String(Math.round(value * 100) / 100);
}

// ---- 施設の線量集計 ----

/** 撮影項目マスタの診断参考レベル(DRL)の列。線量項目と 1 対 1。 */
export const DRL_COLUMN_BY_DOSE = {
  ctdivol: "drl_ctdivol",
  dlp: "drl_dlp",
  dap: "drl_dap",
  "fluoroscopy-time": "drl_fluoroscopy_time",
  activity: "drl_activity",
} as const satisfies Record<DoseKey, string>;

/** 撮影項目コード → 線量項目ごとの DRL。 */
export type DrlByItemCode = Map<string, Partial<Record<DoseKey, number>>>;

export interface RadDoseStatRow {
  key: string;
  itemLabel: string;
  field: DoseField;
  count: number;
  median: number;
  /** 75 パーセンタイル。 */
  p75: number;
  max: number;
  /** 診断参考レベル。マスタに無ければ undefined。 */
  drl?: number;
  /** 中央値が DRL を超えている。 */
  exceeded: boolean;
}

/** 並べた値の p 分位(線形補間)。 */
function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

/**
 * 撮影内容 × 線量項目ごとの分布。DRL は「標準的な体格の患者の中央値」と比べる目安なので、
 * 中央値が超えた行に印を付ける(1 件ごとの超過は見ない)。
 *
 * 複数の撮影項目を 1 オーダーで撮った実施は、線量を項目に按分できないので、その組み合わせを
 * 1 つの撮影内容として数える(DRL は項目が 1 つのときだけ当てる)。
 */
export function radDoseStats(records: RadPerformRecord[], drls: DrlByItemCode): RadDoseStatRow[] {
  const groups = new Map<string, { label: string; itemCode: string; values: Map<DoseKey, number[]> }>();
  for (const record of records) {
    if (!hasDose(record)) continue;
    const codes = record.items.filter((item) => !item.parentCode).map((item) => item.code);
    const key = codes.join("+") || record.itemLabels.join("、");
    let group = groups.get(key);
    if (!group) {
      group = {
        label: record.itemLabels.join("、") || "撮影項目なし",
        itemCode: codes.length === 1 ? codes[0] : "",
        values: new Map(),
      };
      groups.set(key, group);
    }
    for (const [doseKey, value] of Object.entries(record.doses) as [DoseKey, number][]) {
      const list = group.values.get(doseKey);
      if (list) list.push(value);
      else group.values.set(doseKey, [value]);
    }
  }

  const rows: RadDoseStatRow[] = [];
  for (const [key, group] of groups) {
    for (const field of DOSE_FIELD_LIST) {
      const values = group.values.get(field.key);
      if (!values?.length) continue;
      const sorted = [...values].sort((a, b) => a - b);
      const median = quantile(sorted, 0.5);
      const drl = drls.get(group.itemCode)?.[field.key];
      rows.push({
        key: `${key}/${field.key}`,
        itemLabel: group.label,
        field,
        count: sorted.length,
        median,
        p75: quantile(sorted, 0.75),
        max: sorted[sorted.length - 1],
        drl,
        exceeded: drl != null && median > drl,
      });
    }
  }
  return rows.sort((a, b) => a.itemLabel.localeCompare(b.itemLabel, "ja"));
}

/** 理由コードごとの再撮影の件数。 */
export function retakeCounts(records: RadPerformRecord[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of records) {
    if (!record.retakeReasonCode) continue;
    counts.set(record.retakeReasonCode, (counts.get(record.retakeReasonCode) ?? 0) + 1);
  }
  return counts;
}
