import { useState, type FormEvent } from "react";
import type {
  DrugGroup,
  DrugGroupAllergyCheck,
  DrugGroupEntry,
  DrugGroupPayload,
  Medicine,
} from "../api/masterClient";
import { useDrugGroupMutations, useDrugGroupPreview, useDrugGroups } from "../api/masterQueries";
import { AllergyDrugGroupSearchModal } from "../components/AllergyDrugGroupSearchModal";
import { DrugCodeField } from "../components/DrugCodeField";
import { DrugGroupEntryChips } from "../components/DrugGroupEntryChips";
import { ErrorBanner } from "../components/ErrorBanner";
import { TrashIcon } from "../components/icons/TrashIcon";
import { MasterBackLink } from "../components/MasterBackLink";
import { MedicineSearchModal } from "../components/MedicineSearchModal";
import { Modal } from "../components/Modal";
import { TruncatedNotice } from "../components/TruncatedNotice";
import { useIngredientPicker } from "../hooks/useIngredientPicker";

// 薬剤群マスタ(docs/drug-group-design.md)。複数の成分に名前を付け、警告の規則・マルチチャート・
// 薬剤チェック・データ抽出から同じ名前で参照する。構成・除外は薬剤チェックの規則と同じ書き方で持つ。

export function DrugGroupPage() {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const groups = useDrugGroups(submitted);
  const [editing, setEditing] = useState<DrugGroup | "new" | null>(null);

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setSubmitted(query.trim());
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>薬剤群</h1>
        <MasterBackLink />
      </div>

      <form className="master-search__form master-search__form--row" onSubmit={handleSearch}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="名称・コード"
          aria-label="名称・コード"
        />
        <button type="submit">検索</button>
      </form>

      <ErrorBanner error={groups.error} />
      <div className="page__header">
        <p className="master-search__count">{groups.data?.length ?? 0} 件</p>
        <button type="button" onClick={() => setEditing("new")}>
          薬剤群追加
        </button>
      </div>
      <table className="master-search__table">
        <thead>
          <tr>
            <th className="rad-item__compact">コード</th>
            <th className="rad-item__compact">名称</th>
            <th>構成</th>
            <th className="rad-item__compact">アレルギー</th>
            <th className="rad-item__compact">表示順</th>
          </tr>
        </thead>
        <tbody>
          {groups.data?.map((group) => (
            <tr key={group.id} onClick={() => setEditing(group)} className="master-search__row">
              <td className="rad-item__compact">{group.code}</td>
              <td className="rad-item__compact">{group.name}</td>
              <td>
                <DrugGroupEntryChips group={group} />
              </td>
              <td className="rad-item__compact">
                {group.allergy_check === "none" ? "-" : ALLERGY_CHECK_LABELS[group.allergy_check]}
              </td>
              <td className="rad-item__compact">{group.display_order}</td>
            </tr>
          ))}
          {groups.data && groups.data.length === 0 && (
            <tr>
              <td colSpan={5} className="master-search__empty">
                薬剤群が登録されていません
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {editing !== null && (
        <DrugGroupEditModal group={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

const ALLERGY_CHECK_LABELS: Record<DrugGroupAllergyCheck, string> = {
  none: "しない",
  info: "表示のみ",
  warning: "確認",
};

type EntryList = "members" | "excludes";

/** 入力中の構成・除外の 1 行。`key` は行の削除で入力欄の状態がずれないための印。 */
interface EntryDraft extends DrugGroupEntry {
  key: number;
}

interface GroupDraft {
  code: string;
  name: string;
  members: EntryDraft[];
  excludes: EntryDraft[];
  note: string;
  display_order: string;
  allergy_check: DrugGroupAllergyCheck;
  allergy_cross_groups: string[];
  /** 次に足す行の `key`。 */
  nextKey: number;
}

const BLANK_ENTRY: DrugGroupEntry = { code: "", name: "" };

function toDraft(group: DrugGroup | null): GroupDraft {
  const members = group?.members ?? [BLANK_ENTRY];
  const excludes = group?.excludes ?? [];
  return {
    code: group?.code ?? "",
    name: group?.name ?? "",
    members: members.map((entry, index) => ({ ...entry, key: index })),
    excludes: excludes.map((entry, index) => ({ ...entry, key: members.length + index })),
    note: group?.note ?? "",
    display_order: group?.display_order?.toString() ?? "",
    allergy_check: group?.allergy_check ?? "none",
    allergy_cross_groups: group?.allergy_cross_groups ?? [],
    nextKey: members.length + excludes.length,
  };
}

function toEntries(rows: EntryDraft[]): DrugGroupEntry[] {
  return rows.map((row) => ({ code: row.code.trim(), name: row.name.trim() }));
}

function toPayload(draft: GroupDraft): DrugGroupPayload {
  return {
    code: draft.code.trim(),
    name: draft.name.trim(),
    members: toEntries(draft.members),
    excludes: toEntries(draft.excludes),
    note: draft.note.trim() || null,
    display_order: draft.display_order.trim() === "" ? null : Number(draft.display_order),
    allergy_check: draft.allergy_check,
    allergy_cross_groups: draft.allergy_check === "none" ? [] : draft.allergy_cross_groups,
  };
}

function DrugGroupEditModal({ group, onClose }: { group: DrugGroup | null; onClose: () => void }) {
  const mutations = useDrugGroupMutations();
  const [draft, setDraft] = useState<GroupDraft>(() => toDraft(group));
  const [pickingCross, setPickingCross] = useState(false);
  const [picking, setPicking] = useState<{ list: EntryList; key: number } | null>(null);
  const [pickError, setPickError] = useState<Error | null>(null);
  const [previewing, setPreviewing] = useState<Pick<DrugGroup, "members" | "excludes"> | null>(null);
  const update = (patch: Partial<GroupDraft>) => setDraft((prev) => ({ ...prev, ...patch }));

  function updateEntry(list: EntryList, key: number, entry: DrugGroupEntry) {
    setDraft((prev) => ({
      ...prev,
      [list]: prev[list].map((row) => (row.key === key ? { ...row, ...entry } : row)),
    }));
  }

  function addEntry(list: EntryList) {
    setDraft((prev) => ({
      ...prev,
      [list]: [...prev[list], { ...BLANK_ENTRY, key: prev.nextKey }],
      nextKey: prev.nextKey + 1,
    }));
  }

  function removeEntry(list: EntryList, key: number) {
    setDraft((prev) => ({ ...prev, [list]: prev[list].filter((row) => row.key !== key) }));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await mutations.save.mutateAsync({ id: group?.id, payload: toPayload(draft) });
    onClose();
  }

  async function handleDelete() {
    if (!group) return;
    if (!window.confirm(`${group.name} を削除しますか？`)) return;
    await mutations.remove.mutateAsync(group.id);
    onClose();
  }

  const pickIngredient = useIngredientPicker();
  function handlePicked(medicine: Medicine) {
    if (!picking) return;
    const picked = pickIngredient(medicine);
    setPicking(null);
    setPickError(picked instanceof Error ? picked : null);
    if (picked instanceof Error) return;
    updateEntry(picking.list, picking.key, picked);
  }

  const saving = mutations.save.isPending || mutations.remove.isPending;
  const filled = (rows: EntryDraft[]) => toEntries(rows).filter((entry) => entry.code && entry.name);
  const previewMembers = filled(draft.members);

  return (
    <>
      <Modal title={group ? "薬剤群を編集" : "薬剤群を追加"} onClose={onClose} className="modal--lab-order-item">
        <form onSubmit={handleSubmit}>
          <ErrorBanner error={pickError ?? mutations.save.error ?? mutations.remove.error} />
          <div className="lab-order-item__fields">
            <label>
              コード
              <input
                type="text"
                className="drug-group__code"
                value={draft.code}
                onChange={(e) => update({ code: e.target.value })}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                disabled={group !== null}
                required
              />
            </label>
            <label>
              名称
              <input
                type="text"
                className="drug-check__name"
                value={draft.name}
                onChange={(e) => update({ name: e.target.value })}
                required
              />
            </label>
            <label>
              表示順
              <input
                type="number"
                className="drug-group__order"
                min={0}
                value={draft.display_order}
                onChange={(e) => update({ display_order: e.target.value })}
              />
            </label>
            <EntryRows
              label="構成"
              rows={draft.members}
              onChange={(key, entry) => updateEntry("members", key, entry)}
              onPick={(key) => setPicking({ list: "members", key })}
              onAdd={() => addEntry("members")}
              onRemove={(key) => removeEntry("members", key)}
            />
            <EntryRows
              label="除外"
              rows={draft.excludes}
              onChange={(key, entry) => updateEntry("excludes", key, entry)}
              onPick={(key) => setPicking({ list: "excludes", key })}
              onAdd={() => addEntry("excludes")}
              onRemove={(key) => removeEntry("excludes", key)}
            />
            <label>
              アレルギー照合
              <select
                value={draft.allergy_check}
                onChange={(e) => update({ allergy_check: e.target.value as DrugGroupAllergyCheck })}
              >
                {Object.entries(ALLERGY_CHECK_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {draft.allergy_check !== "none" && (
              <CrossGroupRows
                codes={draft.allergy_cross_groups}
                onAdd={() => setPickingCross(true)}
                onRemove={(code) =>
                  update({ allergy_cross_groups: draft.allergy_cross_groups.filter((c) => c !== code) })
                }
              />
            )}
            <label>
              備考
              <textarea
                className="drug-check__textarea"
                rows={2}
                value={draft.note}
                onChange={(e) => update({ note: e.target.value })}
              />
            </label>
          </div>
          <div className="brought-med__actions">
            <button
              type="button"
              className="drug-group__preview-button"
              disabled={previewMembers.length === 0}
              onClick={() => setPreviewing({ members: previewMembers, excludes: filled(draft.excludes) })}
            >
              該当する医薬品
            </button>
            {group && (
              <button type="button" onClick={handleDelete} disabled={saving}>
                削除
              </button>
            )}
            <button type="button" onClick={onClose}>
              キャンセル
            </button>
            <button type="submit" disabled={saving}>
              {saving ? "保存中..." : "保存"}
            </button>
          </div>
        </form>
      </Modal>
      {picking && (
        <MedicineSearchModal
          title="成分を医薬品から選ぶ"
          onSelect={handlePicked}
          onClose={() => setPicking(null)}
        />
      )}
      {pickingCross && (
        <AllergyDrugGroupSearchModal
          title="交差に注意する群を選択"
          excludeCodes={[draft.code.trim(), ...draft.allergy_cross_groups]}
          onSelect={(picked) => {
            update({ allergy_cross_groups: [...draft.allergy_cross_groups, picked.code] });
            setPickingCross(false);
          }}
          onClose={() => setPickingCross(false)}
        />
      )}
      {previewing && <DrugGroupPreviewModal entries={previewing} onClose={() => setPreviewing(null)} />}
    </>
  );
}

/** 構成・除外の並び。行ごとに「成分 / 薬効分類 / ATC分類」を選ぶ。 */
function EntryRows({
  label,
  rows,
  onChange,
  onPick,
  onAdd,
  onRemove,
}: {
  label: string;
  rows: EntryDraft[];
  onChange: (key: number, entry: DrugGroupEntry) => void;
  onPick: (key: number) => void;
  onAdd: () => void;
  onRemove: (key: number) => void;
}) {
  return (
    <div className="drug-group__entries">
      <div className="drug-group__entries-head">
        <span>{label}</span>
        <button type="button" className="rp-card__compact-button" onClick={onAdd}>
          追加
        </button>
      </div>
      {rows.map((row, index) => (
        <DrugCodeField
          key={row.key}
          label={`${label}${index + 1}`}
          hideLabel
          code={row.code}
          name={row.name}
          onChange={(code, name) => onChange(row.key, { code, name })}
          onPick={() => onPick(row.key)}
        >
          <button
            type="button"
            className="rp-card__icon-button"
            title={`${label}${index + 1}を削除`}
            aria-label={`${label}${index + 1}を削除`}
            onClick={() => onRemove(row.key)}
          >
            <TrashIcon />
          </button>
        </DrugCodeField>
      ))}
    </div>
  );
}

/** 交差に注意する群の並び。 */
function CrossGroupRows({
  codes,
  onAdd,
  onRemove,
}: {
  codes: string[];
  onAdd: () => void;
  onRemove: (code: string) => void;
}) {
  const groups = useDrugGroups();
  const nameOf = (code: string) => groups.data?.find((group) => group.code === code)?.name ?? code;

  return (
    <div className="drug-group__entries">
      <div className="drug-group__entries-head">
        <span>交差に注意する群</span>
        <button type="button" className="rp-card__compact-button" onClick={onAdd}>
          追加
        </button>
      </div>
      {codes.map((code) => (
        <div key={code} className="drug-group__cross">
          <span className="drug-group__chip">{nameOf(code)}</span>
          <button
            type="button"
            className="rp-card__icon-button"
            title={`${nameOf(code)}を削除`}
            aria-label={`${nameOf(code)}を削除`}
            onClick={() => onRemove(code)}
          >
            <TrashIcon />
          </button>
        </div>
      ))}
    </div>
  );
}

/** 入力中の構成・除外に当たる医薬品の一覧。漏れや広すぎる分類を保存前に確かめる。 */
function DrugGroupPreviewModal({
  entries,
  onClose,
}: {
  entries: Pick<DrugGroup, "members" | "excludes">;
  onClose: () => void;
}) {
  const preview = useDrugGroupPreview(entries);

  return (
    <Modal title="該当する医薬品" onClose={onClose} className="modal--lab-order-item">
      <ErrorBanner error={preview.error} />
      <TruncatedNotice show={preview.data?.truncated} />
      <p className="master-search__count">
        {preview.isPending ? "読み込み中..." : `${preview.data?.items.length ?? 0} 件`}
      </p>
      <div className="drug-group__preview">
        <table className="master-search__table">
          <thead>
            <tr>
              <th>名称</th>
              <th>YJコード</th>
              <th>成分</th>
            </tr>
          </thead>
          <tbody>
            {preview.data?.items.map((item) => (
              <tr key={item.medicine_code}>
                <td>{item.name}</td>
                <td>{item.yj_code}</td>
                <td>{item.ingredients.join("・")}</td>
              </tr>
            ))}
            {preview.data && preview.data.items.length === 0 && (
              <tr>
                <td colSpan={3} className="master-search__empty">
                  該当する医薬品がありません
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
