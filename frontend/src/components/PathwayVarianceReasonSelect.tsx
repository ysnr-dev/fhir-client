import { pathwayVarianceReasonHooks } from "../api/masterQueries";
import { varianceReasonGroups, type PathwayVarianceReasonRef } from "../fhir/pathwayVarianceReasonHelpers";

// バリアンスの理由を 1 つ選ぶ欄。評価モーダル・日めくり・終了と中止・退院で使う。選ばなくても記録できる。
// 設計は docs/clinical-pathway-design.md §7.20。

interface PathwayVarianceReasonSelectProps {
  value: PathwayVarianceReasonRef | null;
  onChange: (reason: PathwayVarianceReasonRef | null) => void;
  /** 項目ラベルを外に置くときは省く。 */
  "aria-label"?: string;
  /** 未選択のときに出す文字(ラベルを外に置けない狭い場所用)。 */
  emptyLabel?: string;
  disabled?: boolean;
}

export function PathwayVarianceReasonSelect({
  value,
  onChange,
  "aria-label": ariaLabel,
  emptyLabel = "",
  disabled,
}: PathwayVarianceReasonSelectProps) {
  const options = pathwayVarianceReasonHooks.useOptions();
  const groups = varianceReasonGroups(options.items, value);

  function select(code: string) {
    const reason = groups.flatMap((g) => g.reasons).find((r) => r.code === code);
    onChange(reason ? { code: reason.code, name: reason.name, category: reason.category } : null);
  }

  return (
    <select
      className="pathway-variance-reason"
      aria-label={ariaLabel}
      value={value?.code ?? ""}
      disabled={disabled}
      onChange={(e) => select(e.target.value)}
    >
      <option value="">{options.error ? "理由を読み込めません" : emptyLabel}</option>
      {groups.map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.reasons.map((reason) => (
            <option key={reason.code} value={reason.code}>
              {reason.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
