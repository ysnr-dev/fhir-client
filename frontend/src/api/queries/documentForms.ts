import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  copyDocumentTemplate,
  createDocumentTemplate,
  deleteDocumentTemplate,
  exportDocumentTemplate,
  fetchDocumentTemplates,
  fetchFileCategories,
  updateDocumentTemplate,
  type DocumentTemplatePagePayload,
  type DocumentTemplateSummary,
} from "../adminClient";
import { DOCUMENT_TEMPLATES_KEY } from "../adminQueries";
import { createResource, postBundle, searchResource } from "../fhirClient";
import { postDocumentFormPdf } from "../reportsClient";
import { invalidateDocumentFeeLink } from "./files";
import { fetchDocumentReviewTasks } from "./documentReview";
import { useWithOrderProvenance } from "./provenance";
import { documentReferralEntries, REFERRAL_KEY, type DocumentReferralArgs } from "./referral";
import {
  fieldSetChanged,
  normalizeLayout,
  pdfFieldPayload,
  type DocumentFormLayout,
  type DocumentFormValues,
} from "../../fhir/documentFormLayout";
import {
  buildDocumentFormQuestionnaire,
  buildDocumentFormResponseItems,
  documentDraftOfResponse,
  documentFormAuthored,
  documentFormCanonicalsUpTo,
  documentFormQuestionnaireUrl,
  nextQuestionnaireVersion,
  responseDocumentDraftExtension,
  responseDocumentExtension,
} from "../../fhir/documentFormQuestionnaire";
import {
  buildDocumentReviewEntries,
  documentReviewExtension,
  documentReviewOf,
  type DocumentReview,
  type DocumentReviewAction,
} from "../../fhir/documentReviewHelpers";
import { documentPartnerExtension, type DocumentPartner, type ReferralPlan } from "../../fhir/documentPartner";
import type { OrderEnterer } from "../../fhir/provenanceHelpers";
import { sortByReportOrder } from "../../fhir/documentFormTransfer";
import { buildKarteTimeline, type KarteTimelineItem } from "../../fhir/karteTimeline";
import {
  buildDocumentFormBundle,
  buildDocumentFormReplaceBundle,
  DOCUMENT_TEMPLATE_SYSTEM,
  PATIENT_FILE_MAX_BYTES,
  formatFileSize,
  parsePatientFile,
  type PatientFileCategory,
  type PatientFileDocumentType,
} from "../../fhir/patientFileHelpers";
import {
  buildQuestionnaireResponse,
  type QuestionnaireResponseMetaValues,
} from "../../fhir/questionnaireResponseHelpers";
import { departmentOf, type DepartmentRef } from "../../fhir/orderHeader";
import { documentFormExportFileName, parseDocumentFormImport } from "../../fhir/documentFormExport";
import { readFileAsDataUrl } from "../../fhir/schemaImage";
import { downloadBlob } from "../../lib/download";
import { resourcesOfType } from "../../fhir/shared";
import { hasRelation, NOTIFICATION_TASK_KEY } from "./core";
import { karteOrderParams } from "./karte";

// --- 様式テンプレート(docs/document-template-design.md §7) --------------------

async function fetchQuestionnaireByCanonical(url: string, version: string): Promise<fhir4.Questionnaire | null> {
  const params = new URLSearchParams();
  params.set("url", url);
  params.set("version", version);
  const { data } = await searchResource<fhir4.Questionnaire>("Questionnaire", params);
  return data.entry?.map((e) => e.resource).find((r): r is fhir4.Questionnaire => r?.resourceType === "Questionnaire") ?? null;
}

export interface SaveDocumentFormTemplateArgs {
  /** 編集なら既存のテンプレート。 */
  template?: DocumentTemplateSummary;
  name: string;
  fileCategoryId: number | null;
  /** 元ファイルの名前と種類(表示用)。 */
  fileName: string;
  contentType: string;
  layout: DocumentFormLayout;
  /** 再ラスタライズしたときだけ渡す。省くとページは据え置き。 */
  pages?: DocumentTemplatePagePayload[];
}

