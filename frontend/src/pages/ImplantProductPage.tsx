import { useState, type FormEvent } from "react";
import type { ImplantProduct, MriSafety } from "../api/masterClient";
import { useImplantProductMutations, useImplantProducts, useImplantTypes } from "../api/masterQueries";
import { ErrorBanner } from "../components/ErrorBanner";
import { MasterBackLink } from "../components/MasterBackLink";
import { Modal } from "../components/Modal";
import { MRI_SAFETY_LABELS, MRI_SAFETY_OPTIONS } from "../fhir/implantHelpers";

// 院内の植込み機器の製品台帳(docs/implant-device-design.md §1.3)。行は植込み機器の登録で
// GTIN ごとに作られる。ここでは誤って覚えた値を直し、使わない製品を消す。

export function ImplantProductPage() {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<ImplantProduct | null>(null);
  const list = useImplantProducts(query);
  const types = useImplantTypes();
  const typeName = (code: string | null) => (code ? (types.find((t) => t.code === code)?.name ?? code) : "");

  return (
    <div className="page">
      <div className="page__header">
        <h1>植込み機器製品台帳</h1>
        <div className="page__header-actions">
          <MasterBackLink />
        </div>
      </div>

      <form
        className="patient-search-form"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(input.trim());
        }}
      >
        <label>
          検索
          <input type="text" value={input} onChange={(e) => setInput(e.target.value)} />
        </label>
        <div className="patient-search-form__actions">
          <button type="submit">検索</button>
        </div>
      </form>

      <ErrorBanner error={list.error} />

      <table className="master-search__table">
        <thead>
          <tr>
            <th className="rad-item__compact">GTIN</th>
            <th className="radiotherapy-master__name">製品名</th>
            <th>製造販売業者</th>
            <th>型式</th>
            <th className="rad-item__compact">種別</th>
            <th className="rad-item__compact">MRI 対応</th>
          </tr>
        </thead>
        <tbody>
          {list.data?.items.map((item) => (
            <tr key={item.id} onClick={() => setEditing(item)} className="master-search__row">
              <td className="rad-item__compact">{item.gtin}</td>
              <td className="radiotherapy-master__name">{item.name}</td>
              <td>{item.manufacturer}</td>
              <td>{item.model_number}</td>
              <td className="rad-item__compact">{typeName(item.implant_type_code)}</td>
              <td className="rad-item__compact">{item.mri_safety ? MRI_SAFETY_LABELS[item.mri_safety] : ""}</td>
            </tr>
          ))}
          {list.data && list.data.items.length === 0 && (
            <tr>
              <td colSpan={6} className="master-search__empty">
                製品がありません
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {editing && <EditModal record={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function EditModal({ record, onClose }: { record: ImplantProduct; onClose: () => void }) {
  const mutations = useImplantProductMutations();
  const types = useImplantTypes();
  const [draft, setDraft] = useState({
    name: record.name,
    manufacturer: record.manufacturer ?? "",
    model_number: record.model_number ?? "",
    implant_type_code: record.implant_type_code ?? "",
    mri_safety: (record.mri_safety ?? "") as MriSafety | "",
    mri_condition: record.mri_condition ?? "",
    material_code: record.material_code ?? "",
  });
  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => setDraft((d) => ({ ...d, [key]: value }));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await mutations.update.mutateAsync({
      id: record.id,
      payload: {
        name: draft.name.trim(),
        manufacturer: draft.manufacturer.trim() || null,
        model_number: draft.model_number.trim() || null,
        implant_type_code: draft.implant_type_code || null,
        mri_safety: draft.mri_safety || null,
        mri_condition: draft.mri_condition.trim() || null,
        material_code: draft.material_code.trim() || null,
      },
    });
    onClose();
  }

  async function handleDelete() {
    if (!window.confirm(`${record.name} を削除しますか？`)) return;
    await mutations.remove.mutateAsync(record.id);
    onClose();
  }

  const text = (label: string, key: "name" | "manufacturer" | "model_number" | "mri_condition" | "material_code") => (
    <label>
      {label}
      <input
        type="text"
        className={key === "name" || key === "mri_condition" ? "implant-product__wide" : undefined}
        value={draft[key]}
        onChange={(e) => set(key, e.target.value)}
        required={key === "name"}
      />
    </label>
  );

  return (
    <Modal title="製品を編集" onClose={onClose} className="modal--lab-order-item">
      <form onSubmit={handleSubmit}>
        <div className="lab-order-item__fields">
          <label>
            GTIN
            <input type="text" value={record.gtin} disabled />
          </label>
          {text("製品名", "name")}
          {text("製造販売業者", "manufacturer")}
          {text("型式", "model_number")}
          <label>
            種別
            <select value={draft.implant_type_code} onChange={(e) => set("implant_type_code", e.target.value)}>
              <option value=""></option>
              {draft.implant_type_code && !types.some((t) => t.code === draft.implant_type_code) && (
                <option value={draft.implant_type_code}>{draft.implant_type_code}</option>
              )}
              {types.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            MRI 対応
            <select value={draft.mri_safety} onChange={(e) => set("mri_safety", e.target.value as MriSafety | "")}>
              <option value=""></option>
              {MRI_SAFETY_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
            </select>
          </label>
          {text("MRI の条件", "mri_condition")}
          {text("特定器材コード", "material_code")}
        </div>

        <ErrorBanner error={mutations.update.error ?? mutations.remove.error} />

        <div className="lab-order-item__actions">
          <button type="submit" disabled={mutations.update.isPending}>
            保存
          </button>
          <button type="button" onClick={handleDelete} disabled={mutations.remove.isPending}>
            削除
          </button>
        </div>
      </form>
    </Modal>
  );
}
