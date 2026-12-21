import { useState } from "react";
import { useAdverseEvent, useSaveAdverseEvent } from "../api/queries";
import {
  ADVERSE_EVENT_CAUSE_OPTIONS,
  MAX_SUSPECT_DRUGS,
  MAX_SUSPECT_VACCINES,
  buildAdverseEvent,
  emptyAdverseEventForm,
  formValuesOf,
  immunizationAdverseEventRef,
  isAdverseEventCause,
  medicationAdverseEventRef,
  orderAdverseEventRef,
  otherAdverseEventRef,
  suspectDrugPeriod,
  validateAdverseEvent,
  validateSuspectDrugs,
  validateSuspectVaccines,
  type AdverseEventCause,
  type AdverseEventFormValues,
  type AdverseEventRecord,
  type AdverseEventRef,
  type CauseOrder,
  type SuspectDrug,
  type SuspectVaccine,
} from "../fhir/adverseEventHelpers";
import { immunizationOccurredLabel } from "../fhir/immunizationHelpers";
import { isPatientMismatch } from "../fhir/patientHelpers";
import { suspectVaccineMeta } from "../fhir/suspectVaccineHelpers";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { useValidationError } from "../hooks/useValidationError";
import { today } from "../lib/dates";
import { AdverseEventFields } from "./AdverseEventFields";
import { CauseOrderPickerModal } from "./CauseOrderPickerModal";
import { ErrorBanner } from "./ErrorBanner";
import { TrashIcon } from "./icons/TrashIcon";
import { SuspectDrugPickerModal } from "./SuspectDrugPickerModal";
import { SuspectVaccinePickerModal } from "./SuspectVaccinePickerModal";

// 有害事象の登録・編集(カルテ右ペイン。docs/safety-report-design.md §2.4)。化学療法・放射線治療・放射線検査の
// 有害事象は治療の側の記録のモーダルで書き、ここではそれ以外を原因とともに記録する。原因は薬剤(被疑薬を患者の
// 処方・注射から選ぶ)・オーダー(処置・手術・輸血などを患者のオーダーから選ぶ)・予防接種(患者の接種記録から選ぶ。
// docs/immunization-design.md §6)・その他(自由記載。空なら原因不明)。

