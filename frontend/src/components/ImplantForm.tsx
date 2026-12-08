import { useState, type KeyboardEvent } from "react";
import type { ImplantProductLookup, ImplantType, MriSafety } from "../api/masterClient";
import {
  applyGs1,
  emptyImplantDevice,
  isBlankImplantDevice,
  MRI_SAFETY_OPTIONS,
  withTypeDefaults,
  type ImplantDeviceValues,
  type ImplantFormValues,
} from "../fhir/implantHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { parseGs1 } from "../lib/gs1";
import { nowDateTimeInput } from "../lib/dates";
import { TrashIcon } from "./icons/TrashIcon";

// 植込み機器の入力欄(docs/implant-device-design.md §4.1)。上段は植込みの共通項目、機器は 1 個で 1 枠。
// バーコードを読むと GS1 を分解して空いた枠(無ければ新しい枠)に入れ、製品台帳にある GTIN なら製品も埋める。

interface ImplantFormProps {
  values: ImplantFormValues;
  onChange: (values: ImplantFormValues) => void;
  types: ImplantType[];
  practitioners: fhir4.Practitioner[];
  /** 読み取った GTIN を製品台帳で引く。 */
  lookupProduct: (gtin: string) => Promise<ImplantProductLookup | null>;
  /** 機器の枠を足せるか(編集は 1 件だけ)。 */
  multiple: boolean;
  onSubmit: () => void;
  submitLabel: string;
  submitting: boolean;
}

