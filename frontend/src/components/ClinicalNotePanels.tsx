import { useMemo, useRef, useState } from "react";
import { FhirError, readResource } from "../api/fhirClient";
import { useCurrentPractitioner } from "../api/authQueries";
import { useClinicalNoteTitles } from "../api/masterQueries";
import {
  useClinicalNote,
  useCountersignContext,
  useCreateClinicalNote,
  useNoteTasks,
  useUpdateClinicalNote,
} from "../api/queries";
import { ClinicalNoteConflictPanel } from "./ClinicalNoteConflictPanel";
import { ClinicalNoteForm } from "./ClinicalNoteForm";
import { ErrorBanner } from "./ErrorBanner";
import { FormDraftChoice } from "./FormDraftChoice";
import {
  clinicalNoteDraftExcerpt,
  noteDraftValues,
  parseClinicalNoteDraft,
  rebaseNoteValues,
  type ClinicalNoteDraft,
} from "../fhir/clinicalNoteDraft";
import {
  buildClinicalNote,
  emptyClinicalNoteForm,
  isCountersignNote,
  isProxyEntryNote,
  parseClinicalNoteForm,
  requiresNoteApproval,
  validateClinicalNote,
  type ClinicalNoteFormValues,
  type ClinicalNoteProblem,
} from "../fhir/clinicalNoteHelpers";
import { titleSections } from "../fhir/clinicalNoteTitleSections";
import {
  NOTE_COUNTERSIGN_NOTE,
  NOTE_PROXY_APPROVAL_NOTE,
  buildCountersignedNote,
  buildNoteCountersignEntries,
  buildNoteProxyApprovalEntry,
  closeNoteCountersignEntries,
  closeNoteReturnedEntries,
  isNoteReviewer,
  noteAuthorId,
  noteLabelOf,
} from "../fhir/countersignHelpers";
import { isPatientMismatch } from "../fhir/patientHelpers";
import {
  isNursingRoleCode,
  isProxyNoteRoleCode,
  parsePractitionerRole,
} from "../fhir/practitionerRoleHelpers";
import { buildNoteProvenanceEntry } from "../fhir/provenanceHelpers";
import { useLoginAutofillSource } from "../hooks/useLoginAutofillSource";
import { useOrderContext } from "../hooks/useOrderContext";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { useFormDraft, type FormDraftHandle } from "../hooks/useFormDraft";
import { useValidationError } from "../hooks/useValidationError";
import { dateTimeInputOn } from "../lib/dates";

// 診療記録の登録・編集 UI。ページ(/patients/:id/clinical-notes/new など)と
// カルテ画面の右ペインの双方から使うため、保存後の遷移は onSaved に委ねる。

const NOTE_DRAFT_FORM = "clinical-note";

function NoteDraftChoice({ draft }: { draft: FormDraftHandle<ClinicalNoteDraft> }) {
  if (!draft.found) return null;
  const { value } = draft.found;
  return <FormDraftChoice draft={draft} title={value.values.title} excerpt={clinicalNoteDraftExcerpt(value)} />;
}

interface ClinicalNoteCreatePanelProps {
  patientId: string;
  // 開いた時点で対象にしておくプロブレム(カルテ画面でプロブレムを選んでいる場合)。
  defaultProblem?: ClinicalNoteProblem;
  /** 記録日の初期値(マトリックスビューで選んだ日)。 */
  startDate?: string;
  onSaved: () => void;
}

