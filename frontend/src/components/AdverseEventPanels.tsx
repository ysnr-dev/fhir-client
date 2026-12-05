import { useState } from "react";
import { useAdverseEvent, useDeleteAdverseEvent, useSaveAdverseEvent } from "../api/queries";
import {
  MAX_SUSPECT_DRUGS,
  adverseEventLabel,
  buildAdverseEvent,
  emptyAdverseEventForm,
  formValuesOf,
  medicationAdverseEventRef,
  suspectDrugPeriod,
  validateAdverseEvent,
  validateSuspectDrugs,
  type AdverseEventFormValues,
  type AdverseEventRecord,
  type SuspectDrug,
} from "../fhir/adverseEventHelpers";
import { isPatientMismatch } from "../fhir/patientHelpers";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { useValidationError } from "../hooks/useValidationError";
import { today } from "../lib/dates";
import { AdverseEventFields } from "./AdverseEventFields";
import { ErrorBanner } from "./ErrorBanner";
import { TrashIcon } from "./icons/TrashIcon";
import { SuspectDrugPickerModal } from "./SuspectDrugPickerModal";

// 薬剤(処方・注射)の有害事象の登録・編集(カルテ右ペイン。docs/safety-report-design.md §2.4)。
// 化学療法・放射線治療・放射線検査の有害事象は治療の側の記録のモーダルで書き、ここでは治療に紐づかない
// 薬剤の副作用を、被疑薬(患者の処方・注射から選ぶ)とともに記録する。

export function AdverseEventCreatePanel({ patientId, onSaved }: { patientId: string; onSaved: () => void }) {
  return <AdverseEventForm patientId={patientId} onSaved={onSaved} />;
}

export function AdverseEventEditPanel({
  patientId,
  observationId,
  onSaved,
}: {
  patientId: string;
  observationId: string;
  onSaved: () => void;
}) {
  // 開いた時点の内容に固定する(保存後の読み直しでフォームの元を差し替えない)。
  const query = useEditSnapshot(useAdverseEvent(observationId), observationId);
  const record = query.data ?? undefined;
  const patientMismatch = record ? isPatientMismatch(patientId, record.observation.subject) : false;

  return (
    <>
      <ErrorBanner error={query.error} />
      {patientMismatch && <ErrorBanner error={new Error("指定された有害事象は別の患者のものです。")} />}
      {query.isLoading ? (
        <p>読み込み中...</p>
      ) : record && !patientMismatch ? (
        <AdverseEventForm patientId={patientId} record={record} onSaved={onSaved} />
      ) : query.data === null ? (
        <p className="patient-table__empty">この有害事象は見つかりませんでした。</p>
      ) : null}
    </>
  );
}

function AdverseEventForm({
  patientId,
  record,
  onSaved,
}: {
  patientId: string;
  record?: AdverseEventRecord;
  onSaved: () => void;
}) {
  const save = useSaveAdverseEvent();
  const remove = useDeleteAdverseEvent();
  const [validationError, setValidationError, validationErrorRef] = useValidationError();
  const [values, setValues] = useState<AdverseEventFormValues>(() =>
    record ? formValuesOf(record) : emptyAdverseEventForm(today()),
  );
  const [drugs, setDrugs] = useState<SuspectDrug[]>(() => record?.suspectDrugs ?? []);
  const [picking, setPicking] = useState(false);
  const pending = save.isPending || remove.isPending;

  function update<K extends keyof AdverseEventFormValues>(key: K, value: AdverseEventFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  function handleSubmit() {
    const message = validateAdverseEvent(values) ?? validateSuspectDrugs(drugs);
    setValidationError(message);
    if (message) return;
    save.mutate(
      // 編集では元の記録者を残す(編集した人で上書きしない)。新規は保存時に入る。
      buildAdverseEvent(values, patientId, medicationAdverseEventRef(drugs), record?.id, record?.performer),
      { onSuccess: onSaved },
    );
  }

  function handleDelete() {
    if (!record) return;
    if (!window.confirm(`${adverseEventLabel(record)} を削除します。よろしいですか？`)) return;
    remove.mutate(record.id, { onSuccess: onSaved });
  }

  return (
    <div className="regimen-adverse">
      {validationError && (
        <div className="error-banner" role="alert" ref={validationErrorRef}>
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}
      <ErrorBanner error={save.error ?? remove.error} />

      <fieldset className="regimen-apply__fields">
        <legend>有害事象</legend>
        <AdverseEventFields values={values} onChange={update} />
      </fieldset>

      <fieldset className="regimen-apply__fields">
        <legend>被疑薬</legend>
        <ul className="regimen-adverse__list">
          {drugs.map((drug) => (
            <li key={drug.requestId} className="regimen-adverse__item">
              <span className="regimen-adverse__term">{drug.name}</span>
              <span className="regimen-adverse__period">{suspectDrugPeriod(drug)}</span>
              <span className="regimen-adverse__actions">
                <button
                  type="button"
                  className="rp-card__icon-button"
                  title={`${drug.name}を削除`}
                  aria-label={`${drug.name}を削除`}
                  onClick={() => setDrugs((list) => list.filter((d) => d.requestId !== drug.requestId))}
                >
                  <TrashIcon />
                </button>
              </span>
              <span className="regimen-adverse__meta">
                {[drug.route, drug.dose, drug.reason].filter(Boolean).join(" ・ ")}
              </span>
            </li>
          ))}
        </ul>
        <div className="lab-order-item__actions">
          <button
            type="button"
            className="rp-card__compact-button"
            // 候補は発現日の前に使っていた薬剤なので、発現日が無いと引けない。
            disabled={!values.onset || drugs.length >= MAX_SUSPECT_DRUGS}
            onClick={() => setPicking(true)}
          >
            追加
          </button>
        </div>
      </fieldset>

      {picking && (
        <SuspectDrugPickerModal
          patientId={patientId}
          onset={values.onset}
          selected={drugs}
          onSelect={(drug) => {
            setDrugs((list) => [...list, drug]);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}

      <div className="lab-order-item__actions">
        <button type="button" onClick={handleSubmit} disabled={pending}>
          {record ? "更新" : "登録"}
        </button>
        {record && (
          <button type="button" onClick={handleDelete} disabled={pending}>
            削除
          </button>
        )}
      </div>
    </div>
  );
}
