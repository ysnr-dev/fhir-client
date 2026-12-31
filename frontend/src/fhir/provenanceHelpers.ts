import { nowFhirDateTime } from "../lib/dates";
import {
  ADVISORY_OVERRIDE_REASON_SYSTEM,
  type AdvisoryOverride,
  overrideReasonText,
} from "./advisoryHelpers";
import type { TraineeLevel } from "./practitionerHelpers";
import { resourcesOfType } from "./shared";

// オーダーの来歴(Provenance)。「誰が入力し、誰の指示によるものか、指示医師が確認したか」を、
// オーダー本体を書き換えずに残す。医師以外のログインは代行入力になり(orderContext.ts 冒頭)、
// その場合入力した本人と指示医師が別人になる。
//
//   activity  CREATE(登録) / UPDATE(編集) / CANCEL(中止) …。1 回の操作 = 1 件
//   agent[0]  type = author    who = 指示医師(オーダーの requester)
//   agent[1]  type = enterer   who = 入力した本人  onBehalfOf = 指示医師
//   agent[2]  type = verifier  who = 承認した医師(承認後に足す)
//   signature 承認の電子署名(誰が・いつ。暗号署名ではなく操作の記録)
//
// 承認が要るのは「入力者 ≠ 指示医師」の活動だけ。医師本人が入力・編集した活動は承認不要
// (自分の入力を自分で確認する意味が無い)。承認は活動ごとに付くので、承認済みのオーダーを
// 代行者が編集すると、その編集ぶんだけがまた承認待ちになる。
const AGENT_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/provenance-participant-type";
const ACTIVITY_SYSTEM = "http://terminology.hl7.org/CodeSystem/v3-DataOperation";
/** 独自の活動。警告を無視して登録した(docs/advisory-design.md §2.8)。 */
export const ADVISORY_ACTIVITY_SYSTEM = "http://fhir-client.local/CodeSystem/provenance-activity";
const ADVISORY_OVERRIDE_ACTIVITY = "override";
// ASTM E1762 の署名種別。承認(内容を確認した)は Verification Signature。
const SIGNATURE_TYPE_SYSTEM = "urn:iso-astm:E1762-95:2013";
const VERIFICATION_SIGNATURE = { code: "1.2.840.10065.1.12.1.5", display: "Verification Signature" };

const AUTHOR = "author";
const ENTERER = "enterer";
const VERIFIER = "verifier";

/**
 * 活動の種類。すべて v3-DataOperation の語彙。
 *
 * 登録・編集はオーダー本体を書く操作、それ以外は**進捗(Task)や状態だけを書き換える操作**で、
 * オーダーの内容は変わらない(中止・完了・休止・再開・中止取消)。後者も指示の一部なので、
 * 代行で行われたら指示医師の承認待ちに並べる(`buildActivityProvenanceEntry`)。
 *
 * NULLIFY は部門が付けた実施の記録を取り消す訂正(実施取消)。指示は変わらないので承認の対象に
 * しない(`buildPerformUndoProvenanceEntry`)。
 */
export type OrderActivity =
  | "CREATE"
  | "UPDATE"
  | "CANCEL"
  | "REACTIVATE"
  | "COMPLETE"
  | "SUSPEND"
  | "RESUME"
  | "NULLIFY";

const ORDER_ACTIVITY_LABELS: Record<OrderActivity, string> = {
  CREATE: "登録",
  UPDATE: "編集",
  CANCEL: "中止",
  REACTIVATE: "中止取消",
  COMPLETE: "完了",
  SUSPEND: "休止",
  RESUME: "再開",
  NULLIFY: "実施取消",
};

export function orderActivityLabel(activity: OrderActivity): string {
  return ORDER_ACTIVITY_LABELS[activity];
}

/** 研修医・学生が author の活動に付ける印(agent.role)。指導医のカウンターサインの対象。 */
export const TRAINEE_ROLE_SYSTEM = "http://fhir-client.local/CodeSystem/trainee-level";

/** 代行入力・承認を記録する相手。ログイン中の医療従事者。 */
export interface OrderEnterer {
  practitionerId: string;
  display: string;
  /** 研修医・学生なら区分。自分のオーダーが指導医のカウンターサイン待ちになる。 */
  traineeLevel?: TraineeLevel | "";
  /** 研修医として仰ぐ指導医。承認待ちの通知の宛先になる。 */
  supervisors?: { practitionerId: string; display: string }[];
}

