import { useDeleteCondition } from "../api/queries";
import {
  CATEGORY_LABELS,
  summarizeCondition,
  type ConditionSummary,
} from "../fhir/conditionHelpers";
import { ConditionName } from "./ConditionName";
import { ErrorBanner } from "./ErrorBanner";
import { RowMenu } from "./RowMenu";

interface ConditionTableProps {
  conditions: fhir4.Condition[];
  /** 表示・編集はページ遷移せずカルテ画面の左ペイン内で行う。 */
  onView: (conditionId: string) => void;
  onEdit: (conditionId: string) => void;
}

export function ConditionTable({ conditions, onView, onEdit }: ConditionTableProps) {
  const deleteCondition = useDeleteCondition();

  function handleDelete(conditionId: string | undefined, name: string) {
    if (!conditionId) return;
    if (!window.confirm(`病名「${name}」を削除します。よろしいですか?`)) return;
    deleteCondition.mutate(conditionId);
  }

  if (conditions.length === 0) {
    return <p className="patient-table__empty">登録されている病名がありません。</p>;
  }

  return (
    <>
      <ErrorBanner error={deleteCondition.error} />
      <table className="patient-table">
        <thead>
          <tr>
            <th>病名</th>
            <th>開始日</th>
            <th>終了日</th>
            <th>区分</th>
            <th>転帰</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {conditions.map((condition) => {
            const summary = summarizeCondition(condition);
            return (
              <tr key={summary.id}>
                <td>
                  <ConditionName summary={summary} />
                </td>
                <td>{summary.startDate || "-"}</td>
                <td>{summary.endDate || "-"}</td>
                <td>
                  <ConditionCategoryBadge summary={summary} />
                </td>
                <td>{summary.outcomeDisplay || "-"}</td>
                <td className="patient-table__actions">
                  <button type="button" onClick={() => onView(summary.id)}>
                    表示
                  </button>
                  <RowMenu label={`${summary.name} の操作`}>
                    <button
                      type="button"
                      className="row-menu__item"
                      onClick={() => onEdit(summary.id)}
                    >
                      編集
                    </button>
                    <button
                      type="button"
                      className="row-menu__item row-menu__item--danger"
                      onClick={() => handleDelete(summary.id, summary.name)}
                      disabled={deleteCondition.isPending}
                    >
                      削除
                    </button>
                  </RowMenu>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

/** 区分のバッジ(プロブレムは番号、既往歴・保険病名は略称。主病名の保険病名は「主病」)。 */
export function ConditionCategoryBadge({ summary }: { summary: ConditionSummary }) {
  return (
    <span
      className={`condition-badge condition-badge--${summary.main ? "main" : summary.category}`}
      title={summary.main ? `${CATEGORY_LABELS.billing}(主病名)` : CATEGORY_LABELS[summary.category]}
    >
      {summary.category === "problem"
        ? summary.problemNumber === undefined
          ? "P"
          : `#${summary.problemNumber}`
        : summary.category === "past"
          ? "既往"
          : summary.main
            ? "主病"
            : "保険"}
    </span>
  );
}
