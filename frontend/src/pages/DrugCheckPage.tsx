import { useState, type FormEvent } from "react";
import type {
  Disease,
  DrugCheckSeverity,
  DrugDiseaseRule,
  DrugDiseaseRulePayload,
  DrugDoseRule,
  DrugDoseRulePayload,
  DrugInteraction,
  DrugInteractionPayload,
  DrugRouteRule,
  DrugRouteRulePayload,
  Medicine,
} from "../api/masterClient";
import {
  useDrugCheckMutations,
  useDrugDiseaseRules,
  useDrugDoseRules,
  useDrugIncompatibilities,
  useDrugInteractions,
  useDrugRouteRules,
} from "../api/masterQueries";
import { DiseaseSearchModal } from "../components/DiseaseSearchModal";
import { DrugCodeField } from "../components/DrugCodeField";
import { ErrorBanner } from "../components/ErrorBanner";
import { MedicineSearchModal } from "../components/MedicineSearchModal";
import { Modal } from "../components/Modal";
import {
  DRUG_PAIR_SEVERITY_LABELS,
  DRUG_ROUTE_OPTIONS,
  DRUG_ROUTE_SEVERITY_LABELS,
  drugRouteDisplay,
  type DrugPairKind,
} from "../fhir/drugCheckHelpers";
import { dosageFormLabel } from "../fhir/medicineHelpers";
import { MasterBackLink } from "../components/MasterBackLink";
import { useIngredientPicker } from "../hooks/useIngredientPicker";

// 薬剤チェックの施設マスタ(docs/drug-check-master-design.md)。
// 相互作用(併用禁忌・併用注意)、用量と患者条件(年齢・腎機能・体重・投与日数)の規則、
// 病名の禁忌・注意、注射の配合変化と投与経路をタブで切り替える。薬は成分マスタの成分(`I` + 成分の ID)か、YJ コードの先頭 4〜7 桁(成分 7 桁 / 薬効分類 4 桁)で持つ。

type Tab = "interactions" | "doseRules" | "diseaseRules" | "incompatibilities" | "routeRules";

const SEVERITY_OPTIONS: { value: DrugCheckSeverity; label: string }[] = [
  { value: "contraindicated", label: "禁忌" },
  { value: "caution", label: "注意" },
];

const DOSAGE_FORM_OPTIONS = [
  { value: "", label: "すべて" },
  { value: "1", label: "内用薬" },
  { value: "4", label: "注射薬" },
  { value: "6", label: "外用薬" },
];

function severityLabel(severity: DrugCheckSeverity): string {
  return severity === "contraindicated" ? "禁忌" : "注意";
}

function trimNumber(value: string | null): string {
  return value === null ? "" : String(Number(value));
}

