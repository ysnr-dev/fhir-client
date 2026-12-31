import { readFileAsDataUrl, imageBinaryEntry, normalizeImageFile, resourceWithImagesBundle } from "./schemaImage";
import { toFhirDateTime } from "../lib/dates";
import { referenceId } from "./shared";

// カルテに取り込んだファイル(docs/patient-file-design.md)。
//
// 1 ファイルにつき Binary(本体)と DocumentReference(診療日・カテゴリ・表示名)を
// 1 本の transaction Bundle で保存する。Bundle 内の参照は urn:uuid のプレースホルダで、
// 上流が実 ID に書き換えるため、参照されない Binary は構造的に生まれない。
//
// 複数ファイルはファイルごとに Bundle を分けて順に送る。ファイル同士に整合性の
// 要求は無く、1 件が大きすぎて弾かれたときに他のファイルまで落ちる方が困るため。

/** カテゴリのコード体系。code は backend の file_categories が採番した UUID。 */
export const PATIENT_FILE_CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/file-category";

/**
 * 文書テンプレートから作った文書の種類(DocumentReference.type)のコード体系。
 * code は backend の document_templates が採番した UUID(docs/document-template-design.md)。
 */
export const DOCUMENT_TEMPLATE_SYSTEM = "http://fhir-client.local/CodeSystem/document-template";

/**
 * 様式文書の本体を、手元のファイルに差し替えた印(DocumentReference の拡張)。回答は差し替え前の内容のままなので、
 * 「内容編集」で更新すると、差し替えたファイルが回答から作り直した PDF に替わる。その前に確かめるために持つ。
 */
const CONTENT_REPLACED_EXT_URL = "http://fhir-client.local/StructureDefinition/document-reference-content-replaced";

/**
 * 1 ファイルの上限。上流はリクエスト本文が 10MB を超えると 413 で拒否し
 * (fhir-server の RequestSizeLimiter)、base64 にすると約 4/3 倍になるため、
 * DocumentReference のぶんの余白を残してこの値にしている。
 */
export const PATIENT_FILE_MAX_BYTES = 7 * 1024 * 1024;

/** 取込フォームが持つ 1 ファイルぶんの状態(保存前)。 */
export interface PatientFileDraft {
  /** 行の識別子(並びと除去のためだけのもの)。 */
  key: string;
  /** 表示名。既定は元のファイル名。 */
  title: string;
  contentType: string;
  /** 元のバイト数(画像は縮小後)。 */
  size: number;
  dataUrl: string;
}

/** 一覧・詳細で使う、保存済みファイルの読み取り結果。 */
export interface PatientFile {
  id: string;
  patientId: string;
  title: string;
  contentType: string;
  /** 元のバイト数。上流に size が無ければ null。 */
  size: number | null;
  /** 診療日 "YYYY-MM-DD"。 */
  date: string;
  categoryCode: string;
  categoryName: string;
  binaryId: string | null;
  authorReference: string;
  authorName: string;
  lastUpdated: string;
  /** 文書テンプレートから作った文書なら、そのテンプレートの code。それ以外は空。 */
  documentTypeCode: string;
  /** 様式テンプレートから作った文書の回答(QuestionnaireResponse)の id。無ければ null。 */
  relatedResponseId: string | null;
  /** 様式文書の本体が、手元のファイルに差し替えられているか。 */
  contentReplaced: boolean;
}

export interface PatientFileCategory {
  code: string;
  name: string;
}

/** 文書テンプレートから作った文書の、元のテンプレート。 */
export interface PatientFileDocumentType {
  code: string;
  name: string;
}

export interface PatientFileValues {
  title: string;
  /** 診療日 "YYYY-MM-DD"。 */
  date: string;
  /** 未選択は空文字。 */
  categoryCode: string;
}

/**
 * 選んだファイルを取込フォームの行にする。画像は長辺 1600px に縮小し(PNG は PNG のまま)、
 * それ以外は無加工で dataURL にする。上限を超えるものは Error を投げる。
 */
