import { useMemo } from "react";
import { endoscopyDatasetHooks } from "../api/masterQueries";
import { useRegisterEndoscopyPerform, type EndoscopyWorklistRow } from "../api/queries";
import { endoscopyOrderItems } from "../fhir/endoscopyOrderHelpers";
import {
  ENDOSCOPY_ROUTE_OPTIONS,
  buildEndoscopyPerformBundle,
  endoscopyRouteDisplay,
} from "../fhir/endoscopyResultHelpers";
import {
  ExamPerformInputModal,
  type ExamPerformInputConfig,
  type ExamPerformInputProps,
} from "./ExamPerformInputModal";

// 内視鏡の実施入力。入力欄は 3 部門共通の ExamPerformInputModal で、部門ごとの違いだけをここで渡す。
// 薬剤は鎮静剤・鎮痙剤・咽頭麻酔・前処置薬など。

const CONFIG: ExamPerformInputConfig = {
  itemsLabel: "オーダー内容",
  emptyItemsText: "オーダー項目なし",
  datasetHooks: endoscopyDatasetHooks,
  routeOptions: ENDOSCOPY_ROUTE_OPTIONS,
  routeDisplay: endoscopyRouteDisplay,
  recordsLotNumber: true,
};

interface Props {
  row: EndoscopyWorklistRow;
  onClose: () => void;
}

/** 内視鏡一覧の「実施」。入力した内容をその場で登録する。 */
export function EndoscopyPerformModal({ row, onClose }: Props) {
  const register = useRegisterEndoscopyPerform();

  const items = useMemo(
    () => endoscopyOrderItems(row.order, row.itemRequests),
    [row.order, row.itemRequests],
  );

  return (
    <EndoscopyPerformInputModal
      items={items}
      submitLabel="実施登録"
      submitting={register.isPending}
      submitError={register.error}
      onSubmit={(values) =>
        register.mutate(buildEndoscopyPerformBundle(values, row.order, row.task), { onSuccess: onClose })
      }
      onClose={onClose}
    />
  );
}

/** 送信先を持たない入力欄。オーダー画面の「即実施」はこれを直接使う。 */
export function EndoscopyPerformInputModal(props: ExamPerformInputProps) {
  return <ExamPerformInputModal config={CONFIG} {...props} />;
}
