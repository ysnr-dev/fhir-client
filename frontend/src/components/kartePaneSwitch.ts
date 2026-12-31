import type { ProblemRef } from "../fhir/conditionHelpers";
import { isOrderKind, type OrderKind } from "../fhir/orderKinds";
import { guardUnsaved } from "../unsavedGuard";
import type { KartePaneState } from "./KarteRightPane";

/**
 * 部門オーダー(fhir/orderKinds.ts の種別)の登録。DO(sourceSrId あり)では対象プロブレムも
 * DO 元から引き継ぐので problem は使わない。startDate は食事の暦・マトリックスビューで選んだ日。
 */
export interface OrderCreateState {
  kind: `${OrderKind}-create`;
  sourceSrId?: string;
  problem?: ProblemRef;
  startDate?: string;
  /** チーム依頼の宛先を選択済みで開く(スクリーニング一覧・褥瘡管理からのリンク)。 */
  teamId?: string;
}

export interface OrderEditState {
  kind: `${OrderKind}-edit`;
  srId: string;
}

export function isOrderCreateState(state: KartePaneState): state is OrderCreateState {
  return state.kind.endsWith("-create") && isOrderKind(state.kind.slice(0, -"-create".length));
}

export function isOrderEditState(state: KartePaneState): state is OrderEditState {
  return state.kind.endsWith("-edit") && isOrderKind(state.kind.slice(0, -"-edit".length));
}

/**
 * 対象が切り替わったらフォームを作り直すためのキー。各フォームは初期値を useState の初期値としてのみ
 * 読むため、同じ種類の別の対象へ切り替えるにはリマウントが要る(作り直さないと、前の対象の入力を
 * 次の対象に保存してしまう)。state の項目はすべてキーに入れ、フォームの対象を変えないものだけを除く。
 */
export function kartePaneKey(state: KartePaneState): string {
  const target = Object.entries(state)
    // 開いておくタブは表示の初期値で、対象は変わらない。
    .filter(([name, value]) => name !== "tab" && value !== undefined)
    // プロブレムの表示名は、同じ病名でも開く入口によって無いことがある。
    .map(([name, value]) => [name, name === "problem" ? (value as ProblemRef).conditionId : value])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify(target);
}

/**
 * 右ペインのフォームを next に替える。書きかけがあれば確かめてから替える。
 * 開いているものと同じ(フォームが作り直されない)なら、書きかけは残るので確かめない。
 */
export function switchKartePane(
  current: KartePaneState,
  next: KartePaneState,
  apply: (next: KartePaneState) => void,
) {
  if (kartePaneKey(current) === kartePaneKey(next)) apply(next);
  else guardUnsaved(() => apply(next));
}
