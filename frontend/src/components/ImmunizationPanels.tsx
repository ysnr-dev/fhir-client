import { useMemo, useState } from "react";
import {
  useDoctorOptions,
  useImmunization,
  useNurseOptions,
  useOrderEnterer,
  usePatientAdmission,
  usePatientImmunizations,
  useSaveImmunization,
} from "../api/queries";
import { useVaccineTypes } from "../api/masterQueries";
import { FhirError } from "../api/fhirClient";
import {
  buildImmunizationCreateBundle,
  buildImmunizationUpdateBundle,
  emptyImmunizationForm,
  formValuesOf,
  validateImmunization,
  type ImmunizationFormValues,
  type ImmunizationRecord,
} from "../fhir/immunizationHelpers";
import { isPatientMismatch } from "../fhir/patientHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { useOrderContext } from "../hooks/useOrderContext";
import { useValidationError } from "../hooks/useValidationError";
import { nowDateTimeInput, nowFhirDateTime, toDateTimeInputValue } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { ImmunizationForm } from "./ImmunizationForm";

// 予防接種の登録・編集(カルテ右ペイン。docs/immunization-design.md §4.1)。登録は同時接種のワクチンを
// 1 つの transaction で書き、編集は読んだ版を ifMatch に添えて 1 件を組み直す。

const NO_HISTORY: ImmunizationRecord[] = [];

function ValidationBanner({ message, errorRef }: { message: string | null; errorRef: React.Ref<HTMLDivElement> }) {
  if (!message) return null;
  return (
    <div className="error-banner" role="alert" ref={errorRef}>
      <p className="error-banner__line error-banner__line--error">{message}</p>
    </div>
  );
}

// 接種者になれるのは医師と看護職、予診医になれるのは医師(docs/immunization-design.md §2.2)。
function useImmunizationStaff() {
  const doctorOptions = useDoctorOptions();
  const nurseOptions = useNurseOptions();
  const { doctors } = doctorOptions;
  const { nurses } = nurseOptions;
  const performers = useMemo(() => {
    const byId = new Map([...doctors, ...nurses].map((p) => [p.id, p]));
    return [...byId.values()].sort((a, b) => practitionerDisplayName(a).localeCompare(practitionerDisplayName(b), "ja"));
  }, [doctors, nurses]);
  return {
    performers,
    screeners: doctors,
    loaded: doctorOptions.isSuccess && nurseOptions.isSuccess,
    error: doctorOptions.error ?? nurseOptions.error,
  };
}

export function ImmunizationCreatePanel({ patientId, onSaved }: { patientId: string; onSaved: () => void }) {
  const enterer = useOrderEnterer();
  const [entered, setValues] = useState<ImmunizationFormValues>(() => ({
    ...emptyImmunizationForm(nowDateTimeInput()),
    performerId: enterer?.practitionerId ?? "",
    performerName: enterer?.display ?? "",
  }));
  const [validationError, setValidationError, errorRef] = useValidationError();
  const types = useVaccineTypes();
  const staff = useImmunizationStaff();
  // 接種者の初期値はログイン本人。本人が接種者になれない職種のときは空にして選ばせる。
  const values =
    staff.loaded && entered.performerId && !staff.performers.some((p) => p.id === entered.performerId)
      ? { ...entered, performerId: "", performerName: "" }
      : entered;
  const history = usePatientImmunizations(patientId);
  // 記録した診療科と入院(入院中なら今の入院に結ぶ。留置物と同じ)。
  const orderContext = useOrderContext();
  const admission = usePatientAdmission(patientId);
  const save = useSaveImmunization();

  function handleSubmit() {
    const error = validateImmunization(values);
    const rowTypes = values.rows.map((row) => types.find((t) => t.code === row.typeCode));
    const missing = rowTypes.some((t) => !t);
    setValidationError(error ?? (missing ? "種類を選んでください" : null));
    if (error || missing) return;
    save.mutate(
      buildImmunizationCreateBundle(values, rowTypes as NonNullable<(typeof rowTypes)[number]>[], {
        patientId,
        department: orderContext,
        encounterId: admission.data?.encounter?.id,
        recorded: nowFhirDateTime(),
      }),
      { onSuccess: onSaved },
    );
  }

  return (
    <>
      <ErrorBanner error={save.error} />
      <ErrorBanner error={staff.error} />
      <ErrorBanner error={history.error} />
      <ValidationBanner message={validationError} errorRef={errorRef} />
      <ImmunizationForm
        values={values}
        onChange={setValues}
        types={types}
        performers={staff.performers}
        screeners={staff.screeners}
        history={history.data?.items ?? NO_HISTORY}
        multiple
        onSubmit={handleSubmit}
        submitLabel="登録"
        submitting={save.isPending || admission.isPending}
      />
    </>
  );
}

