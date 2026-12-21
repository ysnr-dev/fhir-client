import { useMemo } from "react";
import { useCreatePrescription, useFacilitySettings, useUpdateMedicalManagementOrder } from "../api/queries";
import { DEFAULT_DOCUMENT_REMINDER, managementFeeDocumentDueEntry } from "../fhir/documentDueHelpers";
import type { MissingFeeDocument } from "../fhir/managementFeeDocumentHelpers";
import type { ProblemRef } from "../fhir/conditionHelpers";
import { orderRequester, withOrderWard } from "../fhir/orderHeader";
import {
  buildDoMedicalManagementOrderForm,
  buildMedicalManagementOrderBundle,
  buildMedicalManagementOrderUpdateBundle,
  emptyMedicalManagementOrderForm,
  type MedicalManagementOrderFormValues,
} from "../fhir/medicalManagementOrderHelpers";
import { useDefaultOrderSetting } from "../hooks/useDefaultOrderSetting";
import { useOrderContext } from "../hooks/useOrderContext";
import { useMedicalManagementOrderInitialValues } from "../hooks/useMedicalManagementOrderInitialValues";
import { ErrorBanner } from "./ErrorBanner";
import { MedicalManagementOrderForm } from "./MedicalManagementOrderForm";

// 指導・管理料オーダーの登録・編集 UI。カルテ画面の右ペインから使う。
// 登録は他オーダーと同じ transaction Bundle の POST なので mutation を共用する。

interface MedicalManagementOrderCreatePanelProps {
  patientId: string;
  /** DO(内容を流用して新規登録)する元の ServiceRequest id。 */
  sourceSrId?: string;
  defaultProblem?: ProblemRef;
  /** 開始日の初期値(マトリックスビューで選んだ日)。 */
  startDate?: string;
  onSaved: () => void;
}

export function MedicalManagementOrderCreatePanel({
  patientId,
  sourceSrId,
  defaultProblem,
  startDate,
  onSaved,
}: MedicalManagementOrderCreatePanelProps) {
  const createOrder = useCreatePrescription();
  const source = useMedicalManagementOrderInitialValues(sourceSrId, patientId);
  const defaultSetting = useDefaultOrderSetting(patientId);
  const waiting = (sourceSrId && !source.ready) || !defaultSetting.ready;
  const requester = useOrderContext();
  const facility = useFacilitySettings();

  const baseValues = useMemo(
    () =>
      source.initialValues
        ? buildDoMedicalManagementOrderForm(source.initialValues, defaultSetting.setting)
        : { ...emptyMedicalManagementOrderForm(defaultSetting.setting), problem: defaultProblem ?? null },
    [source.initialValues, defaultProblem, defaultSetting.setting],
  );
  // 開く日が指定されていれば(マトリックスビューで選んだ日)、その日を初期値にする。
  const initialValues = useMemo(
    () => (startDate ? { ...baseValues, date: startDate } : baseValues),
    [baseValues, startDate],
  );

  function handleSubmit(values: MedicalManagementOrderFormValues, missing: MissingFeeDocument[]) {
    const attribution = withOrderWard(requester, values.setting, defaultSetting);
    const bundle = buildMedicalManagementOrderBundle(values, patientId, attribution);
    // 要件の文書が足りない項目は、指示医師あての文書作成の督促を同じ transaction で作る。
    const orderReference = bundle.entry?.[0]?.fullUrl;
    const settings = { ...DEFAULT_DOCUMENT_REMINDER, ...facility.data?.document_reminder };
    const reminders = orderReference
      ? missing.map((item) =>
          managementFeeDocumentDueEntry({
            orderReference,
            patientId,
            owner: attribution.practitionerId
              ? { reference: `Practitioner/${attribution.practitionerId}`, display: attribution.practitionerName }
              : undefined,
            itemName: item.name,
            itemCode: item.code,
            documentName: item.documentName,
            templateCodes: item.templateCodes,
            date: values.date,
            settings,
          }),
        )
      : [];
    createOrder.mutate({ ...bundle, entry: [...(bundle.entry ?? []), ...reminders] }, { onSuccess: onSaved });
  }

  return (
    <>
      <ErrorBanner error={source.error} />

      {waiting ? (
        <p>読み込み中...</p>
      ) : (
        <MedicalManagementOrderForm
          patientId={patientId}
          initialValues={initialValues}
          onSubmit={handleSubmit}
          submitting={createOrder.isPending}
          submitError={createOrder.error}
        />
      )}
    </>
  );
}

interface MedicalManagementOrderEditPanelProps {
  patientId: string;
  srId: string;
  onSaved: () => void;
}

export function MedicalManagementOrderEditPanel({ patientId, srId, onSaved }: MedicalManagementOrderEditPanelProps) {
  const updateOrder = useUpdateMedicalManagementOrder();
  const { serviceRequest, procedures, initialValues, ready, patientMismatch, error } =
    useMedicalManagementOrderInitialValues(srId, patientId);

  function handleSubmit(values: MedicalManagementOrderFormValues) {
    if (!serviceRequest || patientMismatch) return;

    // 依頼科・指示医師・病棟は登録時のものを引き継ぐ(他のオーダーの編集と同じ)。
    updateOrder.mutate(
      buildMedicalManagementOrderUpdateBundle(
        values,
        patientId,
        serviceRequest,
        procedures,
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
          <MedicalManagementOrderForm
            patientId={patientId}
            initialValues={initialValues}
            editingOrderId={srId}
            onSubmit={handleSubmit}
            submitting={updateOrder.isPending}
            submitError={updateOrder.error}
            submitLabel="更新"
          />
        )
      )}
    </>
  );
}
