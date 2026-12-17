import type { DrugGroup, DrugGroupEntry } from "../api/masterClient";
import { ruleCodeKind, ruleCodeMatches, type DrugIdentity } from "./ingredientIndex";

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

/** 構成・除外の 1 件が指す広さ。分類(ATC 分類・薬効分類)、成分、名指しした薬(YJ コードの先頭 5〜7 桁)。 */
export type DrugGroupEntryKind = "class" | "ingredient" | "drug";

export function drugGroupEntryKind(code: string): DrugGroupEntryKind {
  const kind = ruleCodeKind(code);
  if (kind === "ingredient") return "ingredient";
  return kind === "atc" || /^\d{4}$/.test(code) ? "class" : "drug";
}

const ENTRY_KIND_ORDER: DrugGroupEntryKind[] = ["class", "ingredient", "drug"];

/** 一覧に出す並び。広いもの(分類)を先に、成分、名指しした薬の順。同じ広さの中は登録の順。 */
export function drugGroupEntriesByKind(
  entries: readonly DrugGroupEntry[],
): (DrugGroupEntry & { kind: DrugGroupEntryKind })[] {
  return entries
    .map((entry) => ({ ...entry, kind: drugGroupEntryKind(entry.code) }))
    .sort((a, b) => ENTRY_KIND_ORDER.indexOf(a.kind) - ENTRY_KIND_ORDER.indexOf(b.kind));
}
