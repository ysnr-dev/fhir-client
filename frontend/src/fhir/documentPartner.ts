import { diffDays } from "../lib/dates";
import type { DocumentFormLayout, DocumentFormValues, DocumentReferralMode, PartnerFieldCode } from "./documentFormLayout";
import { organizationFieldValue } from "./organizationField";
import { organizationDisplayName, parseOrganization } from "./organizationHelpers";
import { COUNTER_REFERRAL_KIND, REFERRAL_KIND_OPTIONS, type ReferralFormValues, type ReferralRow } from "./referralHelpers";
import { referenceId } from "./shared";

// 様式文書の宛先(連携先)と、作成と同時に載せる紹介台帳(docs/document-template-design.md §7.7)。
//
// 宛先は「宛先」で選んだ連携先の医療機関。様式の項目には文字だけが入るので、どの医療機関かは回答の拡張に持つ。
// 台帳に載せる内容(plan)は「作成」「確認依頼」の確認で決める。拡張に残すのは作成前だけで、
// 作成したあとは台帳(ServiceRequest)が正になる。

export interface DocumentPartner {
  organizationId: string;
  organizationName: string;
  practitionerName: string;
  /** 返書で選んだ紹介受(ServiceRequest)の id。無ければ空。 */
  inboundId: string;
}

/** 紹介台帳に載せる内容。 */
export interface ReferralPlan {
  register: boolean;
  /** 紹介: 結び付ける既存の紹介(空なら新しく登録)。返書: 返書を記録する紹介受。 */
  referralId: string;
  /** 紹介: 紹介の区分。返書: 返書の区分。 */
  kind: string;
  practitionerName: string;
  departmentId: string;
  departmentName: string;
  plannedDate: string;
  purpose: string;
  /** 返書: 紹介受の受診日。 */
  visitDate: string;
}

export const RESPONSE_DOCUMENT_PARTNER_EXT_URL =
  "http://fhir-client.local/StructureDefinition/questionnaire-response-document-partner";

export function documentPartnerExtension(partner: DocumentPartner, plan: ReferralPlan | null): fhir4.Extension {
  const parts: fhir4.Extension[] = [
    {
      url: "organization",
      valueReference: { reference: `Organization/${partner.organizationId}`, display: partner.organizationName },
    },
  ];
  const text = (url: string, value: string) => {
    if (value.trim()) parts.push({ url, valueString: value.trim() });
  };
  const referral = (url: string, id: string) => {
    if (id) parts.push({ url, valueReference: { reference: `ServiceRequest/${id}` } });
  };
  text("practitioner", partner.practitionerName);
  referral("inbound", partner.inboundId);
  if (plan) {
    parts.push({ url: "register", valueBoolean: plan.register }, { url: "kind", valueCode: plan.kind });
    referral("referral", plan.referralId);
    text("referral-practitioner", plan.practitionerName);
    if (plan.departmentId) {
      parts.push({
        url: "department",
        valueReference: {
          reference: `Organization/${plan.departmentId}`,
          ...(plan.departmentName ? { display: plan.departmentName } : {}),
        },
      });
    }
    if (plan.plannedDate) parts.push({ url: "planned-date", valueDate: plan.plannedDate });
    text("purpose", plan.purpose);
    if (plan.visitDate) parts.push({ url: "visit-date", valueDate: plan.visitDate });
  }
  return { url: RESPONSE_DOCUMENT_PARTNER_EXT_URL, extension: parts };
}

function partsOf(response: fhir4.QuestionnaireResponse | undefined) {
  const parts = response?.extension?.find((e) => e.url === RESPONSE_DOCUMENT_PARTNER_EXT_URL)?.extension;
  return (url: string) => parts?.find((e) => e.url === url);
}

