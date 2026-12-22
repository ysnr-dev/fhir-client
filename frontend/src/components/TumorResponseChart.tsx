import type { TumorResponseSeries } from "../fhir/tumorResponseHelpers";
import { responseLabel } from "../fhir/tumorResponseRules";
import { formatValue, niceTicks } from "./chartScale";

// 径和の推移(docs/tumor-response-design.md §4.1)。折れ線が径和、破線が PR の基準(ベースライン比 -30%)と
// PD の基準(その時点までの最小値から +20% かつ +5 mm)。評価日の点に確定した総合効果を添える。

const VB_WIDTH = 720;
const VB_HEIGHT = 220;
const MARGIN = { top: 24, right: 72, bottom: 28, left: 44 };
const PLOT_W = VB_WIDTH - MARGIN.left - MARGIN.right;
const PLOT_H = VB_HEIGHT - MARGIN.top - MARGIN.bottom;
/** 右端の基準の名前どうしの最小の間隔。 */
const LABEL_GAP = 12;

/** PD の基準になる径和(最小値から 20% 以上かつ 5 mm 以上の増加)。 */
function progressionThreshold(nadir: number): number {
  return Math.max(nadir * 1.2, nadir + 5);
}

export function TumorResponseChart({ series }: { series: TumorResponseSeries }) {
  const points = series.timepoints.flatMap((timepoint) => {
    const sum = timepoint.evaluation?.sumComplete ? timepoint.evaluation.sum : null;
    return sum === null ? [] : [{ timepoint, sum, time: Date.parse(timepoint.assessment.date) }];
  });
  if (points.length === 0 || series.baselineSum === null) return null;

  const responseLine = series.baselineSum * 0.7;
  const thresholds = points.flatMap((point) =>
    point.timepoint.nadirSum === null ? [] : [progressionThreshold(point.timepoint.nadirSum)],
  );
  const ticks = niceTicks(0, Math.max(...points.map((point) => point.sum), ...thresholds, responseLine));
  const yMax = ticks[ticks.length - 1];
  const tMin = points[0].time;
  const tMax = points[points.length - 1].time;

  const toX = (time: number) =>
    tMax === tMin ? MARGIN.left + PLOT_W / 2 : MARGIN.left + ((time - tMin) / (tMax - tMin)) * PLOT_W;
  const toY = (value: number) => MARGIN.top + PLOT_H - (value / yMax) * PLOT_H;

  const linePath = points
    .map((point, i) => `${i === 0 ? "M" : "L"}${toX(point.time).toFixed(1)},${toY(point.sum).toFixed(1)}`)
    .join(" ");
  // PD の基準は最小値が下がるたびに下がるので、前の評価から次の評価までの段で描く。
  const progressionPath = points
    .slice(1)
    .map((point, i) => {
      if (point.timepoint.nadirSum === null) return "";
      const y = toY(progressionThreshold(point.timepoint.nadirSum)).toFixed(1);
      return `M${toX(points[i].time).toFixed(1)},${y} L${toX(point.time).toFixed(1)},${y}`;
    })
    .join(" ");
  const right = VB_WIDTH - MARGIN.right;
  // 右端の基準の名前。2 本が近いときは重ならないよう上下に離す。
  const responseLabelY = toY(responseLine) + 3.5;
  const lastNadir = points[points.length - 1].timepoint.nadirSum;
  const progressionY = lastNadir === null ? null : toY(progressionThreshold(lastNadir)) + 3.5;
  const progressionLabelY =
    progressionY !== null && Math.abs(progressionY - responseLabelY) < LABEL_GAP
      ? responseLabelY + (progressionY <= responseLabelY ? -LABEL_GAP : LABEL_GAP)
      : progressionY;

  return (
    <div className="lab-chart tumor-response__chart">
      <svg viewBox={`0 0 ${VB_WIDTH} ${VB_HEIGHT}`} role="img" aria-label="径和の推移グラフ">
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="lab-chart__grid" x1={MARGIN.left} x2={right} y1={toY(tick)} y2={toY(tick)} />
            <text className="lab-chart__tick" x={MARGIN.left - 8} y={toY(tick) + 3.5} textAnchor="end">
              {formatValue(tick)}
            </text>
          </g>
        ))}
        <line className="tumor-response__reference tumor-response__reference--pr" x1={MARGIN.left} x2={right} y1={toY(responseLine)} y2={toY(responseLine)} />
        <text className="lab-chart__tick" x={right + 6} y={responseLabelY}>
          PR -30%
        </text>
        {progressionPath && progressionLabelY !== null && (
          <>
            <path className="tumor-response__reference tumor-response__reference--pd" d={progressionPath} />
            <text className="lab-chart__tick" x={right + 6} y={progressionLabelY}>
              PD +20%
            </text>
          </>
        )}
        <path className="lab-chart__line" d={linePath} />
        {points.map((point) => {
          const { assessment } = point.timepoint;
          const x = toX(point.time);
          const y = toY(point.sum);
          const label = assessment.baseline ? "ベースライン" : responseLabel(assessment.response);
          return (
            <g key={assessment.id}>
              <circle className="lab-chart__marker" cx={x} cy={y} r={4}>
                <title>{`${assessment.date} ${formatValue(point.sum)} mm ${label}`}</title>
              </circle>
              <text className="lab-chart__end-label" x={x} y={y - 9} textAnchor="middle">
                {assessment.baseline ? formatValue(point.sum) : `${label} ${formatValue(point.sum)}`}
              </text>
              <text className="lab-chart__tick" x={x} y={VB_HEIGHT - 8} textAnchor="middle">
                {assessment.date.slice(5)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
