import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DocumentReferralMode } from "../../fhir/documentFormLayout";
import { referralFormValuesOf, type DocumentPartner, type ReferralPlan } from "../../fhir/documentPartner";
import { parsePatientFile, type PatientFile } from "../../fhir/patientFileHelpers";
import {
  buildReferralBundle,
  buildReferralReplyBundle,
  buildReferralReplyUndoBundle,
  buildReferralStatusBundle,
  buildReferralUpdateBundle,
  buildReferralVisitBundle,
  emptyReferralForm,
  REFERRAL_DIRECTION_SYSTEM,
  REFERRAL_ORDER_TYPE_TOKEN,
  referralFormOf,
  referralPutBundle,
  referralRowOf,
  validateReferralForm,
  withoutDocumentReply,
  withReferralReply,
  withReferralVisit,
  withoutReferralDocument,
  type ReferralDirection,
  type ReferralFormValues,
  type ReferralReplyInput,
  type ReferralRow,
} from "../../fhir/referralHelpers";
import { referenceId, resourcesOfType } from "../../fhir/shared";
import { postBundle, readResource, searchResource } from "../fhirClient";
import { searchAllPages, WORKLIST_PAGE } from "./core";
import { useOrderEnterer } from "./provenance";

// 地域連携の紹介台帳(docs/referral-design.md)。

export const REFERRAL_KEY = ["ServiceRequest", "search", "referral"];

/** 一覧は並べて見せるだけなので、上限で欠けたら知らせる。 */
const REFERRAL_LIST_MAX_PAGES = 2;
/** 集計は合計を出すので全件が要る。 */
const REFERRAL_STATS_MAX_PAGES = 10;

export type ReferralStatusFilter = "active" | "completed" | "revoked" | "";

export interface ReferralSearch {
  direction: ReferralDirection;
  /** 紹介日の範囲。 */
  from: string;
  to: string;
  status: ReferralStatusFilter;
  partnerOrganizationId: string;
  departmentId: string;
}

function directionToken(direction: ReferralDirection): string {
  return `${REFERRAL_DIRECTION_SYSTEM}|${direction}`;
}

function referralParams(search: ReferralSearch): URLSearchParams {
  const params = new URLSearchParams();
  // category を 2 回渡すと AND になる(種別 = 紹介、かつ向き)。
  params.append("category", REFERRAL_ORDER_TYPE_TOKEN);
  params.append("category", directionToken(search.direction));
  if (search.from) params.append("authoredon", `ge${search.from}`);
  if (search.to) params.append("authoredon", `le${search.to}`);
  if (search.status) params.set("status", search.status);
  if (search.partnerOrganizationId) {
    params.set(
      search.direction === "inbound" ? "requester" : "performer",
      `Organization/${search.partnerOrganizationId}`,
    );
  }
  if (search.departmentId) params.set("department", `Organization/${search.departmentId}`);
  return params;
}

function rowsOf(matches: fhir4.ServiceRequest[], bundles: fhir4.Bundle[]): ReferralRow[] {
  const patients = new Map<string, fhir4.Patient>();
  for (const bundle of bundles) {
    for (const patient of resourcesOfType<fhir4.Patient>(bundle, "Patient")) {
      if (patient.id) patients.set(patient.id, patient);
    }
  }
  return matches.map((sr) => referralRowOf(sr, patients.get(referenceId(sr.subject?.reference) ?? "")));
}

/** 紹介の一覧(紹介日の新しい順)。 */
export function useReferralRows(search: ReferralSearch) {
  return useQuery({
    queryKey: [...REFERRAL_KEY, "list", search],
    queryFn: async () => {
      const params = referralParams(search);
      params.set("_include", "ServiceRequest:subject");
      params.set("_sort", "-authoredon");
      const result = await searchAllPages<fhir4.ServiceRequest>("ServiceRequest", params, {
        page: WORKLIST_PAGE,
        maxPages: REFERRAL_LIST_MAX_PAGES,
        strict: true,
      });
      return { rows: rowsOf(result.matches, result.bundles), truncated: result.truncated };
    },
  });
}