function agentType(code: string): fhir4.CodeableConcept {
  return { coding: [{ system: AGENT_TYPE_SYSTEM, code }] };
}

function agentOfType(provenance: fhir4.Provenance, code: string): fhir4.ProvenanceAgent | undefined {
  return provenance.agent?.find((agent) =>
    agent.type?.coding?.some((coding) => coding.system === AGENT_TYPE_SYSTEM && coding.code === code),
  );
}

function agentName(agent: fhir4.ProvenanceAgent | undefined): string {
  return agent?.who?.display || agent?.who?.reference || "";
}

/** 活動の種類。activity を持たない来歴は登録とみなす。 */
export function provenanceActivity(provenance: fhir4.Provenance): OrderActivity {
  const code = provenance.activity?.coding?.find((c) => c.system === ACTIVITY_SYSTEM)?.code ?? "";
  return code in ORDER_ACTIVITY_LABELS ? (code as OrderActivity) : "CREATE";
}

/** その活動が代行(入力者 ≠ 指示医師)か。どちらかが欠けていれば判定できないので false。 */
export function isProxyProvenance(provenance: fhir4.Provenance): boolean {
  const enterer = agentOfType(provenance, ENTERER)?.who?.reference;
  const author = agentOfType(provenance, AUTHOR)?.who?.reference;
  return Boolean(enterer && author && enterer !== author);
}

export function isVerifiedProvenance(provenance: fhir4.Provenance): boolean {
  return Boolean(agentOfType(provenance, VERIFIER));
}

/** 研修医・学生が自分の指示として行った活動か(author に研修区分の role が付いている)。 */
export function isTraineeProvenance(provenance: fhir4.Provenance): boolean {
  return Boolean(
    agentOfType(provenance, AUTHOR)?.role?.some((role) =>
      role.coding?.some((coding) => coding.system === TRAINEE_ROLE_SYSTEM),
    ),
  );
}

/** 承認(確認)が要る活動か。代行か研修医のもの。 */
export function requiresApproval(provenance: fhir4.Provenance): boolean {
  return isProxyProvenance(provenance) || isTraineeProvenance(provenance);
}

/** 承認待ちの活動か。代行か研修医の活動で、まだ承認されていないもの。 */
export function needsApproval(provenance: fhir4.Provenance): boolean {
  return requiresApproval(provenance) && !isVerifiedProvenance(provenance);
}

/** 指示医師(author)の Practitioner 参照。承認できるのはこの人だけ。 */
export function provenanceAuthorReference(provenance: fhir4.Provenance): string | undefined {
  return agentOfType(provenance, AUTHOR)?.who?.reference;
}

/** Bundle の entry が指す参照。新規は fullUrl(urn:uuid:)、更新は PUT 先。 */
function entryReference(entry: fhir4.BundleEntry): string | undefined {
  if (entry.request?.method === "DELETE") return undefined;
  if (entry.fullUrl) return entry.fullUrl;
  return entry.request?.method === "PUT" ? entry.request.url : undefined;
}

/**
 * オーダーのヘッダかどうか。検体検査などの明細 ServiceRequest は basedOn でヘッダを指す
 * ので、basedOn を持たない ServiceRequest がヘッダ(注射の連日オーダーは日ごとに
 * ヘッダが並ぶ。他科依頼はテンプレート回答の entry がヘッダより前に積まれる)。
 */
export function isHeaderEntry(entry: fhir4.BundleEntry): entry is fhir4.BundleEntry & {
  resource: fhir4.ServiceRequest;
} {
  const resource = entry.resource;
  return resource?.resourceType === "ServiceRequest" && !(resource as fhir4.ServiceRequest).basedOn?.length;
}

/**
 * 登録・編集の Bundle に添える Provenance の entry。対象が取れなければ null(付けない)。
 *
 * target はオーダーのヘッダ(全部)と、同じ Bundle の MedicationRequest(処方・注射の明細)。
 * 検体検査などの明細 ServiceRequest は 1 オーダーで 20 件以上になりうるので入れない
 * (ヘッダから辿れる)。activity はヘッダが POST なら登録、PUT なら編集。
 */
