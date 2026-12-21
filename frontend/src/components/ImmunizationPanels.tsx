import { useMemo, useState } from "react";
import {
  useDoctorOptions,
  useFacilitySettings,
  useImmunization,
  useNurseOptions,
  useOrderEnterer,
  usePatientAdmission,
  usePatientImmunizations,
  usePatientImmunizationScreenings,
  useSaveImmunization,
} from "../api/queries";
import type { VaccineType } from "../api/masterClient";
import { useAllVaccineTypes, useVaccineTypes } from "../api/masterQueries";
import { FhirError } from "../api/fhirClient";
import {
  buildImmunizationCreateBundle,
  buildImmunizationUpdateBundle,
  DEFAULT_IMMUNIZATION,
  defaultScreeningId,
  emptyImmunizationForm,
  formValuesOf,
  immunizationDay,
  liveIntervalAdvisories,
  liveIntervalConflicts,
  validateImmunization,
  type ImmunizationFormValues,
  type ImmunizationRecord,
} from "../fhir/immunizationHelpers";
import { isPatientMismatch } from "../fhir/patientHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { useAdvisorySession } from "../hooks/useAdvisorySession";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { useOrderContext } from "../hooks/useOrderContext";
import { useValidationError } from "../hooks/useValidationError";
import { dateTimeInputOn, nowDateTimeInput, nowFhirDateTime, toDateTimeInputValue } from "../lib/dates";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryNotice } from "./AdvisoryNotice";
import { ErrorBanner } from "./ErrorBanner";
import { ImmunizationForm } from "./ImmunizationForm";

// 予防接種の登録・編集(カルテ右ペイン。docs/immunization-design.md §4.1)。登録は同時接種のワクチンを
// 1 つの transaction で書き、編集は読んだ版を ifMatch に添えて 1 件を組み直す。

const NO_HISTORY: ImmunizationRecord[] = [];
const NO_SCREENINGS: fhir4.QuestionnaireResponse[] = [];
const NO_TYPES: VaccineType[] = [];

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

// 注射の生ワクチンの間隔の確認(docs/immunization-design.md §5.2)。警告の共通の器に載せ、
// 確認の警告が残っていれば理由を入れるモーダルを挟んでから保存する。接種歴と種類(無効な行も含む)を
// 読み終えるまでは確認ができないので保存させない。
function useLiveIntervalGate(
  values: ImmunizationFormValues,
  records: ImmunizationRecord[],
  history: { isSuccess: boolean; error: unknown },
) {
  const allTypes = useAllVaccineTypes();
  const types = allTypes.data?.items ?? NO_TYPES;
  const input = useMemo(
    () => liveIntervalAdvisories(liveIntervalConflicts(values, types, records)),
    [values, types, records],
  );
  const session = useAdvisorySession(input, "immunization");
  const [confirmSubmit, setConfirmSubmit] = useState<(() => void) | null>(null);
  const ready = history.isSuccess && allTypes.isSuccess;

  /** 止める警告があれば文言を返す。無ければ submit を(必要なら確認のあとで)呼んで null を返す。 */
  function guard(submit: () => void): string | null {
    if (!ready) {
      return history.error || allTypes.error
        ? "接種歴を読み込めないため、生ワクチンの間隔を確認できません"
        : "接種歴を読み込み中です";
    }
    if (session.blocked.length > 0) return session.blocked.map((a) => a.message).join(" / ");
    if (session.pending.length > 0) {
      setConfirmSubmit(() => submit);
      return null;
    }
    session.confirm([]);
    submit();
    return null;
  }

  const notice = (
    <>
      <ErrorBanner error={allTypes.error} />
      <AdvisoryNotice advisories={session.advisories} />
    </>
  );
  const modal = (submitting: boolean) =>
    confirmSubmit && (
      <AdvisoryConfirmModal
        advisories={session.pending}
        submitting={submitting}
        onConfirm={(overrides) => {
          session.confirm(overrides);
          setConfirmSubmit(null);
          confirmSubmit();
        }}
        onCancel={() => setConfirmSubmit(null)}
      />
    );
  return { guard, notice, modal };
}

