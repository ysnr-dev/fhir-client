import { useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  isPayerNumber,
  publicExpenseCandidatesQuery,
  usePublicExpenseCandidates,
  type PublicExpenseCandidateParams,
} from "../api/masterQueries";
import {
  CERTIFICATE_KINDS,
  COVERAGE_STATUS_OPTIONS,
  emptyCoverageForm,
  INSURANCE_CARD_CLASSIFICATIONS,
  isSubsidyKind,
  KIND_ENTRY_GROUPS,
  formFieldsOf,
  isLateElderlyInsurer,
  normalizedCoverageForm,
  withFieldValue,
  ageOn,
  newCoverageEntry,
  COPAY_PERCENT_OPTIONS,
  RELATIONSHIP_OPTIONS,
  type CoverageEntry,
  type CoverageFormValues,
  type CoverageKind,
  type CoverageStatus,
  type FieldValues,
  type QualificationField,
} from "../fhir/coverageFormHelpers";
import {
  applyCandidate,
  applyCommonValues,
  clearMasterValues,
  type PublicExpenseCandidate,
} from "../fhir/publicExpenseMaster";
import { validateCoverageForm } from "../fhir/coverageValidation";
import type { CodeOption } from "../fhir/shared";
import { today } from "../lib/dates";
import { makeFieldUpdater } from "../lib/form";
import { ErrorBanner } from "./ErrorBanner";
import { PublicExpenseCandidateModal } from "./PublicExpenseCandidateModal";
import { TrashIcon } from "./icons/TrashIcon";

