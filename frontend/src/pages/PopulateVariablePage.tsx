import { useMemo, useState, type FormEvent } from "react";
import type { PopulateVariable } from "../api/masterClient";
import { populateVariableHooks } from "../api/masterQueries";
import { usePatientsByNumber, useQuestionnaireOptions } from "../api/queries";
import { ErrorBanner } from "../components/ErrorBanner";
import { MasterBackLink } from "../components/MasterBackLink";
import { Modal } from "../components/Modal";
import { PopulateExpressionModal } from "../components/PopulateExpressionModal";
import { displayName } from "../fhir/patientHelpers";
import { POPULATE_EXPRESSION_OPTIONS } from "../fhir/populateContext";
import {
  evaluateCustomExpression,
  POPULATE_VARIABLE_ATTR_LABELS,
  POPULATE_VARIABLE_ATTRS,
  POPULATE_VARIABLE_CODE_PATTERN,
  POPULATE_VARIABLE_KIND_LABELS,
  POPULATE_VARIABLE_KINDS,
  POPULATE_VARIABLE_SCOPE_LABELS,
  POPULATE_VARIABLE_SCOPES,
  type PopulateVariableAttr,
  type PopulateVariableKind,
  type PopulateVariableScope,
} from "../fhir/populateCustomVariables";
import { ADVISORY_RULE_EXTRA_OPTIONS } from "../fhir/advisoryRuleHelpers";
import { useAdvisoryRuleEnv } from "../hooks/useAdvisoryRuleAdvisories";

