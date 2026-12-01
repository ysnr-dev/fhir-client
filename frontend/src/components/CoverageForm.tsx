import { useState, type FormEvent } from "react";
import {
  COVERAGE_STATUS_OPTIONS,
  emptyCoverageForm,
  INSURANCE_CARD_CLASSIFICATIONS,
  KIND_FIELDS,
  MEDICAL_TICKET_FIELDS,
  newCoverageEntry,
  RELATIONSHIP_OPTIONS,
  type CoverageFormValues,
  type CoverageKind,
  type CoverageStatus,
  type FieldValues,
  type QualificationField,
} from "../fhir/coverageFormHelpers";
import { makeFieldUpdater } from "../lib/form";
import { ErrorBanner } from "./ErrorBanner";
import { TrashIcon } from "./icons/TrashIcon";

interface CoverageFormProps {
  /** 登録する種類(保険・各種の証・医療扶助)。出す項目が決まる。 */
  kind: CoverageKind;
  initialValues?: CoverageFormValues;
  onSubmit: (values: CoverageFormValues) => void;
  submitting: boolean;
  submitError?: unknown;
  submitLabel?: string;
  /** 編集のときだけ状態(有効・失効)を選べる。登録は必ず有効。 */
  editing?: boolean;
  /** レセコンから取り込んだ保険。レセコンが上書きする項目は直せない。 */
  imported?: boolean;
}