/**
 * 様式テンプレートの保存。回答の意味が変わる差(項目の増減・種類・ラベル・選択肢)があるときだけ
 * Questionnaire の版を上げ、新しい版を新しいリソースとして POST する(旧版は既存の回答が指すので残す)。
 * Questionnaire → テンプレートの順に書き、途中で止まっても次の保存で同じ版を見つけて続きから進む。
 */
export function useSaveDocumentFormTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (args: SaveDocumentFormTemplateArgs): Promise<DocumentTemplateSummary> => {
      const code = args.template?.code ?? crypto.randomUUID();
      const url = documentFormQuestionnaireUrl(code);
      const previous = args.template?.layout ? normalizeLayout(args.template.layout) : null;
      const bump = !args.template?.questionnaire_version || !previous || fieldSetChanged(previous, args.layout);
      const version = bump
        ? nextQuestionnaireVersion(args.template?.questionnaire_version)
        : (args.template?.questionnaire_version as string);

      if (bump) {
        const existing = await fetchQuestionnaireByCanonical(url, version);
        if (!existing) {
          await createResource(buildDocumentFormQuestionnaire({ code, name: args.name }, args.layout, version));
        }
      }

      const payload = {
        kind: "form" as const,
        name: args.name,
        file_category_id: args.fileCategoryId,
        file_name: args.fileName,
        content_type: args.contentType,
        layout: args.layout,
        questionnaire_url: url,
        questionnaire_version: version,
        ...(args.pages ? { pages: args.pages } : {}),
      };
      return args.template
        ? updateDocumentTemplate(args.template.id, payload)
        : createDocumentTemplate({ ...payload, code });
    },
    retry: false,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DOCUMENT_TEMPLATES_KEY });
      queryClient.invalidateQueries({ queryKey: ["Questionnaire", "search"] });
    },
  });
}

async function countOf(resourceType: string, params: URLSearchParams): Promise<number> {
  params.set("_summary", "count");
  const { data } = await searchResource<fhir4.Resource>(resourceType, params, { strict: true });
  return data.total ?? 0;
}

/**
 * 様式テンプレートの削除。作成済みの文書の内容編集と下書きの再開はテンプレートの配置を使うので、
 * 使われているテンプレートは消さずに知らせる。
 */
export function useDeleteDocumentFormTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (template: DocumentTemplateSummary) => {
      const documentParams = new URLSearchParams();
      documentParams.set("type", `${DOCUMENT_TEMPLATE_SYSTEM}|${template.code}`);
      const draftParams = new URLSearchParams();
      draftParams.set(
        "questionnaire",
        documentFormCanonicalsUpTo(
          template.questionnaire_url ?? documentFormQuestionnaireUrl(template.code),
          template.questionnaire_version ?? "1",
        ),
      );
      draftParams.set("status", "in-progress");
      const [documents, drafts] = await Promise.all([
        countOf("DocumentReference", documentParams),
        countOf("QuestionnaireResponse", draftParams),
      ]);
      const uses = [
        documents > 0 ? `作成済みの文書 ${documents} 件` : "",
        drafts > 0 ? `下書き ${drafts} 件` : "",
      ].filter(Boolean);
      if (uses.length > 0) {
        throw new Error(
          `${template.name}は${uses.join("・")}で使われているため削除できません。文書作成に出さないようにするには無効化してください。`,
        );
      }
      await deleteDocumentTemplate(template.id);
    },
    retry: false,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DOCUMENT_TEMPLATES_KEY });
    },
  });
}

/** 使われていない名称。使われていれば末尾に 2 から番号を付ける。 */
async function unusedTemplateName(base: string): Promise<string> {
  // 名称は Word / Excel とも重ならないようにするので、種類を問わず全件の名前を見る。
  const names = new Set((await fetchDocumentTemplates()).map((t) => t.name));
  let name = base;
  for (let n = 2; names.has(name); n += 1) name = `${base}${n}`;
  return name;
}

/**
 * 様式テンプレートの複製。新しい code で Questionnaire の 1 版を作ってから、ページ画像と配置を backend で写す。
 * 名称は「〜 のコピー」(使われていれば番号を付ける)。
 */
