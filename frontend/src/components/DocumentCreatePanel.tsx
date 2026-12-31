import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { documentTemplatePageUrl, type DocumentTemplateSummary } from "../api/adminClient";
import { useDocumentTemplateFile, useDocumentTemplates } from "../api/adminQueries";
import { useCurrentPractitioner } from "../api/authQueries";
import { useDocumentTemplateUsages, useUpdateDocumentTemplateUsage } from "../api/masterQueries";
import {
  useCreatePatientFiles,
  useDocumentFormDrafts,
  useDocumentReviewTasks,
  useLatestQuestionnaireResponse,
  usePatient,
  usePatientAdmission,
  usePatientFileDocument,
  usePatientReferrals,
  usePopulateSources,
  usePractitioner,
  usePractitionerRoles,
  useQuestionnaireByCanonical,
  useQuestionnaireResponse,
  useSaveDocumentFormDocument,
} from "../api/queries";
import { FhirError } from "../api/fhirClient";
import type { ManagementFeeItem } from "../api/masterClient";
import { postDocumentFormPdf, useDocumentFormProblems } from "../api/reportsClient";
import {
  missingRequiredLabels,
  normalizeLayout,
  pdfFieldPayload,
  sameDocumentFormValues,
  type DocumentFormLayout,
  type DocumentFormValues,
} from "../fhir/documentFormLayout";
import {
  documentFormDraftExcerpt,
  parseDocumentFormDraft,
  restoreDocumentForm,
  type DocumentFormContent,
  type DocumentFormDraft,
  type RestoredDocumentForm,
} from "../fhir/documentFormDraft";
import {
  documentDraftOfResponse,
  documentFormCanonicalsUpTo,
  documentFormValuesFromResponse,
  previousValuesToCopy,
  staleOptionMessage,
  withoutCopiedValues,
} from "../fhir/documentFormQuestionnaire";
import { withCalculations, withFirstChecks } from "../fhir/documentFormRules";
import {
  documentPartnerOf,
  documentReferralStep,
  hasPartnerFields,
  livePartner,
  partnerFieldText,
  referralPlanOf,
  type DocumentPartner,
  type DocumentReferralStep,
  type ReferralPlan,
} from "../fhir/documentPartner";
import {
  DOCUMENT_EDIT_LOCKED_MESSAGE,
  DOCUMENT_REVIEW_STATE_LABELS,
  documentFormActions,
  documentReturnOf,
  documentReviewOf,
  type DocumentReview,
} from "../fhir/documentReviewHelpers";
import {
  documentFormInitialValues,
  placeholderExpression,
  placeholderValues,
  replaceAuthorValues,
  resolvePlaceholders,
  type PlaceholderStatus,
} from "../fhir/documentPlaceholders";
import {
  extractPlaceholders,
  fillOfficeTemplate,
  OFFICE_CONTENT_TYPES,
  officeTemplateKindOf,
} from "../fhir/officeTemplate";
import { departmentOf } from "../fhir/orderHeader";
import { referenceId } from "../fhir/shared";
import { formatFileSize, parsePatientFile, PATIENT_FILE_MAX_BYTES } from "../fhir/patientFileHelpers";
import { isPatientMismatch } from "../fhir/patientHelpers";
import { authorValues, buildPopulateContext } from "../fhir/populateContext";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { buildNoteProvenanceEntry } from "../fhir/provenanceHelpers";
import { containedPractitionerName, DEFAULT_INSTITUTION_NUMBER } from "../fhir/questionnaireResponseHelpers";
import { readFileAsDataUrl } from "../fhir/schemaImage";
import { useDocumentFeeLink } from "../hooks/useDocumentFeeLink";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { useFormDraft, type FormDraftHandle } from "../hooks/useFormDraft";
import { useOrderContext } from "../hooks/useOrderContext";
import { useProxyEntry } from "../hooks/useProxyEntry";
import { useSelfInstitutionNumber } from "../hooks/useSelfInstitutionNumber";
import { formatDateTime, localDay, today } from "../lib/dates";
import { downloadBlob } from "../lib/download";
import { guardUnsaved, useUnsavedGuard } from "../unsavedGuard";
import { CategorizedSelect } from "./CategorizedSelect";
import { DocumentFeeConfirmModal } from "./DocumentFeeConfirmModal";
import { documentTemplateCategories } from "./documentTemplateCategories";
import { DocumentFormFill } from "./documentForm/DocumentFormFill";
import { DocumentFormPreviewModal } from "./documentForm/DocumentFormPreviewModal";
import { DocumentPartnerModal } from "./documentForm/DocumentPartnerModal";
import { DocumentReferralModal } from "./documentForm/DocumentReferralModal";
import { ErrorBanner } from "./ErrorBanner";
import { ReturnReasonModal } from "./ReturnReasonModal";
import { FormDraftChoice } from "./FormDraftChoice";
import { FormDraftStatus } from "./FormDraftStatus";

// カルテ右ペインの「文書作成」(docs/document-template-design.md)。
// Word / Excel のテンプレートは、中のプレースホルダーにいまのカルテの値を差し込んだファイルを作り、
// 患者のファイルとして保存したうえでダウンロードさせる(続きは手元の Word / Excel で書き、
// 「ファイル」タブの「差し替え」で戻す)。
// 様式(PDF / 画像)のテンプレートは、様式の見た目のまま入力し、表示用 PDF と回答(QuestionnaireResponse)を
// 一緒に保存する。作った文書はファイルタブの「内容編集」から同じ画面で直せる(edit)。
// 作る文書を算定の要件に持つ指導・管理料があれば、「作成」で算定の確認を挟み、選んだ項目を
// 文書と同じ transaction で算定する(docs/medical-management-order-design.md §6)。
// 事務職は、ヘッダーで選んだ指示医師の文書として代行入力する。様式は「作成」の代わりに「確認依頼」で指示医師に
// 回し、指示医師が「作成」するまで PDF と文書を作らない(docs/document-template-design.md §7.6)。
// 宛先の項目を持つ様式は「宛先」で連携先を選んで入れ、紹介・返書の様式なら文書と同じ transaction で
// 紹介台帳にも載せる(同 §7.7)。

