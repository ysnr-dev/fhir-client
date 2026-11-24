import { useMemo } from "react";
import { treatmentDatasetHooks } from "../api/masterQueries";
import { useRegisterTreatmentPerform, type TreatmentWorklistRow } from "../api/queries";
import { treatmentOrderItems } from "../fhir/treatmentOrderHelpers";
import {
  TREATMENT_ROUTE_OPTIONS,
  buildTreatmentPerformBundle,
  treatmentRouteDisplay,
} from "../fhir/treatmentResultHelpers";
import {
  ExamPerformInputModal,
  type ExamPerformInputConfig,
  type ExamPerformInputProps,
} from "./ExamPerformInputModal";

// 処置の実施入力。入力欄は 3 部門共通の ExamPerformInputModal で、部門ごとの違いだけをここで渡す。
// 薬剤は局所麻酔・消毒・外用薬など。診療行為の検索は処置の章(J)から開く。

const CONFIG: ExamPerformInputConfig = {
  itemsLabel: "処置内容",
  emptyItemsText: "処置項目なし",
  datasetHooks: treatmentDatasetHooks,
  routeOptions: TREATMENT_ROUTE_OPTIONS,
  routeDisplay: treatmentRouteDisplay,
  recordsLotNumber: true,
  procedureSection: "J",
};

interface Props {
  row: TreatmentWorklistRow;
  onClose: () => void;
}

/** 処置一覧の「実施」。入力した内容をその場で登録する。 */
export function TreatmentPerformModal({ row, onClose }: Props) {
  const register = useRegisterTreatmentPerform();

  const items = useMemo(
    () => treatmentOrderItems(row.order, row.itemRequests),
    [row.order, row.itemRequests],
  );

  return (
    <TreatmentPerformInputModal
      items={items}
      submitLabel="実施登録"
      submitting={register.isPending}
      submitError={register.error}
      onSubmit={(values) =>
        register.mutate(buildTreatmentPerformBundle(values, row.order, row.task), { onSuccess: onClose })
      }
      onClose={onClose}
    />
  );
}

/** 送信先を持たない入力欄。オーダー画面の「即実施」はこれを直接使う。 */
export function TreatmentPerformInputModal(props: ExamPerformInputProps) {
  return <ExamPerformInputModal config={CONFIG} {...props} />;
}
