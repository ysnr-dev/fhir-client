import { describe, expect, it } from "vitest";
import { normalizeLayout, validateLayout } from "./documentFormLayout";
import {
  documentPartnerExtension,
  documentPartnerOf,
  documentReferralStep,
  livePartner,
  partnerFieldValues,
  referralFormValuesOf,
  referralPlanOf,
  type DocumentPartner,
  type DocumentReferralForm,
} from "./documentPartner";
import {
  buildReferralBundle,
  buildReferralReplyBundle,
  buildReferralStatusBundle,
  emptyReferralForm,
  referralRowOf,
  withoutDocumentReply,
  withoutReferralDocument,
  type ReferralFormValues,
} from "./referralHelpers";

const field = (id: string, partner_field?: string) => ({
  id,
  type: "text",
  label: id,
  page: 1,
  x: 0,
  y: 0,
  w: 100,
  h: 20,
  font_size: 10,
  align: "left",
  partner_field,
});
const fields = [
  field("org", "name"),
  field("dept", "department"),
  field("doctor", "practitioner"),
  field("fax", "fax"),
  field("purpose", "purpose"),
  field("memo"),
];
const layout = normalizeLayout({ schema_version: 1, referral: "outbound", fields });

const partner: DocumentPartner = {
  organizationId: "o1",
  organizationName: "東病院",
  practitionerName: "山田 太郎",
  inboundId: "",
};
const form: DocumentReferralForm = {
  date: "2026-12-20",
  practitionerName: "山田 太郎",
  purpose: "精査",
  departmentId: "d1",
  departmentName: "内科",
};

function referral(id: string, patch: Partial<ReferralFormValues>): fhir4.ServiceRequest {
  const values = {
    ...emptyReferralForm(patch.direction ?? "outbound"),
    referralDate: "2026-12-01",
    partnerOrganizationId: "o1",
    partnerOrganizationName: "東病院",
    departmentId: "d2",
    departmentName: "外科",
    ...patch,
  };
  return { ...(buildReferralBundle(values, "p1").entry?.[0].resource as fhir4.ServiceRequest), id };
}
const rowsOf = (...items: fhir4.ServiceRequest[]) => items.map((sr) => referralRowOf(sr));
const step = (args: Partial<Parameters<typeof documentReferralStep>[0]>) =>
  documentReferralStep({ mode: "outbound", partner, rows: [], form, stored: null, ...args });

describe("様式の宛先", () => {
  it("登録の無い内容は空にし、紹介目的と宛先でない項目には触れない", () => {
    const organization: fhir4.Organization = { resourceType: "Organization", id: "o1", name: "東病院" };
    expect(partnerFieldValues(layout, organization, { practitionerName: "山田 太郎", departmentName: "" })).toEqual({
      org: "東病院",
      dept: "",
      doctor: "山田 太郎",
      fax: "",
    });
  });

  it("医療機関名を書き換えたら連携先とは見なさず、書き足しは許す", () => {
    expect(livePartner(partner, layout, { org: "東病院 御中" })).toBe(partner);
    expect(livePartner(partner, layout, { org: "西病院" })).toBeNull();
    expect(livePartner(partner, layout, {})).toBeNull();
  });

  it("回答の拡張に残した宛先と台帳の内容を読み戻す", () => {
    const plan = { ...step({})!.plan, plannedDate: "2027-01-10", referralId: "r1", register: false };
    const response = {
      resourceType: "QuestionnaireResponse",
      status: "in-progress",
      extension: [documentPartnerExtension({ ...partner, inboundId: "r9" }, plan)],
    } as fhir4.QuestionnaireResponse;
    expect(documentPartnerOf(response)).toEqual({ ...partner, inboundId: "r9" });
    expect(referralPlanOf(response)).toEqual(plan);
    expect(referralPlanOf({ ...response, extension: [documentPartnerExtension(partner, null)] })).toBeNull();
  });

  it("紹介台帳に載せる様式には医療機関名の項目が要る", () => {
    const page = { page_number: 1, content_type: "", byte_size: 1, width_px: 500, height_px: 500, width_pt: 1, height_pt: 1 };
    expect(validateLayout(layout, [page])).toBeNull();
    expect(validateLayout({ ...layout, fields: layout.fields.slice(1) }, [page])).toContain("医療機関名");
  });
});