const NO_AUTHOR_MESSAGE = "カルテ画面のヘッダーで指示医師を選んでください。";

const STATUS_NOTES: Partial<Record<PlaceholderStatus, string>> = {
  empty: "(該当なし)",
  unknown: "一覧にありません",
  error: "式を評価できません",
};

function extensionOf(fileName: string): string {
  return /\.[^.]+$/.exec(fileName)?.[0].toLowerCase() ?? "";
}

/** その医療従事者を作成者にしたときの、作成者の変数(%authorName など)の環境。読み込み中は undefined。 */
function useAuthorContext(
  patient: fhir4.Patient,
  practitionerId: string | undefined,
): Record<string, unknown> | undefined {
  const { data } = usePractitioner(practitionerId);
  const { roles, isSuccess } = usePractitionerRoles(practitionerId);
  if (!practitionerId) return { patient, ...authorValues(null) };
  return data && isSuccess ? { patient, ...authorValues({ practitioner: data.data, roles }) } : undefined;
}

/** 診療日が今の入院の期間に入っていれば、その入院の id。 */
function useAdmissionOn(patientId: string, date: string): string | undefined {
  const { data } = usePatientAdmission(patientId);
  const start = localDay(data?.encounter.period?.start);
  return start && date >= start ? data?.encounter.id : undefined;
}

export function DocumentCreatePanel({
  patientId,
  templateCode,
  edit,
  onOpenDraft,
  onSaved,
}: {
  patientId: string;
  /** 選んでおくテンプレートの code(文書作成の督促から開くとき)。 */
  templateCode?: string;
  /** 様式文書の再編集。作成した文書(DocumentReference)の id か、下書きの回答の id。 */
  edit?: { documentId?: string; draftResponseId?: string };
  /** 選んだ様式の下書きを開く(新規のとき)。 */
  onOpenDraft?: (responseId: string) => void;
  onSaved: () => void;
}) {
  if (edit?.draftResponseId) {
    return <DocumentFormDraftPanel patientId={patientId} responseId={edit.draftResponseId} onSaved={onSaved} />;
  }
  if (edit?.documentId) {
    return <DocumentFormEditPanel patientId={patientId} documentId={edit.documentId} onSaved={onSaved} />;
  }
  return (
    <DocumentCreateBody
      patientId={patientId}
      templateCode={templateCode}
      onOpenDraft={onOpenDraft}
      onSaved={onSaved}
    />
  );
}

