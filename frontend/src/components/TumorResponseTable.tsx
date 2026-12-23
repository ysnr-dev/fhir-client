import {
  changeLabel,
  lesionCellLabel,
  seriesLesionLabel,
  tumorResponseDeleteBlock,
  type TumorAssessment,
  type TumorResponseSeries,
  type TumorResponseTimepoint,
} from "../fhir/tumorResponseHelpers";
import { criteriaOf, responseLabel } from "../fhir/tumorResponseRules";
import { FieldAlertIcon } from "./FieldAlert";
import { RowMenu } from "./RowMenu";
import { TumorResponseBadge } from "./TumorResponseBadge";

// 治療効果の追跡表(docs/tumor-response-design.md §4.1)。行が病変と計算、列が評価の時点。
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

/** 評価に付けた文の行。どの時点にも無い行は出さない。 */
const TEXT_ROWS: { label: string; text: (assessment: TumorAssessment) => string }[] = [
  { label: "判定医", text: (assessment) => assessment.performer?.display ?? "" },
  { label: "根拠", text: (assessment) => assessment.sources.map((source) => source.display).join("\n") },
  { label: "理由", text: (assessment) => assessment.reason },
  { label: "コメント", text: (assessment) => assessment.note },
];

export function TumorResponseTable({ series, editable, onEdit, onDelete }: TumorResponseTableProps) {
  const { timepoints, lesions } = series;
  const criteria = criteriaOf(series.criteria);
  const measured = timepoints.some((timepoint) => timepoint.evaluation);
  const findingRows = criteria.findings.filter((finding) =>
    timepoints.some((timepoint) => timepoint.assessment.findings[finding.code]),
  );
  const hasNewLesionSum = timepoints.some((timepoint) => (timepoint.evaluation?.newLesionSum ?? null) !== null);
  const textRows = TEXT_ROWS.filter((row) => timepoints.some((timepoint) => row.text(timepoint.assessment)));

  return (
    <div className="lab-timeline__table-wrap">
      <table className="lab-timeline__table lab-timeline__table--ruled tumor-response__table">
        <thead>
          <tr>
            <th className="lab-timeline__item-col">{lesions.length > 0 ? "病変" : "評価"}</th>
            {timepoints.map((timepoint) => {
              const { assessment } = timepoint;
              const block = tumorResponseDeleteBlock(series, assessment);
              return (
                <th key={assessment.id} className="lab-timeline__date-col">
                  <span className="tumor-response__column">
                    <span>
                      {assessment.date}
                      {assessment.baseline && <span className="tumor-response__baseline">ベースライン</span>}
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
              );
            })}
          </tr>
        </thead>
        <tbody>
          {lesions.map((lesion) => (
            <tr key={lesion.key}>
              <td className="lab-timeline__item-col">{seriesLesionLabel(lesion, series.criteria)}</td>
              {timepoints.map((timepoint) => (
                <td key={timepoint.assessment.id} className="tumor-response__cell">
                  {lesionCellLabel(
                    lesion,
                    timepoint.assessment.lesions.find((measurement) => measurement.key === lesion.key),
                    series.criteria,
                  )}
                </td>
              ))}
            </tr>
          ))}
          {measured && (
            <>
              <tr className="tumor-response__calc-row">
                <td className="lab-timeline__item-col">
                  {criteria.sumLabel} {criteria.sumUnit}
                </td>
                {timepoints.map((timepoint) => (
                  <td key={timepoint.assessment.id} className="tumor-response__cell">
                    {sumLabel(timepoint)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="lab-timeline__item-col">ベースライン比</td>
                {timepoints.map((timepoint) => (
                  <td key={timepoint.assessment.id} className="tumor-response__cell">
                    {changeLabel(timepoint.evaluation?.baselineChange)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="lab-timeline__item-col">最小値比</td>
                {timepoints.map((timepoint) => (
                  <td key={timepoint.assessment.id} className="tumor-response__cell">
                    {changeLabel(timepoint.evaluation?.nadirChange)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="lab-timeline__item-col">標的</td>
                {timepoints.map((timepoint) => (
                  <td key={timepoint.assessment.id} className="tumor-response__cell">
                    {responseLabel(timepoint.evaluation?.target, series.criteria)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="lab-timeline__item-col">非標的</td>
                {timepoints.map((timepoint) => (
                  <td key={timepoint.assessment.id} className="tumor-response__cell">
                    {responseLabel(timepoint.evaluation?.nonTarget, series.criteria)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="lab-timeline__item-col">新病変</td>
                {timepoints.map((timepoint) => (
                  <td key={timepoint.assessment.id} className="tumor-response__cell">
                    {timepoint.evaluation && !timepoint.assessment.baseline
                      ? timepoint.evaluation.newLesion
                        ? "あり"
                        : "なし"
                      : ""}
                  </td>
                ))}
              </tr>
              {hasNewLesionSum && (
                <tr>
                  <td className="lab-timeline__item-col">新病変の径和 mm</td>
                  {timepoints.map((timepoint) => (
                    <td key={timepoint.assessment.id} className="tumor-response__cell">
                      {timepoint.evaluation?.newLesionSum ?? ""}
                    </td>
                  ))}
                </tr>
              )}
              {findingRows.map((finding) => (
                <tr key={finding.code}>
                  <td className="lab-timeline__item-col">{finding.label}</td>
                  {timepoints.map((timepoint) => (
                    <td key={timepoint.assessment.id} className="tumor-response__cell">
                      {finding.options.find((option) => option.value === timepoint.assessment.findings[finding.code])?.label}
                    </td>
                  ))}
                </tr>
              ))}
            </>
          )}
          <tr className="tumor-response__calc-row">
            <td className="lab-timeline__item-col">総合効果</td>
            {timepoints.map((timepoint) => {
              const { assessment, evaluation, stale } = timepoint;
              const overridden = Boolean(evaluation?.overall && assessment.response && assessment.response !== evaluation.overall);
              return (
                <td key={assessment.id} className="tumor-response__cell">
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
              );
            })}
          </tr>
          {textRows.map((row) => (
            <tr key={row.label}>
              <td className="lab-timeline__item-col">{row.label}</td>
              {timepoints.map((timepoint) => (
                <td key={timepoint.assessment.id} className="tumor-response__text">
                  {row.text(timepoint.assessment)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