export function useCopyDocumentFormTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (template: DocumentTemplateSummary) => {
      const name = await unusedTemplateName(`${template.name} のコピー`);
      const code = crypto.randomUUID();
      const url = documentFormQuestionnaireUrl(code);
      const version = nextQuestionnaireVersion(null);
      const layout = template.layout ? normalizeLayout(template.layout) : null;
      if (!layout) throw new Error("項目の配置が読めないため複製できません。");
      await createResource(buildDocumentFormQuestionnaire({ code, name }, layout, version));
      return copyDocumentTemplate(template.id, {
        code,
        name,
        questionnaire_url: url,
        questionnaire_version: version,
      });
    },
    retry: false,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DOCUMENT_TEMPLATES_KEY });
      queryClient.invalidateQueries({ queryKey: ["Questionnaire", "search"] });
    },
  });
}

/** 様式テンプレートのエクスポート。ページ画像込みの JSON をダウンロードさせる。 */
export function useExportDocumentFormTemplate() {
  return useMutation({
    mutationFn: async (template: DocumentTemplateSummary) => {
      const exported = await exportDocumentTemplate(template.id);
      downloadBlob(
        new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" }),
        documentFormExportFileName(template.name),
      );
    },
    retry: false,
  });
}

/**
 * 様式テンプレートのインポート。新しい code で登録し、Questionnaire はその url の 1 版として作る。
 * 名称が使われていれば番号を付け、カルテの文書作成に出ないよう無効で登録する。
 * テンプレート → Questionnaire の順に書き、Questionnaire を作れなければテンプレートを消す
 * (ページ画像や配置の不備で backend に弾かれたとき、上流に使われない Questionnaire を残さない)。
 */
export async function importDocumentFormText(text: string): Promise<DocumentTemplateSummary> {
  const imported = parseDocumentFormImport(text);
  const [name, categories] = await Promise.all([unusedTemplateName(imported.name), fetchFileCategories()]);
  const category = imported.fileCategory
    ? (categories.find((c) => c.code === imported.fileCategory?.code) ??
      categories.find((c) => c.name === imported.fileCategory?.name))
    : undefined;
  const code = crypto.randomUUID();
  const version = nextQuestionnaireVersion(null);
  const created = await createDocumentTemplate({
    kind: "form",
    code,
    name,
    file_category_id: category?.id ?? null,
    file_name: imported.fileName,
    content_type: imported.contentType,
    layout: imported.layout,
    questionnaire_url: documentFormQuestionnaireUrl(code),
    questionnaire_version: version,
    active: false,
    pages: imported.pages,
  });
  try {
    await createResource(buildDocumentFormQuestionnaire({ code, name }, imported.layout, version));
  } catch (error) {
    await deleteDocumentTemplate(created.id).catch(() => undefined);
    throw error;
  }
  return created;
}

export function useImportDocumentFormTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => importDocumentFormText(await file.text()),
    retry: false,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: DOCUMENT_TEMPLATES_KEY });
      queryClient.invalidateQueries({ queryKey: ["Questionnaire", "search"] });
    },
  });
}

// --- 様式文書の保存 -------------------------------------------------------------