export function DrugCheckPage() {
  const [tab, setTab] = useState<Tab>("interactions");
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setSubmitted(query.trim());
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>薬剤チェック</h1>
        <MasterBackLink />
      </div>

      <div className="order-select__tabs" role="tablist">
        {(
          [
            ["interactions", "相互作用"],
            ["doseRules", "用量・患者条件"],
            ["diseaseRules", "病名"],
            ["incompatibilities", "配合変化（注射）"],
            ["routeRules", "投与経路（注射）"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            className={tab === value ? "order-select__tab is-active" : "order-select__tab"}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </div>

      <form className="master-search__form master-search__form--row" onSubmit={handleSearch}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="薬剤名・コード"
          aria-label="薬剤名・コード"
        />
        <button type="submit">検索</button>
      </form>

      {tab === "interactions" && <DrugPairTab key="interaction" kind="interaction" query={submitted} />}
      {tab === "doseRules" && <DoseRuleTab query={submitted} />}
      {tab === "diseaseRules" && <DiseaseRuleTab query={submitted} />}
      {tab === "incompatibilities" && <DrugPairTab key="compatibility" kind="compatibility" query={submitted} />}
      {tab === "routeRules" && <RouteRuleTab query={submitted} />}
    </div>
  );
}

// ---- 薬 2 つの組み合わせ(相互作用・配合変化) ------------------------------

const PAIR_TEXTS: Record<DrugPairKind, { title: string; note: string }> = {
  interaction: { title: "相互作用", note: "機序・症状・対処" },
  compatibility: { title: "配合変化", note: "変化・対処" },
};

function DrugPairTab({ kind, query }: { kind: DrugPairKind; query: string }) {
  const interactions = useDrugInteractions(query, kind === "interaction");
  const incompatibilities = useDrugIncompatibilities(query, kind === "compatibility");
  const pairs = kind === "interaction" ? interactions : incompatibilities;
  const { title, note } = PAIR_TEXTS[kind];
  const [editing, setEditing] = useState<DrugInteraction | "new" | null>(null);

  return (
    <>
      <ErrorBanner error={pairs.error} />
      <div className="page__header">
        <p className="master-search__count">{pairs.data?.length ?? 0} 件</p>
        <button type="button" onClick={() => setEditing("new")}>
          {`${title}追加`}
        </button>
      </div>
      <table className="master-search__table">
        <thead>
          <tr>
            <th className="rad-item__compact">区分</th>
            <th>医薬品1</th>
            <th>医薬品2</th>
            <th>{note}</th>
          </tr>
        </thead>
        <tbody>
          {pairs.data?.map((row) => (
            <tr key={row.id} onClick={() => setEditing(row)} className="master-search__row">
              <td className="rad-item__compact">
                <span className={row.severity === "contraindicated" ? "drug-check__severity--high" : ""}>
                  {DRUG_PAIR_SEVERITY_LABELS[kind][row.severity]}
                </span>
              </td>
              <td>
                {row.name_a}
                <span className="lab-order-item__code">{row.code_a}</span>
              </td>
              <td>
                {row.name_b}
                <span className="lab-order-item__code">{row.code_b}</span>
              </td>
              <td className="drug-check__note">{row.note}</td>
            </tr>
          ))}
          {pairs.data && pairs.data.length === 0 && (
            <tr>
              <td colSpan={4} className="master-search__empty">
                {`${title}が登録されていません`}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {editing !== null && (
        <DrugPairEditModal
          kind={kind}
          pair={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function DrugPairEditModal({
  kind,
  pair,
  onClose,
}: {
  kind: DrugPairKind;
  pair: DrugInteraction | null;
  onClose: () => void;
}) {
  const mutations = useDrugCheckMutations();
  const save = kind === "interaction" ? mutations.saveInteraction : mutations.saveIncompatibility;
  const remove = kind === "interaction" ? mutations.removeInteraction : mutations.removeIncompatibility;
  const { title, note } = PAIR_TEXTS[kind];
  const [draft, setDraft] = useState<DrugInteractionPayload>(() =>
    pair
      ? {
          code_a: pair.code_a,
          name_a: pair.name_a,
          code_b: pair.code_b,
          name_b: pair.name_b,
          severity: pair.severity,
          note: pair.note,
        }
      : { code_a: "", name_a: "", code_b: "", name_b: "", severity: "contraindicated", note: null },
  );
  const [picking, setPicking] = useState<"a" | "b" | null>(null);
  const [pickError, setPickError] = useState<Error | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await save.mutateAsync({ id: pair?.id, payload: draft });
    onClose();
  }

  async function handleDelete() {
    if (!pair) return;
    if (!window.confirm(`${pair.name_a} × ${pair.name_b} を削除しますか？`)) return;
    await remove.mutateAsync(pair.id);
    onClose();
  }

  const pickIngredient = useIngredientPicker();
  function handlePicked(medicine: Medicine) {
    if (!picking) return;
    const picked = pickIngredient(medicine);
    setPicking(null);
    setPickError(picked instanceof Error ? picked : null);
    if (picked instanceof Error) return;
    setDraft((prev) =>
      picking === "a"
        ? { ...prev, code_a: picked.code, name_a: picked.name }
        : { ...prev, code_b: picked.code, name_b: picked.name },
    );
  }

  const saving = save.isPending || remove.isPending;

  return (
    <>
      <Modal
        title={`${title}を${pair ? "編集" : "追加"}`}
        onClose={onClose}
        className="modal--lab-order-item"
      >
        <form onSubmit={handleSubmit}>
          <ErrorBanner
            error={pickError ?? save.error ?? remove.error}
          />
          <div className="lab-order-item__fields">
            <DrugCodeField
              label="医薬品1"
              code={draft.code_a}
              name={draft.name_a}
              onChange={(code, name) => setDraft({ ...draft, code_a: code, name_a: name })}
              onPick={() => setPicking("a")}
              allowGroup
            />
            <DrugCodeField
              label="医薬品2"
              code={draft.code_b}
              name={draft.name_b}
              onChange={(code, name) => setDraft({ ...draft, code_b: code, name_b: name })}
              onPick={() => setPicking("b")}
              allowGroup
            />
            <label>
              区分
              <select
                value={draft.severity}
                onChange={(e) => setDraft({ ...draft, severity: e.target.value as DrugCheckSeverity })}
              >
                {SEVERITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {DRUG_PAIR_SEVERITY_LABELS[kind][o.value]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {note}
              <textarea
                className="drug-check__textarea"
                rows={3}
                value={draft.note ?? ""}
                onChange={(e) => setDraft({ ...draft, note: e.target.value || null })}
              />
            </label>
          </div>
          <EditActions saving={saving} onDelete={pair ? handleDelete : undefined} onClose={onClose} />
        </form>
      </Modal>
      {picking && (
        <MedicineSearchModal
          title="成分を医薬品から選ぶ"
          onSelect={handlePicked}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}

// ---- 用量・患者条件 -------------------------------------------------------

/** 規則の条件を 1 行の文に。 */
function conditionText(rule: DrugDoseRule): string {
  const parts: string[] = [];
  if (rule.age_from !== null && rule.age_to !== null) parts.push(`${rule.age_from} 歳以上 ${rule.age_to} 歳未満`);
  else if (rule.age_from !== null) parts.push(`${rule.age_from} 歳以上`);
  else if (rule.age_to !== null) parts.push(`${rule.age_to} 歳未満`);
  if (rule.renal_index && rule.renal_below !== null) {
    parts.push(`${rule.renal_index === "egfr" ? "eGFR" : "CCr"} ${trimNumber(rule.renal_below)} 未満`);
  }
  return parts.join("・");
}

function limitText(rule: DrugDoseRule): string {
  const unit = `${rule.dose_unit ?? ""}${rule.per_kg ? "/kg" : ""}`;
  const parts: string[] = [];
  if (rule.max_single_dose !== null) parts.push(`1回 ${trimNumber(rule.max_single_dose)}${unit}`);
  if (rule.max_daily_dose !== null) parts.push(`1日 ${trimNumber(rule.max_daily_dose)}${unit}`);
  if (rule.max_rate !== null) parts.push(`速度 ${trimNumber(rule.max_rate)}${unit}/h`);
  if (rule.max_concentration !== null) {
    parts.push(`濃度 ${trimNumber(rule.max_concentration)}${rule.dose_unit ?? ""}/${rule.concentration_per ?? ""}`);
  }
  if (rule.max_cumulative_dose !== null) {
    parts.push(`累積 ${trimNumber(rule.max_cumulative_dose)}${rule.dose_unit ?? ""}${rule.cumulative_per_bsa ? "/m²" : ""}`);
  }
  if (rule.max_days !== null) parts.push(`${rule.max_days}日`);
  return parts.join(" / ");
}

function DoseRuleTab({ query }: { query: string }) {
  const rules = useDrugDoseRules(query);
  const [editing, setEditing] = useState<DrugDoseRule | "new" | null>(null);

  return (
    <>
      <ErrorBanner error={rules.error} />
      <div className="page__header">
        <p className="master-search__count">{rules.data?.length ?? 0} 件</p>
        <button type="button" onClick={() => setEditing("new")}>
          規則追加
        </button>
      </div>
      <table className="master-search__table">
        <thead>
          <tr>
            <th>医薬品</th>
            <th className="rad-item__compact">剤形</th>
            <th>条件</th>
            <th>上限</th>
            <th className="rad-item__compact">区分</th>
            <th>文言</th>
          </tr>
        </thead>
        <tbody>
          {rules.data?.map((rule) => (
            <tr key={rule.id} onClick={() => setEditing(rule)} className="master-search__row">
              <td>
                {rule.name}
                <span className="lab-order-item__code">{rule.code}</span>
              </td>
              <td className="rad-item__compact">{rule.dosage_form ? dosageFormLabel(rule.dosage_form) : "すべて"}</td>
              <td>{conditionText(rule)}</td>
              <td>{limitText(rule)}</td>
              <td className="rad-item__compact">
                <span className={rule.severity === "contraindicated" ? "drug-check__severity--high" : ""}>
                  {severityLabel(rule.severity)}
                </span>
              </td>
              <td className="drug-check__note">{rule.message}</td>
            </tr>
          ))}
          {rules.data && rules.data.length === 0 && (
            <tr>
              <td colSpan={6} className="master-search__empty">
                規則が登録されていません
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {editing !== null && (
        <DoseRuleEditModal rule={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

interface DoseRuleDraft {
  code: string;
  name: string;
  dosage_form: string;
  age_from: string;
  age_to: string;
  renal_index: "" | "egfr" | "ccr";
  renal_below: string;
  max_single_dose: string;
  max_daily_dose: string;
  dose_unit: string;
  per_kg: boolean;
  max_rate: string;
  max_concentration: string;
  concentration_per: "L" | "mL";
  max_cumulative_dose: string;
  cumulative_per_bsa: boolean;
  max_days: string;
  severity: DrugCheckSeverity;
  message: string;
}

function toDoseRuleDraft(rule: DrugDoseRule | null): DoseRuleDraft {
  return {
    code: rule?.code ?? "",
    name: rule?.name ?? "",
    dosage_form: rule?.dosage_form ?? "",
    age_from: rule?.age_from?.toString() ?? "",
    age_to: rule?.age_to?.toString() ?? "",
    renal_index: rule?.renal_index ?? "",
    renal_below: trimNumber(rule?.renal_below ?? null),
    max_single_dose: trimNumber(rule?.max_single_dose ?? null),
    max_daily_dose: trimNumber(rule?.max_daily_dose ?? null),
    dose_unit: rule?.dose_unit ?? "mg",
    per_kg: rule?.per_kg ?? false,
    max_rate: trimNumber(rule?.max_rate ?? null),
    max_concentration: trimNumber(rule?.max_concentration ?? null),
    concentration_per: rule?.concentration_per ?? "L",
    max_cumulative_dose: trimNumber(rule?.max_cumulative_dose ?? null),
    cumulative_per_bsa: rule?.cumulative_per_bsa ?? false,
    max_days: rule?.max_days?.toString() ?? "",
    severity: rule?.severity ?? "caution",
    message: rule?.message ?? "",
  };
}

function numberOrNull(value: string): number | null {
  return value.trim() === "" ? null : Number(value);
}

function toDoseRulePayload(draft: DoseRuleDraft): DrugDoseRulePayload {
  const hasWeightLimit = [draft.max_single_dose, draft.max_daily_dose, draft.max_rate].some((v) => v.trim() !== "");
  const hasConcentration = draft.max_concentration.trim() !== "";
  const hasCumulative = draft.max_cumulative_dose.trim() !== "";
  const hasLimit = hasWeightLimit || hasConcentration || hasCumulative;
  return {
    code: draft.code.trim(),
    name: draft.name.trim(),
    dosage_form: draft.dosage_form || null,
    age_from: numberOrNull(draft.age_from),
    age_to: numberOrNull(draft.age_to),
    renal_index: draft.renal_index || null,
    renal_below: draft.renal_index ? numberOrNull(draft.renal_below) : null,
    max_single_dose: numberOrNull(draft.max_single_dose),
    max_daily_dose: numberOrNull(draft.max_daily_dose),
    dose_unit: hasLimit ? draft.dose_unit.trim() || null : null,
    per_kg: hasWeightLimit && draft.per_kg,
    max_rate: numberOrNull(draft.max_rate),
    max_concentration: numberOrNull(draft.max_concentration),
    concentration_per: hasConcentration ? draft.concentration_per : null,
    max_cumulative_dose: numberOrNull(draft.max_cumulative_dose),
    cumulative_per_bsa: hasCumulative && draft.cumulative_per_bsa,
    max_days: numberOrNull(draft.max_days),
    severity: draft.severity,
    message: draft.message.trim() || null,
  };
}

function DoseRuleEditModal({ rule, onClose }: { rule: DrugDoseRule | null; onClose: () => void }) {
  const mutations = useDrugCheckMutations();
  const [draft, setDraft] = useState<DoseRuleDraft>(() => toDoseRuleDraft(rule));
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<Error | null>(null);
  const update = (patch: Partial<DoseRuleDraft>) => setDraft((prev) => ({ ...prev, ...patch }));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await mutations.saveDoseRule.mutateAsync({ id: rule?.id, payload: toDoseRulePayload(draft) });
    onClose();
  }

  async function handleDelete() {
    if (!rule) return;
    if (!window.confirm(`${rule.name} の規則を削除しますか？`)) return;
    await mutations.removeDoseRule.mutateAsync(rule.id);
    onClose();
  }

  const pickIngredient = useIngredientPicker();
  function handlePicked(medicine: Medicine) {
    if (!picking) return;
    const picked = pickIngredient(medicine);
    setPicking(false);
    setPickError(picked instanceof Error ? picked : null);
    if (picked instanceof Error) return;
    update({ code: picked.code, name: picked.name, dosage_form: draft.dosage_form || medicine.dosage_form || "" });
  }

  const saving = mutations.saveDoseRule.isPending || mutations.removeDoseRule.isPending;

  return (
    <>
      <Modal title={rule ? "規則を編集" : "規則を追加"} onClose={onClose} className="modal--lab-order-item">
        <form onSubmit={handleSubmit}>
          <ErrorBanner error={pickError ?? mutations.saveDoseRule.error ?? mutations.removeDoseRule.error} />
          <div className="lab-order-item__fields">
            <DrugCodeField
              label="医薬品"
              code={draft.code}
              name={draft.name}
              onChange={(code, name) => update({ code, name })}
              onPick={() => setPicking(true)}
              allowGroup
            />
            <label>
              剤形
              <select value={draft.dosage_form} onChange={(e) => update({ dosage_form: e.target.value })}>
                {DOSAGE_FORM_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              区分
              <select
                value={draft.severity}
                onChange={(e) => update({ severity: e.target.value as DrugCheckSeverity })}
              >
                {SEVERITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="drug-check__inline">
              <span>年齢</span>
              <input
                type="number"
                min={0}
                value={draft.age_from}
                onChange={(e) => update({ age_from: e.target.value })}
                aria-label="年齢の下限"
              />
              <span>歳以上</span>
              <input
                type="number"
                min={0}
                value={draft.age_to}
                onChange={(e) => update({ age_to: e.target.value })}
                aria-label="年齢の上限"
              />
              <span>歳未満</span>
            </div>
            <div className="drug-check__inline">
              <span>腎機能</span>
              <select
                value={draft.renal_index}
                onChange={(e) => update({ renal_index: e.target.value as DoseRuleDraft["renal_index"] })}
                aria-label="腎機能の指標"
              >
                <option value="">指定なし</option>
                <option value="egfr">eGFR</option>
                <option value="ccr">CCr</option>
              </select>
              <input
                type="number"
                min={0}
                step="any"
                value={draft.renal_below}
                onChange={(e) => update({ renal_below: e.target.value })}
                disabled={!draft.renal_index}
                aria-label="腎機能のしきい値"
              />
              <span>未満</span>
            </div>
            <div className="drug-check__inline">
              <span>上限</span>
              <span>1回</span>
              <input
                type="number"
                min={0}
                step="any"
                value={draft.max_single_dose}
                onChange={(e) => update({ max_single_dose: e.target.value })}
                aria-label="1回量の上限"
              />
              <span>1日</span>
              <input
                type="number"
                min={0}
                step="any"
                value={draft.max_daily_dose}
                onChange={(e) => update({ max_daily_dose: e.target.value })}
                aria-label="1日量の上限"
              />
              <input
                type="text"
                className="drug-check__unit"
                value={draft.dose_unit}
                onChange={(e) => update({ dose_unit: e.target.value })}
                aria-label="上限の単位"
              />
              <label className="drug-check__check">
                <input
                  type="checkbox"
                  checked={draft.per_kg}
                  onChange={(e) => update({ per_kg: e.target.checked })}
                />
                /kg
              </label>
            </div>
            <div className="drug-check__inline">
              <span>速度</span>
              <input
                type="number"
                min={0}
                step="any"
                value={draft.max_rate}
                onChange={(e) => update({ max_rate: e.target.value })}
                aria-label="投与速度の上限"
              />
              <span>{`${draft.dose_unit}${draft.per_kg ? "/kg" : ""}/h`}</span>
              <span>濃度</span>
              <input
                type="number"
                min={0}
                step="any"
                value={draft.max_concentration}
                onChange={(e) => update({ max_concentration: e.target.value })}
                aria-label="濃度の上限"
              />
              <span>{`${draft.dose_unit}/`}</span>
              <select
                value={draft.concentration_per}
                onChange={(e) => update({ concentration_per: e.target.value as DoseRuleDraft["concentration_per"] })}
                aria-label="濃度の分母"
              >
                <option value="L">L</option>
                <option value="mL">mL</option>
              </select>
            </div>
            <div className="drug-check__inline">
              <span>累積</span>
              <input
                type="number"
                min={0}
                step="any"
                value={draft.max_cumulative_dose}
                onChange={(e) => update({ max_cumulative_dose: e.target.value })}
                aria-label="累積投与量の上限"
              />
              <span>{draft.dose_unit}</span>
              <label className="drug-check__check">
                <input
                  type="checkbox"
                  checked={draft.cumulative_per_bsa}
                  onChange={(e) => update({ cumulative_per_bsa: e.target.checked })}
                />
                /m²
              </label>
            </div>
            <div className="drug-check__inline">
              <span>日数</span>
              <input
                type="number"
                min={1}
                value={draft.max_days}
                onChange={(e) => update({ max_days: e.target.value })}
                aria-label="投与日数の上限"
              />
              <span>日まで</span>
            </div>
            <label>
              文言
              <textarea
                className="drug-check__textarea"
                rows={2}
                value={draft.message} onChange={(e) => update({ message: e.target.value })} />
            </label>
          </div>
          <EditActions saving={saving} onDelete={rule ? handleDelete : undefined} onClose={onClose} />
        </form>
      </Modal>
      {picking && (
        <MedicineSearchModal
          title="成分を医薬品から選ぶ"
          dosageForm={draft.dosage_form || undefined}
          onSelect={handlePicked}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

// ---- 病名 -----------------------------------------------------------------

function DiseaseRuleTab({ query }: { query: string }) {
  const rules = useDrugDiseaseRules(query);
  const [editing, setEditing] = useState<DrugDiseaseRule | "new" | null>(null);

  return (
    <>
      <ErrorBanner error={rules.error} />
      <div className="page__header">
        <p className="master-search__count">{rules.data?.length ?? 0} 件</p>
        <button type="button" onClick={() => setEditing("new")}>
          規則追加
        </button>
      </div>
      <table className="master-search__table">
        <thead>
          <tr>
            <th className="rad-item__compact">区分</th>
            <th>医薬品</th>
            <th>病名</th>
            <th>理由・対処</th>
          </tr>
        </thead>
        <tbody>
          {rules.data?.map((rule) => (
            <tr key={rule.id} onClick={() => setEditing(rule)} className="master-search__row">
              <td className="rad-item__compact">
                <span className={rule.severity === "contraindicated" ? "drug-check__severity--high" : ""}>
                  {severityLabel(rule.severity)}
                </span>
              </td>
              <td>
                {rule.name}
                <span className="lab-order-item__code">{rule.code}</span>
              </td>
              <td>
                {rule.disease_name}
                <span className="lab-order-item__code">{rule.disease_code}</span>
              </td>
              <td className="drug-check__note">{rule.note}</td>
            </tr>
          ))}
          {rules.data && rules.data.length === 0 && (
            <tr>
              <td colSpan={4} className="master-search__empty">
                規則が登録されていません
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {editing !== null && (
        <DiseaseRuleEditModal rule={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function DiseaseRuleEditModal({ rule, onClose }: { rule: DrugDiseaseRule | null; onClose: () => void }) {
  const mutations = useDrugCheckMutations();
  const [draft, setDraft] = useState<DrugDiseaseRulePayload>(() =>
    rule
      ? {
          code: rule.code,
          name: rule.name,
          disease_code: rule.disease_code,
          disease_name: rule.disease_name,
          severity: rule.severity,
          note: rule.note,
        }
      : { code: "", name: "", disease_code: "", disease_name: "", severity: "contraindicated", note: null },
  );
  const [picking, setPicking] = useState<"medicine" | "disease" | null>(null);
  const [pickError, setPickError] = useState<Error | null>(null);
  const update = (patch: Partial<DrugDiseaseRulePayload>) => setDraft((prev) => ({ ...prev, ...patch }));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await mutations.saveDiseaseRule.mutateAsync({ id: rule?.id, payload: draft });
    onClose();
  }

  async function handleDelete() {
    if (!rule) return;
    if (!window.confirm(`${rule.name} × ${rule.disease_name} を削除しますか？`)) return;
    await mutations.removeDiseaseRule.mutateAsync(rule.id);
    onClose();
  }

  const pickIngredient = useIngredientPicker();
  function handleMedicinePicked(medicine: Medicine) {
    const picked = pickIngredient(medicine);
    setPicking(null);
    setPickError(picked instanceof Error ? picked : null);
    if (picked instanceof Error) return;
    update({ code: picked.code, name: picked.name });
  }

  // 病名マスタから選ぶと ICD-10 を細分類まで入れる。分類でまとめるときは先頭 3 文字に縮める。
  function handleDiseasePicked(disease: Disease) {
    setPicking(null);
    setPickError(disease.icd10_2013 ? null : new Error(`${disease.name} は ICD-10 を持たないため選べません。`));
    if (!disease.icd10_2013) return;
    update({ disease_code: disease.icd10_2013, disease_name: disease.name });
  }

  const saving = mutations.saveDiseaseRule.isPending || mutations.removeDiseaseRule.isPending;

  return (
    <>
      <Modal title={rule ? "規則を編集" : "規則を追加"} onClose={onClose} className="modal--lab-order-item">
        <form onSubmit={handleSubmit}>
          <ErrorBanner error={pickError ?? mutations.saveDiseaseRule.error ?? mutations.removeDiseaseRule.error} />
          <div className="lab-order-item__fields">
            <DrugCodeField
              label="医薬品"
              code={draft.code}
              name={draft.name}
              onChange={(code, name) => update({ code, name })}
              onPick={() => setPicking("medicine")}
              allowGroup
            />
            <div className="drug-check__drug">
              <span>病名</span>
              <input
                type="text"
                className="drug-check__code"
                value={draft.disease_code}
                onChange={(e) => update({ disease_code: e.target.value })}
                placeholder="ICD-10"
                aria-label="病名の ICD-10"
                required
              />
              <input
                type="text"
                className="drug-check__name"
                value={draft.disease_name}
                onChange={(e) => update({ disease_name: e.target.value })}
                placeholder="名称"
                aria-label="病名の名称"
                required
              />
              <button type="button" onClick={() => setPicking("disease")}>
                病名選択
              </button>
            </div>
            <label>
              区分
              <select
                value={draft.severity}
                onChange={(e) => update({ severity: e.target.value as DrugCheckSeverity })}
              >
                {SEVERITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              理由・対処
              <textarea
                className="drug-check__textarea"
                rows={3}
                value={draft.note ?? ""}
                onChange={(e) => update({ note: e.target.value || null })}
              />
            </label>
          </div>
          <EditActions saving={saving} onDelete={rule ? handleDelete : undefined} onClose={onClose} />
        </form>
      </Modal>
      {picking === "medicine" && (
        <MedicineSearchModal
          title="成分を医薬品から選ぶ"
          onSelect={handleMedicinePicked}
          onClose={() => setPicking(null)}
        />
      )}
      {picking === "disease" && (
        <DiseaseSearchModal onSelect={handleDiseasePicked} onClose={() => setPicking(null)} />
      )}
    </>
  );
}

// ---- 投与経路 -------------------------------------------------------------

function RouteRuleTab({ query }: { query: string }) {
  const rules = useDrugRouteRules(query);
  const [editing, setEditing] = useState<DrugRouteRule | "new" | null>(null);

  return (
    <>
      <ErrorBanner error={rules.error} />
      <div className="page__header">
        <p className="master-search__count">{rules.data?.length ?? 0} 件</p>
        <button type="button" onClick={() => setEditing("new")}>
          規則追加
        </button>
      </div>
      <table className="master-search__table">
        <thead>
          <tr>
            <th className="rad-item__compact">区分</th>
            <th>医薬品</th>
            <th>経路</th>
            <th>理由・対処</th>
          </tr>
        </thead>
        <tbody>
          {rules.data?.map((rule) => (
            <tr key={rule.id} onClick={() => setEditing(rule)} className="master-search__row">
              <td className="rad-item__compact">
                <span className={rule.severity === "contraindicated" ? "drug-check__severity--high" : ""}>
                  {DRUG_ROUTE_SEVERITY_LABELS[rule.severity]}
                </span>
              </td>
              <td>
                {rule.name}
                <span className="lab-order-item__code">{rule.code}</span>
              </td>
              <td>{rule.routes.map(drugRouteDisplay).join("・")}</td>
              <td className="drug-check__note">{rule.note}</td>
            </tr>
          ))}
          {rules.data && rules.data.length === 0 && (
            <tr>
              <td colSpan={4} className="master-search__empty">
                規則が登録されていません
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {editing !== null && (
        <RouteRuleEditModal rule={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function RouteRuleEditModal({ rule, onClose }: { rule: DrugRouteRule | null; onClose: () => void }) {
  const mutations = useDrugCheckMutations();
  const [draft, setDraft] = useState<DrugRouteRulePayload>(() =>
    rule
      ? { code: rule.code, name: rule.name, routes: rule.routes, severity: rule.severity, note: rule.note }
      : { code: "", name: "", routes: [], severity: "contraindicated", note: null },
  );
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<Error | null>(null);
  const update = (patch: Partial<DrugRouteRulePayload>) => setDraft((prev) => ({ ...prev, ...patch }));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await mutations.saveRouteRule.mutateAsync({ id: rule?.id, payload: draft });
    onClose();
  }

  async function handleDelete() {
    if (!rule) return;
    if (!window.confirm(`${rule.name} の投与経路の規則を削除しますか？`)) return;
    await mutations.removeRouteRule.mutateAsync(rule.id);
    onClose();
  }

  const pickIngredient = useIngredientPicker();
  function handlePicked(medicine: Medicine) {
    const picked = pickIngredient(medicine);
    setPicking(false);
    setPickError(picked instanceof Error ? picked : null);
    if (picked instanceof Error) return;
    update({ code: picked.code, name: picked.name });
  }

  // 並びは選択肢の順にそろえる。
  function toggleRoute(code: string, checked: boolean) {
    update({
      routes: DRUG_ROUTE_OPTIONS.map((option) => option.code).filter((option) =>
        option === code ? checked : draft.routes.includes(option),
      ),
    });
  }

  const saving = mutations.saveRouteRule.isPending || mutations.removeRouteRule.isPending;

  return (
    <>
      <Modal title={rule ? "規則を編集" : "規則を追加"} onClose={onClose} className="modal--lab-order-item">
        <form onSubmit={handleSubmit}>
          <ErrorBanner error={pickError ?? mutations.saveRouteRule.error ?? mutations.removeRouteRule.error} />
          <div className="lab-order-item__fields">
            <DrugCodeField
              label="医薬品"
              code={draft.code}
              name={draft.name}
              onChange={(code, name) => update({ code, name })}
              onPick={() => setPicking(true)}
              allowGroup
            />
            <div className="drug-check__inline" role="group" aria-label="経路">
              <span>経路</span>
              {DRUG_ROUTE_OPTIONS.map((option) => (
                <label key={option.code} className="drug-check__check">
                  <input
                    type="checkbox"
                    checked={draft.routes.includes(option.code)}
                    onChange={(e) => toggleRoute(option.code, e.target.checked)}
                  />
                  {option.display}
                </label>
              ))}
            </div>
            <label>
              区分
              <select
                value={draft.severity}
                onChange={(e) => update({ severity: e.target.value as DrugCheckSeverity })}
              >
                {SEVERITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {DRUG_ROUTE_SEVERITY_LABELS[o.value]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              理由・対処
              <textarea
                className="drug-check__textarea"
                rows={3}
                value={draft.note ?? ""}
                onChange={(e) => update({ note: e.target.value || null })}
              />
            </label>
          </div>
          <EditActions saving={saving} onDelete={rule ? handleDelete : undefined} onClose={onClose} />
        </form>
      </Modal>
      {picking && (
        <MedicineSearchModal title="成分を医薬品から選ぶ" onSelect={handlePicked} onClose={() => setPicking(false)} />
      )}
    </>
  );
}

// ---- 共通 ---------------------------------------------------------------

function EditActions({
  saving,
  onDelete,
  onClose,
}: {
  saving: boolean;
  onDelete?: () => void;
  onClose: () => void;
}) {
  return (
    <div className="brought-med__actions">
      {onDelete && (
        <button type="button" onClick={onDelete} disabled={saving}>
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
  );
}