/** 回答に残した宛先。 */
export function documentPartnerOf(response: fhir4.QuestionnaireResponse | undefined): DocumentPartner | null {
  const part = partsOf(response);
  const organization = part("organization")?.valueReference;
  const organizationId = referenceId(organization?.reference);
  if (!organizationId) return null;
  return {
    organizationId,
    organizationName: organization?.display ?? "",
    practitionerName: part("practitioner")?.valueString ?? "",
    inboundId: referenceId(part("inbound")?.valueReference?.reference) ?? "",
  };
}

/** 作成前の回答に残した、紹介台帳に載せる内容。 */
export function referralPlanOf(response: fhir4.QuestionnaireResponse | undefined): ReferralPlan | null {
  const part = partsOf(response);
  const register = part("register")?.valueBoolean;
  if (register === undefined) return null;
  const department = part("department")?.valueReference;
  return {
    register,
    referralId: referenceId(part("referral")?.valueReference?.reference) ?? "",
    kind: part("kind")?.valueCode ?? "",
    practitionerName: part("referral-practitioner")?.valueString ?? "",
    departmentId: referenceId(department?.reference) ?? "",
    departmentName: department?.display ?? "",
    plannedDate: part("planned-date")?.valueDate ?? "",
    purpose: part("purpose")?.valueString ?? "",
    visitDate: part("visit-date")?.valueDate ?? "",
  };
}

/** 入力途中の控えから読んだ値が宛先の形か。 */
export function isDocumentPartner(value: unknown): value is DocumentPartner {
  if (typeof value !== "object" || value === null) return false;
  const partner = value as Partial<DocumentPartner>;
  return [partner.organizationId, partner.organizationName, partner.practitionerName, partner.inboundId].every(
    (item) => typeof item === "string",
  );
}

// ---- 様式の項目 ----

export function hasPartnerField(layout: DocumentFormLayout, code: PartnerFieldCode): boolean {
  return layout.fields.some((field) => field.partner_field === code);
}

/** 「宛先」を出す様式か(紹介目的は宛先の値ではない)。 */
export function hasPartnerFields(layout: DocumentFormLayout): boolean {
  return layout.fields.some((field) => field.partner_field && field.partner_field !== "purpose");
}

/** その内容を入れる項目の、いまの値(複数あれば最初の入力済みのもの)。 */
export function partnerFieldText(layout: DocumentFormLayout, values: DocumentFormValues, code: PartnerFieldCode): string {
  return (
    layout.fields
      .filter((field) => field.partner_field === code)
      .map((field) => (values[field.id] ?? "").trim())
      .find(Boolean) ?? ""
  );
}

/** 宛先を選んだときに項目へ入れる値。登録の無い内容は空にする(前の宛先の電話番号などを残さないため)。 */
export function partnerFieldValues(
  layout: DocumentFormLayout,
  organization: fhir4.Organization,
  { practitionerName, departmentName }: { practitionerName: string; departmentName: string },
): DocumentFormValues {
  const registered = parseOrganization(organization);
  const values: DocumentFormValues = {};
  for (const { id, partner_field: code } of layout.fields) {
    if (!code || code === "purpose") continue;
    if (code === "practitioner") values[id] = practitionerName.trim();
    else if (code === "department") values[id] = departmentName.trim();
    else if (code === "name") values[id] = organizationDisplayName(organization);
    else values[id] = organizationFieldValue(registered, code);
  }
  return values;
}

/**
 * いまの様式の宛先として使える連携先。医療機関名の欄を別の名称に書き換えたら、選んだ連携先とは
 * 見なさない(「御中」などを書き足すのはよい)。
 */
export function livePartner(
  partner: DocumentPartner | null,
  layout: DocumentFormLayout,
  values: DocumentFormValues,
): DocumentPartner | null {
  if (!partner || !hasPartnerField(layout, "name")) return partner;
  return partnerFieldText(layout, values, "name").includes(partner.organizationName) ? partner : null;
}

// ---- 紹介台帳 ----

/** 様式に入っている、台帳に写す内容。 */
export interface DocumentReferralForm {
  /** 診療日。 */
  date: string;
  practitionerName: string;
  purpose: string;
  departmentId: string;
  departmentName: string;
}

