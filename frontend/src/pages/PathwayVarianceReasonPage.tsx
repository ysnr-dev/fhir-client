import type { PathwayVarianceReason } from "../api/masterClient";
import { pathwayVarianceReasonHooks } from "../api/masterQueries";
import { VARIANCE_CATEGORY_OPTIONS } from "../fhir/pathwayVarianceReasonHelpers";
import { SimpleMasterPage } from "./RadiotherapyMasterPages";

// クリニカルパスのバリアンスの理由のマスタ(docs/clinical-pathway-design.md §7.20)。

export function PathwayVarianceReasonPage() {
  return (
    <SimpleMasterPage<PathwayVarianceReason>
      title="バリアンス理由マスタ"
      itemLabel="理由"
      hooks={pathwayVarianceReasonHooks}
      defaults={{ category: "patient" }}
      fields={[
        {
          key: "category",
          label: "分類",
          type: "select",
          options: VARIANCE_CATEGORY_OPTIONS,
          column: true,
          compact: true,
        },
      ]}
    />
  );
}
