import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { needsAllergyDrugGroups } from "../../fhir/allergyClassHelpers";
import { buildRuleDrugGroups } from "../../fhir/drugGroupHelpers";
import { NO_RULE_DRUG_GROUPS, ruleCodeKind, type RuleDrugGroups } from "../../fhir/ingredientIndex";
import {
  deleteDrugGroup,
  type DrugGroup,
  type DrugGroupPayload,
  fetchDrugGroups,
  previewDrugGroup,
  saveDrugGroup,
} from "../masterClient";

// 薬剤群。docs/drug-group-design.md

const KEY = ["master", "drug_groups"];

// 画面は全件を読んで手元で引く。開くたびに読み直さないよう 5 分は持つ。
const STALE_TIME = 5 * 60 * 1000;

export function useDrugGroups(q = "", enabled = true) {
  return useQuery({
    queryKey: [...KEY, q],
    queryFn: () => fetchDrugGroups(q || undefined),
    staleTime: STALE_TIME,
    enabled,
  });
}

/**
 * 薬剤チェックの規則が群を引くための表。`ruleCodes`(読んだ規則の薬のコード)に群を指すものがあるときだけ
 * 群マスタを読む。読み込み前は空(群で書いた規則は当たらない)。
 */
export function useRuleDrugGroups(ruleCodes: readonly string[]): RuleDrugGroups {
  const needed = ruleCodes.some((code) => ruleCodeKind(code) === "group");
  const { data } = useDrugGroups("", needed);
  return useMemo(() => (data && needed ? buildRuleDrugGroups(data) : NO_RULE_DRUG_GROUPS), [data, needed]);
}

const NO_DRUG_GROUPS: readonly DrugGroup[] = [];

/**
 * アレルギーの系統の照合に使う薬剤群マスタ。薬のアレルギーがある患者のときだけ読む。
 * 読み込み前は null、読めなかったときは空(系統で登録したアレルギーを「照合できません」と出すため)。
 */
export function useAllergyDrugGroups(allergies: fhir4.AllergyIntolerance[]): readonly DrugGroup[] | null {
  const { data, isError } = useDrugGroups("", needsAllergyDrugGroups(allergies));
  return data ?? (isError ? NO_DRUG_GROUPS : null);
}

/** 保存前の構成・除外に当たる医薬品。`entries` が null のあいだは読まない。 */
export function useDrugGroupPreview(entries: Pick<DrugGroup, "members" | "excludes"> | null) {
  return useQuery({
    queryKey: [...KEY, "preview", entries],
    queryFn: () => previewDrugGroup(entries!),
    enabled: entries !== null,
    retry: false,
  });
}

export function useDrugGroupMutations() {
  const queryClient = useQueryClient();
  // データ抽出は群を医薬品コードに展開した結果を持つので、群を変えたら捨てる。
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: KEY }),
      queryClient.invalidateQueries({ queryKey: ["ExtractDrugClass"] }),
    ]);

  return {
    save: useMutation({
      mutationFn: ({ id, payload }: { id?: number; payload: DrugGroupPayload }) => saveDrugGroup(id, payload),
      retry: false,
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: number) => deleteDrugGroup(id),
      retry: false,
      onSuccess: invalidate,
    }),
  };
}