/** 台帳への登録を確かめる画面に出すもの。 */
export interface DocumentReferralStep {
  mode: DocumentReferralMode;
  partner: DocumentPartner;
  /** 紹介: 文書の付いていない同じ紹介先の紹介。返書: 同じ紹介元の紹介受。 */
  candidates: ReferralRow[];
  /** 作成済みの文書を直しているとき、もう結び付いている行。 */
  linked: ReferralRow | null;
  form: DocumentReferralForm;
  /** 新しく登録するときの区分。 */
  defaultKind: string;
  plan: ReferralPlan;
}

/** 先に台帳へ登録した紹介の文書とみなして、初めから選んでおく日数。離れた日の紹介は別の紹介のことが多い。 */
const RECENT_REFERRAL_DAYS = 14;

function emptyPlan(form: DocumentReferralForm, kind: string): ReferralPlan {
  return {
    register: true,
    referralId: "",
    kind,
    practitionerName: form.practitionerName,
    departmentId: form.departmentId,
    departmentName: form.departmentName,
    plannedDate: "",
    purpose: form.purpose,
    visitDate: "",
  };
}

/** 紹介の行を選んだときの内容。様式に書いた医師名・紹介目的を優先する。null なら新しく登録する。 */
export function outboundPlan(row: ReferralRow | null, form: DocumentReferralForm, defaultKind: string): ReferralPlan {
  const plan = emptyPlan(form, row?.kind || defaultKind);
  if (!row) return plan;
  return {
    ...plan,
    referralId: row.id,
    practitionerName: form.practitionerName || row.partnerPractitionerName,
    departmentId: row.departmentId || form.departmentId,
    departmentName: row.departmentId ? row.departmentName : form.departmentName,
    plannedDate: row.plannedDate,
    purpose: form.purpose || row.purpose,
  };
}

/** 紹介受の行を選んだときの返書の内容。最初の返書は受診報告、2 通目からは最終報告を初めに選んでおく。 */
export function replyPlan(row: ReferralRow, form: DocumentReferralForm): ReferralPlan {
  const plan = emptyPlan(form, row.replies.length > 0 ? "final-report" : "visit-report");
  const visited = row.visitDate || (row.plannedDate && row.plannedDate <= form.date ? row.plannedDate : "");
  return { ...plan, referralId: row.id, visitDate: visited };
}

/** 作成済みの文書を直しているときの、元の内容。 */
export interface OpenedDocumentReferral {
  documentId: string;
  partner: DocumentPartner | null;
  form: Pick<DocumentReferralForm, "date" | "practitionerName" | "purpose">;
}

/**
 * 保存の前に台帳への登録を確かめるか。確かめることが無ければ null。
 * 作成済みの文書は、台帳に写した内容(宛先・医師名・紹介目的・診療日)を直したときだけ確かめる。
 */
