import { makeFieldUpdater } from "../lib/form";
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { useClinicalNoteTitles } from "../api/masterQueries";
import {
  useQuestionnaireByCanonical,
  useQuestionnaireOptions,
  useQuestionnaireResponse,
} from "../api/queries";
import {
  isUntouchedSection,
  type ClinicalNoteFormValues,
  type ClinicalNoteMode,
} from "../fhir/clinicalNoteHelpers";
import { hasTitleSections, replaceSections, titleSectionOptions, titleSections } from "../fhir/clinicalNoteTitleSections";
import { hasNoteChanges, withTemplateEntry, type ClinicalNoteDraft } from "../fhir/clinicalNoteDraft";
import { refreshProblemDisplay } from "../fhir/conditionHelpers";
import { questionnaireCanonical, type TemplateDraft } from "../fhir/questionnaireResponseHelpers";
import type { FormDraftHandle } from "../hooks/useFormDraft";
import { useProblemOptions } from "../hooks/useProblemOptions";
import { clockTime } from "../lib/dates";
import { useUnsavedGuard } from "../unsavedGuard";
import { ErrorBanner } from "./ErrorBanner";
import { useNoteSectionsEditor } from "./NoteSectionsEditor";
import { ProblemSelect } from "./ProblemSelect";
import { TemplateEntryForm } from "./TemplateEntryModal";
import { TemplateSelect } from "./TemplateSelect";

// 診療記録の入力フォーム(Create/Edit 共用)。
// 記載形式は SOAP(複数セクション可変。追加・削除・並べ替え、同じ種別の重複も許す)・
// 自由記載(1 セクションのみ)・テンプレート(選んだテンプレートの記入フォームを
// そのまま出し、回答の平文を 1 セクションの本文にする)をラジオで切り替える。
// セクションの編集部品は退院時サマリーと共用(NoteSectionsEditor)。

interface ClinicalNoteFormProps {
  // テンプレート記入モーダルが患者リソースと初期値式コンテキストを引くのに使う。
  patientId: string;
  initialValues: ClinicalNoteFormValues;
  // 確定(final)・修正済み(amended)の編集ではステータス選択を出さない(保存で amended 固定)。
  statusLocked?: boolean;
  /** 保存済みの記録の編集。タイトルを変えてもセクションと初期文を当て直さない。 */
  saved?: boolean;
  onSubmit: (values: ClinicalNoteFormValues) => void;
  submitting: boolean;
  submitError?: unknown;
  validationError?: string | null;
  /** 入力エラーのバナーへ付ける ref(useValidationError)。 */
  validationErrorRef?: RefObject<HTMLDivElement | null>;
  submitLabel?: string;
  /**
   * 記載形式がテンプレートで開くときに最初から選んでおくテンプレートの canonical
   * (タイトルのマスタの既定テンプレート)。
   */
  defaultTemplateCanonical?: string;
  /** 入力途中の控え(useFormDraft)。渡すと書きかけを自動で保存し、復元した控えから始める。 */
  autosave?: FormDraftHandle<ClinicalNoteDraft>;
  /** 書きかけの内容が変わった。開いたときの内容に戻ったら null。 */
  onDraftChange?: (draft: ClinicalNoteDraft | null) => void;
}