describe("紹介台帳への登録の確認", () => {
  it("連携先でない宛先と、台帳に載せない様式では確かめない", () => {
    expect(step({ partner: null })).toBeNull();
    expect(step({ mode: undefined })).toBeNull();
  });

  it("新しい紹介として、様式の内容を初めに入れる", () => {
    const found = step({ rows: rowsOf(referral("other", { partnerOrganizationId: "o2" })) });
    expect(found?.candidates).toEqual([]);
    expect(found?.plan).toMatchObject({ register: true, referralId: "", kind: "referral", purpose: "精査", departmentId: "d1" });
  });

  it("紹介元だった医療機関への紹介は逆紹介を初めに選ぶ", () => {
    expect(step({ rows: rowsOf(referral("in", { direction: "inbound", kind: "visit" })) })?.plan.kind).toBe("counter-referral");
  });

  it("文書の付いていない同じ紹介先の紹介だけを結び付ける候補にする", () => {
    const found = step({
      rows: rowsOf(
        referral("linked", { documentId: "doc0" }),
        referral("waiting", { kind: "transfer", plannedDate: "2027-01-05", referralDate: "2026-12-10" }),
        buildReferralStatusBundle(referral("revoked", {}), "revoked").entry?.[0].resource as fhir4.ServiceRequest,
      ),
    });
    expect(found?.candidates.map((row) => row.id)).toEqual(["waiting"]);
    // 離れた日の紹介は候補に出すだけで、初めは新規にしておく。
    const old = step({ rows: rowsOf(referral("old", { referralDate: "2026-10-01" })) });
    expect(old?.candidates).toHaveLength(1);
    expect(old?.plan.referralId).toBe("");
    expect(found?.plan).toMatchObject({ referralId: "waiting", kind: "transfer", plannedDate: "2027-01-05", departmentId: "d2" });
  });

  it("確認依頼で決めた内容を残し、様式に書く欄はいまの値にそろえる", () => {
    const stored = { ...step({})!.plan, register: false, kind: "transfer", purpose: "前の目的" };
    expect(step({ stored })?.plan).toMatchObject({ register: false, kind: "transfer", purpose: "精査" });
  });

  it("作成済みの文書は、台帳に写した内容を直したときだけ確かめる", () => {
    const rows = rowsOf(referral("r1", { documentId: "doc1", kind: "transfer" }));
    const opened = { documentId: "doc1", partner, form };
    expect(step({ rows, opened })).toBeNull();
    const edited = step({ rows, opened, form: { ...form, purpose: "手術" } });
    expect(edited?.linked?.id).toBe("r1");
    expect(edited?.plan).toMatchObject({ referralId: "r1", kind: "transfer", purpose: "手術" });
    // 宛先を替えて医師名を空にしたら、前の医療機関の医師名は残さない。
    const moved = step({
      rows: rowsOf(referral("r1", { documentId: "doc1", partnerPractitionerName: "山田 太郎", purpose: "台帳で直した目的" })),
      opened,
      partner: { ...partner, organizationId: "o2" },
      form: { ...form, practitionerName: "" },
    });
    expect(moved?.plan).toMatchObject({ practitionerName: "", purpose: "台帳で直した目的" });
    // 載せないことにした文書は、宛先を替えたときだけもう一度確かめる。
    expect(step({ rows: [], opened, form: { ...form, purpose: "手術" } })).toBeNull();
    expect(step({ rows: [], opened: { ...opened, partner: { ...partner, organizationId: "o9" } } })).not.toBeNull();
  });

  it("返書は同じ紹介元の紹介受があるときだけ確かめる", () => {
    expect(step({ mode: "reply" })).toBeNull();
    const rows = rowsOf(
      referral("in1", { direction: "inbound", kind: "visit", plannedDate: "2026-12-05" }),
      referral("in2", { direction: "inbound", kind: "visit" }),
    );
    expect(step({ mode: "reply", rows })?.plan).toMatchObject({ referralId: "in1", kind: "visit-report", visitDate: "2026-12-05" });
    expect(step({ mode: "reply", rows, partner: { ...partner, inboundId: "in2" } })?.plan).toMatchObject({
      referralId: "in2",
      visitDate: "",
    });
  });
});

describe("台帳に書く内容", () => {
  const args = {
    plan: step({})!.plan,
    partner,
    date: "2026-12-20",
    author: { practitionerId: "me", display: "一郎" },
    document: { id: "urn:uuid:1", title: "提供書.pdf" },
  };

  it("新しい紹介は文書の診療日と作成者で登録する", () => {
    const values = referralFormValuesOf({ ...args, base: emptyReferralForm("outbound"), created: true });
    expect(values).toMatchObject({ referralDate: "2026-12-20", practitionerId: "me", documentId: "urn:uuid:1" });
    const sr = buildReferralBundle(values, "p1").entry?.[0].resource as fhir4.ServiceRequest;
    expect(sr.supportingInfo?.[0].reference).toBe("urn:uuid:1");
  });

  it("先にあった紹介は、紹介日・担当医・コメントを残す", () => {
    const base = { ...emptyReferralForm("outbound"), referralDate: "2026-12-01", practitionerId: "x", comment: "至急" };
    expect(referralFormValuesOf({ ...args, base, created: false })).toMatchObject({
      referralDate: "2026-12-01",
      practitionerId: "x",
      comment: "至急",
    });
    expect(referralFormValuesOf({ ...args, base, created: false, openedDate: "2026-12-01" }).referralDate).toBe("2026-12-20");
  });
});

describe("文書との結び付き", () => {
  const replied = buildReferralReplyBundle(
    referral("in1", { direction: "inbound", documentId: "letter" }),
    { date: "2026-12-20", kind: "final-report", note: "", documentId: "doc1", documentName: "返書.pdf" },
    null,
  ).entry?.[0].resource as fhir4.ServiceRequest;

  it("文書を消しても、紹介と返書の記録は残る", () => {
    const row = referralRowOf(withoutReferralDocument(replied, "doc1") as fhir4.ServiceRequest);
    expect(row).toMatchObject({ status: "completed", documentId: "letter" });
    expect(row.replies).toMatchObject([{ kind: "final-report", documentId: "" }]);
    expect(referralRowOf(withoutReferralDocument(replied, "letter") as fhir4.ServiceRequest).documentId).toBe("");
    expect(withoutReferralDocument(replied, "other")).toBeNull();
  });

  it("返書を別の紹介受へ移すと、元の紹介受は進行中に戻る", () => {
    const row = referralRowOf(withoutDocumentReply(replied, "doc1"));
    expect(row.replies).toEqual([]);
    expect(row.serviceRequest.status).toBe("active");
  });
});
