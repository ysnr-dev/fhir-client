import { simpleMasterClient, type SimpleMasterRow } from "./radiotherapy";

// ---- クリニカルパスのバリアンスの理由のマスタ(docs/clinical-pathway-design.md §7.20) ----

export interface PathwayVarianceReason extends SimpleMasterRow {
  /** 大分類。patient / staff / system / social */
  category: string;
}

export const pathwayVarianceReasonClient = simpleMasterClient<PathwayVarianceReason>(
  "/master/pathway_variance_reasons",
);