export interface SaveDocumentFormDocumentArgs {
  template: DocumentTemplateSummary;
  layout: DocumentFormLayout;
  questionnaire: fhir4.Questionnaire;
  patient: fhir4.Patient;
  values: DocumentFormValues;
  title: string;
  date: string;
  meta: QuestionnaireResponseMetaValues;
  practitionerId?: string;
  practitionerName?: string;
  /** 作成時の診療科。更新と、診療科の入った下書きからの作成では元の値を残す。 */
  department?: DepartmentRef;
  /** 入院中に作る文書なら、その入院。文書(DocumentReference)にだけ付ける。新規のみ。 */
  encounterId?: string;
  /**
   * 文書と同じ transaction で書く entry(文書作成から算定する指導・管理料、閉じる督促)。新規のみ。
   * 引数は作る文書の参照(urn:uuid)。オーダーが入るので来歴も添える。
   */
  extraEntries?: (documentReference: string) => Promise<fhir4.BundleEntry[]>;
  /**
   * 下書きとして保存する。回答(in-progress)だけを書き、PDF・文書・extraEntries は作らない
   * (書きかけの文書をファイルに並べない・算定しない・督促を閉じないため)。
   */
  draft?: boolean;
  /** 下書きを開き直しているなら、読んだ時点の下書きの回答。下書きの保存し直しも「作成」もこの回答を更新する。 */
  draftResponse?: { response: fhir4.QuestionnaireResponse; responseEtag: string };
  /** 事務職が代行入力した文書なら、保存後の確認の状態。再編集では元の値を残す。 */
  review?: DocumentReview;
  /** 確認依頼・差戻し・確認(作成)なら、その操作と行った人。通知を同じ transaction で動かす。 */
  reviewAction?: { action: DocumentReviewAction; actor: OrderEnterer };
  /** 「宛先」で選んだ連携先。台帳に載せる内容(plan)は作成前だけ回答に残す。 */
  partner?: { partner: DocumentPartner; plan: ReferralPlan | null };
  /** 作成・更新と同じ transaction で書く紹介台帳。 */
  referral?: DocumentReferralArgs;
  /** 再編集なら、読んだ時点の文書と回答(版を固定したもの)。 */
  existing?: {
    doc: fhir4.DocumentReference;
    docEtag: string;
    response: fhir4.QuestionnaireResponse;
    responseEtag: string;
  };
}

/** 更新する元の回答と、その診療日。新規なら undefined。 */
function previousResponse(args: SaveDocumentFormDocumentArgs) {
  if (args.existing) return { response: args.existing.response, date: parsePatientFile(args.existing.doc).date };
  if (!args.draftResponse) return undefined;
  const { response } = args.draftResponse;
  return { response, date: documentDraftOfResponse(response)?.date ?? "" };
}

/** 確認依頼・差戻し・確認で動かす通知の entry。 */
async function reviewEntries(args: SaveDocumentFormDocumentArgs, responseReference: string): Promise<fhir4.BundleEntry[]> {
  const { review, reviewAction, draftResponse } = args;
  if (!review || !reviewAction) return [];
  const responseId = draftResponse?.response.id;
  return buildDocumentReviewEntries({
    ...reviewAction,
    review,
    responseReference,
    created: !responseId,
    patientId: args.patient.id ?? "",
    title: args.title,
    tasks: responseId ? await fetchDocumentReviewTasks(responseId) : [],
  });
}

/**
 * 表示用 PDF を backend で作り、回答(QuestionnaireResponse)と一緒に 1 本の transaction で保存する。
 * 再編集は回答を PUT、PDF は新しい Binary、DocumentReference を向け替え(旧 Binary は履歴が参照するので残す)。
 * 下書き(draft)は回答だけを保存して null を返す。確認依頼・差戻しも下書きの保存で、通知を一緒に書く。
 */