export function buildOrderProvenanceEntry(
  bundle: fhir4.Bundle,
  enterer: OrderEnterer,
): fhir4.BundleEntry | null {
  const found = orderProvenanceTargets(bundle);
  if (!found) return null;
  const activity: OrderActivity = found.header.request?.method === "PUT" ? "UPDATE" : "CREATE";
  return provenanceEntry(found.targets, found.requester, activity, enterer);
}

/** 依頼医師(requester)を持たないオーダーのヘッダを書こうとしているか。 */
export function hasOrderWithoutRequester(bundle: fhir4.Bundle): boolean {
  return (bundle.entry ?? []).some((entry) => isHeaderEntry(entry) && !entry.resource.requester?.reference);
}

/**
 * 登録・編集の Bundle で来歴の target にするもの(ヘッダ全部と MedicationRequest)と、
 * ヘッダに保存される指示医師。削除だけの Bundle や requester の無いオーダーは null。
 */
export function orderProvenanceTargets(
  bundle: fhir4.Bundle,
): { header: fhir4.BundleEntry; targets: string[]; requester: fhir4.Reference } | null {
  const entries = bundle.entry ?? [];
  const headers = entries.filter(isHeaderEntry);
  const header = headers[0];
  // 削除だけの Bundle はヘッダの resource を持たない。
  if (!header) return null;

  const targets: string[] = [];
  for (const entry of entries) {
    if (!isHeaderEntry(entry) && entry.resource?.resourceType !== "MedicationRequest") continue;
    const reference = entryReference(entry);
    if (reference) targets.push(reference);
  }
  if (targets.length === 0) return null;

  // 指示医師はオーダーに実際に保存される requester をそのまま写す(OrderContext を読み直すと
  // 保存値と食い違いうる)。requester が無いオーダーは代行かどうかを判定できないので付けない。
  const requester = header.resource.requester;
  if (!requester?.reference) return null;

  return { header, targets, requester };
}

/**
 * 警告を無視して登録した来歴(docs/advisory-design.md §2.8)。登録の来歴とは別の 1 件で、
 * target は同じ、agent は無視した本人(入力者)だけ。指示医師を author に入れると代行の活動と
 * 見分けがつかなくなる(承認待ちに並ぶ)ので入れない。reason に無視 1 件ずつの理由を積む。
 */
export function buildAdvisoryOverrideProvenanceEntry(
  bundle: fhir4.Bundle,
  enterer: OrderEnterer,
  overrides: AdvisoryOverride[],
): fhir4.BundleEntry | null {
  const found = orderProvenanceTargets(bundle);
  if (!found || overrides.length === 0) return null;
  const provenance: fhir4.Provenance = {
    resourceType: "Provenance",
    target: found.targets.map((reference) => ({ reference })),
    recorded: nowFhirDateTime(),
    activity: {
      coding: [{ system: ADVISORY_ACTIVITY_SYSTEM, code: ADVISORY_OVERRIDE_ACTIVITY, display: "警告の確認" }],
    },
    reason: overrides.map((override) => ({
      coding: [
        {
          system: override.reasonSystem ?? ADVISORY_OVERRIDE_REASON_SYSTEM,
          code: override.reasonCode,
          display: override.reasonName,
        },
      ],
      text: overrideReasonText(override),
    })),
    agent: [
      {
        type: agentType(ENTERER),
        who: { reference: `Practitioner/${enterer.practitionerId}`, display: enterer.display || undefined },
      },
    ],
  };
  return { fullUrl: `urn:uuid:${crypto.randomUUID()}`, resource: provenance, request: { method: "POST", url: "Provenance" } };
}

/**
 * オーダー 1 件ぶんの Bundle に、警告を無視した来歴を添える。複数のオーダーを束ねて登録するときに
 * 束ねる前に使い、来歴の target を警告の出たオーダーだけにする。
 */
export function withAdvisoryOverrides(
  bundle: fhir4.Bundle,
  enterer: OrderEnterer | null,
  overrides: AdvisoryOverride[],
): fhir4.Bundle {
  const entry = enterer ? buildAdvisoryOverrideProvenanceEntry(bundle, enterer, overrides) : null;
  return entry ? { ...bundle, entry: [...(bundle.entry ?? []), entry] } : bundle;
}

