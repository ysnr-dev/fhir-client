// 様式テンプレートの回答を保存する Questionnaire の自動生成と、回答(QuestionnaireResponse)との変換。
//
// 項目の定義は様式デザイナ(layout)が正で、Questionnaire はそこから機械的に作る
// (text→string、textarea→text、date→date、select→choice + drop-down、checkbox→choice + check-box 1 選択肢、
// image→text。JASPEHR は attachment 型を許さないので、画像は data URL の文字列として回答に残す)。
// 既存のエディタと同じ buildQuestionnaire に通して、プロファイル(subjectType など)の要件を満たす。
// 通常のテンプレート選択に出さないため code に印を付ける(上流は extension を検索できないが code は検索できる)。
import {
  buildQuestionnaire,
  newAnswerOption,
  newEditorItem,
  type EditorItem,
  type QuestionnaireFormValues,
} from "./questionnaireHelpers";
import {
  CHECKED_VALUE,
  isRequiredAlone,
  type DocumentFormField,
  type DocumentFormLayout,
  type DocumentFormValues,
} from "./documentFormLayout";
import { parseDateText, recordDateTimeOn } from "../lib/dates";

export const DOCUMENT_FORM_EXT_URL = "http://fhir-client.local/StructureDefinition/questionnaire-document-form";
export const DOCUMENT_FORM_KIND_SYSTEM = "http://fhir-client.local/CodeSystem/questionnaire-kind";
export const DOCUMENT_FORM_KIND_CODE = "document-form";
/** テンプレート一覧の検索に足す除外条件(code:not の値)。 */
export const DOCUMENT_FORM_KIND_TOKEN = `${DOCUMENT_FORM_KIND_SYSTEM}|${DOCUMENT_FORM_KIND_CODE}`;
const OPTION_SYSTEM = "http://fhir-client.local/CodeSystem/document-form-option";

/**
 * 様式文書の回答から、その文書(DocumentReference)を指す拡張。カルテのカードを「文書作成」として出し、
 * 編集・削除・PDF を文書の側へ向けるのに使う(文書から回答へは DocumentReference.context.related)。
 */
export const RESPONSE_DOCUMENT_EXT_URL =
  "http://fhir-client.local/StructureDefinition/questionnaire-response-document";

export function responseDocumentExtension(reference: string): fhir4.Extension {
  return { url: RESPONSE_DOCUMENT_EXT_URL, valueReference: { reference } };
}

/** 様式文書の回答なら、その DocumentReference の id。それ以外は null。 */
export function documentIdOfResponse(response: fhir4.QuestionnaireResponse): string | null {
  const reference = response.extension?.find((e) => e.url === RESPONSE_DOCUMENT_EXT_URL)?.valueReference?.reference;
  return reference?.match(/^DocumentReference\/(.+)$/)?.[1] ?? null;
}

/**
 * 様式文書の下書きの印。下書きは回答(in-progress)だけを保存し、PDF と文書(DocumentReference)は「作成」まで作らない。
 * 文書が持つはずの表示名と診療日を、開き直すときのためにここに持つ。
 */
export const RESPONSE_DOCUMENT_DRAFT_EXT_URL =
  "http://fhir-client.local/StructureDefinition/questionnaire-response-document-draft";

export function responseDocumentDraftExtension(draft: { title: string; date: string }): fhir4.Extension {
  return {
    url: RESPONSE_DOCUMENT_DRAFT_EXT_URL,
    extension: [
      { url: "title", valueString: draft.title },
      { url: "date", valueDate: draft.date },
    ],
  };
}

/** 様式文書の下書きの回答なら、その様式の code と表示名・診療日。それ以外は null。 */
export function documentDraftOfResponse(
  response: fhir4.QuestionnaireResponse,
): { templateCode: string; title: string; date: string } | null {
  const draft = response.extension?.find((e) => e.url === RESPONSE_DOCUMENT_DRAFT_EXT_URL);
  const templateCode = response.questionnaire?.match(/\/Questionnaire\/document-form\/([^|]+)/)?.[1];
  if (!draft || !templateCode) return null;
  const part = (url: string) => draft.extension?.find((e) => e.url === url);
  return {
    templateCode,
    title: part("title")?.valueString ?? "",
    date: part("date")?.valueDate ?? "",
  };
}

/** 様式テンプレートで作った文書(下書きを含む)の回答か。カルテでは「文書作成」のカードにする。 */
export function isDocumentFormResponse(response: fhir4.QuestionnaireResponse): boolean {
  return Boolean(documentIdOfResponse(response) ?? documentDraftOfResponse(response));
}