/** 期間内の紹介受と紹介の全件(集計用)。 */
export function useReferralStatsRows(from: string, to: string, departmentId: string) {
  return useQuery({
    queryKey: [...REFERRAL_KEY, "stats", from, to, departmentId],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("category", REFERRAL_ORDER_TYPE_TOKEN);
      params.append("authoredon", `ge${from}`);
      params.append("authoredon", `le${to}`);
      params.set("status:not", "revoked");
      if (departmentId) params.set("department", `Organization/${departmentId}`);
      params.set("_elements", "status,category,subject,authoredOn,requester,performer,extension");
      const result = await searchAllPages<fhir4.ServiceRequest>("ServiceRequest", params, {
        page: WORKLIST_PAGE,
        maxPages: REFERRAL_STATS_MAX_PAGES,
        complete: true,
        strict: true,
      });
      return result.matches.map((sr) => referralRowOf(sr));
    },
    enabled: Boolean(from && to),
  });
}

function patientReferralParams(patientId: string): URLSearchParams {
  const params = new URLSearchParams();
  params.set("patient", `Patient/${patientId}`);
  params.set("category", REFERRAL_ORDER_TYPE_TOKEN);
  params.set("_sort", "-authoredon");
  return params;
}

/** 患者の紹介(紹介受・紹介とも、紹介日の新しい順)。 */
export function usePatientReferrals(patientId: string | undefined) {
  return useQuery({
    queryKey: [...REFERRAL_KEY, "patient", patientId],
    queryFn: async () => {
      const result = await searchAllPages<fhir4.ServiceRequest>(
        "ServiceRequest",
        patientReferralParams(patientId as string),
        { page: WORKLIST_PAGE, maxPages: 1, strict: true },
      );
      return { rows: result.matches.map((sr) => referralRowOf(sr)), truncated: result.truncated };
    },
    enabled: Boolean(patientId),
  });
}

const DOCUMENT_CANDIDATE_COUNT = 50;

/** 紹介状・提供書・返書として結び付ける候補(患者のファイルの新しい順)。 */
export function useReferralDocumentCandidates(patientId: string | undefined) {
  return useQuery({
    queryKey: ["DocumentReference", "search", "referral-candidates", patientId],
    queryFn: async (): Promise<PatientFile[]> => {
      const params = new URLSearchParams();
      params.set("patient", `Patient/${patientId}`);
      params.set("_sort", "-date");
      params.set("_count", String(DOCUMENT_CANDIDATE_COUNT));
      const { data } = await searchResource<fhir4.DocumentReference>("DocumentReference", params);
      return resourcesOfType<fhir4.DocumentReference>(data, "DocumentReference").map(parsePatientFile);
    },
    enabled: Boolean(patientId),
  });
}

function useReferralMutation<T>(build: (input: T) => fhir4.Bundle) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: T) => postBundle(build(input)),
    retry: false,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: REFERRAL_KEY }),
  });
}

export function useSaveReferral() {
  return useReferralMutation(
    ({ values, patientId, existing }: { values: ReferralFormValues; patientId: string; existing?: fhir4.ServiceRequest }) =>
      existing ? buildReferralUpdateBundle(values, patientId, existing) : buildReferralBundle(values, patientId),
  );
}

export function useRecordReferralVisit() {
  return useReferralMutation(({ row, visitDate }: { row: ReferralRow; visitDate: string }) =>
    buildReferralVisitBundle(row.serviceRequest, visitDate),
  );
}

export function useRecordReferralReply() {
  const enterer = useOrderEnterer();
  return useReferralMutation(({ row, input }: { row: ReferralRow; input: ReferralReplyInput }) =>
    buildReferralReplyBundle(row.serviceRequest, input, enterer),
  );
}

