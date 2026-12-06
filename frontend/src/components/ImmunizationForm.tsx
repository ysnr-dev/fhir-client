import type { VaccineType } from "../api/masterClient";
import {
  IMMUNIZATION_ORIGIN_OPTIONS,
  VACCINE_PROGRAM_OPTIONS,
  VACCINE_ROUTE_OPTIONS,
  VACCINE_SITE_OPTIONS,
  emptyImmunizationRow,
  rowWithProduct,
  rowWithType,
  screeningOptionLabel,
  type ImmunizationFormValues,
  type ImmunizationOrigin,
  type ImmunizationRecord,
  type ImmunizationRowValues,
} from "../fhir/immunizationHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { nowDateTimeInput } from "../lib/dates";
import { TrashIcon } from "./icons/TrashIcon";

// 予防接種の入力欄(docs/immunization-design.md §4.1)。上段は接種の共通項目、明細はワクチン 1 つで 1 行。
// 種類は施設マスタ、製品はその種類の採用製品から選ぶ。

interface ImmunizationFormProps {
  values: ImmunizationFormValues;
  onChange: (values: ImmunizationFormValues) => void;
  types: VaccineType[];
  /** 接種者の選択肢(医師・看護職)。 */
  performers: fhir4.Practitioner[];
  /** 予診医の選択肢(医師)。 */
  screeners: fhir4.Practitioner[];
  /** 患者の接種記録(回数の初期値に使う)。 */
  history: ImmunizationRecord[];
  /** 先に書いた予診票の候補。選ぶと保存のときに接種記録に結び付く。編集では今の予診票も候補に入る。 */
  screening?: {
    candidates: fhir4.QuestionnaireResponse[];
    value: string;
    onChange: (id: string) => void;
  };
  /** 同時接種の行を足せるか(編集は 1 件だけ)。 */
  multiple: boolean;
  onSubmit: () => void;
  submitLabel: string;
  submitting: boolean;
}