/** 様式文書の回答と文書(DocumentReference)を一緒に消す transaction。Binary は旧版が参照するので残す。 */
export function responseWithDocumentDeleteBundle(
  responseId: string,
  documentId: string,
  extraEntries: fhir4.BundleEntry[] = [],
): fhir4.Bundle {
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: [
      { request: { method: "DELETE", url: `QuestionnaireResponse/${responseId}` } },
      { request: { method: "DELETE", url: `DocumentReference/${documentId}` } },
      ...extraEntries,
    ],
  };
}

export function documentFormQuestionnaireUrl(code: string): string {
  return `http://fhir-client.local/Questionnaire/document-form/${code}`;
}

export function isDocumentFormQuestionnaire(questionnaire: fhir4.Questionnaire): boolean {
  return (
    questionnaire.code?.some((c) => c.system === DOCUMENT_FORM_KIND_SYSTEM && c.code === DOCUMENT_FORM_KIND_CODE) ??
    false
  );
}

function optionCode(field: DocumentFormField, index: number): string {
  return `${field.id}-${index + 1}`;
}

function editorItemOf(field: DocumentFormField): EditorItem {
  const type =
    field.type === "text"
      ? "string"
      : field.type === "textarea" || field.type === "image"
        ? "text"
        : field.type === "date"
          ? "date"
          : "choice";
  const item = newEditorItem(type);
  item.linkId = field.id;
  item.text = field.label;
  item.required = isRequiredAlone(field);
  if (field.initial_expression) item.initialExpression = field.initial_expression;
  if (field.type === "select") {
    item.itemControl = "drop-down";
    item.answerOptions = (field.options ?? []).map((option, index) => ({
      ...newAnswerOption(),
      system: OPTION_SYSTEM,
      code: optionCode(field, index),
      display: option,
    }));
  }
  if (field.type === "checkbox") {
    item.itemControl = "check-box";
    item.answerOptions = [{ ...newAnswerOption(), system: OPTION_SYSTEM, code: optionCode(field, 0), display: field.label }];
  }
  return item;
}

export function buildDocumentFormQuestionnaire(
  template: { code: string; name: string },
  layout: DocumentFormLayout,
  version: string,
): fhir4.Questionnaire {
  const values: QuestionnaireFormValues = {
    url: documentFormQuestionnaireUrl(template.code),
    version,
    // JASPEHR(jsp-5)で name は 15 文字まで。code(UUID)の先頭で一意にする。
    name: `DF${template.code.replaceAll("-", "").slice(0, 12)}`,
    title: template.name,
    status: "active",
    description: "",
    category: null,
    observationExtract: false,
    observationCategory: "",
    variables: [],
    items: layout.fields.map(editorItemOf),
  };
  const questionnaire = buildQuestionnaire(values);
  questionnaire.code = [{ system: DOCUMENT_FORM_KIND_SYSTEM, code: DOCUMENT_FORM_KIND_CODE }];
  questionnaire.extension = [
    ...(questionnaire.extension ?? []),
    { url: DOCUMENT_FORM_EXT_URL, valueString: template.code },
  ];
  return questionnaire;
}

export function nextQuestionnaireVersion(current: string | null | undefined): string {
  const n = Number.parseInt(current ?? "", 10);
  return String(Number.isFinite(n) && n > 0 ? n + 1 : 1);
}

/**
 * 様式の Questionnaire の 1 版から現在の版までの canonical をカンマでつないだ検索値(回答の questionnaire の OR 検索)。
 * 版は項目のラベルや選択肢を変えるたびに上がるが、回答は項目 id で値に戻すので、前回値の複写は版をまたいでよい。
 */
export function documentFormCanonicalsUpTo(url: string, version: string): string {
  const n = Number.parseInt(version, 10);
  const count = Number.isFinite(n) && n > 0 ? n : 1;
  return Array.from({ length: count }, (_, i) => `${url}|${i + 1}`).join(",");
}

/**
 * 前回の回答から複写する値。いま空の項目のぶんだけを返す(初期値の入った項目と、入力済みの項目はそのまま残す)。
 * 選択肢から外れた値と、もう選んであるグループのチェックは写さない。
 */
