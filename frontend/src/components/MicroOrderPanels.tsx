import { useMemo } from "react";
import { useCreatePrescription, useUpdatePrescription } from "../api/queries";
import type { ProblemRef } from "../fhir/conditionHelpers";
import {
  buildDoMicroOrderForm,
  buildMicroOrderBundle,
  buildMicroOrderUpdateBundle,
  emptyMicroOrderForm,
  type MicroOrderFormValues,
} from "../fhir/microOrderHelpers";
import { orderRequester, withOrderWard } from "../fhir/orderHeader";
import { useMicroOrderInitialValues } from "../hooks/useMicroOrderInitialValues";
import { useDefaultOrderSetting } from "../hooks/useDefaultOrderSetting";
import { useOrderContext } from "../hooks/useOrderContext";
import { ErrorBanner } from "./ErrorBanner";
import { MicroOrderForm } from "./MicroOrderForm";

// 細菌検査オーダーの登録・編集 UI。カルテ画面の右ペインから使う。
// 送信は他オーダーと同じ transaction Bundle の POST なので mutation を共用する。

interface MicroOrderCreatePanelProps {
  patientId: string;
  /** DO(内容を流用して新規登録)する元の ServiceRequest id。 */
  sourceSrId?: string;
  defaultProblem?: ProblemRef;
  /** 開始日の初期値(マトリックスビューで選んだ日)。 */
  startDate?: string;
  onSaved: () => void;
}

export function MicroOrderCreatePanel({
  patientId,
  sourceSrId,
  defaultProblem,
  startDate,
  onSaved,
}: MicroOrderCreatePanelProps) {
  const createMicroOrder = useCreatePrescription();
  const source = useMicroOrderInitialValues(sourceSrId, patientId);
  // 入外区分の初期値は入院中なら「入院」。DO でも DO 元ではなくいまの状態に合わせる。
  const defaultSetting = useDefaultOrderSetting(patientId);
  // DO 元と入院かどうかの読み込み完了を待ってからフォームを描画する
  // (初期値は初回描画時のみ反映される)。
  const waiting = (sourceSrId && !source.ready) || !defaultSetting.ready;
  // DO も新しいオーダーなので、依頼元は DO 元ではなくヘッダーで選択中のものを使う。
  const requester = useOrderContext();

  const baseValues = useMemo(
    () =>
      source.initialValues
        ? buildDoMicroOrderForm(source.initialValues, defaultSetting.setting)
        : emptyMicroOrderForm(defaultProblem ?? null, defaultSetting.setting),
    [source.initialValues, defaultProblem, defaultSetting.setting],
  );
  // 開く日が指定されていれば(マトリックスビューで選んだ日)、その日を初期値にする。
  const initialValues = useMemo(
    () => (startDate ? { ...baseValues, startDate } : baseValues),
    [baseValues, startDate],
  );

  function handleSubmit(values: MicroOrderFormValues) {
    // 新規オーダーには登録時点の入院病棟も焼き付ける(部門の一覧が入院を引き直さずに済む)。
    const attribution = withOrderWard(requester, values.setting, defaultSetting);
    createMicroOrder.mutate(buildMicroOrderBundle(values, patientId, attribution), {
      onSuccess: onSaved,
    });
  }

  return (
    <>
      <ErrorBanner error={source.error} />

      {waiting ? (
        <p>読み込み中...</p>
      ) : (
        <MicroOrderForm
          patientId={patientId}
          initialValues={initialValues}
          onSubmit={handleSubmit}
          submitting={createMicroOrder.isPending}
          submitError={createMicroOrder.error}
        />
      )}
    </>
  );
}

interface MicroOrderEditPanelProps {
  patientId: string;
  srId: string;
  onSaved: () => void;
}

export function MicroOrderEditPanel({ patientId, srId, onSaved }: MicroOrderEditPanelProps) {
  const updateMicroOrder = useUpdatePrescription();
  const { serviceRequest, itemIds, initialValues, ready, patientMismatch, error } =
    useMicroOrderInitialValues(srId, patientId);

  function handleSubmit(values: MicroOrderFormValues) {
    // 別患者のオーダーを更新すると subject が URL の患者に書き換わってしまうので防ぐ。
    if (!serviceRequest || patientMismatch) return;
    // 依頼科・依頼医師は登録時のものを引き継ぐ(他オーダーの編集と同じ)。
    // 外した明細は、元の id との差分で DELETE される。
    updateMicroOrder.mutate(
      buildMicroOrderUpdateBundle(
        values,
        patientId,
        serviceRequest,
        itemIds,
        orderRequester(serviceRequest),
      ),
      { onSuccess: onSaved },
    );
  }

  return (
    <>
      <ErrorBanner error={error} />

      {!ready ? (
        <p>読み込み中...</p>
      ) : (
        serviceRequest &&
        initialValues && (
          <MicroOrderForm
            patientId={patientId}
            initialValues={initialValues}
            onSubmit={handleSubmit}
            submitting={updateMicroOrder.isPending}
            submitError={updateMicroOrder.error}
            submitLabel="更新"
          />
        )
      )}
    </>
  );
}