export async function readPatientFileDraft(file: File): Promise<PatientFileDraft> {
  const key = crypto.randomUUID();
  const title = file.name || "無題";

  if (file.type.startsWith("image/")) {
    const { dataUrl, contentType } = await normalizeImageFile(file, { format: "keep" });
    const size = dataUrlByteLength(dataUrl);
    if (size > PATIENT_FILE_MAX_BYTES) throw new Error(tooLargeMessage(title));
    return { key, title, contentType, size, dataUrl };
  }

  if (file.size > PATIENT_FILE_MAX_BYTES) throw new Error(tooLargeMessage(title));
  const dataUrl = await readFileAsDataUrl(file);
  return {
    key,
    title,
    // 拡張子から種類を判定できないファイルはブラウザが空文字を返す。
    contentType: file.type || "application/octet-stream",
    size: file.size,
    dataUrl,
  };
}

function tooLargeMessage(title: string): string {
  return `${title}: ${formatFileSize(PATIENT_FILE_MAX_BYTES)}を超えるファイルは取り込めません。`;
}

/** base64 の dataURL から元のバイト数を求める。 */
export function dataUrlByteLength(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/** 1 ファイルぶんの transaction Bundle(Binary の作成 + DocumentReference の作成)。 */
export function buildPatientFileBundle(
  draft: PatientFileDraft,
  options: {
    patientId: string;
    date: string;
    category: PatientFileCategory | null;
    practitionerId?: string;
    practitionerName?: string;
    documentType?: PatientFileDocumentType;
    encounterId?: string;
  },
  /** DocumentReference の fullUrl(urn:uuid)。同じ Bundle の他の entry からこの文書を指すときに渡す。 */
  documentUrl?: string,
): fhir4.Bundle {
  const { placeholder, entry } = imageBinaryEntry(draft.dataUrl, draft.contentType);
  const doc = buildDocumentReference({ ...options, draft, attachmentUrl: placeholder });
  return resourceWithImagesBundle(doc, [entry], undefined, documentUrl);
}

/**
 * 本体を差し替える transaction Bundle(新しい Binary の作成 + DocumentReference の更新)。
 * DocumentReference は同じ id のまま、指す Binary だけを替える。診療日・カテゴリ・登録者は
 * 変えない。元の Binary は消さない(上流の旧バージョンが参照している)。
 */
export function buildPatientFileReplaceBundle(
  doc: fhir4.DocumentReference,
  draft: PatientFileDraft,
  etag: string,
): fhir4.Bundle {
  const { placeholder, entry } = imageBinaryEntry(draft.dataUrl, draft.contentType);
  const replaced = replaceAttachment(doc, draft, placeholder);
  if (relatedResponseIdOf(doc)) {
    replaced.extension = [...withoutReplacedMark(doc), { url: CONTENT_REPLACED_EXT_URL, valueBoolean: true }];
  }
  return resourceWithImagesBundle(replaced, [entry], etag);
}

function withoutReplacedMark(doc: fhir4.DocumentReference): fhir4.Extension[] {
  return (doc.extension ?? []).filter((extension) => extension.url !== CONTENT_REPLACED_EXT_URL);
}

/** 添付だけを新しい本体に向け替えた DocumentReference。 */
function replaceAttachment(
  doc: fhir4.DocumentReference,
  draft: PatientFileDraft,
  attachmentUrl: string,
): fhir4.DocumentReference {
  const attachment = doc.content?.[0]?.attachment ?? {};
  return {
    ...doc,
    content: [
      {
        ...doc.content?.[0],
        attachment: {
          ...attachment,
          contentType: draft.contentType,
          url: attachmentUrl,
          title: withExtensionOf(attachment.title || draft.title, draft.title),
          size: draft.size,
        },
      },
      ...(doc.content?.slice(1) ?? []),
    ],
  };
}

/**
 * 様式テンプレートから作った文書の transaction Bundle。回答(QuestionnaireResponse)・表示用 PDF の
 * Binary・DocumentReference を 1 回で保存し、DocumentReference.context.related から回答を、
 * 回答の拡張から DocumentReference を指す(上流が urn:uuid を実 id に書き換える。互いを指すので
 * 上流は依存順に並べられず配列の順に処理するが、id は先に振られるので参照は正しく入る)。
 */
export function buildDocumentFormBundle(args: {
  draft: PatientFileDraft;
  response: fhir4.QuestionnaireResponse;
  /** DocumentReference の fullUrl(urn:uuid)。回答の拡張からこの文書を指すため、呼び出し側が先に決める。 */
  documentUrl: string;
  patientId: string;
  date: string;
  category: PatientFileCategory | null;
  practitionerId?: string;
  practitionerName?: string;
  documentType: PatientFileDocumentType;
  /** 入院中に作った文書なら、その入院。 */
  encounterId?: string;
  /** 代行入力の文書を確認して作成した医師。 */
  authenticator?: fhir4.Reference;
  /** 下書きから作るとき、下書きの回答を読んだ版。回答を作らずに更新する(楽観ロック)。 */
  responseEtag?: string;
}): fhir4.Bundle {
  const updating = args.responseEtag !== undefined && Boolean(args.response.id);
  const responseUrl = updating ? `QuestionnaireResponse/${args.response.id}` : `urn:uuid:${crypto.randomUUID()}`;
  const { placeholder, entry } = imageBinaryEntry(args.draft.dataUrl, args.draft.contentType);
  const doc = buildDocumentReference({ ...args, attachmentUrl: placeholder, related: [responseUrl] });
  const responseEntry: fhir4.BundleEntry = updating
    ? { resource: args.response, request: { method: "PUT", url: responseUrl, ifMatch: args.responseEtag } }
    : { fullUrl: responseUrl, resource: args.response, request: { method: "POST", url: "QuestionnaireResponse" } };
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: [
      responseEntry,
      entry,
      { fullUrl: args.documentUrl, resource: doc, request: { method: "POST", url: "DocumentReference" } },
    ],
  };
}

