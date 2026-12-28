import {
  PATHWAY_EXT,
  PATHWAY_LEVEL_SYSTEM,
  pathwayCodeOf,
} from "./pathwayApplyHelpers";
import {
  ACHIEVEMENT_SYSTEM,
  EVALUATION_ITEM_SYSTEM,
  FREE_TEXT_CODE,
  achievementLabel,
  recordNoOf,
  type Achievement,
} from "./pathwayEvaluationHelpers";
import { eventDayStepLabel } from "./pathwayHelpers";
import { varianceReasonOfObservation } from "./pathwayVarianceReasonHelpers";

// カルテのタイムラインに出す「パス評価」のカード。記載(S/O/A/P・自由記載・コメント)のある
// アウトカムの評価だけを、どのパスのどの病日のどのアウトカムかと一緒にカードの形にする。
// React に依存しない。設計は docs/clinical-pathway-design.md §6(カルテのカード)。

export interface PathwayEvaluationCard {
  observation: fhir4.Observation;
  /** 適用(木の根)の CarePlan の id と、パスのコード・名前。 */
  applyId: string;
  pathwayCode: string;
  pathwayTitle: string;
  /** 病日の CarePlan の id・見出し(「病日 3 術後1日目」)・日付。 */
  eventId: string;
  eventLabel: string;
  eventDate: string;
  unitName: string;
  achievement: Achievement | "";
  achievementLabel: string;
  /** 未達成の理由の名称。無ければ空。 */
  varianceReason: string;
  /** SOAP のうち書いた欄(書いていない欄は含まない)。 */
  soap: { code: "S" | "O" | "A" | "P"; text: string }[];
  freeText: string;
  comment: string;
  performerName: string;
  recordedAt: string;
}

function levelOf(carePlan: fhir4.CarePlan): string {
  return (
    carePlan.category?.flatMap((c) => c.coding ?? []).find((c) => c.system === PATHWAY_LEVEL_SYSTEM)?.code ?? ""
  );
}

function refId(reference: string | undefined): string {
  return reference?.split("/").pop() ?? "";
}

type EvaluationContent = Pick<
  PathwayEvaluationCard,
  | "observation"
  | "achievement"
  | "achievementLabel"
  | "varianceReason"
  | "soap"
  | "freeText"
  | "comment"
  | "performerName"
  | "recordedAt"
>;

/** 評価の Observation そのものから読める部分(判定・記載・記録者)。 */
function evaluationContent(observation: fhir4.Observation): EvaluationContent {
  const soap: PathwayEvaluationCard["soap"] = [];
  // 病日の総合評価は本文を valueString に持つ(アウトカムの自由記載は component)。
  let freeText = observation.valueString?.trim() ?? "";
  for (const component of observation.component ?? []) {
    const code = component.code?.coding?.find((c) => c.system === EVALUATION_ITEM_SYSTEM)?.code;
    const text = component.valueString?.trim() ?? "";
    if (!text) continue;
    if (code === "S" || code === "O" || code === "A" || code === "P") soap.push({ code, text });
    if (code === FREE_TEXT_CODE) freeText = text;
  }
  const achievement = (observation.valueCodeableConcept?.coding?.find((c) => c.system === ACHIEVEMENT_SYSTEM)?.code ??
    "") as Achievement | "";
  const order = { S: 0, O: 1, A: 2, P: 3 };
  return {
    observation,
    achievement,
    achievementLabel: achievementLabel(achievement),
    varianceReason: varianceReasonOfObservation(observation)?.name ?? "",
    soap: soap.sort((a, b) => order[a.code] - order[b.code]),
    freeText,
    comment: observation.note?.[0]?.text?.trim() ?? "",
    performerName: observation.performer?.[0]?.display ?? "",
    recordedAt: observation.effectiveDateTime ?? "",
  };
}

/** カードの評価を別の版の Observation に差し替える(病日・ユニットなどの位置はそのまま)。 */
export function withEvaluationObservation(
  card: PathwayEvaluationCard,
  observation: fhir4.Observation,
): PathwayEvaluationCard {
  return { ...card, ...evaluationContent(observation) };
}

function writingKey(content: EvaluationContent): string {
  return JSON.stringify([content.soap, content.freeText, content.comment]);
}

/**
 * 評価の Observation(判定)と、その OAT ユニット・祖先(病日・適用)の CarePlan からカードを組む。
 * ［決定］記載の無い評価(達成状態だけ)は出さない。達成状態の推移はパスタブで読むもので、カルテに
 * 1 件ずつ並べると診療記録が埋もれるため。
 * ［決定］同じ OAT ユニットの直前の記録と記載が同じ評価も出さない(達成状態だけ記録し直したときにカードが重ならない。
 * 記録ごとの Observation は残す。設計 §7.16)。
 */
export function buildPathwayEvaluationCards(
  observations: fhir4.Observation[],
  carePlans: fhir4.CarePlan[],
): PathwayEvaluationCard[] {
  const byId = new Map(carePlans.filter((cp) => cp.id).map((cp) => [cp.id as string, cp]));
  const cards: PathwayEvaluationCard[] = [];
  // 同じ対象(basedOn)の評価を記録順に並べ、直前の記録と記載を比べる。
  const ordered = [...observations].sort(
    (a, b) =>
      refId(a.basedOn?.[0]?.reference).localeCompare(refId(b.basedOn?.[0]?.reference)) ||
      recordNoOf(a) - recordNoOf(b) ||
      (a.effectiveDateTime ?? "").localeCompare(b.effectiveDateTime ?? ""),
  );
  const previousWriting = new Map<string, string>();
  for (const observation of ordered) {
    const content = evaluationContent(observation);
    const targetId = refId(observation.basedOn?.[0]?.reference);
    const key = writingKey(content);
    const sameAsPrevious = previousWriting.get(targetId) === key;
    previousWriting.set(targetId, key);
    if (content.soap.length === 0 && !content.freeText && !content.comment) continue;
    if (sameAsPrevious) continue;

    const target = byId.get(refId(observation.basedOn?.[0]?.reference));
    if (!target) continue;
    const level = levelOf(target);
    if (level !== "oat-unit" && level !== "event") continue;
    // 病日の総合評価は病日の CarePlan を指し、アウトカムの評価は OAT ユニットを指す(祖先は partOf に全部ある)。
    const unit = level === "oat-unit" ? target : null;
    const event = unit ? byId.get(refId(unit.partOf?.at(-1)?.reference)) : target;
    const apply = byId.get(refId((unit ?? target).partOf?.[0]?.reference));
    if (!apply || !event) continue;

    const elapsedDays = event.extension?.find((e) => e.url === PATHWAY_EXT.eventElapsedDays)?.valueInteger ?? 0;
    const pathStep = event.extension?.find((e) => e.url === PATHWAY_EXT.pathStep)?.valueInteger ?? 1;
    const pathStepName = event.extension?.find((e) => e.url === PATHWAY_EXT.pathStepName)?.valueString ?? "";
    cards.push({
      ...content,
      applyId: apply.id ?? "",
      pathwayCode: pathwayCodeOf(apply),
      pathwayTitle: apply.title ?? "",
      eventId: event.id ?? "",
      eventLabel: `病日 ${elapsedDays} ${eventDayStepLabel(elapsedDays, event.title, pathStep, pathStepName)}`,
      eventDate: event.period?.start ?? "",
      unitName: unit ? (unit.title ?? observation.code?.text ?? "") : "総合評価",
    });
  }
  return cards;
}
