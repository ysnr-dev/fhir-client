import { useOrderEnterer, useRadiologyTeam, useUpdateRadOrder } from "../api/queries";
import { withRadUrgentNotices } from "../fhir/radOrderNoticeHelpers";
import {
  buildDoRadOrderForm,
  buildRadOrderBundle,
  buildRadOrderUpdateBundle,
  emptyRadOrderForm,
} from "../fhir/radOrderHelpers";
import { buildRadOrderWithPerformBundle } from "../fhir/radResultHelpers";
import { useRadOrderInitialValues } from "../hooks/useRadOrderInitialValues";
import { createExamOrderPanels } from "./ExamOrderPanels";
import { RadOrderForm } from "./RadOrderForm";

// 放射線検査オーダーの登録・編集 UI。流れは ExamOrderPanels を参照。

/** 至急オーダーの登録を放射線部のチームに知らせる(チームが無ければ何も足さない)。 */
function useRadUrgentNotice() {
  const team = useRadiologyTeam();
  const enterer = useOrderEnterer();
  return (bundle: fhir4.Bundle) => withRadUrgentNotices(bundle, team, enterer ?? undefined);
}

const panels = createExamOrderPanels({
  worklistKey: "rad-worklist",
  useDecorateCreate: useRadUrgentNotice,
  useInitialValues: useRadOrderInitialValues,
  useUpdateOrder: useUpdateRadOrder,
  emptyForm: emptyRadOrderForm,
  buildDoForm: buildDoRadOrderForm,
  buildOrderBundle: buildRadOrderBundle,
  buildOrderWithPerformBundle: buildRadOrderWithPerformBundle,
  buildOrderUpdateBundle: buildRadOrderUpdateBundle,
  Form: RadOrderForm,
});

export const RadOrderCreatePanel = panels.CreatePanel;
export const RadOrderEditPanel = panels.EditPanel;
