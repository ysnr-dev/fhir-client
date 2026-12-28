import { type PathwayVarianceReason, pathwayVarianceReasonClient } from "../masterClient";
import { simpleMasterHooks } from "./radiotherapy";

// ---- クリニカルパスのバリアンスの理由のマスタ ----

export const pathwayVarianceReasonHooks = simpleMasterHooks<PathwayVarianceReason>(
  "pathway_variance_reasons",
  pathwayVarianceReasonClient,
);