export function ImmunizationCreatePanel({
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
  const [entered, setValues] = useState<ImmunizationFormValues>(() => ({
    ...emptyImmunizationForm(startDate ? dateTimeInputOn(startDate) : nowDateTimeInput()),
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
  const records = history.data?.items ?? NO_HISTORY;
  const gate = useLiveIntervalGate(values, records, history);
  // 先に書いた予診票(テンプレート・Web 問診の取込)。接種日に書いたものがあれば初期値にし、選び直したらそれを使う。
  const facility = useFacilitySettings();
  const screenings = usePatientImmunizationScreenings(
    patientId,
    (facility.data?.immunization ?? DEFAULT_IMMUNIZATION).screening_template,
  );
  const screeningCandidates = screenings.data?.unlinked ?? NO_SCREENINGS;
  const [screeningChoice, setScreeningChoice] = useState<string | null>(null);
  const screeningId = values.transcribed
    ? ""
    : (screeningChoice ?? defaultScreeningId(screeningCandidates, values.occurredAt.slice(0, 10)));

  function handleSubmit() {
    const error = validateImmunization(values);
    const rowTypes = values.rows.map((row) => types.find((t) => t.code === row.typeCode));
    const missing = rowTypes.some((t) => !t);
    setValidationError(error ?? (missing ? "種類を選んでください" : null));
    if (error || missing) return;
    const blocked = gate.guard(() =>
      save.mutate(
        buildImmunizationCreateBundle(
          values,
          rowTypes as NonNullable<(typeof rowTypes)[number]>[],
          {
            patientId,
            department: orderContext,
            encounterId: admission.data?.encounter?.id,
            recorded: nowFhirDateTime(),
          },
          screeningCandidates.find((r) => r.id === screeningId),
        ),
        { onSuccess: onSaved },
      ),
    );
    if (blocked) setValidationError(blocked);
  }

  return (
    <>
      <ErrorBanner error={save.error} />
      <ErrorBanner error={staff.error} />
      <ErrorBanner error={history.error} />
      <ErrorBanner error={screenings.error} />
      <ValidationBanner message={validationError} errorRef={errorRef} />
      {gate.notice}
      <ImmunizationForm
        values={values}
        onChange={setValues}
        types={types}
        performers={staff.performers}
        screeners={staff.screeners}
        history={records}
        screening={{ candidates: screeningCandidates, value: screeningId, onChange: setScreeningChoice }}
        multiple
        onSubmit={handleSubmit}
        submitLabel="登録"
        submitting={save.isPending || admission.isPending}
      />
      {gate.modal(save.isPending)}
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
  const others = useMemo(
    () => (history.data?.items ?? NO_HISTORY).filter((r) => r.id !== record.id),
    [history.data, record.id],
  );
  const gate = useLiveIntervalGate(values, others, history);
  // 予診票の結び直し。今の予診票と、まだ結び付いていない予診票から選ぶ(空にすると外す)。
  const facility = useFacilitySettings();
  const screenings = usePatientImmunizationScreenings(
    patientId,
    (facility.data?.immunization ?? DEFAULT_IMMUNIZATION).screening_template,
  );
  const currentScreening = screenings.data?.byImmunizationId.get(record.id);
  // 同じ日に打ったほかの接種(同時接種)の予診票も候補にする(1 枚の予診票を複数の接種記録が共有する)。
  const screeningCandidates = useMemo(() => {
    const day = immunizationDay(record);
    const sameDay = others
      .filter((other) => immunizationDay(other) === day)
      .map((other) => screenings.data?.byImmunizationId.get(other.id));
    const all = [currentScreening, ...sameDay, ...(screenings.data?.unlinked ?? NO_SCREENINGS)];
    const byId = new Map(all.filter((r) => r?.id).map((r) => [r?.id, r as fhir4.QuestionnaireResponse]));
    return [...byId.values()];
  }, [currentScreening, screenings.data, others, record]);
  const [screeningChoice, setScreeningChoice] = useState<string | null>(null);
  const screeningId = screeningChoice ?? currentScreening?.id ?? "";
  // 未接種・転記にした記録では欄を出さず、結び付きも変えない。
  const screeningEditable = !values.transcribed && !values.rows[0].notDone;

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
            interval_days: null,
            live: false,
            age_from_months: null,
            age_to_months: null,
            products: [],
          }
        : undefined);
    setValidationError(error ?? (type ? null : "種類を選んでください"));
    if (error || !type) return;
    setConflict(false);
    const blocked = gate.guard(() =>
      save.mutate(
        buildImmunizationUpdateBundle(
          values,
          type,
          record,
          screeningEditable
            ? { previous: currentScreening, next: screeningCandidates.find((r) => r.id === screeningId) }
            : undefined,
        ),
        {
          onSuccess: onSaved,
          onError: (err) => {
            if (err instanceof FhirError && err.status === 412) setConflict(true);
          },
        },
      ),
    );
    if (blocked) setValidationError(blocked);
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
      <ErrorBanner error={history.error} />
      <ErrorBanner error={screenings.error} />
      <ValidationBanner message={validationError} errorRef={errorRef} />
      {gate.notice}
      <ImmunizationForm
        values={values}
        onChange={setValues}
        types={types}
        performers={staff.performers}
        screeners={staff.screeners}
        history={others}
        screening={
          screeningEditable
            ? { candidates: screeningCandidates, value: screeningId, onChange: setScreeningChoice }
            : undefined
        }
        multiple={false}
        onSubmit={handleSubmit}
        submitLabel="更新"
        submitting={save.isPending}
      />
      {gate.modal(save.isPending)}
    </>
  );
}