export function previousValuesToCopy(
  previous: fhir4.QuestionnaireResponse,
  layout: DocumentFormLayout,
  current: DocumentFormValues,
): DocumentFormValues {
  const previousValues = documentFormValuesFromResponse(previous, layout);
  const copied: DocumentFormValues = {};
  const chosen = new Set(layout.fields.filter((field) => field.group && current[field.id]).map((field) => field.group));
  for (const field of layout.fields) {
    const value = previousValues[field.id];
    if (!value || current[field.id] || isStaleOption(field, value)) continue;
    if (field.group && chosen.has(field.group)) continue;
    copied[field.id] = value;
    if (field.group) chosen.add(field.group);
  }
  return copied;
}

/** 複写の取消。複写したあとに書き換えた項目は残す。 */
export function withoutCopiedValues(current: DocumentFormValues, copied: DocumentFormValues): DocumentFormValues {
  const values: DocumentFormValues = { ...current };
  for (const [id, value] of Object.entries(copied)) {
    if (values[id] === value) values[id] = "";
  }
  return values;
}

/** 選択の項目の値が、いまの選択肢に無いか(作成したあとでテンプレートの選択肢を変えたとき)。 */
export function isStaleOption(field: DocumentFormField, value: string): boolean {
  return field.type === "select" && value !== "" && !(field.options ?? []).includes(value);
}

/** 選択肢に無い値の残っている項目の知らせ。そのまま保存すると回答から落ちるので、選び直してもらう。 */
export function staleOptionMessage(layout: DocumentFormLayout, values: DocumentFormValues): string | null {
  const stale = layout.fields.filter((field) => isStaleOption(field, values[field.id] ?? ""));
  if (stale.length === 0) return null;
  return `${stale.map((field) => `${field.label || field.id}の「${values[field.id]}」`).join("、")}は選択肢にありません。選び直してください。`;
}

/**
 * 様式文書の回答の記入日時。文書の診療日と同じ日にそろえ(カルテの時系列でその日に並ぶ)、
 * 診療日を変えない更新では元の日時を保つ。
 */
export function documentFormAuthored(
  date: string,
  previous?: { date: string; response: fhir4.QuestionnaireResponse },
): string {
  if (previous?.response.authored && previous.date === date) return previous.response.authored;
  return recordDateTimeOn(date);
}

// ---- 回答との変換 ----

function answerOptionsOf(questionnaire: fhir4.Questionnaire | undefined, linkId: string): fhir4.QuestionnaireItemAnswerOption[] {
  return questionnaire?.item?.find((item) => item.linkId === linkId)?.answerOption ?? [];
}

/** 入力値を QuestionnaireResponse.item にする。空の項目は入れない。 */
export function buildDocumentFormResponseItems(
  layout: DocumentFormLayout,
  values: DocumentFormValues,
  questionnaire: fhir4.Questionnaire,
): fhir4.QuestionnaireResponseItem[] {
  const items: fhir4.QuestionnaireResponseItem[] = [];
  for (const field of layout.fields) {
    const value = values[field.id] ?? "";
    if (!value) continue;
    let answer: fhir4.QuestionnaireResponseItemAnswer | undefined;
    if (field.type === "select" || field.type === "checkbox") {
      const options = answerOptionsOf(questionnaire, field.id);
      const option =
        field.type === "checkbox"
          ? value === CHECKED_VALUE
            ? options[0]
            : undefined
          : options.find((o) => o.valueCoding?.display === value);
      if (option?.valueCoding) answer = { valueCoding: option.valueCoding };
    } else if (field.type === "date") {
      answer = { valueDate: value.slice(0, 10) };
    } else {
      answer = { valueString: value };
    }
    if (answer) items.push({ linkId: field.id, text: field.label, answer: [answer] });
  }
  return items;
}

/**
 * 保存済みの回答から入力値を復元する(再編集)。レイアウトに無い項目は捨てる。
 * 項目の種類がテンプレートで変わっていても読めるよう、値の型は問わない。
 */
export function documentFormValuesFromResponse(
  response: fhir4.QuestionnaireResponse,
  layout: DocumentFormLayout,
): DocumentFormValues {
  const byLinkId = new Map((response.item ?? []).map((item) => [item.linkId, item]));
  const values: DocumentFormValues = {};
  for (const field of layout.fields) {
    const answer = byLinkId.get(field.id)?.answer?.[0];
    if (!answer) continue;
    if (field.type === "checkbox") {
      values[field.id] = answer.valueCoding ? CHECKED_VALUE : "";
    } else {
      const text = answer.valueString ?? answer.valueDate ?? answer.valueCoding?.display ?? "";
      values[field.id] = field.type === "date" ? parseDateText(text) : text;
    }
  }
  return values;
}