export function AdverseEventCreatePanel({
  patientId,
  startDate,
  onSaved,
}: {
  patientId: string;
  /** 発現日の初期値(マトリックスビューで選んだ日)。 */
  startDate?: string;
  onSaved: () => void;
}) {
  return <AdverseEventForm patientId={patientId} defaultOnset={startDate} onSaved={onSaved} />;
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
  defaultOnset,
  onSaved,
}: {
  patientId: string;
  record?: AdverseEventRecord;
  defaultOnset?: string;
  onSaved: () => void;
}) {
  const save = useSaveAdverseEvent();
  const [validationError, setValidationError, validationErrorRef] = useValidationError();
  const [values, setValues] = useState<AdverseEventFormValues>(() =>
    record ? formValuesOf(record) : emptyAdverseEventForm(defaultOnset ?? today()),
  );
  const [cause, setCause] = useState<AdverseEventCause>(() =>
    record && isAdverseEventCause(record.treatmentType) ? record.treatmentType : "medication",
  );
  const [drugs, setDrugs] = useState<SuspectDrug[]>(() => record?.suspectDrugs ?? []);
  const [causeOrder, setCauseOrder] = useState<CauseOrder | undefined>(() => record?.causeOrder);
  const [otherCause, setOtherCause] = useState(() =>
    record?.treatmentType === "other" ? record.treatmentName : "",
  );
  const [vaccines, setVaccines] = useState<SuspectVaccine[]>(() => record?.vaccines ?? []);
  const [picking, setPicking] = useState<"drug" | "order" | "vaccine" | null>(null);

  function update<K extends keyof AdverseEventFormValues>(key: K, value: AdverseEventFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  function causeError(): string | null {
    if (cause === "medication") return validateSuspectDrugs(drugs);
    if (cause === "order") return causeOrder ? null : "原因のオーダーを選んでください";
    if (cause === "immunization") {
      return (
        validateSuspectVaccines(vaccines) ??
        (vaccines.some((v) => v.occurredAt.slice(0, 10) > values.onset) ? "発現日より後の接種記録が選ばれています" : null)
      );
    }
    return null;
  }

  function causeRef(): AdverseEventRef {
    if (cause === "medication") return medicationAdverseEventRef(drugs);
    if (cause === "order" && causeOrder) return orderAdverseEventRef(causeOrder);
    if (cause === "immunization") return immunizationAdverseEventRef(vaccines);
    return otherAdverseEventRef(otherCause);
  }

  function handleSubmit() {
    const message = validateAdverseEvent(values) ?? causeError();
    setValidationError(message);
    if (message) return;
    save.mutate(
      // 編集では元の記録者を残す(編集した人で上書きしない)。新規は保存時に入る。
      buildAdverseEvent(values, patientId, causeRef(), record?.id, record?.performer),
      { onSuccess: onSaved },
    );
  }

  return (
    <div className="regimen-adverse">
      {validationError && (
        <div className="error-banner" role="alert" ref={validationErrorRef}>
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}
      <ErrorBanner error={save.error} />

      <fieldset className="regimen-apply__fields">
        <legend>有害事象</legend>
        <AdverseEventFields values={values} onChange={update} />
      </fieldset>

      <fieldset className="regimen-apply__fields">
        <legend>原因</legend>
        <div className="lab-order-item__fields">
          <label>
            種別
            <select value={cause} onChange={(e) => setCause(e.target.value as AdverseEventCause)}>
              {ADVERSE_EVENT_CAUSE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {cause === "other" && (
            <label className="regimen-apply__reason">
              原因
              <input type="text" value={otherCause} onChange={(e) => setOtherCause(e.target.value)} />
            </label>
          )}
        </div>

        {cause === "medication" && (
          <>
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
                onClick={() => setPicking("drug")}
              >
                被疑薬追加
              </button>
            </div>
          </>
        )}

        {cause === "order" && (
          <>
            {causeOrder && (
              <ul className="regimen-adverse__list">
                <li className="regimen-adverse__item">
                  <span className="regimen-adverse__term">{causeOrder.name}</span>
                  <span className="regimen-adverse__period">{causeOrder.date}</span>
                  <span className="regimen-adverse__actions">
                    <button
                      type="button"
                      className="rp-card__icon-button"
                      title={`${causeOrder.name}を削除`}
                      aria-label={`${causeOrder.name}を削除`}
                      onClick={() => setCauseOrder(undefined)}
                    >
                      <TrashIcon />
                    </button>
                  </span>
                </li>
              </ul>
            )}
            <div className="lab-order-item__actions">
              <button
                type="button"
                className="rp-card__compact-button"
                disabled={!values.onset}
                onClick={() => setPicking("order")}
              >
                オーダー選択
              </button>
            </div>
          </>
        )}

        {cause === "immunization" && (
          <>
            <ul className="regimen-adverse__list">
              {vaccines.map((vaccine) => (
                <li key={vaccine.immunizationId} className="regimen-adverse__item">
                  <span className="regimen-adverse__term">{vaccine.type || vaccine.name}</span>
                  <span className="regimen-adverse__period">{immunizationOccurredLabel(vaccine)}</span>
                  <span className="regimen-adverse__actions">
                    <button
                      type="button"
                      className="rp-card__icon-button"
                      title={`${vaccine.type || vaccine.name}を削除`}
                      aria-label={`${vaccine.type || vaccine.name}を削除`}
                      onClick={() => setVaccines((list) => list.filter((v) => v.immunizationId !== vaccine.immunizationId))}
                    >
                      <TrashIcon />
                    </button>
                  </span>
                  <span className="regimen-adverse__meta">{suspectVaccineMeta(vaccine)}</span>
                </li>
              ))}
            </ul>
            <div className="lab-order-item__actions">
              <button
                type="button"
                className="rp-card__compact-button"
                // 候補は発現日までに打った接種なので、発現日が無いと引けない。
                disabled={!values.onset || vaccines.length >= MAX_SUSPECT_VACCINES}
                onClick={() => setPicking("vaccine")}
              >
                接種記録追加
              </button>
            </div>
          </>
        )}
      </fieldset>

      {picking === "vaccine" && (
        <SuspectVaccinePickerModal
          patientId={patientId}
          onset={values.onset}
          selected={vaccines}
          onSelect={(vaccine) => {
            setVaccines((list) => [...list, vaccine]);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {picking === "drug" && (
        <SuspectDrugPickerModal
          patientId={patientId}
          onset={values.onset}
          selected={drugs}
          onSelect={(drug) => {
            setDrugs((list) => [...list, drug]);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {picking === "order" && (
        <CauseOrderPickerModal
          patientId={patientId}
          onset={values.onset}
          onSelect={(order) => {
            setCauseOrder(order);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}

      <div className="lab-order-item__actions">
        <button type="button" onClick={handleSubmit} disabled={save.isPending}>
          {record ? "更新" : "登録"}
        </button>
      </div>
    </div>
  );
}
