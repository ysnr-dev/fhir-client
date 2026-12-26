import { useCallback, useState } from "react";
import { useIssueInjections, type InjectionWorklistRow } from "../api/queries";
import { injectionBatchPrintUrl } from "../api/reportsClient";
import { CATEGORY_OPTIONS, injectionCategoryOf } from "../fhir/injectionHelpers";
import { injectionIssueOf, injectionTaskStatus } from "../fhir/injectionTaskHelpers";
import { wardOf } from "../fhir/orderHeader";
import { regimenOrderOf } from "../fhir/regimenOrderHelpers";
import { WardBatchIssueModal, type WardBatchScope } from "./WardBatchIssueModal";

// 注射一覧の「注射箋一括発行」。注射箋と注射ラベルを 1 つのタブに並べて出す。

/**
 * 範囲に入るオーダー。未発行・発行済は行の「注射箋発行」「注射箋再発行」と同じで、病棟を持たない
 * オーダー(外来など)は wardIds に入らないので対象にならない。医薬品の無いオーダーと休止中のレジメンの
 * 日オーダーを外すのは処方箋一括発行と同じ。病棟ごとに配れるよう、選んだ病棟の順(病棟の中は患者番号順)に刷る。
 */
function injectionTargets(
  rows: InjectionWorklistRow[],
  wardIds: string[],
  scope: WardBatchScope,
  category: string,
  heldRegimenIds: Set<string>,
) {
  const targets = rows.filter((row) => {
    if (injectionIssueOf(injectionTaskStatus(row.task)) !== scope) return false;
    if (category && injectionCategoryOf(row.order) !== category) return false;
    if (row.medicationRequests.length === 0) return false;
    const regimen = regimenOrderOf(row.order);
    return !(regimen && heldRegimenIds.has(regimen.regimenSrId));
  });
  return wardIds.flatMap((wardId) => targets.filter((row) => wardOf(row.order).wardId === wardId));
}

export function InjectionBatchIssueModal({
  date,
  wards,
  rows,
  truncated,
  heldRegimenIds,
  reloadRows,
  onClose,
}: {
  date: string;
  wards: { id: string; name: string }[];
  rows: InjectionWorklistRow[];
  truncated: boolean | undefined;
  /** 休止中の適用ヘッダ id(§7.6 A-8)。 */
  heldRegimenIds: Set<string>;
  /** 最新の 1 日ぶんを読み直す。 */
  reloadRows: () => Promise<InjectionWorklistRow[]>;
  onClose: () => void;
}) {
  const issueInjections = useIssueInjections();
  const [category, setCategory] = useState("");
  const targetsOf = useCallback(
    (targetRows: InjectionWorklistRow[], wardIds: string[], scope: WardBatchScope) =>
      injectionTargets(
        targetRows,
        wards.map((ward) => ward.id).filter((id) => wardIds.includes(id)),
        scope,
        category,
        heldRegimenIds,
      ),
    [wards, category, heldRegimenIds],
  );
  return (
    <WardBatchIssueModal
      title="注射箋一括発行"
      dateLabel={`注射日 ${date}`}
      wards={wards}
      rows={rows}
      truncated={truncated}
      targetsOf={targetsOf}
      reloadRows={reloadRows}
      issue={(targets) => issueInjections.mutateAsync(targets)}
      tabUrl={([order, label]) => injectionBatchPrintUrl(order, label)}
      filter={
        <label className="ward-batch-issue__filter">
          注射区分
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">すべて</option>
            {CATEGORY_OPTIONS.inpatient.map((option) => (
              <option key={option.code} value={option.code}>
                {option.display}
              </option>
            ))}
          </select>
        </label>
      }
      onClose={onClose}
    />
  );
}
