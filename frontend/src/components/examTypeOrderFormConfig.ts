import type { ExamItem, ExamItemSearchResult } from "../api/masterClient/examItem";
import { examTypeNameOf } from "../api/masterQueries/examMaster";
import type { Advisory } from "../fhir/advisoryHelpers";
import {
  emptyExamOrderForm,
  entryExamTypeName,
  splitExamOrderValues,
  type ExamOrderItemLine,
} from "../fhir/examOrderHelpers";
import { examPerformSummary, type ExamPerformFormValues } from "../fhir/examResultHelpers";
import type { ExamOrderFormConfig } from "./ExamOrderForm";

// 検査種別を軸に持つ部門(生理検査・内視鏡)の ExamOrderForm の設定。明細に写す部門の値は検査種別だけで、
// 部門の警告は持たない(感染症と施設の規則だけを表示し、確認は挟まない)。

type ExamTypeOrderFormConfig = ExamOrderFormConfig<
  ExamOrderItemLine,
  ExamItem,
  ExamItemSearchResult,
  ExamPerformFormValues
>;

const NO_ADVISORIES: Advisory[] = [];

export function examTypeOrderFormConfig(
  dept: Pick<
    ExamTypeOrderFormConfig,
    "advisoryContext" | "itemNoun" | "masterHooks" | "skipsNativeValidationWhenStacked" | "PerformInputModal"
  >,
): ExamTypeOrderFormConfig {
  return {
    ...dept,
    actNoun: "実施",
    emptyForm: emptyExamOrderForm,
    splitValues: splitExamOrderValues,
    lineFields: (item, catalog) => ({
      examTypeCode: item.exam_type_code ?? "",
      examTypeName: examTypeNameOf(catalog, item.exam_type_code),
    }),
    entryTypeName: entryExamTypeName,
    performSummary: examPerformSummary,
    useAdvisories: () => NO_ADVISORIES,
    confirmsAdvisories: false,
  };
}