export function CoverageForm({
  kind,
  initialValues,
  onSubmit,
  submitting,
  submitError,
  submitLabel = "登録",
  editing = false,
  imported = false,
}: CoverageFormProps) {
  const [values, setValues] = useState<CoverageFormValues>(initialValues ?? emptyCoverageForm);
  const [validationError, setValidationError] = useState<string | null>(null);

  const update = makeFieldUpdater(setValues);
  const insurance = kind === "insurance";
  const assistance = kind === "medical-assistance";
  const statusField = editing && !imported;

  function updateField(key: string, value: string) {
    setValues((prev) => ({ ...prev, fields: { ...prev.fields, [key]: value } }));
  }

  function updateTicket(entryKey: number, key: string, value: string) {
    setValues((prev) => ({
      ...prev,
      medicalTickets: prev.medicalTickets.map((entry) =>
        entry.key === entryKey ? { ...entry, values: { ...entry.values, [key]: value } } : entry,
      ),
    }));
  }

  function addTicket() {
    setValues((prev) => ({ ...prev, medicalTickets: [...prev.medicalTickets, newCoverageEntry()] }));
  }

  function removeTicket(entryKey: number) {
    setValues((prev) => ({
      ...prev,
      medicalTickets: prev.medicalTickets.filter((entry) => entry.key !== entryKey),
    }));
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (!assistance && values.periodStart && values.periodEnd && values.periodEnd < values.periodStart) {
      setValidationError("有効終了日は有効開始日以降にしてください。");
      return;
    }

    setValidationError(null);
    onSubmit(values);
  }

  const statusSelect = (
    <label>
      状態
      <select value={values.status} onChange={(e) => update("status", e.target.value as CoverageStatus)}>
        {COVERAGE_STATUS_OPTIONS.map((option) => (
          <option key={option.code} value={option.code}>
            {option.display}
          </option>
        ))}
      </select>
    </label>
  );

  const periodInputs = (
    <>
      <label>
        有効開始日
        <input
          type="date"
          value={values.periodStart}
          onChange={(e) => update("periodStart", e.target.value)}
        />
      </label>
      <label>
        有効終了日
        <input type="date" value={values.periodEnd} onChange={(e) => update("periodEnd", e.target.value)} />
      </label>
    </>
  );

  return (
    <form className="prescription-form" onSubmit={handleSubmit}>
      {insurance && (
        <div className="condition-form__row">
          <label>
            被保険者証区分
            <select
              value={values.classification}
              onChange={(e) => update("classification", e.target.value)}
              required={!imported}
            >
              <option value="">{imported ? "" : "選択してください"}</option>
              {INSURANCE_CARD_CLASSIFICATIONS.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.display}
                </option>
              ))}
            </select>
          </label>
          {statusField && statusSelect}
        </div>
      )}

      {insurance && (
        <fieldset disabled={imported}>
          <legend>保険</legend>
          <label>
            保険者番号
            <input
              type="text"
              inputMode="numeric"
              maxLength={8}
              value={values.insurerNumber}
              onChange={(e) => update("insurerNumber", e.target.value)}
            />
          </label>
          <label>
            保険者名称
            <input
              type="text"
              value={values.insurerName}
              onChange={(e) => update("insurerName", e.target.value)}
            />
          </label>
          <label>
            記号
            <input type="text" value={values.symbol} onChange={(e) => update("symbol", e.target.value)} />
          </label>
          <label>
            番号
            <input type="text" value={values.number} onChange={(e) => update("number", e.target.value)} />
          </label>
          <label>
            枝番
            <input
              type="text"
              inputMode="numeric"
              maxLength={2}
              className="coverage-form__short"
              value={values.branch}
              onChange={(e) => update("branch", e.target.value)}
            />
          </label>
          <label>
            本人・家族
            <select value={values.relationship} onChange={(e) => update("relationship", e.target.value)}>
              <option value="" />
              {RELATIONSHIP_OPTIONS.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.display}
                </option>
              ))}
            </select>
          </label>
          <label>
            負担割合(%)
            <input
              type="number"
              min={0}
              max={100}
              className="coverage-form__short"
              value={values.copayPercent}
              onChange={(e) => update("copayPercent", e.target.value)}
            />
          </label>
          {periodInputs}
        </fieldset>
      )}

      {assistance && (
        <fieldset>
          <legend>公費</legend>
          <label>
            公費負担者番号
            <input
              type="text"
              inputMode="numeric"
              maxLength={8}
              value={values.insurerNumber}
              onChange={(e) => update("insurerNumber", e.target.value)}
            />
          </label>
          <label>
            福祉事務所名
            <input
              type="text"
              value={values.insurerName}
              onChange={(e) => update("insurerName", e.target.value)}
            />
          </label>
          <label>
            受給者番号
            <input
              type="text"
              inputMode="numeric"
              maxLength={7}
              value={values.number}
              onChange={(e) => update("number", e.target.value)}
            />
          </label>
          {statusField && statusSelect}
        </fieldset>
      )}

      {insurance || assistance ? (
        <fieldset>
          <legend>資格</legend>
          <QualificationInputs fields={KIND_FIELDS[kind]} values={values.fields} onChange={updateField} />
        </fieldset>
      ) : (
        <div className="coverage-form__fields">
          <QualificationInputs fields={KIND_FIELDS[kind]} values={values.fields} onChange={updateField} />
          {periodInputs}
          {statusField && statusSelect}
        </div>
      )}

      {assistance && (
        <fieldset>
          <legend>医療券・調剤券</legend>
          {values.medicalTickets.map((entry) => (
            <div key={entry.key} className="coverage-form__entry">
              <QualificationInputs
                fields={MEDICAL_TICKET_FIELDS}
                values={entry.values}
                onChange={(key, value) => updateTicket(entry.key, key, value)}
              />
              <button
                type="button"
                className="rp-card__icon-button coverage-form__entry-remove"
                onClick={() => removeTicket(entry.key)}
                title="医療券・調剤券を削除"
                aria-label="医療券・調剤券を削除"
              >
                <TrashIcon />
              </button>
            </div>
          ))}
          <button type="button" className="rp-card__compact-button coverage-form__entry-add" onClick={addTicket}>
            追加
          </button>
        </fieldset>
      )}

      {validationError && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}

      <ErrorBanner error={submitError} />

      <div className="prescription-form__actions">
        <button type="submit" disabled={submitting}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

interface QualificationInputsProps {
  fields: readonly QualificationField[];
  values: FieldValues;
  onChange: (key: string, value: string) => void;
}

/** 資格確認の項目の並び。項目の定義(種類・選択肢)から入力欄を出す。 */
function QualificationInputs({ fields, values, onChange }: QualificationInputsProps) {
  return (
    <>
      {fields.map((field) => {
        const value = values[field.key] ?? "";
        return (
          <label key={field.key}>
            {field.label}
            {field.kind === "code" ? (
              <select value={value} onChange={(e) => onChange(field.key, e.target.value)}>
                <option value="" />
                {(field.options ?? []).map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.display}
                  </option>
                ))}
              </select>
            ) : field.kind === "integer" ? (
              <input
                type="number"
                min={0}
                step={1}
                className="coverage-form__short"
                value={value}
                onChange={(e) => onChange(field.key, e.target.value)}
              />
            ) : (
              <input
                type={field.kind === "text" ? "text" : field.kind}
                value={value}
                onChange={(e) => onChange(field.key, e.target.value)}
              />
            )}
          </label>
        );
      })}
    </>
  );
}
