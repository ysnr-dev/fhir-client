// オンライン資格確認の業務コード(別紙5-1 業務コード仕様)。資格確認結果(OQS-IF-002)の
// 項目のうち、保険の登録で選ぶものだけを持つ。見出しの OQSCDnnn はコード識別 ID。

import type { CodeOption } from "./shared";

/** 医療扶助を表す被保険者証区分。 */
export const MEDICAL_ASSISTANCE_CLASSIFICATION = "A1";

/** OQSCD010 被保険者証区分。 */
export const INSURED_CARD_CLASSIFICATIONS: readonly CodeOption[] = [
  { code: "01", display: "被保険者証（一般）" },
  { code: "02", display: "被保険者証（退職）" },
  { code: "03", display: "短期被保険者証（一般）" },
  { code: "04", display: "短期被保険者証（退職）" },
  { code: "05", display: "被保険者資格証明書" },
  { code: "06", display: "特例退職被保険者証" },
  { code: "07", display: "自衛官診療証" },
  { code: MEDICAL_ASSISTANCE_CLASSIFICATION, display: "医療扶助" },
];

/** OQSCD008 資格喪失事由。 */
export const REASONS_OF_LOSS: readonly CodeOption[] = [
  { code: "01", display: "死亡" },
  { code: "02", display: "生活保護受給開始" },
  { code: "03", display: "医療保険等の資格取得" },
  { code: "99", display: "その他" },
];

/** OQSCD015 未就学区分。 */
export const PRESCHOOL_CLASSIFICATIONS: readonly CodeOption[] = [{ code: "1", display: "未就学該当" }];

/** OQSCD011 限度額適用認定証区分。 */
export const LIMIT_CERTIFICATE_CLASSIFICATIONS: readonly CodeOption[] = [
  { code: "01", display: "限度額適用認定証" },
  { code: "02", display: "限度額適用・標準負担額減額認定証" },
  { code: "03", display: "標準負担額減額認定証" },
];

/** OQSCD012 限度額適用認定証適用区分。A は 70 歳未満、B は 70 歳以上。 */
export const LIMIT_CERTIFICATE_FLAGS: readonly CodeOption[] = [
  { code: "A01", display: "ア" },
  { code: "A02", display: "イ" },
  { code: "A03", display: "ウ" },
  { code: "A04", display: "エ" },
  { code: "A05", display: "オ" },
  { code: "A06", display: "オ（境）" },
  { code: "A99", display: "滞納により未設定" },
  { code: "B01", display: "現役並みⅢ" },
  { code: "B02", display: "現役並みⅡ" },
  { code: "B03", display: "現役並みⅠ" },
  { code: "B09", display: "一般Ⅱ" },
  { code: "B10", display: "一般Ⅰ" },
  { code: "B04", display: "一般" },
  { code: "B05", display: "低所得Ⅱ" },
  { code: "B06", display: "低所得Ⅰ" },
  { code: "B07", display: "低所得Ⅰ（老福）" },
  { code: "B08", display: "低所得Ⅰ（境）" },
];

/** OQSCD013 特定疾病療養受療証認定疾病区分。 */
export const SPECIFIC_DISEASE_CATEGORIES: readonly CodeOption[] = [
  { code: "1", display: "人工透析を必要とする慢性腎不全" },
  { code: "2", display: "先天性血液凝固因子障害（第VIII因子、第IX因子）" },
  { code: "3", display: "血液凝固因子製剤の投与に起因するHIV感染症" },
];

/** OQSCD018 医療券・調剤券別。 */
export const TICKET_TYPES: readonly CodeOption[] = [
  { code: "01", display: "医療券" },
  { code: "02", display: "調剤券" },
];

/** OQSCD019 診療別。 */
export const MEDICAL_TREATMENT_TYPES: readonly CodeOption[] = [
  { code: "01", display: "入院" },
  { code: "02", display: "入院外" },
  { code: "03", display: "歯科" },
  { code: "04", display: "調剤" },
  { code: "05", display: "訪問看護" },
];

/** OQSCD020 単独・併用別。 */
export const SINGLE_OR_COMBINED_USES: readonly CodeOption[] = [
  { code: "01", display: "単独" },
  { code: "02", display: "併用" },
];

/** OQSCD021・023・024・025 該当状況(社会保険・感染症法 37 条の 2・後期高齢者医療・都道府県費)。 */
export const APPLICABILITY_STATUSES: readonly CodeOption[] = [
  { code: "01", display: "あり" },
  { code: "02", display: "なし" },
];