export function documentReferralStep(args: {
  mode: DocumentReferralMode | undefined;
  partner: DocumentPartner | null;
  rows: ReferralRow[];
  form: DocumentReferralForm;
  stored: ReferralPlan | null;
  opened?: OpenedDocumentReferral;
}): DocumentReferralStep | null {
  const { mode, partner, rows, form, stored, opened } = args;
  if (!mode || !partner) return null;
  const active = rows.filter((row) => row.status !== "revoked");
  const sameOrganization = active.filter((row) => row.partnerOrganizationId === partner.organizationId);
  const partnerChanged = !opened || opened.partner?.organizationId !== partner.organizationId;
  // 前に決めた内容のうち、様式にも書く欄は様式のいまの値にそろえる。
  const kept = (plan: ReferralPlan): ReferralPlan => ({
    ...plan,
    practitionerName: form.practitionerName || plan.practitionerName,
    purpose: form.purpose || plan.purpose,
  });

  if (mode === "outbound") {
    const defaultKind = sameOrganization.some((row) => row.direction === "inbound")
      ? COUNTER_REFERRAL_KIND
      : REFERRAL_KIND_OPTIONS.outbound[0].code;
    const linked =
      active.find((row) => row.direction === "outbound" && opened && row.documentId === opened.documentId) ?? null;
    const base = { mode, partner, form, defaultKind };
    if (linked && opened) {
      const practitionerEdited = partnerChanged || opened.form.practitionerName !== form.practitionerName;
      const purposeEdited = opened.form.purpose !== form.purpose;
      if (!practitionerEdited && !purposeEdited && opened.form.date === form.date) return null;
      // 今回直した欄だけ様式の値にし、台帳で直してあったほかの欄は残す。
      const plan: ReferralPlan = {
        ...outboundPlan(linked, form, defaultKind),
        practitionerName: practitionerEdited ? form.practitionerName : linked.partnerPractitionerName,
        purpose: purposeEdited ? form.purpose : linked.purpose,
      };
      return { ...base, candidates: [], linked, plan };
    }
    if (!partnerChanged) return null;
    const candidates = sameOrganization.filter((row) => row.direction === "outbound" && !row.documentId);
    if (stored && (!stored.referralId || candidates.some((row) => row.id === stored.referralId))) {
      return { ...base, candidates, linked: null, plan: kept(stored) };
    }
    const recent =
      candidates.find(
        (row) => row.status !== "completed" && Math.abs(diffDays(row.referralDate, form.date)) <= RECENT_REFERRAL_DAYS,
      ) ?? null;
    return { ...base, candidates, linked: null, plan: outboundPlan(recent, form, defaultKind) };
  }

  if (opened && !partnerChanged && opened.partner?.inboundId === partner.inboundId) return null;
  const linked =
    active.find((row) => opened && row.replies.some((reply) => reply.documentId === opened.documentId)) ?? null;
  const candidates = sameOrganization.filter(
    (row) => row.direction === "inbound" && (row.status !== "completed" || row.id === partner.inboundId),
  );
  const target =
    candidates.find((row) => row.id === stored?.referralId) ??
    candidates.find((row) => row.id === partner.inboundId) ??
    candidates[0];
  if (!target || target.id === linked?.id) return null;
  const plan = stored?.referralId === target.id ? stored : replyPlan(target, form);
  const recorded = linked?.replies.find((reply) => reply.documentId === opened?.documentId);
  return {
    mode,
    partner,
    candidates,
    linked,
    form,
    defaultKind: plan.kind,
    plan: recorded ? { ...plan, kind: recorded.kind } : plan,
  };
}

/** 台帳に書く紹介の内容。結び付ける行があれば、コメントなど確認の画面に無い項目はその行のまま残す。 */
export function referralFormValuesOf(args: {
  plan: ReferralPlan;
  partner: DocumentPartner;
  base: ReferralFormValues;
  /** 結び付ける行が無い(新しく登録する)か。 */
  created: boolean;
  date: string;
  /** 作成済みの文書を直しているときの、元の診療日。 */
  openedDate?: string;
  author: { practitionerId: string; display: string } | null;
  document: { id: string; title: string };
}): ReferralFormValues {
  const { plan, partner, base, created, date, openedDate, author, document } = args;
  // 紹介日は文書の診療日。先に登録してあった紹介の日付は、文書と同じ日にしてあったものだけ動かす。
  const followsDocument = created || (openedDate !== undefined && base.referralDate === openedDate);
  return {
    ...base,
    kind: plan.kind,
    referralDate: followsDocument ? date : base.referralDate,
    plannedDate: plan.plannedDate,
    partnerOrganizationId: partner.organizationId,
    partnerOrganizationName: partner.organizationName,
    partnerPractitionerName: plan.practitionerName,
    departmentId: plan.departmentId,
    departmentName: plan.departmentName,
    practitionerId: base.practitionerId || (author?.practitionerId ?? ""),
    practitionerName: base.practitionerId ? base.practitionerName : (author?.display ?? ""),
    purpose: plan.purpose,
    documentId: document.id,
    documentName: document.title,
  };
}
