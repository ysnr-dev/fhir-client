import {
  changeLabel,
  lesionCellLabel,
  seriesLesionHeading,
  tumorResponseDeleteBlock,
  type TumorAssessment,
  type TumorResponseSeries,
  type TumorResponseTimepoint,
} from "../fhir/tumorResponseHelpers";
import { criteriaOf, responseLabel } from "../fhir/tumorResponseRules";
import { FieldAlertIcon } from "./FieldAlert";
import { RowMenu } from "./RowMenu";
import { TumorResponseBadge } from "./TumorResponseBadge";

// 治療効果の追跡表(docs/tumor-response-design.md §4.1)。行が評価の時点(新しい順)、列が径和・変化率と病変。
// 評価は治療が続く限り増え、病変は判定方式が数を限るので、増えるほうを縦に流す。
// 数でない内訳(標的・非標的・新病変の効果、判定方式ごとの所見)と文は、評価の行の下に 1 行で添える。
// 径和・変化率・提案は保存した値ではなく、読むたびに系列から計算したものを出す。

interface TumorResponseTableProps {
  series: TumorResponseSeries;
  /** 編集・削除できる(医師)。 */
  editable: boolean;
  onEdit: (assessment: TumorAssessment) => void;
  onDelete: (assessment: TumorAssessment) => void;
}

function sumLabel(timepoint: TumorResponseTimepoint): string {
  const evaluation = timepoint.evaluation;
  if (!evaluation || evaluation.sum === null) return "";
  return evaluation.sumComplete ? String(evaluation.sum) : `${evaluation.sum}+`;
}

interface DetailItem {
  label: string;
  text: string;
}

/** 評価の行の下に添える内訳と文。入っているものだけを返す。 */
function detailItems(timepoint: TumorResponseTimepoint, series: TumorResponseSeries): DetailItem[] {
  const { assessment, evaluation } = timepoint;
  const evaluated = evaluation && !assessment.baseline ? evaluation : null;
  const newLesionSum = evaluated?.newLesionSum ?? null;
  const items: DetailItem[] = [
    { label: "標的", text: responseLabel(evaluated?.target, series.criteria) },
    { label: "非標的", text: responseLabel(evaluated?.nonTarget, series.criteria) },
    {
      label: "新病変",
      text: evaluated ? (evaluated.newLesion ? `あり${newLesionSum === null ? "" : `(径和 ${newLesionSum} mm)`}` : "なし") : "",
    },
    ...criteriaOf(series.criteria).findings.map((finding) => ({
      label: finding.label,
      text: finding.options.find((option) => option.value === assessment.findings[finding.code])?.label ?? "",
    })),
    { label: "判定医", text: assessment.performer?.display ?? "" },
    { label: "根拠", text: assessment.sources.map((source) => source.display).join("\n") },
    { label: "理由", text: assessment.reason },
    { label: "コメント", text: assessment.note },
  ];
  return items.filter((item) => item.text);
}

export function TumorResponseTable({ series, editable, onEdit, onDelete }: TumorResponseTableProps) {
  const { timepoints, lesions } = series;
  const criteria = criteriaOf(series.criteria);
  const measured = timepoints.some((timepoint) => timepoint.evaluation);
  /** 評価日・総合効果・(径和と変化率)・病変・余白。 */
  const columnCount = 3 + (measured ? 3 : 0) + lesions.length;

  return (
    <div className="lab-timeline__table-wrap tumor-response__table-wrap">
      <table className="lab-timeline__table tumor-response__table">
        <thead>
          <tr>
            <th className="lab-timeline__item-col">評価日</th>
            <th>総合効果</th>
            {measured && (
              <>
                <th className="tumor-response__cell">
                  {criteria.sumLabel} {criteria.sumUnit}
                </th>
                <th className="tumor-response__cell" title="ベースライン比">
                  BL比
                </th>
                <th className="tumor-response__cell">最小値比</th>
              </>
            )}
            {lesions.map((lesion, i) => {
              const heading = seriesLesionHeading(lesion, series.criteria);
              const divide = i === 0 || lesions[i - 1].role !== lesion.role;
              return (
                <th key={lesion.key} className={`tumor-response__cell${divide ? " tumor-response__divide" : ""}`}>
                  {heading.role}
                  <span className="tumor-response__lesion-name">{heading.name}</span>
                </th>
              );
            })}
            <th className="tumor-response__filler" aria-hidden="true" />
          </tr>
        </thead>
        {[...timepoints].reverse().map((timepoint) => {
          const { assessment, evaluation, stale } = timepoint;
          const block = tumorResponseDeleteBlock(series, assessment);
          const overridden = Boolean(evaluation?.overall && assessment.response && assessment.response !== evaluation.overall);
          const details = detailItems(timepoint, series);
          return (
            <tbody key={assessment.id} className={details.length > 0 ? "tumor-response__record--detailed" : undefined}>
              <tr>
                <th scope="row" className="lab-timeline__item-col">
                  <span className="tumor-response__date">
                    <span>
                      {assessment.date}
                      {assessment.baseline && (
                        <span className="tumor-response__baseline" title="ベースライン">
                          BL
                        </span>
                      )}
                    </span>
                    {editable && (
                      <RowMenu label={`${assessment.date} の評価の操作`} escapesClipping>
                        <button type="button" className="row-menu__item" onClick={() => onEdit(assessment)}>
                          編集
                        </button>
                        <button
                          type="button"
                          className="row-menu__item"
                          disabled={Boolean(block)}
                          title={block ?? undefined}
                          onClick={() => onDelete(assessment)}
                        >
                          削除
                        </button>
                      </RowMenu>
                    )}
                  </span>
                </th>
                <td>
                  {assessment.response && <TumorResponseBadge response={assessment.response} criteria={assessment.criteria} />}
                  {stale ? (
                    <FieldAlertIcon
                      message={`計算は ${responseLabel(evaluation?.overall, assessment.criteria) || "なし"} に変わっています。編集で確定し直してください。`}
                    />
                  ) : (
                    overridden && (
                      <span className="tumor-response__override">
                        計算 {responseLabel(evaluation?.overall, assessment.criteria)}
                      </span>
                    )
                  )}
                </td>
                {measured && (
                  <>
                    <td className="tumor-response__cell">{sumLabel(timepoint)}</td>
                    <td className="tumor-response__cell">{changeLabel(evaluation?.baselineChange)}</td>
                    <td className="tumor-response__cell">{changeLabel(evaluation?.nadirChange)}</td>
                  </>
                )}
                {lesions.map((lesion, i) => (
                  <td
                    key={lesion.key}
                    className={`tumor-response__cell${i === 0 || lesions[i - 1].role !== lesion.role ? " tumor-response__divide" : ""}`}
                  >
                    {lesionCellLabel(
                      lesion,
                      assessment.lesions.find((measurement) => measurement.key === lesion.key),
                      series.criteria,
                    )}
                  </td>
                ))}
                <td className="tumor-response__filler" />
              </tr>
              {details.length > 0 && (
                <tr>
                  <td colSpan={columnCount} className="tumor-response__details-cell">
                    <dl className="tumor-response__details">
                      {details.map((item) => (
                        <div key={item.label}>
                          <dt>{item.label}</dt>
                          <dd>{item.text}</dd>
                        </div>
                      ))}
                    </dl>
                  </td>
                </tr>
              )}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