export function ClinicalNoteCreatePanel({
  patientId,
  defaultProblem,
  startDate,
  onSaved,
}: ClinicalNoteCreatePanelProps) {
  const createNote = useCreateClinicalNote();
  // Composition.author(1..*)にログイン中の医療従事者の実参照を入れる。
  // administrator など Practitioner 未紐付けのアカウントでは validate で保存を止める。
  const { practitionerId, practitioner } = useCurrentPractitioner();
  // 記録した診療科。ヘッダーで選択中の科を焼き付ける(オーダーの依頼科と同じ扱い)。
  // 代行入力では、ヘッダーで選んだ指示医師が記録の作成者になる。
  const orderContext = useOrderContext();
  // 研修医・学生の記録は印を付け、確定したら指導医あての承認待ちを同じ transaction で作る。
  const countersign = useCountersignContext();
  const [validationError, setValidationError, validationErrorRef] = useValidationError();

  const autosave = useFormDraft({ form: NOTE_DRAFT_FORM, patientId, parse: parseClinicalNoteDraft });

  // 初期値のタイトルは、職種がログイン中の医療従事者と一致するマスタの先頭(表示順)。
  // 一致が無ければ既定(emptyClinicalNoteForm)のまま。フォームは初期値をマウント時に
  // 一度だけ使うので、マスタと職種が揃うまで描画しない。
  const titles = useClinicalNoteTitles();
  const login = useLoginAutofillSource();
  const roleCode = login.source?.role ? parsePractitionerRole(login.source.role).roleCode : "";
  const defaultTitle = roleCode
    ? titles.data?.items.find((t) => t.role_code === roleCode)
    : undefined;
  // 事務系の職種は代行入力。指示医師の記録として書き、指示医師の承認待ちにする。
  const proxy = isProxyNoteRoleCode(roleCode);

  function handleSubmit(values: ClinicalNoteFormValues) {
    const error =
      validateClinicalNote(values, practitionerId) ??
      (proxy && !orderContext.practitionerId ? "カルテ画面のヘッダーで指示医師を選んでください。" : null);
    if (error) {
      setValidationError(error);
      return;
    }
    setValidationError(null);
    const enterer = countersign.enterer;
    const trainee = !proxy && Boolean(countersign.traineeLevel) && enterer;
    const proxyAuthor: fhir4.Reference | undefined = proxy
      ? {
          reference: `Practitioner/${orderContext.practitionerId}`,
          display: orderContext.practitionerName || undefined,
        }
      : undefined;
    const save = buildClinicalNote(values, {
      patientId,
      practitioner,
      department: orderContext,
      nursing: isNursingRoleCode(roleCode),
      countersign: Boolean(trainee),
      proxy,
      proxyAuthor,
    });
    const fullUrl = `urn:uuid:${crypto.randomUUID()}`;
    const entries = [...save.entries];
    if (proxyAuthor && enterer) {
      entries.push(buildNoteProvenanceEntry(fullUrl, proxyAuthor, "CREATE", enterer));
      if (save.composition.status === "final") {
        entries.push(
          buildNoteProxyApprovalEntry({
            focusReference: fullUrl,
            patientId,
            noteLabel: noteLabelOf(save.composition),
            author: proxyAuthor,
            enterer,
          }),
        );
      }
    } else if (trainee && save.composition.status === "final") {
      entries.push(
        ...buildNoteCountersignEntries({
          focusReference: fullUrl,
          patientId,
          noteLabel: noteLabelOf(save.composition),
          trainee,
          supervisors: countersign.supervisors,
        }),
      );
    }
    createNote.mutate(
      { composition: save.composition, entries, fullUrl },
      {
        onSuccess: () => {
          autosave.clear();
          onSaved();
        },
      },
    );
  }

  if (titles.isLoading || !login.ready || autosave.phase === "loading") return <p>読み込み中...</p>;
  if (autosave.phase === "choice") return <NoteDraftChoice draft={autosave} />;

  const initialValues = emptyClinicalNoteForm(defaultProblem ?? null);
  if (startDate) initialValues.date = dateTimeInputOn(startDate);
  if (defaultTitle) {
    initialValues.title = defaultTitle.title;
    initialValues.mode = defaultTitle.mode;
    initialValues.sections = titleSections(defaultTitle.mode, defaultTitle);
  }

  return (
    <ClinicalNoteForm
      patientId={patientId}
      initialValues={initialValues}
      defaultTemplateCanonical={defaultTitle?.template_canonical ?? undefined}
      onSubmit={handleSubmit}
      submitting={createNote.isPending}
      submitError={createNote.error}
      validationError={validationError}
      validationErrorRef={validationErrorRef}
      autosave={autosave}
    />
  );
}

interface ClinicalNoteEditPanelProps {
  patientId: string;
  noteId: string;
  onSaved: () => void;
}