export function isAdvisoryOverrideProvenance(provenance: fhir4.Provenance): boolean {
  return Boolean(
    provenance.activity?.coding?.some(
      (coding) => coding.system === ADVISORY_ACTIVITY_SYSTEM && coding.code === ADVISORY_OVERRIDE_ACTIVITY,
    ),
  );
}

/** 詳細画面に出す「警告の確認」。誰が・いつ・どの警告をどの理由で無視したか。 */
export interface AdvisoryOverrideRecord extends ProvenanceActor {
  reasons: { reason: string; text: string }[];
}

export function advisoryOverridesOf(provenances: fhir4.Provenance[]): AdvisoryOverrideRecord[] {
  return provenances
    .filter(isAdvisoryOverrideProvenance)
    .sort(byRecorded)
    .map((provenance) => ({
      name: agentName(agentOfType(provenance, ENTERER)),
      at: provenance.recorded ?? "",
      reasons: (provenance.reason ?? []).map((reason) => ({
        reason: reason.coding?.[0]?.display || reason.coding?.[0]?.code || "",
        text: reason.text ?? "",
      })),
    }));
}

/**
 * 進捗や状態だけを書き換える活動(中止・完了・休止・再開・中止取消)の来歴。
 *
 * こうした操作の Bundle は Task やヘッダの状態しか持たず、`buildOrderProvenanceEntry` が
 * 見る「登録・編集されたヘッダ」が無い。そこで**対象のオーダー(ServiceRequest)を呼ぶ側が渡す**
 * (通知の Task も患者・種別をそこから組むので、参照ではなくリソースを受け取る)。
 * target がオーダーであることは承認待ち一覧の前提でもある(行はオーダーから組む)。
 * 指示医師はオーダーに保存済みの requester をそのまま使う(登録・編集と同じ)。
 */
export function buildActivityProvenanceEntry(
  orders: fhir4.ServiceRequest[],
  activity: OrderActivity,
  enterer: OrderEnterer,
): fhir4.BundleEntry | null {
  const targets = orders.map((order) => `ServiceRequest/${order.id}`);
  const requester = orders[0]?.requester;
  if (targets.length === 0 || !requester?.reference) return null;
  return provenanceEntry(targets, requester, activity, enterer);
}

/**
 * 実施取消(実施済を 1 つ前へ戻し、実施記録を消す訂正)の来歴。取り消した本人を author にする。
 * 部門が自分の記録を直す操作で、指示医師の指示は変わらないので、承認待ちにも
 * カウンターサインの対象にもならない形で残す。
 */
export function buildPerformUndoProvenanceEntry(
  order: fhir4.ServiceRequest,
  enterer: OrderEnterer,
): fhir4.BundleEntry | null {
  if (!order.id) return null;
  const who = { reference: `Practitioner/${enterer.practitionerId}`, display: enterer.display || undefined };
  return provenanceEntry([`ServiceRequest/${order.id}`], who, "NULLIFY", { ...enterer, traineeLevel: "" });
}

/**
 * 実施記録の訂正の来歴。対象は直した記録(Procedure)で、直した本人を author にする。施用した人は
 * 記録の performer に残るので、直した人はここにだけ残る。承認の対象にしないのは実施取消と同じ。
 */
export function buildPerformCorrectionProvenanceEntry(procedureId: string, enterer: OrderEnterer): fhir4.BundleEntry {
  const who = { reference: `Practitioner/${enterer.practitionerId}`, display: enterer.display || undefined };
  return provenanceEntry([`Procedure/${procedureId}`], who, "UPDATE", { ...enterer, traineeLevel: "" });
}

/**
 * クリニカルパスの適用の来歴。対象は適用の CarePlan(木の根)だけで、病日以下の CarePlan と
 * タスクの Procedure は根から辿れるので入れない(検体検査の明細を入れないのと同じ理由)。
 * 指示医師はオーダーのヘッダを持たないので呼ぶ側が渡す(OrderContext の依頼医師)。
 */
export function buildPathwayApplyProvenanceEntry(
  applyFullUrl: string,
  requester: fhir4.Reference,
  enterer: OrderEnterer,
): fhir4.BundleEntry {
  return provenanceEntry([applyFullUrl], requester, "CREATE", enterer);
}

/**
 * 診療記録・文書の代行入力の来歴。対象は記録(Composition)か、文書(DocumentReference)とその回答
 * (QuestionnaireResponse)で、指示医師は記録・文書の作成者。ここは「誰が入力したか」の記録で、承認は記録の署名
 * (countersignHelpers の attester)や文書の確認(documentReviewHelpers)の側に持つ。
 */
