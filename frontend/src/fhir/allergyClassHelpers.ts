import type { DrugGroup } from "../api/masterClient";
import {
  allergenDrugCode,
  allergyMatchHeading,
  allergyMatchLabel,
  isRefutedAllergy,
  isToleratedDrug,
  matchMedicationAllergies,
  summarizeAllergy,
} from "./allergyHelpers";
import { drugGroupMatches, type DrugIdentity, drugIdentity, type IngredientIndex } from "./ingredientIndex";

// 薬の系統でのアレルギーの照合(docs/allergy-class-design.md §3)。
//
// 登録されたアレルギーとの直接の一致(銘柄・成分・系統)に、登録した薬と同じ系統の薬(同系統)と、
// 交差に注意する群に入る薬(交差)への推定を足す。推定は登録された事実ではないので警告の種別を分ける。
// 系統の範囲と推定の重さは薬剤群マスタが持つ。

/** 薬剤 1 件に出すアレルギーの警告。 */
export interface MedicationAllergyWarning {
  kind: "allergy" | "allergy-class";
  text: string;
  /** 確認を要するか。false は表示のみ。 */
  high: boolean;
  /** 症状。 */
  detail?: string;
  /** 医薬品を選ぶモーダルの候補の行に出す短い印。 */
  mark: string;
}

/** 系統として選べる群(マスタの並び順)。名称・コード・構成の名称に、空白で区切った語がすべて含まれるもの。 */
export function allergyDrugGroupOptions(groups: readonly DrugGroup[], query: string): DrugGroup[] {
  const tokens = searchText(query).split(/\s+/).filter(Boolean);
  return groups.filter((group) => {
    if (group.allergy_check === "none") return false;
    const text = searchText([group.name, group.code, ...group.members.map((member) => member.name)].join(" "));
    return tokens.every((token) => text.includes(token));
  });
}