function DocumentCreateBody({
  patientId,
  templateCode,
  onOpenDraft,
  onSaved,
}: {
  patientId: string;
  templateCode?: string;
  onOpenDraft?: (responseId: string) => void;
  onSaved: () => void;
}) {
  const templates = useDocumentTemplates(true);
  const { data: patientResult, error: patientError } = usePatient(patientId);
  const { practitionerId, practitioner } = useCurrentPractitioner();
  const proxy = useProxyEntry();
  const createFiles = useCreatePatientFiles();
  const queryClient = useQueryClient();

  // null の間は、開くときに指定されたテンプレート(あれば)を選んでおく。
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [date, setDate] = useState(today());
  const encounterId = useAdmissionOn(patientId, date);
  const [message, setMessage] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);

  const items = useMemo(() => templates.data ?? [], [templates.data]);
  const usages = useDocumentTemplateUsages(practitionerId);
  const updateUsage = useUpdateDocumentTemplateUsage(practitionerId);
  const categories = useMemo(() => documentTemplateCategories(items, usages.data ?? []), [items, usages.data]);
  const favoriteIds = useMemo(() => {
    const codes = new Set((usages.data ?? []).filter((usage) => usage.favorite).map((usage) => usage.template_code));
    return new Set(items.filter((item) => codes.has(item.code)).map((item) => String(item.id)));
  }, [items, usages.data]);

  function toggleFavorite(id: string, favorite: boolean) {
    const target = items.find((item) => String(item.id) === id);
    if (target) updateUsage.mutate({ templateCode: target.code, favorite });
  }

  const template =
    pickedId === null
      ? items.find((item) => Boolean(templateCode) && item.code === templateCode)
      : items.find((item) => String(item.id) === pickedId);
  const templateId = template ? String(template.id) : "";
  const fee = useDocumentFeeLink(patientId, template?.code);
  const isForm = template?.kind === "form";
  const file = useDocumentTemplateFile(isForm ? undefined : template);
  const extension = template ? (isForm ? ".pdf" : extensionOf(template.file_name)) : "";
  const fileTitle = template ? `${template.name}${extension}` : "";

  const kind = useMemo(
    () => (template && !isForm && file.data ? officeTemplateKindOf(template.file_name, file.data) : null),
    [template, isForm, file.data],
  );
  const placeholders = useMemo(
    () => (file.data && kind ? extractPlaceholders(file.data, kind) : null),
    [file.data, kind],
  );
  // 元データは選んだテンプレートの式が参照している変数のぶんだけ読む
  // (Word / Excel はファイルが届くまで参照が分からないので、届いてから取り直す)。
  const expressions = useMemo(
    () =>
      isForm && template
        ? normalizeLayout(template.layout).fields.map((field) => field.initial_expression)
        : (placeholders ?? []).map(placeholderExpression),
    [isForm, template, placeholders],
  );
  const canonicals = useMemo(
    () =>
      isForm && template?.questionnaire_url
        ? documentFormCanonicalsUpTo(template.questionnaire_url, template.questionnaire_version ?? "1").split(",")
        : [],
    [isForm, template],
  );
  const populate = usePopulateSources(patientId, {
    expressions,
    canonicals,
    authorId: proxy.proxy ? (proxy.author?.id ?? null) : undefined,
  });

  const patient = patientResult?.data;
  // 読めなかった記録があるまま差し込むと「該当なし」と見分けが付かないので、読み直せるまで値を作らない。
  const sourcesFailed = Boolean(populate.error) && expressions.some(Boolean);
  const context = useMemo(
    () =>
      patient && proxy.ready && !populate.isLoading && !sourcesFailed
        ? buildPopulateContext({ patient, ...populate.sources })
        : undefined,
    [patient, proxy.ready, populate.isLoading, populate.sources, sourcesFailed],
  );

  const resolved = useMemo(
    () => (placeholders && context ? resolvePlaceholders(placeholders, context) : null),
    [placeholders, context],
  );

  async function handleCreate(feeItems: ManagementFeeItem[]) {
    if (!template || !file.data || !kind || !resolved) return;
    setMessage(null);
    const author = proxy.author ? { reference: `Practitioner/${proxy.author.id}`, display: proxy.author.name } : null;
    const enterer =
      practitionerId && practitioner ? { practitionerId, display: practitionerDisplayName(practitioner) } : null;
    const feeEntries = fee.extraEntries({ items: feeItems, date, title: fileTitle });
    setBuilding(true);
    try {
      const bytes = fillOfficeTemplate(file.data, kind, placeholderValues(resolved));
      if (bytes.length > PATIENT_FILE_MAX_BYTES) {
        setMessage(`${formatFileSize(PATIENT_FILE_MAX_BYTES)}を超える文書は保存できません。`);
        return;
      }
      const contentType = OFFICE_CONTENT_TYPES[kind];
      const blob = new Blob([bytes as BlobPart], { type: contentType });
      const dataUrl = await readFileAsDataUrl(new File([blob], fileTitle, { type: contentType }));

      const result = await createFiles.mutateAsync({
        drafts: [
          { key: crypto.randomUUID(), title: fileTitle, contentType, size: bytes.length, dataUrl },
        ],
        patientId,
        date,
        category:
          template.file_category_code && template.file_category_name
            ? { code: template.file_category_code, name: template.file_category_name }
            : null,
        practitionerId: proxy.author?.id ?? practitionerId ?? undefined,
        practitionerName: proxy.author?.name ?? enterer?.display,
        documentType: { code: template.code, name: template.name },
        encounterId,
        extraEntries: async (documentReference) => [
          ...(await feeEntries(documentReference)),
          ...(author && enterer ? [buildNoteProvenanceEntry(documentReference, author, "CREATE", enterer)] : []),
        ],
      });
      if (result.errors.length > 0) {
        setMessage(result.errors.join(" "));
        return;
      }
      // 保存できてから渡す(カルテに無い文書が手元にだけ残らないように)。
      downloadBlob(blob, fileTitle);
      updateUsage.mutate({ templateCode: template.code, used: true });
      onSaved();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "文書を作成できませんでした。");
    } finally {
      setBuilding(false);
    }
  }

  function handleCreateClick() {
    const missingAuthor = proxy.proxy && !proxy.author;
    setMessage(missingAuthor ? NO_AUTHOR_MESSAGE : null);
    if (missingAuthor) return;
    if (fee.candidates.length > 0) setConfirming(true);
    else void handleCreate([]);
  }

  const loadingValues = Boolean(template) && !isForm && !sourcesFailed && (file.isLoading || !context);
  const unsupported = Boolean(template && !isForm && file.data && !kind);
  const busy = building || createFiles.isPending || !fee.ready;

  return (
    <div className="karte-file-form document-create">
      <ErrorBanner error={templates.error} />
      <ErrorBanner error={usages.error ?? updateUsage.error} />
      <ErrorBanner error={patientError} />
      <ErrorBanner error={proxy.error ?? populate.error} />
      {template && sourcesFailed && (
        <div>
          <button
            type="button"
            className="rp-card__compact-button"
            onClick={() =>
              void queryClient.refetchQueries({ type: "active", predicate: (query) => query.state.status === "error" })
            }
          >
            再読込
          </button>
        </div>
      )}
      <ErrorBanner error={file.error} />
      {!isForm && <ErrorBanner error={fee.error} />}
      {(message || unsupported) && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">
            {message ?? "このテンプレートのファイルを読み取れません。"}
          </p>
        </div>
      )}

      <div className="karte-file-form__fields">
        <CategorizedSelect
          categories={categories}
          value={templateId}
          onChange={(id) => {
            if (id === templateId) return;
            guardUnsaved(() => {
              setPickedId(id);
              setMessage(null);
            });
          }}
          label="テンプレート"
          favorites={practitionerId && usages.data ? { ids: favoriteIds, onToggle: toggleFavorite } : undefined}
        />
        <label>
          診療日
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>

      {template && isForm && patient && (
        <DocumentFormEntry
          key={template.id}
          patientId={patientId}
          patient={patient}
          template={template}
          context={context}
          contextFailed={sourcesFailed}
          title={fileTitle}
          date={date}
          onDateChange={setDate}
          onOpenDraft={onOpenDraft}
          onSaved={onSaved}
        />
      )}

      {loadingValues && !file.error && <p>読み込み中...</p>}

      {resolved && resolved.length > 0 && (
        <table className="patient-table document-create__values">
          <thead>
            <tr>
              <th>プレースホルダー</th>
              <th>値</th>
            </tr>
          </thead>
          <tbody>
            {resolved.map((item) => (
              <tr
                key={item.token}
                className={
                  item.status === "unknown" || item.status === "error"
                    ? "document-create__row--unresolved"
                    : undefined
                }
              >
                <td>{item.token}</td>
                <td className="document-create__value">
                  {item.status === "ok" ? item.value : STATUS_NOTES[item.status]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {template && !isForm && (
        <div className="karte-file-form__actions">
          <button
            type="button"
            disabled={busy || !resolved}
            onClick={handleCreateClick}
          >
            {building || createFiles.isPending ? "作成中..." : "作成"}
          </button>
        </div>
      )}
      {confirming && (
        <DocumentFeeConfirmModal
          patientId={patientId}
          date={date}
          candidates={fee.candidates}
          awaitedCodes={fee.awaitedCodes}
          onConfirm={(feeItems) => {
            setConfirming(false);
            void handleCreate(feeItems);
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

// ---- 様式(form) ----

interface ExistingDocument {
  doc: fhir4.DocumentReference;
  docEtag: string;
  response: fhir4.QuestionnaireResponse;
  responseEtag: string;
}

/** 開き直した下書き(回答だけ。文書はまだ無い)。 */
interface DraftResponse {
  response: fhir4.QuestionnaireResponse;
  responseEtag: string;
}

interface DocumentFormEntryProps {
  patientId: string;
  patient: fhir4.Patient;
  template: DocumentTemplateSummary;
  /** 初期値式の評価環境。新規のみ(読み込み中は undefined)。 */
  context?: Record<string, unknown>;
  /** 初期値の元の記録を読めなかった(読み直せるまで入力を始めない)。 */
  contextFailed?: boolean;
  title: string;
  date: string;
  onDateChange: (date: string) => void;
  existing?: ExistingDocument;
  draft?: DraftResponse;
  onOpenDraft?: (responseId: string) => void;
  onSaved: () => void;
}

const FORM_DRAFT_KIND = "document-form";

/** 保存のしかた。下書き保存・確認依頼(事務職)・差戻し(指示医師)は回答だけを残し、作成で文書にする。 */
type SaveMode = "draft" | "request" | "return" | "create";

/** 確認の画面で決めた、紹介台帳に載せる内容。 */
interface ReferralChoice {
  step: DocumentReferralStep;
  plan: ReferralPlan;
}

/**
 * 入力途中の控えがあれば復元か破棄を選んでから、様式の入力を始める。控えは新規なら様式ごと、
 * 下書きと再編集なら文書ごとに 1 つ持つ。
 */
function DocumentFormEntry(props: DocumentFormEntryProps) {
  const { patientId, template, date, onDateChange, existing, draft } = props;
  const layout = useMemo<DocumentFormLayout>(() => normalizeLayout(template.layout), [template.layout]);
  const saved = existing?.response ?? draft?.response;
  // 開いたときの内容。新規の値は初期値式で決まるので、ここでは持たない。
  const [opened] = useState<DocumentFormContent | null>(() =>
    saved ? { values: documentFormValuesFromResponse(saved, layout), date } : null,
  );
  const autosave = useFormDraft({
    form: FORM_DRAFT_KIND,
    patientId,
    targetId: existing?.doc.id ?? draft?.response.id ?? template.code,
    targetVersion: existing?.responseEtag ?? draft?.responseEtag,
    parse: parseDocumentFormDraft,
  });
  const found = autosave.found?.value;
  const restorable = useMemo(
    () => (found ? restoreDocumentForm(layout, found, opened ?? found.base) : null),
    [found, layout, opened],
  );

  if (autosave.phase === "loading") return <p>読み込み中...</p>;
  if (autosave.phase === "choice" && found && restorable) {
    return (
      <FormDraftChoice
        draft={{
          ...autosave,
          restore: () => {
            onDateChange(restorable.date);
            autosave.restore();
          },
        }}
        title={template.name}
        excerpt={documentFormDraftExcerpt(layout, found)}
      />
    );
  }
  return (
    <DocumentFormEditor
      {...props}
      layout={layout}
      autosave={autosave}
      opened={opened ?? (autosave.restored ? autosave.restored.value.base : null)}
      restored={
        autosave.restored && restorable
          ? { ...restorable, authorId: autosave.restored.value.authorId, partner: autosave.restored.value.partner }
          : null
      }
    />
  );
}

/** 控えを取ったあとに保存済みの内容が変わっていたときの知らせ。 */
function restoredNotice({ updated, conflicts }: RestoredDocumentForm): string | null {
  if (!updated) return null;
  const lines = ["入力途中のあいだに、この文書が更新されています。更新後の内容に、入力途中の変更を重ねました。"];
  if (conflicts.length > 0) {
    lines.push(`${conflicts.join("、")}は、ほかの更新とも重なっています。内容を確かめてください。`);
  }
  return lines.join("\n");
}

/**
 * 様式の入力と保存。新規は初期値式を評価して値を入れ、再編集と下書きは保存済みの回答から復元する。
 * 「下書き保存」は回答だけを書きかけで残し、「作成」で PDF を作って文書にする(下書きは必須・算定を問わない)。
 * Questionnaire はテンプレートの現在の版を使う(再編集も現在の版に付け替える)。
 */
function DocumentFormEditor({
  patientId,
  patient,
  template,
  context,
  contextFailed = false,
  title,
  date,
  existing,
  draft,
  onOpenDraft,
  onSaved,
  layout,
  autosave,
  opened: initial,
  restored,
}: DocumentFormEntryProps & {
  layout: DocumentFormLayout;
  autosave: FormDraftHandle<DocumentFormDraft>;
  /** 書きかけかどうかを比べる元の内容。初期値をこれから入れる新規では null。 */
  opened: DocumentFormContent | null;
  /** 控えから戻す内容。 */
  restored: (RestoredDocumentForm & { authorId?: string; partner?: DocumentPartner }) | null;
}) {
  const canonical =
    template.questionnaire_url && template.questionnaire_version
      ? `${template.questionnaire_url}|${template.questionnaire_version}`
      : undefined;
  const { questionnaire, isLoading: questionnaireLoading, error: questionnaireError } =
    useQuestionnaireByCanonical(canonical);
  const { practitionerId, practitioner } = useCurrentPractitioner();
  const proxy = useProxyEntry();
  const review = documentReviewOf(existing?.response ?? draft?.response);
  const actions = documentFormActions({ proxy: proxy.proxy, practitionerId, review, existing: Boolean(existing) });
  // 代行入力の指示医師。ヘッダーで選んでいなければ、前に入力したときの指示医師のまま。
  const reviewAuthorId = referenceId(review?.author.reference);
  const proxyAuthor = proxy.proxy
    ? (proxy.author ?? (reviewAuthorId ? { id: reviewAuthorId, name: review?.author.display ?? "" } : null))
    : null;
  const institutionNumber = useSelfInstitutionNumber();
  const department = useOrderContext();
  const encounterId = useAdmissionOn(patientId, date);
  const save = useSaveDocumentFormDocument();
  const reviewTasks = useDocumentReviewTasks(review?.state === "returned" && !existing ? draft?.response.id : undefined);
  const returned = documentReturnOf(reviewTasks.data ?? []);
  const practitionerName = practitioner ? practitionerDisplayName(practitioner) : "";
  const updateUsage = useUpdateDocumentTemplateUsage(practitionerId);
  // 算定の候補は新規のときだけ出す(再編集では算定も督促も動かさない)。
  const fee = useDocumentFeeLink(patientId, existing || proxy.proxy ? undefined : template.code);
  // 算定の確認を出しているか。紹介台帳の確認を先に済ませていれば、その内容も持つ。
  const [confirming, setConfirming] = useState<{ referral?: ReferralChoice } | null>(null);
  const saved = existing?.response ?? draft?.response;
  const [opened, setOpened] = useState(initial);
  const [values, setValues] = useState<DocumentFormValues | null>(restored?.values ?? initial?.values ?? null);
  const [message, setMessage] = useState(() => (restored ? restoredNotice(restored) : null));

  const [returning, setReturning] = useState(false);

  const openedPartner = useMemo(() => documentPartnerOf(saved), [saved]);
  const [pickedPartner, setPickedPartner] = useState<DocumentPartner | null>(restored?.partner ?? openedPartner);
  const partner = useMemo(() => livePartner(pickedPartner, layout, values ?? {}), [pickedPartner, layout, values]);
  const [pickingPartner, setPickingPartner] = useState(false);
  const [referralStep, setReferralStep] = useState<DocumentReferralStep | null>(null);
  const referrals = usePatientReferrals(layout.referral ? patientId : undefined);
  // 前の確認で決めた台帳の内容。宛先を選び直したら使わない。
  const storedPlan =
    draft && partner && partner.organizationId === openedPartner?.organizationId ? referralPlanOf(draft.response) : null;

  // 医師氏名などに入れた指示医師。ヘッダーで替えたら、入れた値のままの項目を替えた医師のものにする。
  const [valuesAuthorId, setValuesAuthorId] = useState<string | undefined>(
    restored?.authorId ?? reviewAuthorId ?? referenceId(draft?.response.source?.reference),
  );
  const valuesAuthor = useAuthorContext(patient, valuesAuthorId);
  const nextAuthor = useAuthorContext(patient, proxyAuthor?.id);
  const proxyAuthorId = proxyAuthor?.id;
  useEffect(() => {
    if (existing || !values || !proxyAuthorId || proxyAuthorId === valuesAuthorId || !valuesAuthor || !nextAuthor) return;
    const replace = (current: DocumentFormValues) =>
      replaceAuthorValues(layout.fields, current, valuesAuthor, nextAuthor);
    setValues(replace(values));
    // 新規の初期値なので、書き換えた項目には数えない。
    if (!draft) setOpened((current) => current && { ...current, values: replace(current.values) });
    setValuesAuthorId(proxyAuthorId);
  }, [existing, draft, values, proxyAuthorId, valuesAuthorId, valuesAuthor, nextAuthor, layout]);

  const [preview, setPreview] = useState<Blob | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const settledValues = useDebouncedValue(values, 500);
  // 画像は文字あふれの判定に使わない。
  const checkedFields = useMemo(
    () => (settledValues ? pdfFieldPayload(layout, settledValues).filter((item) => !item.image) : []),
    [layout, settledValues],
  );
  const problems = useDocumentFormProblems(template, checkedFields);

  // 新規の診療日はテンプレートの選び直しでも残るので、診療日だけの違いは保存済みのものを直すときに限る。
  const unsaved = useMemo<DocumentFormDraft | null>(() => {
    if (!values || !opened) return null;
    const edited = !sameDocumentFormValues(layout, values, opened.values) || (Boolean(saved) && date !== opened.date);
    return edited || JSON.stringify(partner) !== JSON.stringify(openedPartner)
      ? {
          values,
          date,
          base: opened,
          ...(proxy.proxy ? { authorId: valuesAuthorId ?? "" } : {}),
          ...(partner ? { partner } : {}),
        }
      : null;
  }, [layout, values, date, opened, saved, proxy.proxy, valuesAuthorId, partner, openedPartner]);
  const { change: changeAutosave } = autosave;
  useEffect(() => changeAutosave(unsaved), [changeAutosave, unsaved]);
  useUnsavedGuard(unsaved, autosave.available ? { keep: autosave.flush, discard: autosave.clear } : {});

  const canonicals =
    template.questionnaire_url && template.questionnaire_version
      ? documentFormCanonicalsUpTo(template.questionnaire_url, template.questionnaire_version)
      : undefined;
  const { data: drafts = [] } = useDocumentFormDrafts(saved ? undefined : patientId, canonicals);

  // 前回の回答(新規のみ)。自動では入れず、ボタンで空の項目に入れる。取消で複写した項目を空に戻す。
  const { latest } = useLatestQuestionnaireResponse(saved ? undefined : patientId, canonicals, "completed,amended");
  const [copied, setCopied] = useState<DocumentFormValues | null>(null);

  /** 入力の変化を反映する。計算の項目もここで入れ直す。 */
  function changeValues(next: DocumentFormValues) {
    setValues(withCalculations(layout, values ?? {}, next));
  }

  function toggleCopy() {
    if (!values || !latest) return;
    if (copied) {
      changeValues(withoutCopiedValues(values, copied));
      setCopied(null);
    } else {
      const next = previousValuesToCopy(latest, layout, values);
      setCopied(next);
      changeValues({ ...values, ...next });
      // 前回の宛先も写したなら、その連携先を引き継ぐ(取消で医療機関名が空に戻れば外れる)。
      const previous = documentPartnerOf(latest);
      if (!partner && previous) setPickedPartner({ ...previous, inboundId: "" });
    }
  }

  // 初期値式は開いた時点の値で 1 回だけ入れる(入力中に読み直されても上書きしない)。
  useEffect(() => {
    if (values !== null || saved || !context) return;
    const initial = withCalculations(
      layout,
      {},
      withFirstChecks(layout, documentFormInitialValues(layout.fields, context)),
    );
    setOpened({ values: initial, date });
    setValues(initial);
    setValuesAuthorId(proxyAuthorId);
  }, [values, saved, context, layout, date, proxyAuthorId]);

  function handleDraftSave() {
    if (!values) return;
    const stale = staleOptionMessage(layout, values);
    if (stale) setMessage(stale);
    else if (confirmProxyAuthor()) void handleSave("draft");
  }

  /** 代行入力なら指示医師が決まっているか。前と違う指示医師に替わるときは確かめる。 */
  function confirmProxyAuthor(): boolean {
    if (!proxy.proxy) return true;
    if (!proxyAuthor) {
      setMessage(NO_AUTHOR_MESSAGE);
      return false;
    }
    return (
      !review ||
      proxyAuthor.id === reviewAuthorId ||
      window.confirm(`指示医師が ${review.author.display ?? ""} から ${proxyAuthor.name} に替わります。よろしいですか?`)
    );
  }

  /** いまの値で PDF を作って見せる(保存しない)。書きかけでも見られるように、必須の項目は問わない。 */
  async function handlePreview() {
    if (!values) return;
    const stale = staleOptionMessage(layout, values);
    setMessage(stale);
    if (stale) return;
    setPreviewing(true);
    try {
      setPreview(await postDocumentFormPdf(template.id, pdfFieldPayload(layout, values)));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "PDF を作成できませんでした。");
    } finally {
      setPreviewing(false);
    }
  }

  /** 必須項目などを確かめ、算定の候補があれば確認を挟んでから保存する。 */
  function handleSubmit() {
    if (!values || !questionnaire) return;
    setMessage(null);
    const stale = staleOptionMessage(layout, values);
    if (stale) {
      setMessage(stale);
      return;
    }
    const missing = missingRequiredLabels(layout, values);
    if (missing.length > 0) {
      setMessage(`${missing.join("、")}を入力してください。`);
      return;
    }
    if (
      existing &&
      parsePatientFile(existing.doc).contentReplaced &&
      !window.confirm("差し替えたファイルが、この内容で作り直した PDF に替わります。よろしいですか?")
    ) {
      return;
    }
    if (actions.request && !confirmProxyAuthor()) return;
    const step = documentReferralStep({
      mode: layout.referral,
      partner,
      rows: referrals.data?.rows ?? [],
      form: { ...referralFormOf(values, date), ...referralDepartment() },
      stored: storedPlan,
      opened:
        existing && opened
          ? {
              documentId: existing.doc.id ?? "",
              partner: openedPartner,
              form: referralFormOf(opened.values, opened.date),
            }
          : undefined,
    });
    if (step) setReferralStep(step);
    else submitConfirmed();
  }

  /** 様式に入っている、紹介台帳に写す内容。 */
  function referralFormOf(source: DocumentFormValues, day: string) {
    return {
      date: day,
      practitionerName: partnerFieldText(layout, source, "practitioner"),
      purpose: partnerFieldText(layout, source, "purpose"),
    };
  }

  /** 紹介元の自院の診療科。文書の診療科があればそれ、無ければヘッダーで選んでいる科。 */
  function referralDepartment() {
    const kept = departmentOf(saved ?? {});
    return kept.departmentId
      ? kept
      : { departmentId: department.departmentId, departmentName: department.departmentName };
  }

  /** 紹介台帳の確認のあと、算定の候補があれば確認を挟んで保存する。 */
  function submitConfirmed(referral?: ReferralChoice) {
    if (actions.request) void handleSave("request", { referral });
    else if (fee.candidates.length > 0) setConfirming({ referral });
    else void handleSave("create", { referral });
  }

  /** 保存後の確認の状態。代行入力でない文書は undefined。 */
  function reviewAfter(mode: SaveMode): DocumentReview | undefined {
    const self = practitionerId
      ? { reference: `Practitioner/${practitionerId}`, display: practitionerName || undefined }
      : undefined;
    if (proxyAuthor && self) {
      return {
        state: mode === "request" ? "requested" : review?.state === "returned" ? "returned" : "draft",
        author: { reference: `Practitioner/${proxyAuthor.id}`, display: proxyAuthor.name || undefined },
        enterer: self,
      };
    }
    if (!review) return undefined;
    if (mode === "return") return { ...review, state: "returned" };
    return mode === "create" ? { ...review, state: "approved", author: self ?? review.author } : review;
  }

  async function handleSave(
    mode: SaveMode,
    {
      feeItems = [],
      reason = "",
      referral,
    }: { feeItems?: ManagementFeeItem[]; reason?: string; referral?: ReferralChoice } = {},
  ) {
    if (!values || !questionnaire) return;
    setMessage(null);
    const documentTitle = title.trim() || template.name;
    const asDraft = mode !== "create";
    const nextReview = existing ? undefined : reviewAfter(mode);
    const actor = practitionerId ? { practitionerId, display: practitionerName } : null;
    // 作成済みの文書や代行入力の下書きをほかの人が直しても、記入者は元のまま残す。
    const keptAuthorName =
      existing || (review && asDraft && !proxyAuthor)
        ? containedPractitionerName((existing ?? draft)?.response as fhir4.QuestionnaireResponse)
        : "";
    try {
      await save.mutateAsync({
        template,
        layout,
        questionnaire,
        patient,
        values,
        title: documentTitle,
        date,
        draft: asDraft,
        draftResponse: draft,
        review: nextReview,
        reviewAction:
          nextReview && actor && mode !== "draft"
            ? {
                action:
                  mode === "return" ? { kind: "return", reason } : { kind: mode === "request" ? "request" : "approve" },
                actor,
              }
            : undefined,
        partner: partner ? { partner, plan: referral?.plan ?? storedPlan } : undefined,
        referral:
          referral && !asDraft
            ? {
                mode: referral.step.mode,
                plan: referral.plan,
                partner: referral.step.partner,
                patientId,
                date,
                author: actor,
                opened: existing
                  ? { documentId: existing.doc.id ?? "", date: parsePatientFile(existing.doc).date }
                  : undefined,
                linkedId: referral.step.linked?.id,
              }
            : undefined,
        extraEntries:
          existing || asDraft ? undefined : fee.extraEntries({ items: feeItems, date, title: documentTitle }),
        meta: {
          status: "completed",
          authorName: keptAuthorName || proxyAuthor?.name || practitionerName,
          institutionNumber: institutionNumber || DEFAULT_INSTITUTION_NUMBER,
        },
        practitionerId: practitionerId ?? undefined,
        practitionerName: practitionerName || undefined,
        department,
        encounterId,
        existing,
      });
      autosave.clear();
      if (!existing && mode !== "return") updateUsage.mutate({ templateCode: template.code, used: true });
      onSaved();
    } catch (err) {
      setMessage(
        err instanceof FhirError && err.status === 412
          ? "この文書は他の操作によって更新されています。画面を再読込してから再度保存してください。"
          : err instanceof FhirError
            ? null
            : err instanceof Error
              ? err.message
              : "文書を保存できませんでした。",
      );
    }
  }

  const busy = save.isPending || !proxy.ready;
  const ready =
    values !== null &&
    Boolean(questionnaire) &&
    (Boolean(existing) || proxy.proxy || fee.ready) &&
    (!layout.referral || !partner || referrals.isSuccess);
  const draftReady = values !== null && Boolean(questionnaire);
  const notice = (
    <>
      {review && !existing && review.state !== "draft" && (
        <dl className="document-create__review">
          <div>
            <dt>状態</dt>
            <dd>{DOCUMENT_REVIEW_STATE_LABELS[review.state]}</dd>
          </div>
          <div>
            <dt>指示医師</dt>
            <dd>{review.author.display}</dd>
          </div>
          <div>
            <dt>入力者</dt>
            <dd>{review.enterer.display}</dd>
          </div>
          {review.state === "returned" && returned && (
            <div>
              <dt>差戻し理由</dt>
              <dd>{`${returned.reason}${returned.by && ` (${returned.by})`}`}</dd>
            </div>
          )}
        </dl>
      )}
      <ErrorBanner error={proxy.error ?? reviewTasks.error ?? referrals.error} />
      {!existing && <ErrorBanner error={fee.error} />}
      {message ? (
        <div className="error-banner" role="alert">
          {message.split("\n").map((line) => (
            <p key={line} className="error-banner__line error-banner__line--error">
              {line}
            </p>
          ))}
        </div>
      ) : (
        <ErrorBanner error={save.error} />
      )}
    </>
  );

  return (
    <>
      <ErrorBanner error={questionnaireError} />
      {values === null && notice}
      {!canonical && (
        <p className="order-select__muted">このテンプレートは配置が保存されていません。</p>
      )}
      {canonical && !questionnaireLoading && !questionnaire && (
        <p className="order-select__muted">テンプレートの項目定義が見つかりません。</p>
      )}
      {drafts.length > 0 && onOpenDraft && (
        <div className="document-create__drafts">
          {drafts.map((response) => (
            <button
              key={response.id}
              type="button"
              className="rp-card__compact-button qr-copy-previous"
              onClick={() => onOpenDraft(response.id as string)}
            >
              下書き
              <span className="qr-copy-previous__date">
                {[formatDateTime(response.meta?.lastUpdated ?? ""), containedPractitionerName(response)].filter(Boolean).join(" ")}
              </span>
            </button>
          ))}
        </div>
      )}
      {values === null && !saved && !contextFailed && <p>読み込み中...</p>}
      {values !== null && (
        <DocumentFormFill
          patientId={patientId}
          layout={layout}
          pages={template.pages}
          imageUrlOf={(pageNumber) => documentTemplatePageUrl(template, pageNumber)}
          values={values}
          onChange={changeValues}
          problems={problems}
          notice={notice}
          actions={
            <>
              <FormDraftStatus draft={autosave} edited={unsaved !== null} />
              {hasPartnerFields(layout) && (
                <button
                  type="button"
                  className="rp-card__compact-button qr-copy-previous document-create__partner"
                  title={partner?.organizationName}
                  onClick={() => setPickingPartner(true)}
                >
                  宛先
                  {partner && <span className="qr-copy-previous__date">{partner.organizationName}</span>}
                </button>
              )}
              {latest && (
                <button type="button" className="rp-card__compact-button qr-copy-previous" onClick={toggleCopy}>
                  {copied ? (
                    "複写取消"
                  ) : (
                    <>
                      前回値複写
                      <span className="qr-copy-previous__date">
                        {latest.authored ? localDay(latest.authored) : "日付不明"}
                      </span>
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                className="rp-card__compact-button"
                disabled={busy || previewing}
                onClick={() => void handlePreview()}
              >
                プレビュー
              </button>
              {actions.draft && (
                <button type="button" disabled={busy || !draftReady} onClick={handleDraftSave}>
                  下書き保存
                </button>
              )}
              {actions.sendBack && (
                <button type="button" disabled={busy || !draftReady} onClick={() => setReturning(true)}>
                  差戻し
                </button>
              )}
              {(actions.create || actions.request) && (
                <button type="button" disabled={busy || !ready} onClick={handleSubmit}>
                  {save.isPending ? "保存中..." : existing ? "更新" : actions.request ? "確認依頼" : "作成"}
                </button>
              )}
            </>
          }
        />
      )}
      {preview && <DocumentFormPreviewModal pdf={preview} onClose={() => setPreview(null)} />}
      {confirming && (
        <DocumentFeeConfirmModal
          patientId={patientId}
          date={date}
          candidates={fee.candidates}
          awaitedCodes={fee.awaitedCodes}
          onConfirm={(feeItems) => {
            setConfirming(null);
            void handleSave("create", { feeItems, referral: confirming.referral });
          }}
          onClose={() => setConfirming(null)}
        />
      )}
      {pickingPartner && values && (
        <DocumentPartnerModal
          patientId={patientId}
          layout={layout}
          values={values}
          partner={partner}
          onApply={(next, fieldValues) => {
            setPickingPartner(false);
            setPickedPartner(next);
            changeValues({ ...values, ...fieldValues });
          }}
          onClose={() => setPickingPartner(false)}
        />
      )}
      {referralStep && (
        <DocumentReferralModal
          step={referralStep}
          submitLabel={existing ? "更新" : actions.request ? "確認依頼" : "作成"}
          onConfirm={(plan) => {
            setReferralStep(null);
            submitConfirmed({ step: referralStep, plan });
          }}
          onClose={() => setReferralStep(null)}
        />
      )}
      {returning && (
        <ReturnReasonModal
          submitting={busy}
          onSubmit={(reason) => {
            setReturning(false);
            void handleSave("return", { reason });
          }}
          onClose={() => setReturning(false)}
        />
      )}
    </>
  );
}

/** 下書きの様式文書を開き直す。回答を開いた時点の版に固定し、表示名と診療日は下書きに持たせた値から戻す。 */
function DocumentFormDraftPanel({
  patientId,
  responseId,
  onSaved,
}: {
  patientId: string;
  responseId: string;
  onSaved: () => void;
}) {
  const responseQuery = useEditSnapshot(useQuestionnaireResponse(responseId), responseId);
  const templates = useDocumentTemplates(false);
  const { data: patientResult, error: patientError } = usePatient(patientId);

  const response = responseQuery.data?.data;
  const saved = response ? documentDraftOfResponse(response) : null;
  const template = templates.data?.find((item) => item.code === saved?.templateCode);
  const [date, setDate] = useState<string | null>(null);

  const loading = responseQuery.isLoading || templates.isLoading;
  const draft: DraftResponse | undefined =
    response && responseQuery.data?.etag ? { response, responseEtag: responseQuery.data.etag } : undefined;

  let notice: string | null = null;
  if (!loading) {
    if (response && isPatientMismatch(patientId, response.subject)) notice = "指定された文書は別の患者のものです。";
    else if (response && !saved) notice = "この回答は様式文書の下書きではありません。";
    else if (saved && !template) notice = "この文書のテンプレートが見つかりません。";
    else if (template && template.kind !== "form") notice = "このテンプレートは様式ではありません。";
  }
  const currentDate = date ?? (saved?.date || today());

  return (
    <div className="karte-file-form document-create">
      <ErrorBanner error={responseQuery.error} />
      <ErrorBanner error={templates.error} />
      <ErrorBanner error={patientError} />
      {notice && <p className="order-select__muted">{notice}</p>}
      {loading && <p>読み込み中...</p>}
      {!notice && saved && template && draft && patientResult?.data && (
        <>
          <div className="karte-file-form__fields">
            <label>
              診療日
              <input type="date" value={currentDate} onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>
          <DocumentFormEntry
            patientId={patientId}
            patient={patientResult.data}
            template={template}
            title={saved.title}
            date={currentDate}
            onDateChange={setDate}
            draft={draft}
            onSaved={onSaved}
          />
        </>
      )}
    </div>
  );
}

/** ファイルタブの「内容編集」。文書と回答を開いた時点の版に固定して開く。 */
function DocumentFormEditPanel({
  patientId,
  documentId,
  onSaved,
}: {
  patientId: string;
  documentId: string;
  onSaved: () => void;
}) {
  const docQuery = useEditSnapshot(usePatientFileDocument(documentId), documentId);
  const doc = docQuery.data?.data;
  const file = doc ? parsePatientFile(doc) : undefined;
  const responseId = file?.relatedResponseId ?? undefined;
  const responseQuery = useEditSnapshot(useQuestionnaireResponse(responseId), responseId);
  const templates = useDocumentTemplates(false);
  const proxy = useProxyEntry();
  const { data: patientResult, error: patientError } = usePatient(patientId);

  const template = templates.data?.find((item) => item.code === file?.documentTypeCode);
  const [date, setDate] = useState<string | null>(null);

  const loading = docQuery.isLoading || responseQuery.isLoading || templates.isLoading;
  const response = responseQuery.data?.data;
  const existing: ExistingDocument | undefined =
    doc && docQuery.data?.etag && response && responseQuery.data?.etag
      ? { doc, docEtag: docQuery.data.etag, response, responseEtag: responseQuery.data.etag }
      : undefined;

  let notice: string | null = null;
  if (!loading) {
    if (doc && isPatientMismatch(patientId, doc.subject)) notice = "指定された文書は別の患者のものです。";
    else if (proxy.proxy) notice = DOCUMENT_EDIT_LOCKED_MESSAGE;
    else if (doc && !file?.relatedResponseId) notice = "この文書は様式テンプレートから作ったものではありません。";
    else if (doc && !template) notice = "この文書のテンプレートが見つかりません。";
    else if (template && template.kind !== "form") notice = "このテンプレートは様式ではありません。";
  }

  return (
    <div className="karte-file-form document-create">
      <ErrorBanner error={docQuery.error} />
      <ErrorBanner error={responseQuery.error} />
      <ErrorBanner error={templates.error} />
      <ErrorBanner error={patientError} />
      {notice && <p className="order-select__muted">{notice}</p>}
      {loading && <p>読み込み中...</p>}
      {!notice && file && template && existing && patientResult?.data && (
        <>
          <div className="karte-file-form__fields">
            <label>
              診療日
              <input type="date" value={date ?? file.date} onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>
          <DocumentFormEntry
            patientId={patientId}
            patient={patientResult.data}
            template={template}
            title={file.title}
            date={date ?? file.date}
            onDateChange={setDate}
            existing={existing}
            onSaved={onSaved}
          />
        </>
      )}
    </div>
  );
}