export function ImmunizationForm({
  values,
  onChange,
  types,
  performers,
  screeners,
  history,
  screening,
  multiple,
  onSubmit,
  submitLabel,
  submitting,
}: ImmunizationFormProps) {
  function update<K extends keyof ImmunizationFormValues>(key: K, value: ImmunizationFormValues[K]) {
    onChange({ ...values, [key]: value });
  }

  function updateRow(key: string, next: (row: ImmunizationRowValues) => ImmunizationRowValues) {
    onChange({ ...values, rows: values.rows.map((row) => (row.key === key ? next(row) : row)) });
  }

  // 選択肢に無い人が入っている記録(職種が変わった・退職した)は、その人を選択肢に残して開く。
  const practitionerSelect = (
    options: fhir4.Practitioner[],
    idKey: "performerId" | "screenerId",
    nameKey: "performerName" | "screenerName",
  ) => (
    <select
      value={values[idKey]}
      onChange={(e) => {
        const id = e.target.value;
        const selected = options.find((p) => p.id === id);
        const name = selected ? practitionerDisplayName(selected) : id === values[idKey] ? values[nameKey] : "";
        onChange({ ...values, [idKey]: id, [nameKey]: name });
      }}
    >
      <option value=""></option>
      {values[idKey] && !options.some((p) => p.id === values[idKey]) && (
        <option value={values[idKey]}>{values[nameKey] || values[idKey]}</option>
      )}
      {options.map((p) => (
        <option key={p.id} value={p.id}>
          {practitionerDisplayName(p)}
        </option>
      ))}
    </select>
  );

  // 転記は日付だけを持つので、切り替えで入力欄の形式に合わせる。
  function handleTranscribedChange(transcribed: boolean) {
    onChange({
      ...values,
      transcribed,
      occurredAt: transcribed ? values.occurredAt.slice(0, 10) : nowDateTimeInput(),
    });
  }

  return (
    <form
      className="vital-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <label className="immunization-form__check">
        <input
          type="checkbox"
          checked={values.transcribed}
          onChange={(e) => handleTranscribedChange(e.target.checked)}
        />
        転記
      </label>
      {values.transcribed && (
        <div className="qp-field">
          <label>
            <span className="qp-field__label">出所</span>
            <select value={values.origin} onChange={(e) => update("origin", e.target.value as ImmunizationOrigin)}>
              {IMMUNIZATION_ORIGIN_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="qp-field">
        <label>
          <span className="qp-field__label">{values.transcribed ? "接種日" : "接種日時"}</span>
          <input
            type={values.transcribed ? "date" : "datetime-local"}
            value={values.occurredAt}
            onChange={(e) => update("occurredAt", e.target.value)}
          />
        </label>
      </div>
      {!values.transcribed && (
        <>
          <div className="qp-field">
            <label>
              <span className="qp-field__label">接種者</span>
              {practitionerSelect(performers, "performerId", "performerName")}
            </label>
          </div>
          <div className="qp-field">
            <label>
              <span className="qp-field__label">予診医</span>
              {practitionerSelect(screeners, "screenerId", "screenerName")}
            </label>
          </div>
          {screening && (
            <div className="qp-field">
              <label>
                <span className="qp-field__label">予診票</span>
                <select value={screening.value} onChange={(e) => screening.onChange(e.target.value)}>
                  <option value=""></option>
                  {screening.candidates.map((response) => (
                    <option key={response.id} value={response.id}>
                      {screeningOptionLabel(response)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </>
      )}

      {values.rows.map((row, index) => {
        const type = types.find((t) => t.code === row.typeCode);
        const products = (type?.products ?? []).filter((p) => p.enabled || String(p.id) === row.productId);
        const set = <K extends keyof ImmunizationRowValues>(key: K, value: ImmunizationRowValues[K]) =>
          updateRow(row.key, (current) => ({ ...current, [key]: value }));
        return (
          <fieldset key={row.key} className="immunization-form__row">
            <legend className="immunization-form__legend">
              {multiple ? `ワクチン ${index + 1}` : "ワクチン"}
            </legend>
            {multiple && values.rows.length > 1 && (
              <button
                type="button"
                className="rp-card__icon-button immunization-form__remove"
                title="ワクチンを削除"
                aria-label="ワクチンを削除"
                onClick={() => onChange({ ...values, rows: values.rows.filter((r) => r.key !== row.key) })}
              >
                <TrashIcon />
              </button>
            )}
            <div className="qp-field">
              <label>
                <span className="qp-field__label">種類</span>
                <select
                  value={row.typeCode}
                  onChange={(e) =>
                    updateRow(row.key, (current) =>
                      rowWithType(
                        current,
                        types.find((t) => t.code === e.target.value),
                        history,
                        values.transcribed ? undefined : values.occurredAt.slice(0, 10),
                      ),
                    )
                  }
                >
                  <option value=""></option>
                  {/* 無効にした種類の記録も編集で開けるよう、マスタに無い種類は記録の値で出す。 */}
                  {row.typeCode && !type && <option value={row.typeCode}>{row.typeCode}</option>}
                  {types.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="immunization-form__check">
              <input type="checkbox" checked={row.notDone} onChange={(e) => set("notDone", e.target.checked)} />
              未接種
            </label>
            {row.notDone ? (
              <div className="qp-field">
                <label>
                  <span className="qp-field__label">理由</span>
                  <input type="text" value={row.reason} onChange={(e) => set("reason", e.target.value)} />
                </label>
              </div>
            ) : (
              <>
                <div className="qp-field immunization-form__wide">
                  <label>
                    <span className="qp-field__label">製品</span>
                    <select
                      value={row.productId}
                      onChange={(e) =>
                        updateRow(row.key, (current) =>
                          rowWithProduct(current, products.find((p) => String(p.id) === e.target.value)),
                        )
                      }
                    >
                      <option value="">{row.productId === "" && row.productName ? row.productName : ""}</option>
                      {products.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="immunization-form__pair">
                  <div className="qp-field">
                    <label>
                      <span className="qp-field__label">ロット番号</span>
                      <input type="text" value={row.lotNumber} onChange={(e) => set("lotNumber", e.target.value)} />
                    </label>
                  </div>
                  <div className="qp-field">
                    <label>
                      <span className="qp-field__label">有効期限</span>
                      <input
                        type="date"
                        value={row.expirationDate}
                        onChange={(e) => set("expirationDate", e.target.value)}
                      />
                    </label>
                  </div>
                </div>
                <div className="immunization-form__pair">
                  <div className="qp-field">
                    <label>
                      <span className="qp-field__label">部位</span>
                      <select value={row.siteCode} onChange={(e) => set("siteCode", e.target.value)}>
                        <option value=""></option>
                        {VACCINE_SITE_OPTIONS.map((o) => (
                          <option key={o.code} value={o.code}>
                            {o.display}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="qp-field">
                    <label>
                      <span className="qp-field__label">経路</span>
                      <select value={row.routeCode} onChange={(e) => set("routeCode", e.target.value)}>
                        <option value=""></option>
                        {VACCINE_ROUTE_OPTIONS.map((o) => (
                          <option key={o.code} value={o.code}>
                            {o.display}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
                <div className="immunization-form__pair">
                  <div className="qp-field">
                    <label>
                      <span className="qp-field__label">接種量(mL)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={row.doseMl}
                        onChange={(e) => set("doseMl", e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="qp-field">
                    <label>
                      <span className="qp-field__label">回数</span>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={row.doseNumber}
                        onChange={(e) => set("doseNumber", e.target.value)}
                      />
                    </label>
                  </div>
                </div>
                <div className="immunization-form__pair">
                  <div className="qp-field">
                    <label>
                      <span className="qp-field__label">接種区分</span>
                      <select value={row.program} onChange={(e) => set("program", e.target.value)}>
                        <option value=""></option>
                        {VACCINE_PROGRAM_OPTIONS.map((o) => (
                          <option key={o.code} value={o.code}>
                            {o.display}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="qp-field">
                    <label>
                      <span className="qp-field__label">次回接種予定日</span>
                      <input type="date" value={row.nextDue} onChange={(e) => set("nextDue", e.target.value)} />
                    </label>
                  </div>
                </div>
              </>
            )}
            <div className="qp-field">
              <label>
                <span className="qp-field__label">コメント</span>
                <textarea rows={2} value={row.note} onChange={(e) => set("note", e.target.value)} />
              </label>
            </div>
          </fieldset>
        );
      })}

      {multiple && (
        <div className="immunization-form__add">
          <button
            type="button"
            className="rp-card__compact-button"
            onClick={() => onChange({ ...values, rows: [...values.rows, emptyImmunizationRow()] })}
          >
            追加
          </button>
        </div>
      )}

      <div className="prescription-form__submit">
        <button type="submit" disabled={submitting}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