/** 全角・半角と大文字・小文字の違いをならす。 */
function searchText(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

/** 照合に使う、否定されていない薬のアレルギー 1 件。 */
interface AllergySource {
  name: string;
  reaction: string;
  high: boolean;
  intolerance: boolean;
  /** 登録した薬が入る群。系統で登録したものはその群だけ。 */
  groups: DrugGroup[];
  /** 系統で登録したもののうち、群が薬剤群マスタに無いもの。 */
  unresolved: boolean;
}

/** 照合に薬剤群マスタが要るか(否定を除く薬のアレルギーがあるとき)。 */
export function needsAllergyDrugGroups(allergies: fhir4.AllergyIntolerance[]): boolean {
  return allergies.some((allergy) => {
    if (isRefutedAllergy(allergy)) return false;
    const summary = summarizeAllergy(allergy);
    return Boolean(summary.drugGroupCode || allergenDrugCode(summary.jfagyCode));
  });
}

function allergySources(
  allergies: fhir4.AllergyIntolerance[],
  ingredients: IngredientIndex,
  drugGroups: readonly DrugGroup[],
): AllergySource[] {
  return allergies.filter((allergy) => !isRefutedAllergy(allergy)).map((allergy) => {
    const summary = summarizeAllergy(allergy);
    const allergen = drugIdentity(allergenDrugCode(summary.jfagyCode), ingredients);
    const groups = summary.drugGroupCode
      ? drugGroups.filter((group) => group.code === summary.drugGroupCode)
      : allergen
        ? drugGroups.filter((group) => drugGroupMatches(allergen, group))
        : [];
    return {
      name: summary.name,
      reaction: summary.reaction,
      high: allergy.criticality === "high",
      intolerance: allergy.type === "intolerance",
      groups,
      unresolved: Boolean(summary.drugGroupCode) && groups.length === 0,
    };
  });
}

function headingOf(sources: AllergySource[]): string {
  return sources.every((source) => source.intolerance) ? "不耐症" : "アレルギー";
}

function namesOf(sources: AllergySource[]): string {
  return [...new Set(sources.map((source) => source.name))].join("・");
}

function reactionsOf(sources: AllergySource[]): string | undefined {
  return [...new Set(sources.map((source) => source.reaction).filter(Boolean))].join("・") || undefined;
}

/** 同じ系統の薬のアレルギー。群ごとに 1 件にまとめ、重さは群の設定に従う(重篤化リスクが高いものは確認を要する)。 */
function classWarnings(drug: DrugIdentity, sources: AllergySource[], drugGroups: readonly DrugGroup[]): MedicationAllergyWarning[] {
  return drugGroups
    .filter((group) => group.allergy_check !== "none" && drugGroupMatches(drug, group))
    .flatMap((group) => {
      const hits = sources.filter((source) => source.groups.includes(group));
      if (hits.length === 0) return [];
      return [{
        kind: "allergy-class" as const,
        text: `同系統の${headingOf(hits)}: ${group.name}（${namesOf(hits)}）`,
        high: group.allergy_check === "warning" || hits.some((source) => source.high),
        detail: reactionsOf(hits),
        mark: `同系統${headingOf(hits)}`,
      }];
    });
}

/** 交差に注意する群のアレルギー。向きは問わず、アレルギーの側の群ごとに 1 件にまとめる。 */
function crossWarnings(drug: DrugIdentity, sources: AllergySource[], drugGroups: readonly DrugGroup[]): MedicationAllergyWarning[] {
  const drugSide = drugGroups.filter((group) => drugGroupMatches(drug, group));
  return drugGroups.flatMap((group) => {
    const linked = drugSide.some(
      (other) => group.allergy_cross_groups.includes(other.code) || other.allergy_cross_groups.includes(group.code),
    );
    const hits = linked ? sources.filter((source) => source.groups.includes(group)) : [];
    if (hits.length === 0) return [];
    const names = namesOf(hits);
    return [{
      kind: "allergy-class" as const,
      text: `交差に注意: ${group.name}の${headingOf(hits)}${names === group.name ? "" : `（${names}）`}`,
      high: false,
      detail: reactionsOf(hits),
      mark: "交差注意",
    }];
  });
}

/**
 * 薬剤 1 件に出すアレルギーの警告。強い根拠があるときは弱い推定を出さない
 * (直接の一致 → 同系統 → 交差の順で、当たったところまで)。
 *
 * `drugGroups` は薬剤群マスタ。読み込み前は null(銘柄・成分だけで照合する)、読めなかったときは空を渡す。
 * 系統で登録したアレルギーの群が引けないときは、黙って通さず照合できないことを出す。
 */
export function medicationAllergyWarnings(
  code: string | null | undefined,
  allergies: fhir4.AllergyIntolerance[],
  ingredients: IngredientIndex,
  drugGroups: readonly DrugGroup[] | null,
): MedicationAllergyWarning[] {
  const direct = matchMedicationAllergies(code, allergies, ingredients, drugGroups);
  if (direct.length > 0) {
    return direct.map((match) => ({
      kind: "allergy",
      text: `${allergyMatchHeading(match)}: ${allergyMatchLabel(match)}`,
      high: true,
      detail: match.reaction || undefined,
      mark: allergyMatchHeading(match),
    }));
  }

  const drug = drugIdentity(code, ingredients);
  if (!drug || !drugGroups || isToleratedDrug(drug, allergies, ingredients)) return [];
  const sources = allergySources(allergies, ingredients, drugGroups);
  const unresolved = sources.filter((source) => source.unresolved).map((source) => ({
    kind: "allergy" as const,
    text: `系統の${headingOf([source])}「${source.name}」は照合できません`,
    high: false,
    mark: "アレルギー照合不可",
  }));
  const sameClass = classWarnings(drug, sources, drugGroups);
  return [...unresolved, ...(sameClass.length > 0 ? sameClass : crossWarnings(drug, sources, drugGroups))];
}
