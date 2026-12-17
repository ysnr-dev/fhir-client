import type { DrugGroup } from "../api/masterClient";
import { ruleCodeMatches, type DrugIdentity } from "./ingredientIndex";

// 薬剤群(複数の成分に名前を付けたもの)の当て方。docs/drug-group-design.md §3
// 構成・除外のコードは薬剤チェックの規則と同じ書き方なので、同じ引き方(`ruleCodeMatches`)を通す。

type GroupEntries = Pick<DrugGroup, "members" | "excludes">;

/** 薬が群に入るか。構成のどれかに当たり、除外のどれにも当たらないとき。 */
export function drugGroupMatches(drug: DrugIdentity, group: GroupEntries): boolean {
  return (
    group.members.some((member) => ruleCodeMatches(drug, member.code)) &&
    !group.excludes.some((exclude) => ruleCodeMatches(drug, exclude.code))
  );
}

/** 薬が入る群のコードの並び(マスタの並び順)。 */
export function drugGroupCodesOf(drug: DrugIdentity, groups: readonly DrugGroup[]): string[] {
  return groups.filter((group) => drugGroupMatches(drug, group)).map((group) => group.code);
}

/** 一覧に出す構成の要約("ビスホスホネート・デノスマブ（除く: …）")。 */
export function drugGroupSummary(group: GroupEntries): string {
  const members = group.members.map((member) => member.name).join("・");
  const excludes = group.excludes.map((exclude) => exclude.name).join("・");
  return excludes ? `${members}（除く: ${excludes}）` : members;
}