export function buildNoteProvenanceEntry(
  targetReference: string,
  author: fhir4.Reference,
  activity: "CREATE" | "UPDATE",
  enterer: OrderEnterer,
  /** 編集のもとにした版(meta.versionId)。変更履歴が次の版の編集者として読む。 */
  baseVersionId?: string,
): fhir4.BundleEntry {
  const entry = provenanceEntry([targetReference], author, activity, enterer);
  if (baseVersionId) {
    (entry.resource as fhir4.Provenance).entity = [
      { role: "revision", what: { reference: `${targetReference}/_history/${baseVersionId}` } },
    ];
  }
  return entry;
}

/**
 * 診療記録の版ごとの編集者。対象の参照("Composition/abc")→ 版番号 → 氏名。
 *
 * 登録・編集の来歴は中継が書き込みごとに添える(backend の FhirEditProvenance。代行入力だけは
 * buildNoteProvenanceEntry)。登録は第 1 版、編集はもとにした版(entity の revision)の次の版を書いた
 * 記録として読む。来歴の無い版・もとの版が分からない編集は入らない。
 */
export function noteEditorsByTarget(provenances: fhir4.Provenance[]): Map<string, Map<string, string>> {
  const result = new Map<string, Map<string, string>>();
  for (const provenance of provenances) {
    const name = agentName(agentOfType(provenance, ENTERER));
    const code = provenance.activity?.coding?.find((c) => c.system === ACTIVITY_SYSTEM)?.code;
    if (!name || (code !== "CREATE" && code !== "UPDATE")) continue;
    for (const { reference } of provenance.target ?? []) {
      if (!reference) continue;
      const version = code === "CREATE" ? "1" : revisedVersion(provenance, reference);
      if (!version) continue;
      const editors = result.get(reference) ?? new Map<string, string>();
      result.set(reference, editors.set(version, name));
    }
  }
  return result;
}

/** 編集でできた版。もとにした版の次の番号(上流の版は 1 ずつ進む)。 */
function revisedVersion(provenance: fhir4.Provenance, reference: string): string | null {
  const prefix = `${reference}/_history/`;
  const base = provenance.entity
    ?.find((entity) => entity.role === "revision" && entity.what?.reference?.startsWith(prefix))
    ?.what?.reference?.slice(prefix.length);
  return base && /^\d+$/.test(base) ? String(Number(base) + 1) : null;
}

/** 最後の活動の入力者。代行入力の記録の差戻し先。 */
export function lastEntererReference(provenances: fhir4.Provenance[]): fhir4.Reference | undefined {
  const sorted = provenances
    .filter((p) => !isAdvisoryOverrideProvenance(p) && !isDeleteProvenance(p))
    .sort(byRecorded);
  const last = sorted[sorted.length - 1];
  return last ? agentOfType(last, ENTERER)?.who : undefined;
}

function provenanceEntry(
  targets: string[],
  requester: fhir4.Reference,
  activity: OrderActivity,
  enterer: OrderEnterer,
): fhir4.BundleEntry {
  // 研修医・学生が自分を指示医師として入れた活動には author に研修区分を付ける(指導医の
  // カウンターサインの対象)。代行入力(入力者 ≠ 指示医師)では付けない。
  const trainee =
    enterer.traineeLevel && requester.reference === `Practitioner/${enterer.practitionerId}`
      ? enterer.traineeLevel
      : "";
  const provenance: fhir4.Provenance = {
    resourceType: "Provenance",
    target: targets.map((reference) => ({ reference })),
    recorded: nowFhirDateTime(),
    activity: { coding: [{ system: ACTIVITY_SYSTEM, code: activity }] },
    agent: [
      {
        type: agentType(AUTHOR),
        who: requester,
        ...(trainee ? { role: [{ coding: [{ system: TRAINEE_ROLE_SYSTEM, code: trainee }] }] } : {}),
      },
      {
        type: agentType(ENTERER),
        // 氏名は保存時に display へ焼き付ける(この codebase は表示時に Practitioner を
        // 引き直さない。診療記録の作成者と同じ)。
        who: { reference: `Practitioner/${enterer.practitionerId}`, display: enterer.display || undefined },
        onBehalfOf: requester,
      },
    ],
  };

  return { fullUrl: `urn:uuid:${crypto.randomUUID()}`, resource: provenance, request: { method: "POST", url: "Provenance" } };
}

