// PMH(自治体と医療機関をつなぐ情報連携)の医療費助成情報結果(PMH-IF-002)のコード値。
// 公費・医療費助成の登録で選ぶものだけを持つ。

import type { CodeOption } from "./shared";

/** 所得区分(IncomeSegment)。E 以降は自治体が決めるコードなので、ここには持たない。 */
const INCOME_SEGMENTS: readonly CodeOption[] = [
  { code: "1", display: "該当なし" },
  { code: "2", display: "低所得" },
  { code: "3", display: "低所得Ⅰ" },
  { code: "4", display: "低所得Ⅱ" },
  { code: "5", display: "生活保護" },
  { code: "6", display: "一般" },
  { code: "7", display: "現役並み" },
  { code: "8", display: "現役並みⅠ" },
  { code: "9", display: "現役並みⅡ" },
  { code: "A", display: "現役並みⅢ" },
  { code: "B", display: "市町村民税所得割世帯合計額が235,000円未満" },
  { code: "C", display: "市町村民税所得割世帯合計額が235,000円以上" },
  { code: "D", display: "市町村民税所得割非課税世帯" },
];

/** 小児慢性・難病の階層区分。所得区分と同じ項目に、別のコード表で入る。 */
const HIERARCHY_SEGMENTS: readonly CodeOption[] = [
  { code: "1", display: "生活保護" },
  { code: "2", display: "低所得1（市町村民税非課税）" },
  { code: "3", display: "低所得2（市町村民税非課税）" },
  { code: "4", display: "一般所得1（市町村民税課税以上7.1万未満）" },
  { code: "5", display: "一般所得2（市町村民税7.1万以上25.1万未満）" },
  { code: "6", display: "上位所得（市町村民税25.1万以上）" },
];

/** 階層区分を使う制度の法別番号(小児慢性 52・難病 54)。 */
const HIERARCHY_LAW_NUMBERS = ["52", "54"];

/** 所得区分を階層区分のコード表で持つ制度か。公費負担者番号の法別番号(先頭 2 桁)で決まる。 */
export function usesHierarchySegments(insurerNumber: string): boolean {
  return HIERARCHY_LAW_NUMBERS.includes(insurerNumber.trim().slice(0, 2));
}

/** 所得区分の選択肢。公費負担者番号の法別番号(先頭 2 桁)でコード表が決まる。 */
export function incomeSegmentsOf(insurerNumber: string): readonly CodeOption[] {
  return usesHierarchySegments(insurerNumber) ? HIERARCHY_SEGMENTS : INCOME_SEGMENTS;
}

/** 指定医療機関情報(DesignatedMedicalInstitution)。 */
export const DESIGNATED_INSTITUTION_STATUSES: readonly CodeOption[] = [
  { code: "0", display: "不明" },
  { code: "1", display: "該当" },
  { code: "2", display: "非該当" },
];

/** 常に償還払い(IsAlwaysReimbursement)。 */
export const ALWAYS_REIMBURSEMENT_FLAGS: readonly CodeOption[] = [
  { code: "0", display: "非該当" },
  { code: "1", display: "該当" },
];

/** 自己負担上限額種別またぎの合算・自己負担上限額に関する未記載の条件。 */
export const PRESENCE_FLAGS: readonly CodeOption[] = [
  { code: "0", display: "なし" },
  { code: "1", display: "あり" },
];

/** 自己負担上限額種別(Type)。 */
export const MAX_COPAYMENT_TYPES: readonly CodeOption[] = [
  { code: "01", display: "医科歯科入外合算" },
  { code: "02", display: "医科歯科入院" },
  { code: "03", display: "医科歯科外来" },
  { code: "04", display: "薬局" },
  { code: "05", display: "医科入外合算" },
  { code: "06", display: "医科入院" },
  { code: "07", display: "医科外来" },
  { code: "08", display: "歯科入外合算" },
  { code: "09", display: "歯科入院" },
  { code: "10", display: "歯科外来" },
  { code: "21", display: "訪問看護" },
  { code: "22", display: "柔整" },
  { code: "23", display: "あはき" },
];

/** 負担定義(BurdenDefinition)。 */
export const BURDEN_DEFINITIONS: readonly CodeOption[] = [
  { code: "1", display: "総医療費に対する上限" },
  { code: "2", display: "一部負担金に対する上限" },
];

/** 初診のみ適用(IsForFirstVisitOnly)。 */
export const FIRST_VISIT_ONLY_FLAGS: readonly CodeOption[] = [
  { code: "0", display: "考慮しない" },
  { code: "1", display: "初診時のみ" },
];

/** 食事療養費負担(DietaryTherapyCostBurden)。 */
export const DIETARY_COST_BURDENS: readonly CodeOption[] = [
  { code: "1", display: "患者負担なし" },
  { code: "2", display: "患者負担あり（半額）" },
  { code: "3", display: "患者負担あり（全額）" },
];