// 施設が定義する初期値式の変数のマスタ(docs/features/templates.md「施設の変数」)。
// テンプレートの回答の項目を読む変数と、式に名前を付ける変数を定義する。定義した変数は
// テンプレート・文書テンプレート・警告の規則の式から %変数名 で使える。
export function PopulateVariablePage() {
  const [editing, setEditing] = useState<PopulateVariable | "new" | null>(null);
  const list = populateVariableHooks.useList();

  return (
    <div className="page">
      <div className="page__header">
        <h1>変数</h1>
        <div className="page__header-actions">
          <button type="button" onClick={() => setEditing("new")}>
            追加
          </button>
          <MasterBackLink />
        </div>
      </div>

      <ErrorBanner error={list.error} />

      <table className="master-search__table">
        <thead>
          <tr>
            <th>変数名</th>
            <th>名称</th>
            <th className="rad-code__compact">種類</th>
            <th>内容</th>
            <th className="rad-code__compact">有効</th>
            <th className="rad-code__compact">表示順</th>
          </tr>
        </thead>
        <tbody>
          {list.data?.items.map((variable) => (
            <tr key={variable.id} className="master-search__row" onClick={() => setEditing(variable)}>
              <td>
                <code>%{variable.code}</code>
              </td>
              <td>{variable.name}</td>
              <td className="rad-code__compact">{POPULATE_VARIABLE_KIND_LABELS[variable.kind]}</td>
              <td>{contentLabel(variable)}</td>
              <td className="rad-code__compact">{variable.enabled ? "有効" : "無効"}</td>
              <td className="rad-code__compact">{variable.display_order ?? ""}</td>
            </tr>
          ))}
          {list.data && list.data.items.length === 0 && (
            <tr>
              <td colSpan={6} className="master-search__empty">
                変数がありません。
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {editing !== null && (
        <VariableEditModal
          variable={editing === "new" ? null : editing}
          others={(list.data?.items ?? []).filter((item) => item !== editing)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function contentLabel(variable: PopulateVariable): string {
  if (variable.kind === "expression") return variable.expression ?? "";
  const scope = POPULATE_VARIABLE_SCOPE_LABELS[variable.scope ?? "patient"];
  const attr = POPULATE_VARIABLE_ATTR_LABELS[variable.attr ?? "value"];
  // url は長いので末尾(テンプレートごとの部分)だけ出す。
  const template = variable.questionnaire_url?.split("/").pop() ?? "";
  return `${template} / ${variable.link_id}(${scope}・${attr})`;
}

// 式の環境にもとからある名前。同じ名前の変数は評価環境に載らないので作らせない。
const RESERVED_CODES: ReadonlySet<string> = new Set([
  ...POPULATE_EXPRESSION_OPTIONS.map((option) => option.variable),
  ...ADVISORY_RULE_EXTRA_OPTIONS.map((option) => option.variable),
  "resource",
  "context",
  "ucum",
]);

interface Draft {
  code: string;
  name: string;
  kind: PopulateVariableKind;
  questionnaireUrl: string;
  linkId: string;
  scope: PopulateVariableScope;
  attr: PopulateVariableAttr;
  expression: string;
  description: string;
  enabled: boolean;
  displayOrder: string;
}

function draftOf(variable: PopulateVariable | null): Draft {
  return {
    code: variable?.code ?? "",
    name: variable?.name ?? "",
    kind: variable?.kind ?? "answer",
    questionnaireUrl: variable?.questionnaire_url ?? "",
    linkId: variable?.link_id ?? "",
    scope: variable?.scope ?? "patient",
    attr: variable?.attr ?? "value",
    expression: variable?.expression ?? "",
    description: variable?.description ?? "",
    enabled: variable?.enabled ?? true,
    displayOrder: variable?.display_order != null ? String(variable.display_order) : "",
  };
}

/** 値を持つ項目(グループと表示だけの項目を除く)を並び順のまま平らにする。 */
function answerItemsOf(questionnaire: fhir4.Questionnaire | undefined): { linkId: string; text: string }[] {
  const rows: { linkId: string; text: string }[] = [];
  const walk = (items: fhir4.QuestionnaireItem[] | undefined) => {
    for (const item of items ?? []) {
      if (item.type !== "group" && item.type !== "display") rows.push({ linkId: item.linkId, text: item.text ?? "" });
      walk(item.item);
    }
  };
  walk(questionnaire?.item);
  return rows;
}

function VariableEditModal({
  variable,
  others,
  onClose,
}: {
  variable: PopulateVariable | null;
  others: readonly PopulateVariable[];
  onClose: () => void;
}) {
  const mutations = populateVariableHooks.useMutations();
  const [draft, setDraft] = useState(() => draftOf(variable));
  const [variablesOpen, setVariablesOpen] = useState(false);
  // 回答はどの版でも読むので、テンプレートは url ごとに最新の版を 1 行にまとめる(一覧は更新の新しい順)。
  const questionnaireOptions = useQuestionnaireOptions({ includeDocumentForms: true });
  const templates = useMemo(() => {
    const byUrl = new Map<string, fhir4.Questionnaire>();
    for (const questionnaire of questionnaireOptions.questionnaires) {
      if (questionnaire.url && !byUrl.has(questionnaire.url)) byUrl.set(questionnaire.url, questionnaire);
    }
    return byUrl;
  }, [questionnaireOptions.questionnaires]);
  const items = useMemo(() => answerItemsOf(templates.get(draft.questionnaireUrl)), [templates, draft.questionnaireUrl]);

  const reserved = variable === null && RESERVED_CODES.has(draft.code);
  const duplicated = variable === null && others.some((other) => other.code === draft.code);
  const codeError = reserved ? "組み込みの変数と同じ名前です" : duplicated ? "同じ名前の変数があります" : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const payload = {
      name: draft.name,
      kind: draft.kind,
      questionnaire_url: draft.questionnaireUrl,
      link_id: draft.linkId,
      scope: draft.scope,
      attr: draft.attr,
      expression: draft.expression,
      description: draft.description || null,
      enabled: draft.enabled,
      display_order: draft.displayOrder ? Number(draft.displayOrder) : null,
    };
    if (variable === null) {
      await mutations.create.mutateAsync({ ...payload, code: draft.code });
    } else {
      await mutations.update.mutateAsync({ id: variable.id, payload });
    }
    onClose();
  }

  async function handleDelete() {
    if (variable === null) return;
    if (!window.confirm(`「${variable.name}」を削除しますか?`)) return;
    await mutations.remove.mutateAsync(variable.id);
    onClose();
  }

  return (
    <Modal title={variable === null ? "変数を追加" : "変数を編集"} onClose={onClose} className="modal--advisory-rule">
      <form onSubmit={handleSubmit}>
        <div className="lab-order-item__fields">
          <label>
            変数名
            <input
              type="text"
              value={draft.code}
              onChange={(e) => setDraft({ ...draft, code: e.target.value })}
              // 変数名はテンプレートの式が参照するので、変えるときは作り直してもらう。
              disabled={variable !== null}
              pattern={POPULATE_VARIABLE_CODE_PATTERN}
              required
            />
          </label>
          <label>
            名称
            <input type="text" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required />
          </label>
          <label>
            種類
            <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as PopulateVariableKind })}>
              {POPULATE_VARIABLE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {POPULATE_VARIABLE_KIND_LABELS[kind]}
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
          <label className="advisory-rule__checkbox">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            />
            有効
          </label>
        </div>

        {draft.kind === "answer" ? (
          <>
            <label className="advisory-rule__wide">
              テンプレート
              <select
                value={draft.questionnaireUrl}
                onChange={(e) => setDraft({ ...draft, questionnaireUrl: e.target.value, linkId: "" })}
                required
              >
                <option value="" />
                {draft.questionnaireUrl && !templates.has(draft.questionnaireUrl) && (
                  <option value={draft.questionnaireUrl}>{draft.questionnaireUrl}</option>
                )}
                {[...templates].map(([url, questionnaire]) => (
                  <option key={url} value={url}>
                    {questionnaire.title ?? questionnaire.name ?? url}
                  </option>
                ))}
              </select>
            </label>
            <label className="advisory-rule__wide">
              項目
              <select value={draft.linkId} onChange={(e) => setDraft({ ...draft, linkId: e.target.value })} required>
                <option value="" />
                {draft.linkId && !items.some((item) => item.linkId === draft.linkId) && (
                  <option value={draft.linkId}>{draft.linkId}</option>
                )}
                {items.map((item) => (
                  <option key={item.linkId} value={item.linkId}>
                    {item.text ? `${item.text}(${item.linkId})` : item.linkId}
                  </option>
                ))}
              </select>
            </label>
            <div className="lab-order-item__fields">
              <label>
                範囲
                <select
                  value={draft.scope}
                  onChange={(e) => setDraft({ ...draft, scope: e.target.value as PopulateVariableScope })}
                >
                  {POPULATE_VARIABLE_SCOPES.map((scope) => (
                    <option key={scope} value={scope}>
                      {POPULATE_VARIABLE_SCOPE_LABELS[scope]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                取り出す値
                <select
                  value={draft.attr}
                  onChange={(e) => setDraft({ ...draft, attr: e.target.value as PopulateVariableAttr })}
                >
                  {POPULATE_VARIABLE_ATTRS.map((attr) => (
                    <option key={attr} value={attr}>
                      {POPULATE_VARIABLE_ATTR_LABELS[attr]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </>
        ) : (
          <label className="advisory-rule__wide">
            <span className="advisory-rule__label-row">
              式
              <button type="button" className="rp-card__compact-button" onClick={() => setVariablesOpen(true)}>
                変数
              </button>
            </span>
            <textarea
              className="advisory-rule__expression"
              rows={3}
              value={draft.expression}
              onChange={(e) => setDraft({ ...draft, expression: e.target.value })}
              required
            />
          </label>
        )}

        <label className="advisory-rule__wide">
          説明
          <input
            type="text"
            value={draft.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          />
        </label>

        {variable !== null && <VariableTrial code={variable.code} />}

        <ErrorBanner
          error={
            codeError ??
            questionnaireOptions.error ??
            mutations.create.error ??
            mutations.update.error ??
            mutations.remove.error
          }
        />

        <div className="lab-order-item__actions">
          <button
            type="submit"
            disabled={codeError !== null || mutations.create.isPending || mutations.update.isPending}
          >
            保存
          </button>
          {variable !== null && (
            <button type="button" onClick={handleDelete} disabled={mutations.remove.isPending}>
              削除
            </button>
          )}
        </div>
      </form>

      {/* 変数モーダルは <form> を持つので、この <form> の外に置く。 */}
      {variablesOpen && (
        <PopulateExpressionModal
          title="式の変数"
          onSelect={(expression) => {
            setDraft((prev) => ({ ...prev, expression: `${prev.expression}${expression}` }));
            setVariablesOpen(false);
          }}
          onClose={() => setVariablesOpen(false)}
        />
      )}
    </Modal>
  );
}

/** 患者番号を入れて、その患者での保存済みの変数の値を出す。 */
function VariableTrial({ code }: { code: string }) {
  const [input, setInput] = useState("");
  const [number, setNumber] = useState("");
  const patients = usePatientsByNumber(number);
  const patient = patients.data?.length === 1 ? patients.data[0] : undefined;
  const expressions = useMemo(() => (patient ? [`%${code}`] : []), [patient, code]);
  const { env, error } = useAdvisoryRuleEnv(patient?.id ?? "", expressions);

  let result = "";
  if (number && patients.data && patients.data.length !== 1) {
    result = patients.data.length === 0 ? "該当する患者がいません" : "同じ番号の患者が複数います";
  } else if (patient && env) {
    const outcome = evaluateCustomExpression(env.patient, `%${code}`, env.env);
    if (outcome.error) result = `式の誤り: ${outcome.error}`;
    else result = outcome.values.length > 0 ? outcome.values.map(String).join("、") : "値なし";
  } else if (patient) {
    result = "読込中…";
  }

  return (
    <div className="advisory-rule__trial">
      <label>
        患者番号
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            // Enter で変数の保存に進まないよう、ここでは試すだけにする。
            if (e.key !== "Enter") return;
            e.preventDefault();
            setNumber(input.trim());
          }}
        />
      </label>
      <button
        type="button"
        className="rp-card__compact-button"
        disabled={!input.trim()}
        onClick={() => setNumber(input.trim())}
      >
        試す
      </button>
      {patient && <span>{displayName(patient)}</span>}
      {result && <span className="advisory-rule__trial-result">{result}</span>}
      <ErrorBanner error={patients.error ?? error} />
    </div>
  );
}
