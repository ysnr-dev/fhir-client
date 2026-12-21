import { useState } from "react";
import {
  useImplantRecord,
  useOrderEnterer,
  usePatientAdmission,
  usePatientImplants,
  usePractitionerOptions,
  useSaveImplant,
} from "../api/queries";
import { useImplantProductLookup, useImplantTypes } from "../api/masterQueries";
import { FhirError } from "../api/fhirClient";
import {
  buildImplantCreateBundle,
  buildImplantUpdateBundle,
  emptyImplantForm,
  implantFormValuesOf,
  implantProductPayloads,
  validateImplantForm,
  type ImplantFormValues,
  type ImplantRecord,
} from "../fhir/implantHelpers";
import { isPatientMismatch } from "../fhir/patientHelpers";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { useOrderContext } from "../hooks/useOrderContext";
import { useValidationError } from "../hooks/useValidationError";
import { dateTimeInputOn, nowDateTimeInput, toDateTimeInputValue } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { ImplantForm } from "./ImplantForm";

// 植込み機器の登録・編集(カルテ右ペイン。docs/implant-device-design.md §4.1)。登録は機器ごとに Device と
// 植込みの Procedure を 1 つの transaction で書き、編集は読んだ版を ifMatch に添えて組み直す。

export function ImplantCreatePanel({
  patientId,
  startDate,
  onSaved,
}: {
  patientId: string;
  /** 日付の初期値(マトリックスビューで選んだ日)。 */
  startDate?: string;
  onSaved: () => void;
}) {
  const enterer = useOrderEnterer();
  const [values, setValues] = useState<ImplantFormValues>(() => ({
    ...emptyImplantForm(startDate ? dateTimeInputOn(startDate) : nowDateTimeInput()),
    performerId: enterer?.practitionerId ?? "",
    performerName: enterer?.display ?? "",
  }));
  const [validationError, setValidationError, errorRef] = useValidationError();
  const types = useImplantTypes();
  const lookupProduct = useImplantProductLookup();
  const practitioners = usePractitionerOptions();
  const existing = usePatientImplants(patientId);
  // 記録した診療科と入院(入院中なら今の入院に結ぶ。留置物と同じ)。
  const orderContext = useOrderContext();
  const admission = usePatientAdmission(patientId);
  const save = useSaveImplant();

  function handleSubmit() {
    const error = validateImplantForm(values, existing.data ?? []);
    setValidationError(error);
    if (error) return;
    save.mutate(
      {
        bundle: buildImplantCreateBundle(values, types, {
          patientId,
          department: orderContext,
          encounterId: admission.data?.encounter?.id,
        }),
        products: implantProductPayloads(values.devices),
      },
      { onSuccess: onSaved },
    );
  }

  return (
    <>
      <ErrorBanner error={save.error} />
      <ErrorBanner error={practitioners.error} />
      <ErrorBanner error={existing.error} />
      {validationError && (
        <div className="error-banner" role="alert" ref={errorRef}>
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}
      <ImplantForm
        values={values}
        onChange={setValues}
        types={types}
        practitioners={practitioners.practitioners}
        lookupProduct={lookupProduct}
        multiple
        onSubmit={handleSubmit}
        submitLabel="登録"
        submitting={save.isPending || admission.isPending || existing.isPending}
      />
    </>
  );
}

export function ImplantEditPanel({
  patientId,
  procedureId,
  onSaved,
}: {
  patientId: string;
  procedureId: string;
  onSaved: () => void;
}) {
  // 開いた時点の版に固定する(読み直された版で保存させない)。
  const query = useEditSnapshot(useImplantRecord(procedureId), procedureId);
  const record = query.data ?? undefined;
  const patientMismatch = record ? isPatientMismatch(patientId, record.procedure.subject) : false;

  return (
    <>
      <ErrorBanner error={query.error} />
      {patientMismatch && <ErrorBanner error={new Error("指定された植込み機器は別の患者のものです。")} />}
      {query.isLoading ? (
        <p>読み込み中...</p>
      ) : record && !patientMismatch ? (
        <EditForm patientId={patientId} record={record} onSaved={onSaved} />
      ) : query.data === null ? (
        <p className="patient-table__empty">この植込み機器は見つかりませんでした。</p>
      ) : null}
    </>
  );
}

function EditForm({ patientId, record, onSaved }: { patientId: string; record: ImplantRecord; onSaved: () => void }) {
  const [values, setValues] = useState<ImplantFormValues>(() => {
    const initial = implantFormValuesOf(record);
    return {
      ...initial,
      implantedAt: initial.reported ? initial.implantedAt.slice(0, 10) : toDateTimeInputValue(initial.implantedAt),
    };
  });
  const [validationError, setValidationError, errorRef] = useValidationError();
  const [conflict, setConflict] = useState(false);
  const types = useImplantTypes();
  const lookupProduct = useImplantProductLookup();
  const practitioners = usePractitionerOptions();
  const existing = usePatientImplants(patientId);
  const save = useSaveImplant();

  function handleSubmit() {
    const others = (existing.data ?? []).filter((r) => r.id !== record.id);
    const error = validateImplantForm(values, others);
    setValidationError(error);
    if (error) return;
    setConflict(false);
    save.mutate(
      { bundle: buildImplantUpdateBundle(values, types, record), products: implantProductPayloads(values.devices) },
      {
        onSuccess: onSaved,
        onError: (err) => {
          if (err instanceof FhirError && err.status === 412) setConflict(true);
        },
      },
    );
  }

  return (
    <>
      {conflict ? (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">
            この植込み機器は他の操作によって更新されています。画面を再読込してから再度編集してください。
          </p>
        </div>
      ) : (
        <ErrorBanner error={save.error} />
      )}
      <ErrorBanner error={practitioners.error} />
      {validationError && (
        <div className="error-banner" role="alert" ref={errorRef}>
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}
      <ImplantForm
        values={values}
        onChange={setValues}
        types={types}
        practitioners={practitioners.practitioners}
        lookupProduct={lookupProduct}
        multiple={false}
        onSubmit={handleSubmit}
        submitLabel="更新"
        submitting={save.isPending || existing.isPending}
      />
    </>
  );
}
