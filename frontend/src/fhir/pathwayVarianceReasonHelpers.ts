// クリニカルパスのバリアンスの理由。施設のマスタ(理由)と固定の大分類から 1 つ選び、評価の Observation・
// アウトカムの Goal・適用の Goal(中止)にコードで残す。React に依存しない。
// 設計は docs/clinical-pathway-design.md §7.20。
//
//   Observation(評価)  component(code = variance-reason)の valueCodeableConcept
//   Goal               拡張 pathway-variance-reason の valueCodeableConcept、statusReason = 理由の名称
//
// ［決定］大分類は記録した時点のものをコードに添える(マスタの分類を直しても過去の集計は変わらない)。

export const PATHWAY_VARIANCE_REASON_SYSTEM = "http://fhir-client.local/CodeSystem/pathway-variance-reason";
export const PATHWAY_VARIANCE_CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/pathway-variance-category";
export const PATHWAY_VARIANCE_REASON_EXT_URL =
  "http://fhir-client.local/StructureDefinition/pathway-variance-reason";
/** 評価の Observation の component のコード(ePath の評価項目区分に無いので自前の体系)。 */
const VARIANCE_ITEM_SYSTEM = "http://fhir-client.local/CodeSystem/pathway-evaluation-item";
const VARIANCE_ITEM_CODE = "variance-reason";

/** 集計の軸になる大分類。backend の Master::PathwayVarianceReason::CATEGORIES と同じ並び。 */
export const VARIANCE_CATEGORY_OPTIONS: { code: string; display: string }[] = [
  { code: "patient", display: "患者" },
  { code: "staff", display: "医療者" },
  { code: "system", display: "病院システム" },
  { code: "social", display: "社会" },
];

export function varianceCategoryLabel(code: string): string {
  return VARIANCE_CATEGORY_OPTIONS.find((o) => o.code === code)?.display ?? "";
}

/** 選んだ理由(マスタの 1 行のうち記録に残すもの)。 */
export interface PathwayVarianceReasonRef {
  code: string;
  name: string;
  category: string;
}

function reasonConcept(reason: PathwayVarianceReasonRef): fhir4.CodeableConcept {
  const categoryLabel = varianceCategoryLabel(reason.category);
  return {
    coding: [
      { system: PATHWAY_VARIANCE_REASON_SYSTEM, code: reason.code, display: reason.name },
      ...(categoryLabel
        ? [{ system: PATHWAY_VARIANCE_CATEGORY_SYSTEM, code: reason.category, display: categoryLabel }]
        : []),
    ],
    text: reason.name,
  };
}

function reasonOfConcept(concept: fhir4.CodeableConcept | undefined): PathwayVarianceReasonRef | null {
  const coding = concept?.coding?.find((c) => c.system === PATHWAY_VARIANCE_REASON_SYSTEM);
  if (!coding?.code) return null;
  return {
    code: coding.code,
    name: coding.display ?? concept?.text ?? coding.code,
    category: concept?.coding?.find((c) => c.system === PATHWAY_VARIANCE_CATEGORY_SYSTEM)?.code ?? "",
  };
}

export function varianceReasonComponent(reason: PathwayVarianceReasonRef): fhir4.ObservationComponent {
  return {
    code: { coding: [{ system: VARIANCE_ITEM_SYSTEM, code: VARIANCE_ITEM_CODE, display: "バリアンスの理由" }] },
    valueCodeableConcept: reasonConcept(reason),
  };
}

export function varianceReasonOfObservation(
  observation: fhir4.Observation | null | undefined,
): PathwayVarianceReasonRef | null {
  const component = observation?.component?.find((c) =>
    c.code?.coding?.some((coding) => coding.system === VARIANCE_ITEM_SYSTEM && coding.code === VARIANCE_ITEM_CODE),
  );
  return reasonOfConcept(component?.valueCodeableConcept);
}

/** Goal の理由を差し替える。null なら前の理由を消す。ほかの拡張は残す。 */
export function withGoalVarianceReason(goal: fhir4.Goal, reason: PathwayVarianceReasonRef | null): fhir4.Goal {
  const extension = [
    ...(goal.extension ?? []).filter((e) => e.url !== PATHWAY_VARIANCE_REASON_EXT_URL),
    ...(reason ? [{ url: PATHWAY_VARIANCE_REASON_EXT_URL, valueCodeableConcept: reasonConcept(reason) }] : []),
  ];
  const next: fhir4.Goal = { ...goal, extension, statusReason: reason?.name };
  if (extension.length === 0) delete next.extension;
  if (!reason) delete next.statusReason;
  return next;
}

export function varianceReasonOfGoal(goal: fhir4.Goal | null | undefined): PathwayVarianceReasonRef | null {
  return reasonOfConcept(
    goal?.extension?.find((e) => e.url === PATHWAY_VARIANCE_REASON_EXT_URL)?.valueCodeableConcept,
  );
}

export interface VarianceReasonGroup {
  label: string;
  reasons: PathwayVarianceReasonRef[];
}

/**
 * 選択欄の並び(大分類ごと。空の大分類は出さない)。記録済みの理由がマスタで無効・削除になっていても
 * 選択が消えないように、今の値を足して出す。
 */
export function varianceReasonGroups(
  options: PathwayVarianceReasonRef[],
  current: PathwayVarianceReasonRef | null,
): VarianceReasonGroup[] {
  const all = current && !options.some((o) => o.code === current.code) ? [...options, current] : options;
  const known = VARIANCE_CATEGORY_OPTIONS.map(({ code, display }) => ({
    label: display,
    reasons: all.filter((r) => r.category === code),
  }));
  const rest = all.filter((r) => !varianceCategoryLabel(r.category));
  return [...known, { label: "その他", reasons: rest }].filter((g) => g.reasons.length > 0);
}