export function ClinicalNoteEditPanel({ patientId, noteId, onSaved }: ClinicalNoteEditPanelProps) {
  const { data: result, isLoading, error } = useEditSnapshot(useClinicalNote(noteId), noteId);
  const login = useLoginAutofillSource();
  const proxy = isProxyNoteRoleCode(login.source?.role ? parsePractitionerRole(login.source.role).roleCode : "");
  const note = result?.data;
  const patientMismatch = isPatientMismatch(patientId, note?.subject);
  const autosave = useFormDraft({
    form: NOTE_DRAFT_FORM,
    patientId,
    targetId: noteId,
    targetVersion: result?.etag ?? "",
    parse: parseClinicalNoteDraft,
  });

  return (
    <>
      <ErrorBanner error={error} />

      {isLoading || !login.ready || autosave.phase === "loading" ? (
        <p>読み込み中...</p>
      ) : patientMismatch ? (
        <p className="patient-table__empty">指定された診療記録は別の患者のものです。</p>
      ) : autosave.phase === "choice" ? (
        <NoteDraftChoice draft={autosave} />
      ) : (
        note && (
          <EditForm
            patientId={patientId}
            note={note}
            etag={result?.etag ?? ""}
            proxy={proxy}
            autosave={autosave}
            onSaved={onSaved}
          />
        )
      )}
    </>
  );
}

function isConflictError(error: unknown): boolean {
  return error instanceof FhirError && error.status === 412;
}