export function useSaveDocumentFormDocument() {
  const queryClient = useQueryClient();
  const withProvenance = useWithOrderProvenance();
  return useMutation({
    mutationFn: async (args: SaveDocumentFormDocumentArgs): Promise<Blob | null> => {
      const previous = previousResponse(args);
      const review = args.review ?? documentReviewOf(args.existing?.response);
      const keptExtension = [
        ...(review ? [documentReviewExtension(review)] : []),
        ...(args.partner ? [documentPartnerExtension(args.partner.partner, args.draft ? args.partner.plan : null)] : []),
      ];
      const responseArgs = {
        questionnaire: args.questionnaire,
        patient: args.patient,
        items: buildDocumentFormResponseItems(args.layout, args.values, args.questionnaire),
        meta: args.meta,
        existing: previous?.response,
        department:
          args.existing || departmentOf(previous?.response ?? {}).departmentId ? undefined : args.department,
        authored: documentFormAuthored(args.date, previous),
      };
      if (args.draft) {
        const response = buildQuestionnaireResponse({
          ...responseArgs,
          extension: [responseDocumentDraftExtension({ title: args.title, date: args.date }), ...keptExtension],
          draft: true,
          sourcePractitionerId: args.practitionerId,
        });
        const responseUrl = args.draftResponse
          ? `QuestionnaireResponse/${response.id}`
          : `urn:uuid:${crypto.randomUUID()}`;
        const entry: fhir4.BundleEntry = args.draftResponse
          ? {
              resource: response,
              request: {
                method: "PUT",
                url: responseUrl,
                ifMatch: args.draftResponse.responseEtag,
              },
            }
          : {
              fullUrl: responseUrl,
              resource: response,
              request: { method: "POST", url: "QuestionnaireResponse" },
            };
        await postBundle({ resourceType: "Bundle", type: "transaction", entry: [entry, ...(await reviewEntries(args, responseUrl))] });
        return null;
      }
      const blob = await postDocumentFormPdf(args.template.id, pdfFieldPayload(args.layout, args.values));
      if (blob.size > PATIENT_FILE_MAX_BYTES) {
        throw new Error(`${formatFileSize(PATIENT_FILE_MAX_BYTES)}を超える文書は保存できません。`);
      }
      const fileName = /\.pdf$/i.test(args.title) ? args.title : `${args.title}.pdf`;
      const dataUrl = await readFileAsDataUrl(new File([blob], fileName, { type: "application/pdf" }));
      const draft = { key: crypto.randomUUID(), title: fileName, contentType: "application/pdf", size: blob.size, dataUrl };

      const documentUrl = args.existing
        ? `DocumentReference/${args.existing.doc.id}`
        : `urn:uuid:${crypto.randomUUID()}`;
      const response = buildQuestionnaireResponse({
        ...responseArgs,
        extension: [responseDocumentExtension(documentUrl), ...keptExtension],
      });

      const documentType: PatientFileDocumentType = { code: args.template.code, name: args.template.name };
      const category: PatientFileCategory | null =
        args.template.file_category_code && args.template.file_category_name
          ? { code: args.template.file_category_code, name: args.template.file_category_name }
          : null;

      const bundle = args.existing
        ? buildDocumentFormReplaceBundle({
            doc: args.existing.doc,
            docEtag: args.existing.docEtag,
            response,
            responseEtag: args.existing.responseEtag,
            draft,
            date: args.date,
          })
        : buildDocumentFormBundle({
            draft,
            response,
            documentUrl,
            patientId: args.patient.id ?? "",
            date: args.date,
            category,
            practitionerId: args.practitionerId,
            practitionerName: args.practitionerName,
            documentType,
            encounterId: args.encounterId,
            authenticator: args.reviewAction?.action.kind === "approve" ? args.review?.author : undefined,
            responseEtag: args.draftResponse?.responseEtag,
          });
      if (args.draftResponse) {
        bundle.entry?.push(...(await reviewEntries(args, `QuestionnaireResponse/${args.draftResponse.response.id}`)));
      }
      const referralEntries = args.referral
        ? await documentReferralEntries(args.referral, { id: args.existing?.doc.id ?? documentUrl, title: fileName })
        : [];
      const written =
        args.extraEntries && !args.existing
          ? withProvenance({ ...bundle, entry: [...(bundle.entry ?? []), ...(await args.extraEntries(documentUrl))] })
          : bundle;
      // 紹介は部門オーダーではないので、オーダーの来歴を組み立てたあとに足す。
      await postBundle({ ...written, entry: [...(written.entry ?? []), ...referralEntries] });
      return blob;
    },
    retry: false,
    onSuccess: (_blob, args) => {
      queryClient.invalidateQueries({ queryKey: ["DocumentReference", "search"] });
      queryClient.invalidateQueries({ queryKey: ["QuestionnaireResponse"] });
      if (args.referral) queryClient.invalidateQueries({ queryKey: REFERRAL_KEY });
      if (args.reviewAction) queryClient.invalidateQueries({ queryKey: NOTIFICATION_TASK_KEY });
      if (args.existing) {
        queryClient.invalidateQueries({ queryKey: ["DocumentReference", args.existing.doc.id] });
      } else if (args.extraEntries) {
        invalidateDocumentFeeLink(queryClient);
      }
    },
  });
}