/**
 * 検査結果の確認(既読)の来歴。対象 1 件につき 1 操作 = 1 件を新しく作る。
 *
 * オーダーの承認と違い、直す対象の活動がありません(誰かの入力を承認するのではなく、
 * 出来上がった結果を読んだという記録)。agent は verifier だけで activity は持たず、
 * 署名だけが「誰がいつ読んだか」を表します。
 */
export function buildReviewProvenance(
  targetReference: string,
  reviewer: OrderEnterer,
  when: string = nowFhirDateTime(),
): fhir4.Provenance {
  const who: fhir4.Reference = {
    reference: `Practitioner/${reviewer.practitionerId}`,
    display: reviewer.display || undefined,
  };
  return {
    resourceType: "Provenance",
    target: [{ reference: targetReference }],
    recorded: when,
    agent: [{ type: agentType(VERIFIER), who }],
    signature: [{ type: [{ system: SIGNATURE_TYPE_SYSTEM, ...VERIFICATION_SIGNATURE }], when, who }],
  };
}

/** 確認の来歴の transaction entry。 */
export function reviewProvenanceEntry(provenance: fhir4.Provenance): fhir4.BundleEntry {
  return { resource: provenance, request: { method: "POST", url: "Provenance" } };
}

/** 最後の確認。誰がいつ読んだか。一度も確認されていなければ null。 */
export function latestReview(provenances: fhir4.Provenance[]): ProvenanceActor | null {
  const reviews = provenances.filter(isVerifiedProvenance).sort(byRecorded);
  const last = reviews[reviews.length - 1];
  if (!last) return null;
  const signature = last.signature?.[last.signature.length - 1];
  return {
    name: agentName(agentOfType(last, VERIFIER)),
    at: signature?.when ?? last.recorded ?? "",
  };
}

/**
 * 承認。verifier の agent と署名を足した Provenance を返す(元は変えない)。
 * 署名は「誰がいつ確認したか」の記録で、data(暗号署名)は持たない。
 */
export function buildApprovedProvenance(
  provenance: fhir4.Provenance,
  verifier: OrderEnterer,
  when: string = nowFhirDateTime(),
): fhir4.Provenance {
  const who: fhir4.Reference = {
    reference: `Practitioner/${verifier.practitionerId}`,
    display: verifier.display || undefined,
  };
  return {
    ...provenance,
    agent: [...(provenance.agent ?? []), { type: agentType(VERIFIER), who }],
    signature: [
      ...(provenance.signature ?? []),
      { type: [{ system: SIGNATURE_TYPE_SYSTEM, ...VERIFICATION_SIGNATURE }], when, who },
    ],
  };
}

/** 承認の transaction entry(PUT)。 */
export function approvalBundleEntry(approved: fhir4.Provenance): fhir4.BundleEntry {
  return { resource: approved, request: { method: "PUT", url: `Provenance/${approved.id}` } };
}

// ---- 詳細画面向けの要約 ----

export interface ProvenanceActor {
  name: string;
  /** その活動(または承認)の日時。 */
  at: string;
}

export interface OrderProvenanceSummary {
  /** 登録が代行だったとき、その入力者と指示医師。医師本人の登録なら null。 */
  proxyEntry: { entererName: string; authorName: string } | null;
  /** 登録より後の活動があれば最後のもの(編集・中止・完了…)。誰が・いつ・何を。 */
  lastUpdate: (ProvenanceActor & { activity: OrderActivity }) | null;
  /** 承認待ちの活動。空なら承認は不要か済んでいる。 */
  pending: fhir4.Provenance[];
  /** 最後の承認。承認が要る活動が一つも無ければ null。 */
  approval: ProvenanceActor | null;
  /** 指示医師の Practitioner 参照。代行の承認はこの人、研修医の活動はこの人の指導医が行う。 */
  authorReference: string | undefined;
  /** 研修医・学生の活動を含む(指導医のカウンターサインの対象)。 */
  traineeAuthor: boolean;
}

function byRecorded(a: fhir4.Provenance, b: fhir4.Provenance): number {
  return (a.recorded ?? "").localeCompare(b.recorded ?? "");
}