/**
 * 様式文書の再編集。回答を更新し、PDF を新しい Binary に置き、DocumentReference を向け替える。
 * どちらの更新も読んだ版(etag)で楽観ロックする。
 */
export function buildDocumentFormReplaceBundle(args: {
  doc: fhir4.DocumentReference;
  docEtag: string;
  response: fhir4.QuestionnaireResponse;
  responseEtag: string;
  draft: PatientFileDraft;
  date: string;
}): fhir4.Bundle {
  const { placeholder, entry } = imageBinaryEntry(args.draft.dataUrl, args.draft.contentType);
  const replaced = replaceAttachment(args.doc, args.draft, placeholder);
  replaced.date = documentDate(args.date) ?? replaced.date;
  const extension = withoutReplacedMark(args.doc);
  if (extension.length > 0) replaced.extension = extension;
  else delete replaced.extension;
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: [
      {
        resource: args.response,
        request: {
          method: "PUT",
          url: `QuestionnaireResponse/${args.response.id}`,
          ifMatch: args.responseEtag,
        },
      },
      entry,
      {
        resource: replaced,
        request: { method: "PUT", url: `DocumentReference/${args.doc.id}`, ifMatch: args.docEtag },
      },
    ],
  };
}

const EXTENSION = /\.[A-Za-z0-9]{1,8}$/;

// 表示名はダウンロード時のファイル名になるので、形式の違うファイルに差し替えたら
// (Word で作った文書を PDF にして戻すなど)拡張子だけ新しいファイルに合わせる。
function withExtensionOf(title: string, fileName: string): string {
  const next = EXTENSION.exec(fileName)?.[0];
  const current = EXTENSION.exec(title)?.[0];
  if (!next || !current || next.toLowerCase() === current.toLowerCase()) return title;
  return title.slice(0, -current.length) + next;
}

/** 表示名・診療日・カテゴリだけを差し替えた DocumentReference(本体は差し替えない)。 */
export function buildPatientFileUpdate(
  doc: fhir4.DocumentReference,
  values: PatientFileValues,
  category: PatientFileCategory | null,
): fhir4.DocumentReference {
  const attachment = doc.content?.[0]?.attachment ?? {};
  return {
    ...doc,
    date: documentDate(values.date),
    category: categoryConcepts(category),
    content: [
      {
        ...doc.content?.[0],
        attachment: { ...attachment, title: values.title.trim() || attachment.title },
      },
      ...(doc.content?.slice(1) ?? []),
    ],
  };
}