export function ClinicalNoteForm({
  patientId,
  initialValues,
  statusLocked = false,
  saved = false,
  onSubmit,
  submitting,
  submitError,
  validationError,
  validationErrorRef,
  submitLabel = "登録",
  defaultTemplateCanonical,
  autosave,
  onDraftChange,
}: ClinicalNoteFormProps) {
  const restored = autosave?.restored?.value;
  const [values, setValues] = useState<ClinicalNoteFormValues>(restored?.values ?? initialValues);
  // 書きかけかどうかは、開いたときの内容と比べて決める。
  const [baseline] = useState(initialValues);

  // 対象プロブレムの候補。POMR の「#1 糖尿病についての S/O/A/P」を記録 1 件で表す
  // (複数のプロブレムを扱うときは記録を分けて登録する)。
  const problemOptions = useProblemOptions(patientId);

  const update = makeFieldUpdater(setValues);

  const isSoap = values.mode === "soap";
  const isTemplate = values.mode === "template";

  // テンプレートモードの唯一のセクションが保存済み QR を指していれば、その再編集
  // (テンプレートは固定)。無ければ新規記入で、テンプレートをここで選ぶ。
  const savedResponseId = isTemplate ? (values.sections[0]?.template?.responseId ?? null) : null;
  const [questionnaireId, setQuestionnaireId] = useState(restored?.questionnaireId ?? "");
  // 記載形式「テンプレート」の記入途中の回答。登録するまで本文(sections)には入らない。
  const [templateEntry, setTemplateEntry] = useState<TemplateDraft | null>(restored?.templateEntry ?? null);
  // 記入フォームを始めるときの内容(復元した控え)。別のテンプレートを選んだら使わない。
  const [templateStart, setTemplateStart] = useState(restored?.templateEntry ?? null);
  const templateOptions = useQuestionnaireOptions({ status: "active" });
  const savedResponse = useQuestionnaireResponse(savedResponseId ?? undefined);
  const savedQuestionnaire = useQuestionnaireByCanonical(savedResponse.data?.data.questionnaire);

  // タイトルのマスタ。選んだタイトルの記載形式・既定テンプレート・セクションをフォームへ当てる。
  const titles = useClinicalNoteTitles();
  const titleItems = titles.data?.items ?? [];
  const titleItem = titleItems.find((t) => t.title === values.title);

  // 当てる予定のテンプレート(canonical)。候補が届いてから Questionnaire.id に解決する。
  // 版まで一致しなければ URL だけで拾う(版が上がっても指し先を見失わないように)。
  const [pendingCanonical, setPendingCanonical] = useState(restored ? "" : (defaultTemplateCanonical ?? ""));
  useEffect(() => {
    if (!pendingCanonical || templateOptions.questionnaires.length === 0) return;
    const url = pendingCanonical.split("|")[0];
    const found =
      templateOptions.questionnaires.find((q) => questionnaireCanonical(q) === pendingCanonical) ??
      templateOptions.questionnaires.find((q) => q.url === url);
    if (found?.id) setQuestionnaireId(found.id);
    setPendingCanonical("");
  }, [pendingCanonical, templateOptions.questionnaires]);

  const draft = useMemo<ClinicalNoteDraft | null>(
    () =>
      templateEntry || hasNoteChanges(values, baseline) ? { values, questionnaireId, templateEntry } : null,
    [values, questionnaireId, templateEntry, baseline],
  );
  const onDraft = useRef<(next: ClinicalNoteDraft | null) => void>(() => undefined);
  useEffect(() => {
    onDraft.current = (next) => {
      autosave?.change(next);
      onDraftChange?.(next);
    };
  });
  useEffect(() => onDraft.current(draft), [draft]);
  useUnsavedGuard(draft, autosave?.available ? { keep: autosave.flush, discard: autosave.clear } : {});

  const editor = useNoteSectionsEditor({
    patientId,
    sections: values.sections,
    onChange: (sections) => update("sections", sections),
    sectionOptions: titleSectionOptions(titleItem),
    arrangeable: isSoap,
  });

  // 記載形式の切替。セクション構成が変わるため本文は引き継がず作り直す。
  // 入力済みのときだけ確認する(誤クリックで長文を失わないため)。
  // テンプレートの記入途中は本文(sections)に現れないので、選択の有無で判定する。
  // 切り替えたら(または同じ形式なら) true、確認で取りやめたら false。
  function changeMode(mode: ClinicalNoteMode, title = titleItem): boolean {
    if (mode === values.mode) return true;
    const hasContent = isTemplate
      ? Boolean(questionnaireId || savedResponseId)
      : values.sections.some((s) => !isUntouchedSection(s));
    if (hasContent && !window.confirm("記載形式を切り替えると入力済みの本文は破棄されます。よろしいですか?")) {
      return false;
    }
    selectTemplate("");
    setValues((v) => ({ ...v, mode, sections: titleSections(mode, title) }));
    return true;
  }

  function selectTemplate(id: string) {
    setQuestionnaireId(id);
    setTemplateEntry(null);
    setTemplateStart(null);
  }

  // 記入を始めたテンプレートを別のものに替えると、記入した内容は残らない。
  function changeTemplate(id: string) {
    if (
      templateEntry &&
      !window.confirm("テンプレートを切り替えると入力済みの内容は破棄されます。よろしいですか?")
    ) {
      return;
    }
    selectTemplate(id);
  }

  // タイトルの選択。マスタのタイトルなら記載形式を当て、テンプレートならまだ選んで
  // いないときだけ既定テンプレートを選ぶ(記入途中の別テンプレートを捨てないため)。
  // 記載形式の切替を確認で取りやめたら、タイトルも変えない。記載形式が同じなら、
  // 書いた欄は残して、ほかをそのタイトルのセクションの並びにする。
  function changeTitle(title: string) {
    const item = titleItems.find((t) => t.title === title);
    if (!item) {
      update("title", title);
      return;
    }
    const switching = item.mode !== values.mode;
    if (!changeMode(item.mode, item)) return;
    const replacing =
      !switching &&
      !isTemplate &&
      !saved &&
      (hasTitleSections(item, values.mode) || hasTitleSections(titleItem, values.mode));
    setValues((v) => ({
      ...v,
      title,
      sections: replacing ? replaceSections(v.sections, titleSections(v.mode, item)) : v.sections,
    }));
    if (
      item.mode === "template" &&
      item.template_canonical &&
      !savedResponseId &&
      (switching || !questionnaireId)
    ) {
      setPendingCanonical(item.template_canonical);
    }
  }

  function submitValues(next: ClinicalNoteFormValues) {
    // プロブレムの表示名は保存時点の最新にそろえる(病名を変えたあとに記録を編集保存
    // したとき、拡張の display だけ古い名前で残らないように)。
    onSubmit({ ...next, problem: refreshProblemDisplay(next.problem, problemOptions) });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    // テンプレートモードの登録は記入フォーム側の送信で行う(記録情報の欄で Enter を
    // 押しても、記入内容を取り込まないまま登録しない)。
    if (isTemplate) return;
    submitValues(values);
  }

  // テンプレートモードの登録。回答の平文を唯一のセクションの本文にし、記録ごと保存する。
  function handleTemplateSubmit(entry: TemplateDraft) {
    const next = withTemplateEntry(values, entry);
    setTemplateEntry(entry);
    setValues(next);
    submitValues(next);
  }

  const autosaveStatus = autosave && (
    <span className="clinical-note-form__autosave" role="status">
      {!draft
        ? ""
        : autosave.state.failed || !autosave.available
          ? "自動保存できません"
          : autosave.state.savedAt
            ? `${clockTime(autosave.state.savedAt.toISOString())} 自動保存`
            : ""}
    </span>
  );

  return (
    <>
    <form
      className={`patient-form clinical-note-form${values.mode === "free" ? " clinical-note-form--free" : ""}`}
      onSubmit={handleSubmit}
    >
      <ErrorBanner error={submitError} reveal />
      {validationError && (
        <div className="error-banner" role="alert" ref={validationErrorRef}>
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}

      <fieldset className="clinical-note-form__info">
        <legend>記録情報</legend>
        {/* 行の構成は固定(記載形式[+テンプレート選択] / タイトル・対象プロブレム /
            記録日時・ステータス)。記載形式の行にはテンプレート選択以外を並べない。 */}
        <div className="clinical-note-form__row">
          {/* 記載形式。label 直下に input を置く .patient-form label の縦積みが
              ラジオには合わないので、専用のグループで横に並べる。 */}
          <div className="clinical-note-form__mode">
            <span className="clinical-note-form__mode-legend">記載形式</span>
            <div className="clinical-note-form__mode-options">
              <label className="clinical-note-form__mode-option">
                <input
                  type="radio"
                  name="clinical-note-mode"
                  checked={isSoap}
                  onChange={() => changeMode("soap")}
                />
                SOAP
              </label>
              <label className="clinical-note-form__mode-option">
                <input
                  type="radio"
                  name="clinical-note-mode"
                  checked={values.mode === "free"}
                  onChange={() => changeMode("free")}
                />
                自由記載
              </label>
              <label className="clinical-note-form__mode-option">
                <input
                  type="radio"
                  name="clinical-note-mode"
                  checked={isTemplate}
                  onChange={() => changeMode("template")}
                />
                テンプレート
              </label>
            </div>
          </div>
          {isTemplate && (
            <div className="clinical-note-form__template">
              {savedResponseId ? (
                // 保存済みの回答の再編集ではテンプレートを変えられない(別の様式の回答になるため)。
                <span className="clinical-note-form__template-name">
                  {savedQuestionnaire.questionnaire?.title ??
                    savedQuestionnaire.questionnaire?.name ??
                    "読み込み中..."}
                </span>
              ) : templateOptions.isLoading ? (
                <span>読み込み中...</span>
              ) : templateOptions.questionnaires.length === 0 ? (
                <span className="patient-table__empty">有効なテンプレートがありません。</span>
              ) : (
                <TemplateSelect
                  questionnaires={templateOptions.questionnaires}
                  value={questionnaireId}
                  onChange={changeTemplate}
                />
              )}
            </div>
          )}
        </div>
        <div className="clinical-note-form__row">
          <label>
            タイトル
            {titleItems.length > 0 ? (
              // マスタから選ぶ。保存済みの記録や他科依頼の回答のようにマスタに無い
              // タイトルも、選択肢に残して表示・保存できるようにする。
              <select value={values.title} onChange={(e) => changeTitle(e.target.value)}>
                {!titleItems.some((t) => t.title === values.title) && (
                  <option value={values.title}>{values.title}</option>
                )}
                {titleItems.map((t) => (
                  <option key={t.id} value={t.title}>
                    {t.title}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={values.title}
                onChange={(e) => update("title", e.target.value)}
                placeholder="例: 定期外来"
              />
            )}
          </label>
          {/* 対象プロブレム。POMR ではプロブレムごとに SOAP を書くので、記録 1 件に
              1 つだけ紐付ける(複数を扱うときは記録を分けて登録する)。 */}
          <label>
            対象プロブレム
            <ProblemSelect
              value={values.problem}
              options={problemOptions}
              onChange={(problem) => update("problem", problem)}
            />
          </label>
        </div>
        <div className="clinical-note-form__row">
          <label>
            記録日時
            <input
              type="datetime-local"
              value={values.date}
              onChange={(e) => update("date", e.target.value)}
            />
          </label>
          {!statusLocked && (
            <label>
              ステータス
              <select
                value={values.status}
                onChange={(e) => update("status", e.target.value as "preliminary" | "final")}
              >
                <option value="preliminary">下書き</option>
                <option value="final">確定</option>
              </select>
            </label>
          )}
        </div>
      </fieldset>

      {!isTemplate && (
        <>
          <fieldset className="clinical-note-form__sections">
            <legend>{isSoap ? "セクション" : "本文"}</legend>
            {editor.sections}
          </fieldset>

          <div className="prescription-form__submit">
            <button type="submit" disabled={submitting}>
              {submitting ? "送信中..." : submitLabel}
            </button>
            {autosaveStatus}
          </div>
        </>
      )}
    </form>

    {/* テンプレートの記入フォームは独自の <form> を持つので、記録のフォームの外に置く
        (入れ子にすると送信が外側へ漏れる)。登録ボタンはこちらの送信が兼ねる。 */}
    {isTemplate && (
      <div className="clinical-note-form__template-entry">
        {savedResponseId || questionnaireId ? (
          <TemplateEntryForm
            patientId={patientId}
            draft={templateStart}
            responseId={savedResponseId}
            questionnaireId={questionnaireId}
            extractsObservations
            // テンプレート名は記録情報の欄(選択欄、再編集では名前)に出ている。
            showHeader={false}
            submitLabel={submitLabel}
            submitting={submitting}
            onSubmit={handleTemplateSubmit}
            onProgress={setTemplateEntry}
          />
        ) : (
          <ErrorBanner error={templateOptions.error} />
        )}
        {autosaveStatus}
      </div>
    )}

    {/* モーダルは form の外に置く(NoteSectionsEditor 参照)。 */}
    {editor.modals}
    </>
  );
}
