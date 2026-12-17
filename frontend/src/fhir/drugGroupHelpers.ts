import type { DrugGroup, DrugGroupEntry } from "../api/masterClient";
import { drugIdentity, ruleCodeKind, ruleCodeMatches, type DrugIdentity, type IngredientIndex } from "./ingredientIndex";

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

/**
 * 薬のコード(YJ コード・薬価基準コード・一般名処方コードの上 7 桁以上)から、その薬が入る群のコードを引く関数。
 * 成分マスタは上 9 桁 → 上 7 桁の順で引くので、分かるなら上 9 桁以上を渡す。コードの無い薬は空。
 */
export type DrugGroupLookup = (code: string | null | undefined) => string[];

/** 規則・テンプレートの変数(`groups`・`%activeMedicationGroups`)が使う、群の引き方。同じコードは 1 度だけ判定する。 */
export function buildDrugGroupLookup(groups: readonly DrugGroup[], index: IngredientIndex): DrugGroupLookup {
  const cache = new Map<string, string[]>();
  return (code) => {
    const key = (code ?? "").trim();
    const cached = cache.get(key);
    if (cached) return cached;
    const drug = drugIdentity(key, index);
    const codes = drug ? drugGroupCodesOf(drug, groups) : [];
    cache.set(key, codes);
    return codes;
  };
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