export function useUndoReferralReply() {
  return useReferralMutation((row: ReferralRow) => buildReferralReplyUndoBundle(row.serviceRequest));
}

export function useChangeReferralStatus() {
  return useReferralMutation(({ row, status }: { row: ReferralRow; status: "active" | "revoked" | "completed" }) =>
    buildReferralStatusBundle(row.serviceRequest, status),
  );
}

// ---- 様式文書との結び付き(docs/document-template-design.md §7.7) ----

export interface DocumentReferralArgs {
  mode: DocumentReferralMode;
  plan: ReferralPlan;
  partner: DocumentPartner;
  patientId: string;
  /** 文書の診療日。 */
  date: string;
  /** 紹介した自院の医師。返書では記録した人。 */
  author: { practitionerId: string; display: string } | null;
  /** 作成済みの文書を直しているとき、その文書の id と元の診療日。 */
  opened?: { documentId: string; date: string };
  /** 返書を別の紹介受に移すとき、いま記録のある紹介受の id。 */
  linkedId?: string;
}

/** 保存の直前に読み直す(画面を開いてから台帳が動いていても、いまの内容に重ねる)。 */
async function readReferral(id: string): Promise<fhir4.ServiceRequest> {
  return (await readResource<fhir4.ServiceRequest>("ServiceRequest", id)).data;
}

/** 文書と同じ transaction で書く、紹介台帳の entry。document.id は作る文書なら urn:uuid。 */
export async function documentReferralEntries(
  args: DocumentReferralArgs,
  document: { id: string; title: string },
): Promise<fhir4.BundleEntry[]> {
  const { mode, plan, partner, patientId, date, author, opened, linkedId } = args;
  if (!plan.register) return [];

  if (mode === "outbound") {
    const existing = plan.referralId ? await readReferral(plan.referralId) : undefined;
    const row = existing && referralRowOf(existing);
    if (row?.documentId && row.documentId !== opened?.documentId) {
      throw new Error("選んだ紹介には別の文書が結び付いています。画面を開き直してください。");
    }
    const values = referralFormValuesOf({
      plan,
      partner,
      base: row ? referralFormOf(row) : emptyReferralForm("outbound"),
      created: !row,
      date,
      openedDate: opened?.date,
      author,
      document,
    });
    const failure = validateReferralForm(values);
    if (failure) throw new Error(failure.message);
    const bundle = existing
      ? buildReferralUpdateBundle(values, patientId, existing)
      : buildReferralBundle(values, patientId);
    return bundle.entry ?? [];
  }

  if (!plan.referralId) return [];
  const [target, linked] = await Promise.all([
    readReferral(plan.referralId),
    linkedId ? readReferral(linkedId) : undefined,
  ]);
  const visited = plan.visitDate ? withReferralVisit(target, plan.visitDate) : target;
  const replied = withReferralReply(
    visited,
    { date, kind: plan.kind, note: "", documentId: document.id, documentName: document.title },
    author,
  );
  return [
    ...(referralPutBundle(replied).entry ?? []),
    ...(linked && opened ? (referralPutBundle(withoutDocumentReply(linked, opened.documentId)).entry ?? []) : []),
  ];
}

/** 文書を消すときに、紹介台帳からその文書との結び付きだけを外す entry(紹介と返書の記録は残す)。 */
export async function referralUnlinkEntries(patientId: string, documentId: string): Promise<fhir4.BundleEntry[]> {
  const { matches } = await searchAllPages<fhir4.ServiceRequest>("ServiceRequest", patientReferralParams(patientId), {
    page: WORKLIST_PAGE,
    maxPages: 1,
    complete: true,
    strict: true,
  });
  return matches.flatMap((sr) => {
    const unlinked = withoutReferralDocument(sr, documentId);
    return unlinked ? (referralPutBundle(unlinked).entry ?? []) : [];
  });
}