function buildDocumentReference(args: {
  patientId: string;
  attachmentUrl: string;
  draft: PatientFileDraft;
  date: string;
  category: PatientFileCategory | null;
  practitionerId?: string;
  practitionerName?: string;
  documentType?: PatientFileDocumentType;
  /** 文書に結び付くリソース(様式の回答)。Bundle 内の urn:uuid でよい。 */
  related?: string[];
  encounterId?: string;
  authenticator?: fhir4.Reference;
}): fhir4.DocumentReference {
  const doc: fhir4.DocumentReference = {
    resourceType: "DocumentReference",
    status: "current",
    subject: { reference: `Patient/${args.patientId}` },
    date: documentDate(args.date),
    content: [
      {
        attachment: {
          contentType: args.draft.contentType,
          url: args.attachmentUrl,
          title: args.draft.title.trim() || "無題",
          size: args.draft.size,
        },
      },
    ],
  };
  if (args.documentType) {
    const { code, name } = args.documentType;
    doc.type = { coding: [{ system: DOCUMENT_TEMPLATE_SYSTEM, code, display: name }], text: name };
  }
  const category = categoryConcepts(args.category);
  if (category) doc.category = category;
  if (args.related?.length || args.encounterId) {
    doc.context = {
      ...(args.encounterId ? { encounter: [{ reference: `Encounter/${args.encounterId}` }] } : {}),
      ...(args.related?.length ? { related: args.related.map((reference) => ({ reference })) } : {}),
    };
  }
  if (args.authenticator) doc.authenticator = args.authenticator;
  if (args.practitionerId) {
    doc.author = [
      { reference: `Practitioner/${args.practitionerId}`, display: args.practitionerName || undefined },
    ];
  }
  return doc;
}

/**
 * 診療日を DocumentReference.date にする値。R4 の date は instant なので、日付だけの
 * 値ではなくその日の 0 時をローカルのオフセット付きで入れる。上流が索引している日付は
 * date だけで、一覧の並び(_sort=-date)と期間検索をこれで診療日のまま行える。
 */
function documentDate(date: string): string | undefined {
  return date ? toFhirDateTime(`${date}T00:00`) : undefined;
}

function categoryConcepts(category: PatientFileCategory | null): fhir4.CodeableConcept[] | undefined {
  if (!category) return undefined;
  // display にカテゴリ名も焼き込む。カテゴリを消してもファイルの表示名は変わらない。
  return [
    {
      coding: [{ system: PATIENT_FILE_CATEGORY_SYSTEM, code: category.code, display: category.name }],
      text: category.name,
    },
  ];
}

export function parsePatientFile(doc: fhir4.DocumentReference): PatientFile {
  const attachment = doc.content?.[0]?.attachment ?? {};
  const coding = doc.category
    ?.flatMap((concept) => concept.coding ?? [])
    .find((c) => c.system === PATIENT_FILE_CATEGORY_SYSTEM);
  const author = doc.author?.[0];
  const typeCoding = doc.type?.coding?.find((c) => c.system === DOCUMENT_TEMPLATE_SYSTEM);
  const relatedResponseId = relatedResponseIdOf(doc);
  const contentType = attachment.contentType || "application/octet-stream";

  return {
    id: doc.id ?? "",
    patientId: referenceId(doc.subject?.reference) ?? "",
    title: attachment.title || "無題",
    contentType,
    size: typeof attachment.size === "number" ? attachment.size : null,
    date: doc.date?.slice(0, 10) ?? "",
    categoryCode: coding?.code ?? "",
    categoryName: coding?.display ?? doc.category?.[0]?.text ?? "",
    binaryId: binaryIdFromUrl(attachment.url),
    authorReference: author?.reference ?? "",
    authorName: author?.display ?? "",
    lastUpdated: doc.meta?.lastUpdated ?? "",
    documentTypeCode: typeCoding?.code ?? "",
    relatedResponseId,
    // 様式文書の本体は PDF で作るので、PDF でなければ印が無くても差し替えたもの。
    contentReplaced:
      relatedResponseId !== null &&
      (contentType !== "application/pdf" ||
        Boolean(doc.extension?.some((e) => e.url === CONTENT_REPLACED_EXT_URL && e.valueBoolean))),
  };
}

function relatedResponseIdOf(doc: fhir4.DocumentReference): string | null {
  return (
    doc.context?.related
      ?.map((ref) => ref.reference?.match(/^QuestionnaireResponse\/(.+)$/)?.[1])
      .find((id) => id) ?? null
  );
}

