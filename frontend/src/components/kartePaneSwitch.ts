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

// 対象が切り替わったらフォームを作り直すためのキー。各フォームは初期値を useState の
// 初期値としてのみ読むため、同じ種類の別リソースへ切り替えるにはリマウントが要る。
export function kartePaneKey(state: KartePaneState): string {
  if (isOrderEditState(state)) return `${state.kind}:${state.srId}`;
  // 別のプロブレムを選んで登録し直したときに初期値を反映させる(選択を変えただけでは
  // state が変わらないので、入力中のフォームが勝手に作り直されることはない)。
  // 食事は暦の別の日を押したときも開始日が変わるので、日付もキーに入れる。
  if (isOrderCreateState(state)) {
    return `${state.kind}:${state.sourceSrId ?? ""}:${state.problem?.conditionId ?? ""}:${state.startDate ?? ""}:${state.teamId ?? ""}`;
  }
  switch (state.kind) {
    case "note-edit":
    case "summary-edit":
    case "nursing-summary-edit":
      return `${state.kind}:${state.noteId}`;
    case "nursing-summary-create":
    case "admission-plan-create":
      return `${state.kind}:${state.encounterId ?? ""}`;
    case "summary-create":
    case "dpc-form1-create":
      return `${state.kind}:${state.encounterId ?? ""}`;
    case "intake-review":
      return `${state.kind}:${state.responseId}`;
    case "dpc-form1-edit":
      return `${state.kind}:${state.responseId}`;
    case "prescription-edit":
    case "injection-edit":
      return `${state.kind}:${state.srId}`;
    case "qr-edit":
      return `${state.kind}:${state.qrId}`;
    case "nursing-problem-edit":
      return `${state.kind}:${state.carePlanId}`;
    case "nursing-problem-create":
      return `${state.kind}:${state.entry}`;
    case "nursing-profile":
      return `${state.kind}:${state.encounterId ?? ""}:${state.templateUrl ?? ""}`;
    case "appointment-reschedule":
      return `${state.kind}:${state.appointmentId}`;
    case "vital-edit":
      return `${state.kind}:${state.entryId}`;
    case "line-drain-edit":
    case "implant-edit":
      return `${state.kind}:${state.procedureId}`;
    case "adverse-event-edit":
      return `${state.kind}:${state.observationId}`;
    // 別のセットを選び直したらフォームを作り直す(初期値は初回描画時のみ反映される)。
    case "order-set":
      return `${state.kind}:${state.setId ?? ""}:${state.problem?.conditionId ?? ""}`;
    case "regimen-apply":
      return `${state.kind}:${state.regimenId ?? ""}:${state.problem?.conditionId ?? ""}`;
    case "pathway-apply":
      return `${state.kind}:${state.pathwayId ?? ""}`;
    case "regimen-header":
      return `${state.kind}:${state.regimenSrId}`;
    case "prescription-create":
      return `${state.kind}:${state.sourceSrId ?? ""}:${state.problem?.conditionId ?? ""}:${(state.broughtIds ?? []).join(",")}:${state.startDate ?? ""}`;
    // 注射は暦の別の日を押したときも初期値(開始日)が変わるので、日付もキーに入れる。
    case "injection-create":
      return `${state.kind}:${state.sourceSrId ?? ""}:${state.problem?.conditionId ?? ""}:${state.startDate ?? ""}:${state.endDate ?? ""}`;
    case "qr-create":
      return `${state.kind}:${state.problem?.conditionId ?? ""}:${state.templateCanonical ?? ""}:${state.encounterId ?? ""}:${state.startDate ?? ""}`;
    case "note-create":
    case "vital-create":
      return `${state.kind}:${state.problem?.conditionId ?? ""}:${state.startDate ?? ""}`;
    case "line-drain-create":
    case "implant-create":
    case "immunization-create":
    case "adverse-event-create":
      return `${state.kind}:${state.startDate ?? ""}`;
    case "appointment-create":
    case "nursing-order-create":
      return `${state.kind}:${state.problem?.conditionId ?? ""}`;
    default:
      return state.kind;
  }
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
