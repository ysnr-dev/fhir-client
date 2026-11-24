import { useMemo } from "react";
import { physioDatasetHooks } from "../api/masterQueries";
import { useRegisterPhysioPerform, type PhysioWorklistRow } from "../api/queries";
import { physioOrderItems } from "../fhir/physioOrderHelpers";
import {
  PHYSIO_ROUTE_OPTIONS,
  buildPhysioPerformBundle,
  physioRouteDisplay,
} from "../fhir/physioResultHelpers";
import {
  ExamPerformInputModal,
  type ExamPerformInputConfig,
  type ExamPerformInputProps,
} from "./ExamPerformInputModal";

// 生理検査の実施入力。入力欄は 3 部門共通の ExamPerformInputModal で、部門ごとの違いだけをここで渡す。
// 薬剤は負荷心電図の薬剤負荷・気道可逆性試験の気管支拡張薬など。ロット番号の欄は出さない。

const CONFIG: ExamPerformInputConfig = {
  itemsLabel: "検査内容",
  emptyItemsText: "検査項目なし",
  datasetHooks: physioDatasetHooks,
  routeOptions: PHYSIO_ROUTE_OPTIONS,
  routeDisplay: physioRouteDisplay,
  recordsLotNumber: false,
};

interface Props {
  row: PhysioWorklistRow;
  onClose: () => void;
}

/** 生理検査一覧の「実施」。入力した内容をその場で登録する。 */
export function PhysioPerformModal({ row, onClose }: Props) {
  const register = useRegisterPhysioPerform();

  const items = useMemo(
    () => physioOrderItems(row.order, row.itemRequests),
    [row.order, row.itemRequests],
  );

  return (
    <PhysioPerformInputModal
      items={items}
      submitLabel="実施登録"
      submitting={register.isPending}
      submitError={register.error}
      onSubmit={(values) =>
        register.mutate(buildPhysioPerformBundle(values, row.order, row.task), { onSuccess: onClose })
      }
      onClose={onClose}
    />
  );
}

/** 送信先を持たない入力欄。オーダー画面の「即実施」はこれを直接使う。 */
export function PhysioPerformInputModal(props: ExamPerformInputProps) {
  return <ExamPerformInputModal config={CONFIG} {...props} />;
}
