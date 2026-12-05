import { addDays } from "../lib/dates";
import type { CauseOrder } from "./adverseEventHelpers";
import { ORDER_KIND_CORE, departmentOrderKindOf, type OrderKind } from "./orderKinds";
import { orderDay } from "./shared";

// 有害事象の原因にする部門オーダーの候補(docs/safety-report-design.md §2.4)。発現日の前に出した
// 処置・手術・輸血などのオーダーを、種別と項目の名前で並べる。

/**
 * 原因に選べる部門オーダーの種別。放射線検査・放射線治療は治療の側の記録モーダルで書くので除く。
 * 算定だけのもの(指導・管理料)と人への依頼(他科依頼・チーム依頼)、指導も除く。
 */
export const CAUSE_ORDER_KINDS: readonly OrderKind[] = [
  "lab-order",
  "micro-order",
  "patho-order",
  "physio-order",
  "endoscopy-order",
  "treatment-order",
  "surgery-order",
  "meal-order",
  "transfusion-order",
  "rehab-order",
  "dialysis-order",
];

/** 発現日からこの日数より前のオーダーは候補にしない。 */
export const CAUSE_ORDER_LOOKBACK_DAYS = 30;

export function causeOrderTypeCodes(): string[] {
  return CAUSE_ORDER_KINDS.map((kind) => ORDER_KIND_CORE[kind].orderType.code);
}

/** 候補を読む期間(発現日の 30 日前から発現日まで)。 */
export function causeOrderRange(onset: string): { from: string; to: string } {
  return { from: addDays(onset, -CAUSE_ORDER_LOOKBACK_DAYS), to: onset };
}

function codeText(sr: fhir4.ServiceRequest): string {
  return sr.code?.text ?? sr.code?.coding?.[0]?.display ?? "";
}

/**
 * オーダーのヘッダと、その項目(ヘッダを basedOn で指す ServiceRequest)から候補を作る。
 * 名前は種別と項目の名前(項目が無ければヘッダの名前)。日付の新しい順。
 */
export function causeOrderCandidates(headers: fhir4.ServiceRequest[], items: fhir4.ServiceRequest[]): CauseOrder[] {
  const itemsByHeader = new Map<string, string[]>();
  for (const item of items) {
    const headerId = item.basedOn?.[0]?.reference?.split("/").pop();
    const text = codeText(item);
    if (!headerId || !text) continue;
    const list = itemsByHeader.get(headerId) ?? [];
    if (!list.includes(text)) list.push(text);
    itemsByHeader.set(headerId, list);
  }
  return headers
    .flatMap((header): CauseOrder[] => {
      const kind = departmentOrderKindOf(header);
      if (!header.id || !kind || !CAUSE_ORDER_KINDS.includes(kind)) return [];
      const names = itemsByHeader.get(header.id) ?? [];
      const content = names.length > 0 ? names.join("、") : codeText(header);
      return [
        {
          orderId: header.id,
          orderType: ORDER_KIND_CORE[kind].orderType.code,
          name: [ORDER_KIND_CORE[kind].label, content].filter(Boolean).join(" "),
          date: orderDay(header),
        },
      ];
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}
