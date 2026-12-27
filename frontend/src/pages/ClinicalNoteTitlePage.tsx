import { useState, type FormEvent } from "react";
import { useQuestionnaireOptions } from "../api/queries";
import type { ClinicalNoteTitle, ClinicalNoteTitleMode, ClinicalNoteTitleSection } from "../api/masterClient";
import { useClinicalNoteTitleMutations, useClinicalNoteTitles } from "../api/masterQueries";
import { ErrorBanner } from "../components/ErrorBanner";
import { Modal } from "../components/Modal";
import { TemplateSelect } from "../components/TemplateSelect";
import { TrashIcon } from "../components/icons/TrashIcon";
import {
  CLINICAL_NOTE_MODE_OPTIONS,
  clinicalNoteModeLabel,
  FREE_TEXT_SECTION_CODE,
  SECTION_OPTIONS,
  sectionTitle,
} from "../fhir/clinicalNoteHelpers";
import { PRACTITIONER_ROLE_OPTIONS, practitionerRoleLabel } from "../fhir/practitionerRoleHelpers";
import { questionnaireCanonical } from "../fhir/questionnaireResponseHelpers";
import { MasterBackLink } from "../components/MasterBackLink";

// 診療記録のタイトルのマスタ。タイトルごとに記載形式(テンプレートなら既定の
// テンプレート、SOAP ならセクションの並び)と初期文を決めておき、診療記録のフォームで選んだときに当てる。職種が
// ログイン中の医療従事者と一致するタイトルは、新規記録の初期値になる。
export function ClinicalNoteTitlePage() {
  const [editing, setEditing] = useState<ClinicalNoteTitle | "new" | null>(null);
  const list = useClinicalNoteTitles();
  const templates = useQuestionnaireOptions({ status: "active" });

  // 一覧はテンプレート名で見せる(canonical のままでは何か分からないため)。
  function templateName(canonical: string | null): string {
    if (!canonical) return "";
    const questionnaire = templates.questionnaires.find(
      (q) => questionnaireCanonical(q) === canonical,
    );
    return questionnaire?.title ?? questionnaire?.name ?? canonical;
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>診療記録タイトル</h1>
        <div className="page__header-actions">
          <button type="button" onClick={() => setEditing("new")}>
            追加
          </button>
          <MasterBackLink />
        </div>
      </div>

      <ErrorBanner error={list.error} />
      <ErrorBanner error={templates.error} />

      <table className="master-search__table">
        <thead>
          <tr>
            <th>タイトル</th>
            <th className="rad-code__compact">記載形式</th>
            <th>テンプレート</th>
            <th>セクション</th>
            <th className="rad-code__compact">職種</th>
            <th className="rad-code__compact">表示順</th>
          </tr>
        </thead>
        <tbody>
          {list.data?.items.map((item) => (
            <tr key={item.id} className="master-search__row" onClick={() => setEditing(item)}>
              <td>{item.title}</td>
              <td className="rad-code__compact">{clinicalNoteModeLabel(item.mode)}</td>
              <td>{templateName(item.template_canonical)}</td>
              <td>
                {item.mode === "soap" ? item.sections.map((s) => s.title || sectionTitle(s.code)).join("・") : ""}
              </td>
              <td className="rad-code__compact">{practitionerRoleLabel(item.role_code ?? undefined)}</td>
              <td className="rad-code__compact">{item.display_order ?? ""}</td>
            </tr>
          ))}
          {list.data && list.data.items.length === 0 && (
            <tr>
              <td colSpan={6} className="master-search__empty">
                タイトルがありません。
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {editing !== null && (
        <TitleEditModal
          item={editing === "new" ? null : editing}
          questionnaires={templates.questionnaires}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

interface SectionDraft extends ClinicalNoteTitleSection {
  key: string;
}

interface TitleEditModalProps {
  // null は新規作成。
  item: ClinicalNoteTitle | null;
  questionnaires: fhir4.Questionnaire[];
  onClose: () => void;
}

function TitleEditModal({ item, questionnaires, onClose }: TitleEditModalProps) {
  const mutations = useClinicalNoteTitleMutations();
  const [draft, setDraft] = useState({
    title: item?.title ?? "",
    mode: item?.mode ?? ("soap" as ClinicalNoteTitleMode),
    templateCanonical: item?.template_canonical ?? "",
    roleCode: item?.role_code ?? "",
    displayOrder: item?.display_order != null ? String(item.display_order) : "",
  });
  const [sections, setSections] = useState<SectionDraft[]>(() =>
    item?.mode === "soap" ? item.sections.map((s) => ({ ...s, key: crypto.randomUUID() })) : [],
  );
  const [freeText, setFreeText] = useState(item?.mode === "free" ? (item.sections[0]?.initial_text ?? "") : "");
  const [validationError, setValidationError] = useState<string | null>(null);

  // マスタは canonical で持ち、TemplateSelect は Questionnaire.id で扱うので変換する。
  const templateId =
    questionnaires.find((q) => questionnaireCanonical(q) === draft.templateCanonical)?.id ?? "";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!draft.title.trim()) return;
    if (draft.mode === "template" && !draft.templateCanonical) {
      setValidationError("テンプレートを選択してください。");
      return;
    }
    setValidationError(null);

    const payload = {
      title: draft.title.trim(),
      mode: draft.mode,
      template_canonical: draft.mode === "template" ? draft.templateCanonical : null,
      role_code: draft.roleCode || null,
      display_order: draft.displayOrder ? Number(draft.displayOrder) : null,
      sections:
        draft.mode === "soap"
          ? sections.map(({ code, title, initial_text }) => ({ code, title, initial_text }))
          : draft.mode === "free"
            ? [{ code: FREE_TEXT_SECTION_CODE, title: "", initial_text: freeText }]
            : [],
    };
    if (item === null) {
      await mutations.create.mutateAsync(payload);
    } else {
      await mutations.update.mutateAsync({ id: item.id, payload });
    }
    onClose();
  }

  async function handleDelete() {
    if (item === null) return;
    if (!window.confirm(`${item.title} を削除しますか？`)) return;

    await mutations.remove.mutateAsync(item.id);
    onClose();
  }

  return (
    <Modal
      title={item === null ? "タイトルを追加" : "タイトルを編集"}
      onClose={onClose}
      className="modal--wide"
    >
      <form onSubmit={handleSubmit}>
        {validationError && (
          <div className="error-banner" role="alert">
            <p className="error-banner__line error-banner__line--error">{validationError}</p>
          </div>
        )}
        <div className="lab-order-item__fields">
          <label>
            タイトル
            <input
              type="text"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              required
            />
          </label>
          <label>
            記載形式
            <select
              value={draft.mode}
              onChange={(e) => setDraft({ ...draft, mode: e.target.value as ClinicalNoteTitleMode })}
            >
              {CLINICAL_NOTE_MODE_OPTIONS.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {draft.mode === "template" && (
            <div className="clinical-note-title__template">
              <TemplateSelect
                label="テンプレート初期値"
                questionnaires={questionnaires}
                value={templateId}
                onChange={(id) => {
                  const questionnaire = questionnaires.find((q) => q.id === id);
                  setDraft({
                    ...draft,
                    templateCanonical: questionnaire ? questionnaireCanonical(questionnaire) : "",
                  });
                }}
              />
            </div>
          )}
          <label>
            職種
            <select
              value={draft.roleCode}
              onChange={(e) => setDraft({ ...draft, roleCode: e.target.value })}
            >
              <option value="">(職種を問わない)</option>
              {PRACTITIONER_ROLE_OPTIONS.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            表示順
            <input
              type="number"
              value={draft.displayOrder}
              onChange={(e) => setDraft({ ...draft, displayOrder: e.target.value })}
            />
          </label>
        </div>

        {draft.mode === "soap" && <SectionRows rows={sections} onChange={setSections} />}
        {draft.mode === "free" && (
          <label className="clinical-note-title__free">
            初期文
            <textarea rows={4} value={freeText} onChange={(e) => setFreeText(e.target.value)} />
          </label>
        )}

        <ErrorBanner
          error={mutations.create.error ?? mutations.update.error ?? mutations.remove.error}
        />

        <div className="lab-order-item__actions">
          <button type="submit" disabled={mutations.create.isPending || mutations.update.isPending}>
            保存
          </button>
          {item !== null && (
            <button type="button" onClick={handleDelete} disabled={mutations.remove.isPending}>
              削除
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** セクションの並び。行ごとに種別・見出し・初期文を決める。 */
function SectionRows({ rows, onChange }: { rows: SectionDraft[]; onChange: (rows: SectionDraft[]) => void }) {
  function update(key: string, patch: Partial<ClinicalNoteTitleSection>) {
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function move(index: number, delta: -1 | 1) {
    const next = [...rows];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  }

  function add() {
    onChange([...rows, { key: crypto.randomUUID(), code: SECTION_OPTIONS[0].code, title: "", initial_text: "" }]);
  }

  return (
    <div className="clinical-note-title__sections">
      <div className="clinical-note-title__sections-head">
        <span>セクション</span>
        <button type="button" className="rp-card__compact-button" onClick={add}>
          追加
        </button>
      </div>
      {rows.length > 0 && (
        <table className="master-search__table">
          <thead>
            <tr>
              <th className="rad-code__compact">種別</th>
              <th>見出し</th>
              <th>初期文</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.key}>
                <td className="rad-code__compact">
                  <select
                    value={row.code}
                    onChange={(e) => update(row.key, { code: e.target.value })}
                    aria-label="種別"
                  >
                    {SECTION_OPTIONS.map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.title}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    type="text"
                    value={row.title}
                    placeholder={sectionTitle(row.code)}
                    onChange={(e) => update(row.key, { title: e.target.value })}
                    aria-label="見出し"
                  />
                </td>
                <td>
                  <textarea
                    rows={2}
                    value={row.initial_text}
                    onChange={(e) => update(row.key, { initial_text: e.target.value })}
                    aria-label="初期文"
                  />
                </td>
                <td className="master-search__actions">
                  <button
                    type="button"
                    className="rp-card__icon-button"
                    onClick={() => move(index, -1)}
                    disabled={index === 0}
                    title="上へ"
                    aria-label="上へ"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="rp-card__icon-button"
                    onClick={() => move(index, 1)}
                    disabled={index === rows.length - 1}
                    title="下へ"
                    aria-label="下へ"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="rp-card__icon-button"
                    onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
                    title="セクションを削除"
                    aria-label="セクションを削除"
                  >
                    <TrashIcon />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