export function parsePatientFileValues(file: PatientFile): PatientFileValues {
  return { title: file.title, date: file.date, categoryCode: file.categoryCode };
}

function binaryIdFromUrl(url: string | undefined): string | null {
  const match = url?.match(/^Binary\/(.+)$/);
  return match ? match[1] : null;
}

/** バイト数を "1.2 MB" のような表記にする。 */
export function formatFileSize(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 一覧の「種類」列に出す短い名前。MIME をそのまま出すと読みにくいものだけ言い換える。 */
const CONTENT_TYPE_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/gif": "GIF",
  "text/plain": "テキスト",
  "text/csv": "CSV",
  "application/msword": "Word",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word",
  "application/vnd.ms-excel": "Excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel",
  "application/vnd.ms-powerpoint": "PowerPoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint",
  "application/zip": "ZIP",
  "application/octet-stream": "その他",
};

export function contentTypeLabel(contentType: string): string {
  return CONTENT_TYPE_LABELS[contentType] ?? contentType;
}

/** 詳細のプレビューの出し分け。ここに無いものはダウンロードだけにする。 */
export type PatientFilePreviewKind = "image" | "pdf" | "text" | "none";

export function previewKindOf(contentType: string): PatientFilePreviewKind {
  if (contentType.startsWith("image/")) return "image";
  if (contentType === "application/pdf") return "pdf";
  if (contentType.startsWith("text/") || contentType === "application/json") return "text";
  return "none";
}

/**
 * サムネイルに出すアイコンの種類。中身を読めないファイルを MIME で見分けるためのもので、
 * 同じ見た目でよいもの(Word と OpenDocument など)は 1 つにまとめる。
 */
export type PatientFileIconKind =
  | "image"
  | "pdf"
  | "document"
  | "spreadsheet"
  | "presentation"
  | "text"
  | "archive"
  | "audio"
  | "video"
  | "other";

const ICON_KIND_BY_TYPE: Record<string, PatientFileIconKind> = {
  "application/pdf": "pdf",
  "application/msword": "document",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "document",
  "application/vnd.oasis.opendocument.text": "document",
  "application/rtf": "document",
  "application/vnd.ms-excel": "spreadsheet",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "spreadsheet",
  "application/vnd.oasis.opendocument.spreadsheet": "spreadsheet",
  "text/csv": "spreadsheet",
  "text/tab-separated-values": "spreadsheet",
  "application/vnd.ms-powerpoint": "presentation",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "presentation",
  "application/vnd.oasis.opendocument.presentation": "presentation",
  "application/zip": "archive",
  "application/x-zip-compressed": "archive",
  "application/gzip": "archive",
  "application/x-tar": "archive",
  "application/json": "text",
  "application/xml": "text",
};

export function fileIconKindOf(contentType: string): PatientFileIconKind {
  const known = ICON_KIND_BY_TYPE[contentType];
  if (known) return known;
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("text/")) return "text";
  if (contentType.startsWith("audio/")) return "audio";
  if (contentType.startsWith("video/")) return "video";
  return "other";
}

export interface PatientFileDayGroup {
  /** 診療日 "YYYY-MM-DD"。日付を持たないファイルは空文字。 */
  date: string;
  files: PatientFile[];
}

/**
 * 診療日ごとにまとめる。並びは上流が `_sort=-date` で返した順のままなので、
 * 同じ日が続く区間を折るだけでよい(ページの途中で日が切れても、そのページの
 * 中では正しくまとまる)。
 *
 * 日付を持たないファイルだけは末尾に回す。上流の降順は NULL が先に来るが、
 * カルテでは「日付なし」を最下部に置く決まりのため。
 */
export function groupPatientFilesByDate(files: readonly PatientFile[]): PatientFileDayGroup[] {
  const groups: PatientFileDayGroup[] = [];
  for (const file of files) {
    const last = groups[groups.length - 1];
    if (last && last.date === file.date) last.files.push(file);
    else groups.push({ date: file.date, files: [file] });
  }
  const undated = groups.filter((group) => group.date === "");
  return undated.length === 0 ? groups : [...groups.filter((g) => g.date !== ""), ...undated];
}
