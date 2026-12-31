import { useMemo, useState } from "react";
import {
  CALCULATION_KIND_LABELS,
  CALCULATION_KINDS,
  type DocumentFormCalculation,
  type DocumentFormField,
  type DocumentFormLayout,
} from "../../fhir/documentFormLayout";
import { isCalculationSource } from "../../fhir/documentFormRules";
import { Modal } from "../Modal";

// テキストに入れる計算の設定。合計は元の項目をモーダルでまとめて選び、差は 2 つを選ぶ。

const DIFFERENCE_LABELS = ["引かれる項目", "引く項目"];

export function DocumentFormCalculationInput({
  layout,
  field,
  onChange,
}: {
  layout: DocumentFormLayout;
  field: DocumentFormField;
  onChange: (calculation: DocumentFormCalculation | undefined) => void;
}) {
  const [picking, setPicking] = useState(false);
  const calculation = field.calculation;
  const sources = useMemo(
    () =>
      layout.fields.filter(
        (item) => item.id !== field.id && (isCalculationSource(item) || calculation?.fields.includes(item.id)),
      ),
    [layout, field.id, calculation],
  );

  function changeKind(value: string) {
    const kind = CALCULATION_KINDS.find((item) => item === value);
    onChange(kind && { kind, fields: [] });
  }

  function changeDifference(index: number, id: string) {
    const fields = [0, 1].map((i) => (i === index ? id : (calculation?.fields[i] ?? "")));
    onChange({ kind: "difference", fields });
  }

  return (
    <>
      <label>
        計算
        <select value={calculation?.kind ?? ""} onChange={(e) => changeKind(e.target.value)}>
          <option value="">(なし)</option>
          {CALCULATION_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {CALCULATION_KIND_LABELS[kind]}
            </option>
          ))}
        </select>
      </label>
      {calculation?.kind === "sum" && (
        <div className="document-form-props__field">
          <span className="document-form-props__caption">合計する項目</span>
          <button type="button" className="rp-card__compact-button" onClick={() => setPicking(true)}>
            {calculation.fields.length > 0 ? `${calculation.fields.length} 件` : "選択"}
          </button>
        </div>
      )}
      {calculation?.kind === "difference" &&
        DIFFERENCE_LABELS.map((label, index) => (
          <label key={label}>
            {label}
            <select value={calculation.fields[index] ?? ""} onChange={(e) => changeDifference(index, e.target.value)}>
              <option value=""></option>
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.label || source.id}
                </option>
              ))}
            </select>
          </label>
        ))}
      {picking && calculation && (
        <SumFieldsModal
          sources={sources}
          selected={calculation.fields}
          onApply={(fields) => {
            onChange({ kind: "sum", fields });
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

function SumFieldsModal({
  sources,
  selected,
  onApply,
  onClose,
}: {
  sources: DocumentFormField[];
  selected: string[];
  onApply: (fields: string[]) => void;
  onClose: () => void;
}) {
  const [keyword, setKeyword] = useState("");
  const [ids, setIds] = useState(() => new Set(selected));
  const words = keyword.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  const shown = sources.filter((source) => {
    const label = source.label.normalize("NFKC").toLowerCase();
    return words.every((word) => label.includes(word));
  });

  function toggle(targets: DocumentFormField[], on: boolean) {
    const next = new Set(ids);
    for (const { id } of targets) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setIds(next);
  }

  return (
    <Modal title="合計する項目" onClose={onClose}>
      <div className="document-form-sum">
        <input
          type="search"
          value={keyword}
          placeholder="ラベルで検索"
          aria-label="ラベルで検索"
          onChange={(e) => setKeyword(e.target.value)}
        />
        <label className="document-form-props__check">
          <input
            type="checkbox"
            disabled={shown.length === 0}
            checked={shown.length > 0 && shown.every((source) => ids.has(source.id))}
            onChange={(e) => toggle(shown, e.target.checked)}
          />
          すべて({shown.length} 件)
        </label>
        <ul className="document-form-sum__list">
          {shown.map((source) => (
            <li key={source.id}>
              <label className="document-form-props__check">
                <input
                  type="checkbox"
                  checked={ids.has(source.id)}
                  onChange={(e) => toggle([source], e.target.checked)}
                />
                {source.label || source.id}
              </label>
            </li>
          ))}
        </ul>
      </div>
      <div className="plain-text-modal__actions">
        <button type="button" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          disabled={ids.size === 0}
          onClick={() => onApply(sources.filter((source) => ids.has(source.id)).map((source) => source.id))}
        >
          反映 {ids.size}
        </button>
      </div>
    </Modal>
  );
}
