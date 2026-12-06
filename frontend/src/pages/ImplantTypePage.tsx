import type { ImplantType } from "../api/masterClient";
import { implantTypeHooks } from "../api/masterQueries";
import { IMPLANT_KIND_OPTIONS, MRI_SAFETY_OPTIONS } from "../fhir/implantHelpers";
import { SimpleMasterPage } from "./RadiotherapyMasterPages";

// 植込み機器の種別マスタ(docs/implant-device-design.md §3)。MRI 対応は製品台帳に無い製品を
// 登録するときの初期値。

export function ImplantTypePage() {
  return (
    <SimpleMasterPage<ImplantType>
      title="植込み機器種別マスタ"
      itemLabel="種別"
      hooks={implantTypeHooks}
      defaults={{ kind: "other", default_mri_safety: null }}
      fields={[
        { key: "kind", label: "区分", type: "select", options: IMPLANT_KIND_OPTIONS, column: true, compact: true },
        {
          key: "default_mri_safety",
          label: "MRI 対応",
          type: "select",
          options: MRI_SAFETY_OPTIONS,
          optional: true,
          column: true,
          compact: true,
        },
      ]}
    />
  );
}
