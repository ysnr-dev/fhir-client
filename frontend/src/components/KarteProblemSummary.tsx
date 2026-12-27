import { noteAssessmentText } from "../fhir/clinicalNoteTitleSections";
import {
  problemLabel,
  problemParentId,
  problemSucceededByIds,
  summarizeCondition,
} from "../fhir/conditionHelpers";
import { itemProblem, type KarteDayGroup } from "../fhir/karteTimeline";

// 「関連する記録のみ表示」で絞り込んでいるときに、タイムラインの上に出す見出し。
// POMR のプロブレムリストは「今このプロブレムがどうなっているか」を持たないので、
// 発症日・転帰と、直近の記録の評価・計画(A/P)をここで補う。

interface KarteProblemSummaryProps {
  /** 絞り込み対象のプロブレム。削除済みの id を指す URL では undefined。 */
  condition: fhir4.Condition | undefined;
  /** 患者のプロブレム一覧。親子・引き継ぎ先の名称を引くのに使う。 */
  problems: fhir4.Condition[];
  /** プロブレムの取得中か。取得前の undefined を「削除済み」と誤って出さないために要る。 */
  loading: boolean;
  /** 絞り込み済みのタイムライン。A/P の抜粋をここから引く。 */
  groups: KarteDayGroup[];
  /** まだ読み込んでいない古いデータが残っているか。抜粋が空のときの文言に使う。 */
  hasMore: boolean;
  onClear: () => void;
}

// 読み込み済みの中で最も新しい「A/P を持つ」診療記録。直近の記録が S/O だけの
// こともあるので、見つかるまで遡る。
function latestAssessment(groups: KarteDayGroup[]): { day: string; text: string } | null {
  for (const group of groups) {
    for (const item of group.items) {
      if (item.kind !== "note") continue;
      const text = noteAssessmentText(item.note);
      if (text) return { day: item.day, text };
    }
  }
  return null;
}

export function KarteProblemSummary({
  condition,
  problems,
  loading,
  groups,
  hasMore,
  onClear,
}: KarteProblemSummaryProps) {
  const clearButton = (
    <button type="button" className="karte-problem-summary__clear" onClick={onClear}>
      絞り込み解除
    </button>
  );

  // 削除済みのプロブレムを指す URL でも、記録側には保存時の表示名が残っている。
  // 取得中はまだ「無い」とは言えないので、読み込み中として出す。
  if (!condition) {
    const saved = groups.flatMap((group) => group.items).map(itemProblem).find(Boolean);
    return (
      <section className="karte-problem-summary">
        <div className="karte-problem-summary__head">
          <h3 className="karte-problem-summary__title">
            {loading
              ? "読み込み中..."
              : saved?.display
                ? `${saved.display} (削除済み)`
                : "削除されたプロブレム"}
          </h3>
          {clearButton}
        </div>
      </section>
    );
  }

  const summary = summarizeCondition(condition);
  const assessment = latestAssessment(groups);
  // 親・引き継ぎ先は「どの位置づけのプロブレムを見ているか」なので見出しに出す。
  const labelOf = (id: string) => {
    const found = problems.find((p) => p.id === id);
    return found ? problemLabel(found) : "";
  };
  const parentLabel = condition.id ? labelOf(problemParentId(condition) ?? "") : "";
  const successorLabels = problemSucceededByIds(condition).map(labelOf).filter(Boolean);
  const relationText = successorLabels.length
    ? `→ ${successorLabels.join(", ")} に引き継ぎ`
    : parentLabel
      ? `${parentLabel} の下位`
      : "";
  const childCount = problems.filter((p) => problemParentId(p) === condition.id).length;
  const period = summary.startDate
    ? `${summary.startDate} 〜 ${summary.endDate}`
    : summary.endDate && `〜 ${summary.endDate}`;

  return (
    <section className="karte-problem-summary">
      <div className="karte-problem-summary__head">
        <h3 className="karte-problem-summary__title">{problemLabel(condition)}</h3>
        {summary.outcomeDisplay && (
          <span className="karte-problem-summary__outcome">{summary.outcomeDisplay}</span>
        )}
        {period && <span className="karte-problem-summary__dates">{period}</span>}
        {relationText && <span className="karte-problem-summary__dates">{relationText}</span>}
        {clearButton}
      </div>
      {childCount > 0 && (
        <p className="karte-problem-summary__dates">
          下位プロブレム {childCount} 件の記録も含めて表示しています。
        </p>
      )}
      {assessment ? (
        <p className="karte-problem-summary__assessment">
          <span className="karte-problem-summary__assessment-day">{assessment.day}</span>
          {assessment.text}
        </p>
      ) : (
        hasMore && <p className="karte-problem-summary__assessment">読み込み中...</p>
      )}
    </section>
  );
}
