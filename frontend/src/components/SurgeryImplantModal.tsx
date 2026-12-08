import { useState, type KeyboardEvent } from "react";
import type { ImplantProductLookup, ImplantType } from "../api/masterClient";
import { applyGs1, type ImplantDeviceValues } from "../fhir/implantHelpers";
import { parseGs1 } from "../lib/gs1";
import { ImplantDeviceFields } from "./ImplantForm";
import { Modal } from "./Modal";

/**
 * 手術の実施入力で、体内に植え込んだ材料の機器を入れるモーダル(docs/implant-device-design.md §4.2)。
 * 実施入力のフォームの外に置く(Modal はポータルではない)。
 */
export function SurgeryImplantModal({
  materialName,
  device,
  types,
  lookupProduct,
  onConfirm,
  onClose,
}: {
  materialName: string;
  device: ImplantDeviceValues;
  types: ImplantType[];
  lookupProduct: (gtin: string) => Promise<ImplantProductLookup | null>;
  onConfirm: (device: ImplantDeviceValues) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState(device);
  const [barcode, setBarcode] = useState("");
  const [barcodeError, setBarcodeError] = useState<string | null>(null);

  async function handleBarcode() {
    const fields = parseGs1(barcode);
    if (!fields) {
      setBarcodeError("バーコードを読めませんでした");
      return;
    }
    setBarcodeError(null);
    setBarcode("");
    const product = await lookupProduct(fields.gtin).catch(() => null);
    setValues((current) => applyGs1(current, fields, product, types));
  }

  function handleBarcodeKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (barcode.trim()) void handleBarcode();
  }

  return (
    <Modal title={`植込み: ${materialName}`} onClose={onClose}>
      <div className="vital-form">
        <div className="qp-field">
          <label>
            <span className="qp-field__label">バーコード</span>
            <input
              type="text"
              value={barcode}
              autoComplete="off"
              autoFocus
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
        <ImplantDeviceFields device={values} legend="機器" types={types} onChange={setValues} />
        <div className="prescription-form__submit">
          <button type="button" onClick={() => onConfirm(values)}>
            確定
          </button>
        </div>
      </div>
    </Modal>
  );
}