export function ImmunizationEditPanel({
  patientId,
  immunizationId,
  onSaved,
}: {
  patientId: string;
  immunizationId: string;
  onSaved: () => void;
}) {
  // 開いた時点の版に固定する(読み直された版で保存させない)。
  const query = useEditSnapshot(useImmunization(immunizationId), immunizationId);
  const types = useVaccineTypes();
  const record = query.data ?? undefined;
  const patientMismatch = record ? isPatientMismatch(patientId, record.immunization.patient) : false;

  return (
    <>
      <ErrorBanner error={query.error} />
      {patientMismatch && <ErrorBanner error={new Error("指定された接種記録は別の患者のものです。")} />}
      {query.isLoading || types.length === 0 ? (
        <p>読み込み中...</p>
      ) : record && !patientMismatch ? (
        <EditForm patientId={patientId} record={record} onSaved={onSaved} />
      ) : query.data === null ? (
        <p className="patient-table__empty">この接種記録は見つかりませんでした。</p>
      ) : null}
    </>
  );
}

function EditForm({ patientId, record, onSaved }: { patientId: string; record: ImmunizationRecord; onSaved: () => void }) {
  const types = useVaccineTypes();
  const [values, setValues] = useState<ImmunizationFormValues>(() => {
    const initial = formValuesOf(record, types);
    return initial.transcribed ? initial : { ...initial, occurredAt: toDateTimeInputValue(initial.occurredAt) };
  });
  const [validationError, setValidationError, errorRef] = useValidationError();
  const [conflict, setConflict] = useState(false);
  const staff = useImmunizationStaff();
  const history = usePatientImmunizations(patientId);
  const save = useSaveImmunization();

  function handleSubmit() {
    const error = validateImmunization(values);
    // 無効にした種類の記録も直せるよう、マスタに無ければ記録の種類をそのまま使う。
    const type =
      types.find((t) => t.code === values.rows[0].typeCode) ??
      (values.rows[0].typeCode === record.typeCode
        ? {
            id: 0,
            code: record.typeCode,
            name: record.typeName,
            enabled: false,
            display_order: null,
            program: null,
            route: null,
            dose_ml: null,
            doses: null,
            seasonal: false,
            products: [],
          }
        : undefined);
    setValidationError(error ?? (type ? null : "種類を選んでください"));
    if (error || !type) return;
    setConflict(false);
    save.mutate(buildImmunizationUpdateBundle(values, type, record), {
      onSuccess: onSaved,
      onError: (err) => {
        if (err instanceof FhirError && err.status === 412) setConflict(true);
      },
    });
  }

  return (
    <>
      {conflict ? (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">
            この接種記録は他の操作によって更新されています。画面を再読込してから再度編集してください。
          </p>
        </div>
      ) : (
        <ErrorBanner error={save.error} />
      )}
      <ErrorBanner error={staff.error} />
      <ValidationBanner message={validationError} errorRef={errorRef} />
      <ImmunizationForm
        values={values}
        onChange={setValues}
        types={types}
        performers={staff.performers}
        screeners={staff.screeners}
        history={(history.data?.items ?? NO_HISTORY).filter((r) => r.id !== record.id)}
        multiple={false}
        onSubmit={handleSubmit}
        submitLabel="更新"
        submitting={save.isPending}
      />
    </>
  );
}