/** その様式の書きかけ(下書き)の回答。canonicals はカンマでつないだ版付きの canonical。 */
export function useDocumentFormDrafts(patientId: string | undefined, canonicals: string | undefined) {
  return useQuery({
    queryKey: ["QuestionnaireResponse", "search", "document-drafts", patientId, canonicals],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("patient", `Patient/${patientId}`);
      params.set("questionnaire", canonicals as string);
      params.set("status", "in-progress");
      params.set("_sort", "-authored");
      params.set("_count", "20");
      const { data } = await searchResource<fhir4.QuestionnaireResponse>("QuestionnaireResponse", params);
      return resourcesOfType<fhir4.QuestionnaireResponse>(data, "QuestionnaireResponse").filter((response) =>
        documentDraftOfResponse(response),
      );
    },
    enabled: Boolean(patientId && canonicals),
  });
}

// --- 転記の出どころ --------------------------------------------------------------

const TRANSFER_ORDER_COUNT = 100;
const TRANSFER_LAB_COUNT = 200;

/**
 * 転記モーダルに出すオーダー(処方・注射・部門オーダー)。カルテのタイムラインと同じ検索条件を
 * 1 ページぶん読み、同じ組み立て(buildKarteTimeline)でカードの単位にする。
 * 期間(since 以降に発行したもの)は上流に絞らせる。since が空なら全期間。
 */
export function useTransferOrders(patientId: string | undefined, since: string, enabled: boolean) {
  const query = useQuery({
    queryKey: ["ServiceRequest", "search", "document-transfer", patientId, since],
    queryFn: async () => {
      const params = karteOrderParams(patientId);
      // 転記に要るのは文字にする内容(処方明細と部門オーダーの明細)だけなので、
      // カルテのカードが要る進捗・実施記録・検査結果の _revinclude は添えない。
      params.append("_revinclude", "MedicationRequest:based-on");
      params.append("_revinclude:iterate", "ServiceRequest:based-on");
      if (since) params.set("authoredon", `ge${since}`);
      params.set("_sort", "-authoredon");
      params.set("_count", String(TRANSFER_ORDER_COUNT));
      const { data } = await searchResource<fhir4.Resource>("ServiceRequest", params);
      const timeline = buildKarteTimeline({
        noteBundles: [],
        prescriptionBundles: [data],
        pendingBundles: [],
        responseBundles: [],
        vitalBundles: [],
        pathwayEvaluations: [],
        adverseEvents: [],
        tumorResponses: [],
        lineDrains: [],
        implants: [],
        immunizations: [],
        noteHasNext: false,
        prescriptionHasNext: false,
        responseHasNext: false,
        vitalHasNext: false,
      });
      const items: { day: string; item: KarteTimelineItem }[] = [];
      for (const group of timeline.groups) {
        for (const item of group.items) items.push({ day: group.day, item });
      }
      const headers = (data.entry ?? []).filter(
        (e) => e.resource?.resourceType === "ServiceRequest" && e.search?.mode !== "include",
      ).length;
      return { items, truncated: headers >= TRANSFER_ORDER_COUNT };
    },
    enabled: Boolean(patientId) && enabled,
    staleTime: 60 * 1000,
  });
  return query;
}

/** 転記モーダルに出す検査結果。期間(since 以降の測定)は上流に絞らせる。since が空なら全期間。 */
export function useTransferLabResults(patientId: string | undefined, since: string, enabled: boolean) {
  const query = useQuery({
    queryKey: ["Observation", "search", "document-transfer", patientId, since],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("subject", `Patient/${patientId}`);
      params.set("category", "laboratory");
      if (since) params.set("date", `ge${since}`);
      params.set("_sort", "-date");
      params.set("_count", String(TRANSFER_LAB_COUNT));
      // 項目を報告書の順に並べるために添える。
      params.set("_revinclude", "DiagnosticReport:result");
      const { data } = await searchResource<fhir4.Resource>("Observation", params);
      return {
        observations: sortByReportOrder(
          resourcesOfType<fhir4.Observation>(data, "Observation"),
          resourcesOfType<fhir4.DiagnosticReport>(data, "DiagnosticReport"),
        ),
        truncated: hasRelation(data, "next"),
      };
    },
    enabled: Boolean(patientId) && enabled,
    staleTime: 60 * 1000,
  });
  return query;
}
