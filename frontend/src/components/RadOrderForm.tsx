import { useMemo } from "react";
import type { RadItem, RadItemSearchResult } from "../api/masterClient";
import {
  elementName,
  radItemLayoutHooks,
  useRadItemSearch,
  useRadItemsByCodes,
  useRadSetMembers,
} from "../api/masterQueries";
import type { Advisory } from "../fhir/advisoryHelpers";
import {
  bodySiteLabel,
  emptyRadOrderForm,
  entryModalityName,
  splitRadOrderValues,
  type RadOrderFormValues,
  type RadOrderItemLine,
} from "../fhir/radOrderHelpers";
import { radPerformSummary, type RadPerformFormValues } from "../fhir/radResultHelpers";
import { isContrastExam } from "../fhir/radSafetyHelpers";
import { usePregnancyAdvisory } from "../hooks/usePatientStateAdvisories";
import { useRadDuplicateAdvisories } from "../hooks/useRadDuplicateAdvisories";
import { useRadSafetyAdvisories } from "../hooks/useRadSafetyAdvisories";
import {
  ExamOrderForm,
  type ExamOrderFormConfig,
  type ExamOrderFormProps,
  type GroupFlagsProps,
} from "./ExamOrderForm";
import { RadPerformInputModal } from "./RadPerformModal";

// 放射線検査オーダーの入力フォーム。入力欄は ExamOrderForm で、部門ごとの違いだけをここで渡す。
// 明細には JJ1017 コード・種別(モダリティ)・部位・左右を写し、GP ごとに読影の要否と造影の同意書を持つ。
// 警告は被曝の判断に要る妊娠・授乳と、選んだ撮影項目で決まる造影・MRI の注意・重複撮影を足し、
// 止める警告・確認を要する警告は登録の前に扱う。

/** 被曝の判断に要る妊娠・授乳と、選んだ撮影項目で決まる造影・MRI の注意・重複撮影。 */
function useRadOrderAdvisories(patientId: string, values: RadOrderFormValues): Advisory[] {
  const radSafety = useRadSafetyAdvisories(patientId, values.items);
  const duplicates = useRadDuplicateAdvisories(
    patientId,
    values.items,
    values.undated ? "" : values.startDate,
  );
  const pregnancy = usePregnancyAdvisory(patientId);
  return useMemo(
    () => [...radSafety, ...duplicates, ...pregnancy],
    [radSafety, duplicates, pregnancy],
  );
}

/** GP の読影の要否と、造影を伴う GP の同意書取得済み。 */
function RadGroupFlags({ entry, setMode, onChange }: GroupFlagsProps<RadOrderItemLine>) {
  const { item, members } = entry;
  return (
    <div className="rad-gp__flags">
      <label>
        <input
          type="checkbox"
          checked={item.reportRequired !== false}
          onChange={(e) => onChange(item.code, { reportRequired: e.target.checked })}
        />
        読影
      </label>
      {!setMode && [item, ...members].some(isContrastExam) && (
        <label>
          <input
            type="checkbox"
            checked={item.contrastConsent === true}
            onChange={(e) => onChange(item.code, { contrastConsent: e.target.checked })}
          />
          造影同意書取得済
        </label>
      )}
    </div>
  );
}

const CONFIG: ExamOrderFormConfig<RadOrderItemLine, RadItem, RadItemSearchResult, RadPerformFormValues> = {
  advisoryContext: "rad-order",
  itemNoun: "撮影項目",
  actNoun: "撮影",
  masterHooks: {
    useItemSearch: useRadItemSearch,
    useItemsByCodes: useRadItemsByCodes,
    useSetMembers: useRadSetMembers,
    itemLayoutHooks: radItemLayoutHooks,
  },
  emptyForm: emptyRadOrderForm,
  splitValues: splitRadOrderValues,
  lineFields: (item, catalog) => ({
    jj1017Code: item.jj1017_code ?? "",
    modalityCode: item.modality_code ?? "",
    modalityName: elementName(catalog, "modality", item.modality_code),
    bodyPartCode: item.body_part_code ?? "",
    bodyPartName: elementName(catalog, "body_part", item.body_part_code),
    lateralityCode: item.laterality_code ?? "",
    lateralityName: elementName(catalog, "laterality", item.laterality_code),
    reportRequired: item.report_required,
  }),
  entryTypeName: entryModalityName,
  siteLabel: bodySiteLabel,
  performSummary: radPerformSummary,
  useAdvisories: useRadOrderAdvisories,
  confirmsAdvisories: true,
  skipsNativeValidationWhenStacked: false,
  PerformInputModal: RadPerformInputModal,
  GroupFlags: RadGroupFlags,
};

export function RadOrderForm(props: ExamOrderFormProps<RadOrderItemLine, RadPerformFormValues>) {
  return <ExamOrderForm config={CONFIG} {...props} />;
}