// フォーム初期値を読み込み済みリソースから作るため、読込完了後にマウントする。
function EditForm({
  patientId,
  note: openedNote,
  etag: openedEtag,
  proxy,
  autosave,
  onSaved,
}: {
  patientId: string;
  /** 編集を開いたときの版。 */
  note: fhir4.Composition;
  etag: string;
  /** 事務系の職種のログイン(代行入力)。 */
  proxy: boolean;
  autosave: FormDraftHandle<ClinicalNoteDraft>;
  onSaved: () => void;
}) {
  const [initialValues] = useState(() => parseClinicalNoteForm(openedNote));
  const [validationError, setValidationError, validationErrorRef] = useValidationError();
  // 保存のもとにする版。ほかの人の更新と重なったら最新の版に替え、差分を見せてから保存し直してもらう。
  const [base, setBase] = useState({ note: openedNote, etag: openedEtag });
  const { note, etag } = base;
  const restoredVersion = autosave.restored?.targetVersion;
  const restoredStale = Boolean(restoredVersion) && restoredVersion !== openedEtag;
  // 版違いになった回数。0 なら重なっていない。
  const [conflicts, setConflicts] = useState(restoredStale ? 1 : 0);
  const [conflictError, setConflictError] = useState<unknown>(null);
  const draftRef = useRef<ClinicalNoteDraft | null>(null);
  const [draft, setDraft] = useState<ClinicalNoteDraft | null>(null);
  const conflicting = conflicts > 0;
  const updateNote = useUpdateClinicalNote();
  // 署名(確定者)を修正した本人に更新するために使う。紐付けの無いアカウントでは
  // undefined になり、その場合は既存の署名をそのまま残す。
  const { practitioner } = useCurrentPractitioner();
  // 研修医の記録のカウンターサイン。研修医本人が確定し直せばまた承認待ちに、
  // 指導医が直して保存すればその内容で承認済みにする(修正承認)。
  const countersign = useCountersignContext();
  const noteTasks = useNoteTasks(requiresNoteApproval(note) || proxy ? note.id : undefined);

  // 確定済み(final/amended)の編集は保存で amended になる。ステータス選択は出さない。
  const statusLocked = note.status !== "preliminary";

  function handleSubmit(values: ClinicalNoteFormValues) {
    // 編集は既存 author を引き継ぐため practitioner 紐付けチェックは不要(undefined でスキップ)。
    const error = validateClinicalNote(values, undefined);
    if (error) {
      setValidationError(error);
      return;
    }
    setValidationError(null);
    setConflictError(null);
    // 編集でも医療従事者を渡す。作成者(author)は既存を保つが、確定の署名は
    // 「今その内容に責任を負う人」なので、修正した本人に更新する。
    const actor = countersign.enterer;
    const author = note.author?.[0];
    // 事務系の職種の編集は代行入力。記録は作成者(指示医師)の承認待ちに戻る。
    const proxyEdit =
      proxy && Boolean(actor && author?.reference) && author?.reference !== `Practitioner/${actor?.practitionerId}`;
    const save = buildClinicalNote(conflicting ? rebaseNoteValues(values, note) : values, {
      patientId,
      practitioner,
      existing: note,
      proxy: proxyEdit,
    });
    let composition = save.composition;
    const entries = [...save.entries];
    const authorId = noteAuthorId(note);
    const tasks = noteTasks.data ?? [];
    if (proxyEdit && actor && author) {
      // 代行入力の編集。入力者を来歴に残し、確定していれば前の承認待ち・差戻しを閉じて出し直す。
      entries.push(buildNoteProvenanceEntry(`Composition/${note.id}`, author, "UPDATE", actor, note.meta?.versionId));
      if (composition.status !== "preliminary") {
        entries.push(...closeNoteReturnedEntries(tasks, actor));
        entries.push(...closeNoteCountersignEntries(tasks, actor, NOTE_PROXY_APPROVAL_NOTE));
        entries.push(
          buildNoteProxyApprovalEntry({
            focusReference: `Composition/${note.id}`,
            patientId,
            noteLabel: noteLabelOf(composition),
            author,
            enterer: actor,
            encounter: composition.encounter,
          }),
        );
      }
    } else if (isProxyEntryNote(note) && actor && composition.status !== "preliminary") {
      // 指示医師本人が直して保存したら、その内容に本人の署名(legal)が付いて承認済みになる。
      if (authorId === actor.practitionerId) {
        entries.push(...closeNoteCountersignEntries(tasks, actor, NOTE_PROXY_APPROVAL_NOTE));
      }
    } else if (isCountersignNote(note) && actor && composition.status !== "preliminary") {
      if (authorId === actor.practitionerId) {
        // 研修医本人の確定し直し。差戻しを閉じ、前の承認待ちを取り下げて出し直す。
        entries.push(...closeNoteReturnedEntries(tasks, actor));
        entries.push(...closeNoteCountersignEntries(tasks, actor, NOTE_COUNTERSIGN_NOTE));
        entries.push(
          ...buildNoteCountersignEntries({
            focusReference: `Composition/${note.id}`,
            patientId,
            noteLabel: noteLabelOf(composition),
            trainee: actor,
            supervisors: countersign.supervisors,
            encounter: composition.encounter,
          }),
        );
      } else if (countersign.trainees.has(authorId)) {
        composition = buildCountersignedNote(composition, actor);
        entries.push(...closeNoteCountersignEntries(tasks, actor, NOTE_COUNTERSIGN_NOTE));
      }
    }
    updateNote.mutate(
      { composition, entries, etag },
      {
        onSuccess: () => {
          autosave.clear();
          onSaved();
        },
        onError: (err) => {
          if (isConflictError(err)) void takeLatest();
        },
      },
    );
  }

  // 最新の版を読み、以後はそれをもとに保存する。入力はフォームに残す。
  async function takeLatest() {
    try {
      const latest = await readResource<fhir4.Composition>("Composition", openedNote.id as string);
      setBase({ note: latest.data, etag: latest.etag ?? "" });
      setDraft(draftRef.current);
      setConflicts((n) => n + 1);
      updateNote.reset();
    } catch (e) {
      setConflictError(e);
    }
  }

  const mine = useMemo(() => {
    if (!conflicting) return null;
    const values = rebaseNoteValues(draft ? noteDraftValues(draft) : initialValues, note);
    return buildClinicalNote(values, { patientId, practitioner, existing: note }).composition;
  }, [conflicting, draft, initialValues, note, patientId, practitioner]);

  return (
    <>
      <ErrorBanner error={conflictError} reveal />
      {mine && (
        <ClinicalNoteConflictPanel
          opened={restoredStale ? null : openedNote}
          latest={note}
          mine={mine}
          shownAt={conflicts}
        />
      )}
      {statusLocked && (
        <p className="clinical-note-edit__hint">
          確定済みの記録です。保存するとステータスは「修正済み」になります。
          {!proxy &&
            isNoteReviewer(note, countersign.practitionerId, countersign.trainees) &&
            (isProxyEntryNote(note) ? "保存した内容で承認します。" : "保存した内容でカウンターサインします。")}
        </p>
      )}
      <ClinicalNoteForm
        patientId={patientId}
        initialValues={initialValues}
        statusLocked={statusLocked}
        saved
        onSubmit={handleSubmit}
        submitting={updateNote.isPending}
        submitError={isConflictError(updateNote.error) ? undefined : updateNote.error}
        validationError={validationError}
        validationErrorRef={validationErrorRef}
        submitLabel="更新"
        autosave={autosave}
        onDraftChange={(next) => {
          draftRef.current = next;
          if (conflicting) setDraft(next);
        }}
      />
    </>
  );
}