export function ImplantForm({
  values,
  onChange,
  types,
  practitioners,
  lookupProduct,
  multiple,
  onSubmit,
  submitLabel,
  submitting,
}: ImplantFormProps) {
  const [barcode, setBarcode] = useState("");
  const [barcodeError, setBarcodeError] = useState<string | null>(null);

  function updateDevice(key: string, next: (device: ImplantDeviceValues) => ImplantDeviceValues) {
    onChange({ ...values, devices: values.devices.map((d) => (d.key === key ? next(d) : d)) });
  }

  // 他院・申告は日付だけを持つので、切り替えで入力欄の形式に合わせる。
  function handleReportedChange(reported: boolean) {
    onChange({ ...values, reported, implantedAt: reported ? values.implantedAt.slice(0, 10) : nowDateTimeInput() });
  }

  function handlePerformerChange(id: string) {
    const selected = practitioners.find((p) => p.id === id);
    const name = selected ? practitionerDisplayName(selected) : id === values.performerId ? values.performerName : "";
    onChange({ ...values, performerId: id, performerName: name });
  }

  async function handleBarcode() {
    const fields = parseGs1(barcode);
    if (!fields) {
      setBarcodeError("バーコードを読めませんでした");
      return;
    }
    setBarcodeError(null);
    setBarcode("");
    const product = await lookupProduct(fields.gtin).catch(() => null);
    const target = multiple ? values.devices.find(isBlankImplantDevice) : values.devices[0];
    const filled = applyGs1(target ?? emptyImplantDevice(), fields, product, types);
    onChange({
      ...values,
      devices: target ? values.devices.map((d) => (d.key === target.key ? filled : d)) : [...values.devices, filled],
    });
  }

  function handleBarcodeKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // リーダーは読み取りの終わりに Enter を送る。フォームの送信にしない。
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (barcode.trim()) void handleBarcode();
  }

  return (
    <form
      className="vital-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="qp-field">
        <label>
          <span className="qp-field__label">バーコード</span>
          <input
            type="text"
            value={barcode}
            autoComplete="off"
            onChange={(e) => setBarcode(e.target.value)}
            onKeyDown={handleBarcodeKeyDown}
          />
        </label>
      </div>
      {barcodeError && (
        <p className="surgery-day-schedule__warn" role="alert">
          {barcodeError}
        </p>
      )}
      <label className="immunization-form__check">
        <input type="checkbox" checked={values.reported} onChange={(e) => handleReportedChange(e.target.checked)} />
        他院
      </label>
      <div className="qp-field">
        <label>
          <span className="qp-field__label">{values.reported ? "植込み日" : "植込み日時"}</span>
          <input
            type={values.reported ? "date" : "datetime-local"}
            value={values.implantedAt}
            onChange={(e) => onChange({ ...values, implantedAt: e.target.value })}
          />
        </label>
      </div>
      {!values.reported && (
        <div className="qp-field">
          <label>
            <span className="qp-field__label">植え込んだ医師</span>
            <select value={values.performerId} onChange={(e) => handlePerformerChange(e.target.value)}>
              <option value=""></option>
              {values.performerId && !practitioners.some((p) => p.id === values.performerId) && (
                <option value={values.performerId}>{values.performerName || values.performerId}</option>
              )}
              {practitioners.map((p) => (
                <option key={p.id} value={p.id}>
                  {practitionerDisplayName(p)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {values.devices.map((device, index) => (
        <ImplantDeviceFields
          key={device.key}
          device={device}
          legend={multiple ? `機器 ${index + 1}` : "機器"}
          types={types}
          onChange={(next) => updateDevice(device.key, () => next)}
          onRemove={
            multiple && values.devices.length > 1
              ? () => onChange({ ...values, devices: values.devices.filter((d) => d.key !== device.key) })
              : undefined
          }
        />
      ))}

      {multiple && (
        <div className="immunization-form__add">
          <button
            type="button"
            className="rp-card__compact-button"
            onClick={() => onChange({ ...values, devices: [...values.devices, emptyImplantDevice()] })}
          >
            追加
          </button>
        </div>
      )}

      <div className="qp-field">
        <label>
          <span className="qp-field__label">コメント</span>
          <textarea rows={2} value={values.note} onChange={(e) => onChange({ ...values, note: e.target.value })} />
        </label>
      </div>
      <div className="prescription-form__submit">
        <button type="submit" disabled={submitting}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

/** 機器 1 個ぶんの入力欄。手術の実施入力の使用材料(植込み)でも使う。 */
export function ImplantDeviceFields({
  device,
  legend,
  types,
  onChange,
  onRemove,
}: {
  device: ImplantDeviceValues;
  legend: string;
  types: ImplantType[];
  onChange: (device: ImplantDeviceValues) => void;
  onRemove?: () => void;
}) {
  const set = <K extends keyof ImplantDeviceValues>(key: K, value: ImplantDeviceValues[K]) =>
    onChange({ ...device, [key]: value });
  const type = types.find((t) => t.code === device.typeCode);

  const text = (label: string, key: "bodySite" | "manufacturer" | "modelNumber" | "gtin" | "lotNumber" | "serialNumber") => (
    <div className="qp-field">
      <label>
        <span className="qp-field__label">{label}</span>
        <input
          type="text"
          value={device[key]}
          onChange={(e) =>
            // ロット・シリアルを直したら、境目の確認は済んだものとする。
            onChange({
              ...device,
              [key]: e.target.value,
              ...(key === "lotNumber" || key === "serialNumber" ? { ambiguous: false } : {}),
            })
          }
        />
      </label>
    </div>
  );

  return (
    <fieldset className="immunization-form__row">
      <legend className="immunization-form__legend">{legend}</legend>
      {onRemove && (
        <button
          type="button"
          className="rp-card__icon-button immunization-form__remove"
          title="機器を削除"
          aria-label="機器を削除"
          onClick={onRemove}
        >
          <TrashIcon />
        </button>
      )}
      <div className="immunization-form__pair">
        <div className="qp-field">
          <label>
            <span className="qp-field__label">種別</span>
            <select
              value={device.typeCode}
              onChange={(e) => onChange(withTypeDefaults({ ...device, typeCode: e.target.value }, types))}
            >
              <option value=""></option>
              {/* 無効にした種別の記録も編集で開けるよう、マスタに無い種別は記録の値で出す。 */}
              {device.typeCode && !type && <option value={device.typeCode}>{device.typeCode}</option>}
              {types.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {text("部位", "bodySite")}
      </div>
      <div className="qp-field immunization-form__wide">
        <label>
          <span className="qp-field__label">製品名</span>
          <input type="text" value={device.productName} onChange={(e) => set("productName", e.target.value)} />
        </label>
      </div>
      <div className="immunization-form__pair">
        {text("製造販売業者", "manufacturer")}
        {text("型式", "modelNumber")}
      </div>
      <div className="immunization-form__pair">
        {text("GTIN", "gtin")}
        <div className="qp-field">
          <label>
            <span className="qp-field__label">有効期限</span>
            <input type="date" value={device.expirationDate} onChange={(e) => set("expirationDate", e.target.value)} />
          </label>
        </div>
      </div>
      <div className="immunization-form__pair">
        {text("ロット", "lotNumber")}
        {text("シリアル", "serialNumber")}
      </div>
      {device.ambiguous && (
        <p className="surgery-day-schedule__warn" role="status">
          ロットとシリアルの境目を確かめてください
        </p>
      )}
      <div className="immunization-form__pair">
        <div className="qp-field">
          <label>
            <span className="qp-field__label">MRI 対応</span>
            <select value={device.mriSafety} onChange={(e) => set("mriSafety", e.target.value as MriSafety | "")}>
              <option value=""></option>
              {MRI_SAFETY_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
            </select>
          </label>
        </div>
        {device.mriSafety === "conditional" && (
          <div className="qp-field">
            <label>
              <span className="qp-field__label">MRI の条件</span>
              <input type="text" value={device.mriCondition} onChange={(e) => set("mriCondition", e.target.value)} />
            </label>
          </div>
        )}
      </div>
    </fieldset>
  );
}