interface CoverageFormProps {
  /** 登録する種類(保険・各種の証・公費・医療費助成・医療扶助)。出す項目が決まる。 */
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
  /** 患者の生年月日。医療費助成の制度を年齢の条件で絞るのに使う。 */
  birthDate?: string;
  /** 証をぶら下げる保険の選択肢(証だけ)。 */
  insuranceOptions?: readonly CodeOption[];
  /** 患者のいま使える保険の負担割合(%)。国公費の本人負担割合を選ぶのに使う。 */
  insuranceCopay?: number;
  /** 患者のほかの保険・公費(編集中のものを除く)。二重登録や期間の重なりを見るのに使う。 */
  otherCoverages?: fhir4.Coverage[];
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
  birthDate,
  insuranceOptions = [],
  insuranceCopay,
  otherCoverages = [],
}: CoverageFormProps) {
  const [values, setValues] = useState<CoverageFormValues>(initialValues ?? emptyCoverageForm);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const update = makeFieldUpdater(setValues);
  const insurance = kind === "insurance";
  const assistance = kind === "medical-assistance";
  const subsidy = isSubsidyKind(kind);
  const certificate = CERTIFICATE_KINDS.includes(kind);
  const lateElderly = insurance && !imported && isLateElderlyInsurer(values.insurerNumber);
  const allFields = formFieldsOf(kind, values, ageOn(birthDate, values.periodStart || today()));
  const kindFields = allFields.filter((field) => field.kind !== "textarea");
  // 長い文章の欄(備考)は、ほかの項目と並べずに末尾に 1 つずつ置く。
  const textFields = allFields.filter((field) => field.kind === "textarea");
  const statusField = editing && !imported;

  // 公費負担者番号に当たる制度を、国公費マスタと地単公費マスタから引く。
  const queryClient = useQueryClient();
  const candidateParams = (payerNumber: string, periodStart: string): PublicExpenseCandidateParams => ({
    payerNumber,
    on: periodStart || today(),
    birthDate,
    insuranceCopay,
  });
  const { data: candidates = [] } = usePublicExpenseCandidates(
    subsidy && !imported ? candidateParams(values.insurerNumber, values.periodStart) : null,
  );
  const [choosing, setChoosing] = useState(false);
  const latestLookup = useRef("");
  // マスタから入れた範囲。別の制度の値を入れるときに、前の制度の値を消すのに使う。
  // 登録済みのものの値は、どこまでがマスタ由来か分からないので、候補を選んで入れたものとみなす。
  const masterApplied = useRef<"none" | "common" | "candidate">(editing && subsidy ? "candidate" : "none");
  // 最後に反映した番号と、そのとき当たった候補。同じ結果なら入れ直さない(手で直した値を残す)。
  // 登録済みのものは当たった候補が分からないので、同じ番号なら同じ結果とみなす。
  const appliedLookup = useRef<{ number: string; keys: string | null } | null>(
    editing && subsidy ? { number: initialValues?.insurerNumber ?? "", keys: null } : null,
  );
  // この画面で番号から制度を引いたか。引いたあとに有効開始日を変えたら、その日で引き直す。
  const lookedUp = useRef(false);

  // 制度を引いて反映する。候補が 1 つならその内容を、複数ならどの候補でも同じ値だけを入れ、
  // 残りは「制度選択」で開く候補の表から選んでもらう。前に入れた制度の値は入れ替える。
  // マスタに当たらない番号では何も変えない。
  function lookUpMaster(payerNumber: string, periodStart: string) {
    const params = candidateParams(payerNumber, periodStart);
    const lookup = `${payerNumber}|${params.on}`;
    latestLookup.current = lookup;
    if (!isPayerNumber(payerNumber)) return;

    lookedUp.current = true;
    queryClient
      .fetchQuery(publicExpenseCandidatesQuery(params))
      .then((found) => {
        if (latestLookup.current !== lookup || found.length === 0) return;
        const keys = found.map((candidate) => candidate.key).join(",");
        const last = appliedLookup.current;
        if (last && last.number === payerNumber && (last.keys === null || last.keys === keys)) return;

        appliedLookup.current = { number: payerNumber, keys };
        const applied = masterApplied.current;
        const only = found.length === 1 ? found[0] : undefined;
        setValues((prev) => {
          const base = applied === "none" ? prev : clearMasterValues(prev, applied === "candidate");
          return only ? applyCandidate(base, only) : applyCommonValues(base, found);
        });
        masterApplied.current = only ? "candidate" : "common";
      })
      .catch(() => undefined);
  }

  function handlePayerNumberChange(payerNumber: string) {
    update("insurerNumber", payerNumber);
    lookUpMaster(payerNumber, values.periodStart);
  }

  function handlePeriodStartChange(periodStart: string) {
    update("periodStart", periodStart);
    if (subsidy && lookedUp.current) lookUpMaster(values.insurerNumber, periodStart);
  }

  function handleCandidateSelect(candidate: PublicExpenseCandidate) {
    setValues((prev) => applyCandidate(prev, candidate));
    masterApplied.current = "candidate";
    setChoosing(false);
  }

  function updateField(key: string, value: string) {
    setValues((prev) => ({ ...prev, fields: withFieldValue(prev.fields, key, value) }));
  }

  function setEntries(groupKey: string, change: (entries: CoverageEntry[]) => CoverageEntry[]) {
    setValues((prev) => ({
      ...prev,
      entries: { ...prev.entries, [groupKey]: change(prev.entries[groupKey] ?? []) },
    }));
  }

  function updateEntry(groupKey: string, entryKey: number, key: string, value: string) {
    setEntries(groupKey, (entries) =>
      entries.map((entry) =>
        entry.key === entryKey ? { ...entry, values: { ...entry.values, [key]: value } } : entry,
      ),
    );
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();

    const { errors, warnings } = validateCoverageForm({
      kind,
      values,
      imported,
      otherCoverages,
      birthDate,
      payerNumberInMaster: candidates.length > 0,
      today: today(),
    });
    setValidationErrors(errors);
    if (errors.length > 0) return;
    if (warnings.length > 0 && !window.confirm(`${warnings.join("\n")}\n\nこのまま${submitLabel}しますか?`)) return;
    onSubmit(imported ? values : normalizedCoverageForm(kind, values));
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
          onChange={(e) => handlePeriodStartChange(e.target.value)}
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
          {!lateElderly && (
            <label>
              記号
              <input
                type="text"
                maxLength={20}
                value={values.symbol}
                onChange={(e) => update("symbol", e.target.value)}
              />
            </label>
          )}
          <label>
            番号
            <input
              type="text"
              maxLength={20}
              value={values.number}
              onChange={(e) => update("number", e.target.value)}
            />
          </label>
          {!lateElderly && (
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
          )}
          <label>
            本人・家族
            <select
              value={lateElderly ? "self" : values.relationship}
              onChange={(e) => update("relationship", e.target.value)}
              disabled={lateElderly}
            >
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
            <select value={values.copayPercent} onChange={(e) => update("copayPercent", e.target.value)}>
              <option value="" />
              {values.copayPercent && !COPAY_PERCENT_OPTIONS.some((option) => option.code === values.copayPercent) && (
                <option value={values.copayPercent}>{values.copayPercent}</option>
              )}
              {COPAY_PERCENT_OPTIONS.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.display}
                </option>
              ))}
            </select>
          </label>
          {periodInputs}
        </fieldset>
      )}

      {assistance && (
        <fieldset disabled={imported}>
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

      {subsidy && (
        <fieldset disabled={imported}>
          <legend>受給者証</legend>
          <label>
            公費負担者番号
            <input
              type="text"
              inputMode="numeric"
              maxLength={8}
              value={values.insurerNumber}
              onChange={(e) => handlePayerNumberChange(e.target.value)}
            />
          </label>
          <label>
            公費受給者番号
            <input
              type="text"
              inputMode="numeric"
              maxLength={30}
              value={values.number}
              onChange={(e) => update("number", e.target.value)}
            />
          </label>
          {periodInputs}
          {statusField && statusSelect}
          <label className="coverage-form__name">
            受給者証名
            <input
              type="text"
              maxLength={100}
              value={values.certificationName}
              onChange={(e) => update("certificationName", e.target.value)}
            />
          </label>
        </fieldset>
      )}

      {insurance || assistance || subsidy ? (
        <fieldset>
          <legend>{subsidy ? "負担" : "資格"}</legend>
          {subsidy && (
            <button
              type="button"
              className="coverage-form__choose"
              onClick={() => setChoosing(true)}
              disabled={candidates.length < 2}
            >
              {candidates.length < 2 ? "制度選択" : `制度選択(${candidates.length})`}
            </button>
          )}
          <QualificationInputs fields={kindFields} values={values.fields} onChange={updateField} />
        </fieldset>
      ) : (
        <div className="coverage-form__fields">
          {certificate && (
            <label>
              保険
              <select value={values.parentId} onChange={(e) => update("parentId", e.target.value)}>
                <option value="" />
                {insuranceOptions.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.display}
                  </option>
                ))}
              </select>
            </label>
          )}
          <QualificationInputs fields={kindFields} values={values.fields} onChange={updateField} />
          {periodInputs}
          {statusField && statusSelect}
        </div>
      )}

      {KIND_ENTRY_GROUPS[kind].map((group) => (
        <fieldset key={group.key}>
          <legend>{group.label}</legend>
          {(values.entries[group.key] ?? []).map((entry) => (
            <div key={entry.key} className="coverage-form__entry">
              <QualificationInputs
                fields={group.fields}
                values={entry.values}
                onChange={(key, value) => updateEntry(group.key, entry.key, key, value)}
              />
              <button
                type="button"
                className="rp-card__icon-button coverage-form__entry-remove"
                onClick={() => setEntries(group.key, (entries) => entries.filter((e) => e.key !== entry.key))}
                title={`${group.label}を削除`}
                aria-label={`${group.label}を削除`}
              >
                <TrashIcon />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="rp-card__compact-button coverage-form__entry-add"
            onClick={() => setEntries(group.key, (entries) => [...entries, newCoverageEntry()])}
          >
            追加
          </button>
        </fieldset>
      ))}

      {textFields.map((field) => (
        <label key={field.key}>
          {field.label}
          <textarea
            rows={4}
            value={values.fields[field.key] ?? ""}
            onChange={(e) => updateField(field.key, e.target.value)}
          />
        </label>
      ))}

      {choosing && candidates.length > 1 && (
        <PublicExpenseCandidateModal
          candidates={candidates}
          onSelect={handleCandidateSelect}
          onClose={() => setChoosing(false)}
        />
      )}

      {validationErrors.length > 0 && (
        <div className="error-banner" role="alert">
          {validationErrors.map((error) => (
            <p key={error} className="error-banner__line error-banner__line--error">
              {error}
            </p>
          ))}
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
        if (field.kind === "flag") {
          const on = field.options?.[0]?.code ?? "";
          return (
            <label key={field.key} className="prescription-form__check">
              <input
                type="checkbox"
                checked={value !== ""}
                onChange={(e) => onChange(field.key, e.target.checked ? on : "")}
              />
              {field.label}
            </label>
          );
        }
        return (
          <label key={field.key}>
            {field.label}
            {field.kind === "code" || field.options ? (
              <select value={value} onChange={(e) => onChange(field.key, e.target.value)}>
                <option value="" />
                {/* 選択肢に無い値(自治体が決めた所得区分のコードなど)も、そのまま選ばれた状態で残す。 */}
                {value && !field.options?.some((option) => option.code === value) && (
                  <option value={value}>{value}</option>
                )}
                {(field.options ?? []).map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.display}
                  </option>
                ))}
              </select>
            ) : field.kind === "integer" ? (
              <input
                type="number"
                min={field.min ?? 0}
                max={field.max}
                step={1}
                className="coverage-form__short"
                value={value}
                onChange={(e) => onChange(field.key, e.target.value)}
              />
            ) : (
              <input
                type={field.kind === "text" ? "text" : field.kind}
                maxLength={field.maxLength}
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
