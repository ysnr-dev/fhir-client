import { useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  isPayerNumber,
  publicExpenseCandidatesQuery,
  usePublicExpenseCandidates,
  type PublicExpenseCandidateParams,
} from "../api/masterQueries";
import {
  COVERAGE_STATUS_OPTIONS,
  emptyCoverageForm,
  INSURANCE_CARD_CLASSIFICATIONS,
  isSubsidyKind,
  KIND_ENTRY_GROUPS,
  kindFieldsOf,
  newCoverageEntry,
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
}: CoverageFormProps) {
  const [values, setValues] = useState<CoverageFormValues>(initialValues ?? emptyCoverageForm);
  const [validationError, setValidationError] = useState<string | null>(null);

  const update = makeFieldUpdater(setValues);
  const insurance = kind === "insurance";
  const assistance = kind === "medical-assistance";
  const subsidy = isSubsidyKind(kind);
  const allFields = kindFieldsOf(kind, values.insurerNumber);
  const kindFields = allFields.filter((field) => field.kind !== "textarea");
  // 長い文章の欄(備考)は、ほかの項目と並べずに末尾に 1 つずつ置く。
  const textFields = allFields.filter((field) => field.kind === "textarea");
  const statusField = editing && !imported;

  // 公費は国公費マスタ、医療費助成は地単公費マスタから、公費負担者番号に当たる制度を引く。
  const queryClient = useQueryClient();
  const candidateParams = (payerNumber: string): PublicExpenseCandidateParams => ({
    master: kind === "public-expense" ? "national" : "regional",
    payerNumber,
    on: values.periodStart || today(),
    birthDate,
  });
  const { data: candidates = [] } = usePublicExpenseCandidates(
    subsidy ? candidateParams(values.insurerNumber) : null,
  );
  const [choosing, setChoosing] = useState(false);
  const latestPayerNumber = useRef(values.insurerNumber);
  // この画面でマスタから入れた範囲。番号を打ち直したときに、前の制度の値を消すのに使う。
  const masterApplied = useRef<"none" | "common" | "candidate">("none");

  // 番号を入れ終えた時点で制度を引いて反映する。候補が 1 つならその内容を、複数ならどの候補でも
  // 同じ値だけを入れ、残りは「制度選択」で開く候補の表から選んでもらう。
  function handlePayerNumberChange(payerNumber: string) {
    const applied = masterApplied.current;
    setValues((prev) => ({
      ...(applied === "none" ? prev : clearMasterValues(prev, applied === "candidate")),
      insurerNumber: payerNumber,
    }));
    masterApplied.current = "none";
    latestPayerNumber.current = payerNumber;
    if (!isPayerNumber(payerNumber)) return;

    queryClient
      .fetchQuery(publicExpenseCandidatesQuery(candidateParams(payerNumber)))
      .then((found) => {
        if (latestPayerNumber.current !== payerNumber || found.length === 0) return;
        const only = found.length === 1 ? found[0] : undefined;
        setValues((prev) => (only ? applyCandidate(prev, only) : applyCommonValues(prev, found)));
        masterApplied.current = only ? "candidate" : "common";
      })
      .catch(() => undefined);
  }

  function handleCandidateSelect(candidate: PublicExpenseCandidate) {
    setValues((prev) => applyCandidate(prev, candidate));
    masterApplied.current = "candidate";
    setChoosing(false);
  }

  function updateField(key: string, value: string) {
    setValues((prev) => ({ ...prev, fields: { ...prev.fields, [key]: value } }));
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

      {subsidy && (
        <fieldset>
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
              maxLength={30}
              value={values.number}
              onChange={(e) => update("number", e.target.value)}
            />
          </label>
          {periodInputs}
          {statusField && statusSelect}
          {/* 番号から引いた名称は、引く前から場所を取っておく(入った瞬間にほかの欄が動かないように)。 */}
          <div className="coverage-form__name">
            <span>受給者証名</span>
            <strong>{values.certificationName || "\u00a0"}</strong>
          </div>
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
                min={0}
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