export function summarizeOrderProvenance(provenances: fhir4.Provenance[]): OrderProvenanceSummary {
  // 警告の確認は登録・編集の活動ではないので要約から外す(`advisoryOverridesOf` で別に出す)。
  const sorted = provenances.filter((p) => !isAdvisoryOverrideProvenance(p)).sort(byRecorded);
  const creation = sorted.find((p) => provenanceActivity(p) === "CREATE") ?? sorted[0];
  // 登録より後の活動(編集・中止・完了・休止・再開)。最後の 1 件を出す。
  const updates = sorted.filter((p) => provenanceActivity(p) !== "CREATE");
  const lastUpdateProvenance = updates[updates.length - 1];

  const proxyEntry =
    creation && isProxyProvenance(creation)
      ? {
          entererName: agentName(agentOfType(creation, ENTERER)),
          authorName: agentName(agentOfType(creation, AUTHOR)),
        }
      : null;

  const lastUpdate = lastUpdateProvenance
    ? {
        name: agentName(agentOfType(lastUpdateProvenance, ENTERER)),
        at: lastUpdateProvenance.recorded ?? "",
        activity: provenanceActivity(lastUpdateProvenance),
      }
    : null;

  const pending = sorted.filter(needsApproval);
  const verified = sorted.filter((p) => requiresApproval(p) && isVerifiedProvenance(p));
  const lastVerified = verified[verified.length - 1];
  const lastSignature = lastVerified?.signature?.[lastVerified.signature.length - 1];
  const approval = lastVerified
    ? { name: agentName(agentOfType(lastVerified, VERIFIER)), at: lastSignature?.when ?? lastVerified.recorded ?? "" }
    : null;

  return {
    proxyEntry,
    lastUpdate,
    pending,
    approval,
    authorReference: creation ? provenanceAuthorReference(creation) : undefined,
    traineeAuthor: sorted.some(isTraineeProvenance),
  };
}

/**
 * 代行入力した人の氏名を、対象の参照("Composition/abc")ごとに引けるようにする。
 * 登録・編集のうち最後の代行の活動の入力者で、代行の活動が無い対象は入らない。
 */
export function proxyEntererNamesByTarget(provenances: fhir4.Provenance[]): Map<string, string> {
  const result = new Map<string, string>();
  const entries = provenances
    .filter((p) => !isAdvisoryOverrideProvenance(p) && !isDeleteProvenance(p))
    .filter((p) => ["CREATE", "UPDATE"].includes(provenanceActivity(p)) && isProxyProvenance(p))
    .sort(byRecorded);
  for (const provenance of entries) {
    const name = agentName(agentOfType(provenance, ENTERER));
    if (!name) continue;
    for (const target of provenance.target ?? []) {
      if (target.reference) result.set(target.reference, name);
    }
  }
  return result;
}

/** 検索結果の Bundle から Provenance だけを取り出す。 */
export function provenancesOf(bundle: fhir4.Bundle | undefined): fhir4.Provenance[] {
  return resourcesOfType<fhir4.Provenance>(bundle, "Provenance");
}

// ---- 削除の記録 ----

/** 誰が・いつ・なぜ消したか。backend の中継が削除の transaction に来歴として添える(FhirDeleteProvenance)。 */
export interface DeleteRecord extends ProvenanceActor {
  reason: string;
}

export function isDeleteProvenance(provenance: fhir4.Provenance): boolean {
  return Boolean(
    provenance.activity?.coding?.some((coding) => coding.system === ACTIVITY_SYSTEM && coding.code === "DELETE"),
  );
}

/** 削除の来歴を、消されたリソースの参照("Composition/abc")ごとに引けるようにする。 */
export function deleteRecordsByTarget(provenances: fhir4.Provenance[]): Map<string, DeleteRecord> {
  const result = new Map<string, DeleteRecord>();
  for (const provenance of provenances.filter(isDeleteProvenance).sort(byRecorded)) {
    const record: DeleteRecord = {
      name: agentName(agentOfType(provenance, ENTERER)),
      at: provenance.recorded ?? "",
      reason: provenance.reason?.map((reason) => reason.text ?? "").filter(Boolean).join("、") ?? "",
    };
    for (const target of provenance.target ?? []) {
      if (target.reference) result.set(target.reference, record);
    }
  }
  return result;
}
