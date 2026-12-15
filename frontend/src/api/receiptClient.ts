// レセコン連携の API クライアント。
//
// 患者・保険・受付はレセコンが正本でカルテへ取り込まれ、カルテからは
// 病名と診療行為(会計)だけを送る(docs/receipt-computer-integration.md)。
// レセコンの製品ごとの語彙は backend のアダプタに閉じているので、ここには出てこない。
import { masterFetch, MasterApiError } from "./masterClient";

export interface ReceiptStatus {
  enabled: boolean;
  system_type: string;
  base_url: string | null;
}

/** 連携 1 回の結果。 */
export type ReceiptOutcome = "succeeded" | "warning" | "failed";

/** レセコンが返した警告 1 件。受理されていても部分的に落ちていることがある。 */
export interface ReceiptWarning {
  layer?: string;
  code?: string;
  message: string;
  position?: string;
  target_code?: string;
  target_name?: string;
}

/** 送れなかった項目。黙って消さずに理由まで出す。 */
export interface ReceiptSkipped {
  kind: string;
  name: string;
  reason: string;
}

export interface ReceiptResult {
  outcome: ReceiptOutcome;
  code: string | null;
  message: string | null;
  warnings: ReceiptWarning[];
  skipped: ReceiptSkipped[];
}

/** 剤に並ぶ 1 行。kind は手技(加算を含む)・薬剤・材料・コメント。 */
export type BillingLineKind = "procedure" | "medicine" | "material" | "comment";

export interface BillingLine {
  code: string;
  name: string;
  quantity?: string;
  unit?: string;
  kind: BillingLineKind;
  /** 点数表の区分番号(章記号 + 3 桁)。診療行為マスタに無いコードでは付かない。 */
  section?: string;
}

/**
 * 画面に見せる剤。レセコンが実際に受ける並び(区分ごと)に分けてある。
 * class_code / class_name はレセコン側の区分で、接続設定が無いプレビューでは付かない。
 */
export interface BillingItem {
  /** 内服・頓用・外用・検査・処置など。 */
  category: string;
  name: string;
  class_code?: string;
  class_name?: string;
  /** 回数(処置など)。 */
  count?: string;
  /** 投与日数(内服)。 */
  days?: string;
  usage_name?: string;
  /** 実施日時。実施記録から組んだ剤に付く。 */
  performed_at?: string;
  lines: BillingLine[];
}

export interface BillingDiagnosis {
  name: string | null;
  sendable: boolean;
  /** 主病名。 */
  main: boolean;
  suspected: boolean;
  start_date: string | null;
  end_date: string | null;
}

/** 担当医がレセコンの医師コードに対応付いているか。無いまま送るとレセコンで弾かれる。 */
export interface BillingPhysician {
  mapped: boolean;
  name: string;
  message?: string;
}

export interface BillingPreview {
  items: BillingItem[];
  diagnoses: BillingDiagnosis[];
  skipped: ReceiptSkipped[];
  /** 担当医を渡したときだけ付く。 */
  physician?: BillingPhysician;
  /** 入院中の送信(encounter_id を渡したとき)の宛先。problem は送れない理由。 */
  inpatient?: { admitted_on?: string; department_name?: string; problem?: string };
  /** 今の送信内容の指紋。BillingStatus.sent_fingerprint と違えば送信後にカルテが変わっている。 */
  fingerprint: string;
}

export interface BillingSendResult {
  billing: ReceiptResult;
  diagnoses: ReceiptResult | null;
}

export interface PatientRefreshResult {
  patient_fhir_id: string;
  coverages: number;
  cancelled: number;
}

/** 医事会計に居た、同じ氏名・生年月日の患者(登録の前の重複確認)。 */
export interface ReceiptPatientCandidate {
  number: string;
  name: string;
  kana: string;
  birth_date: string | null;
  gender: string | null;
}

/**
 * 連携の API の失敗。code で画面の分岐を決める。
 *   duplicates    医事会計に同じ氏名・生年月日の患者がいる(candidates に候補)
 *   unreachable   医事会計に接続できない
 *   mismatch      同じ番号の医事会計の患者が別人に見える
 *   number_taken  医事会計が払い出した番号をカルテの別の患者が使っている
 */
export class ReceiptApiError extends MasterApiError {
  code: string | undefined;
  candidates: ReceiptPatientCandidate[];

  constructor(message: string, status: number, code: string | undefined, candidates: ReceiptPatientCandidate[]) {
    super(message, status);
    this.name = "ReceiptApiError";
    this.code = code;
    this.candidates = candidates;
  }
}

export function receiptErrorCode(error: unknown): string | undefined {
  return error instanceof ReceiptApiError ? error.code : undefined;
}

const BASE = "/integrations/receipt";

async function receiptJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await masterFetch(path, init);
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    let code: string | undefined;
    let candidates: ReceiptPatientCandidate[] = [];
    try {
      const body = await response.json();
      if (typeof body?.code === "string") code = body.code;
      if (Array.isArray(body?.candidates)) candidates = body.candidates;
      if (typeof body?.error === "string") message = body.error;
      else if (Array.isArray(body?.errors)) message = body.errors.join(" / ");
      // 送信・取消の失敗は結果(outcome / message)の形で返る。理由をそのまま出す。
      else if (typeof body?.billing?.message === "string") message = body.billing.message;
      else if (typeof body?.message === "string") message = body.message;
    } catch {
      // ボディが JSON でないときはステータスのまま出す。
    }
    throw new ReceiptApiError(message, response.status, code, candidates);
  }
  return (await response.json()) as T;
}

function send<T>(path: string, method: string, body?: unknown): Promise<T> {
  return receiptJson<T>(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/**
 * 送信・取消。レセコンが受け付けなかったときも backend は結果(outcome: failed と理由)を
 * 502 で返すので、それは例外にせず結果として返し、画面に理由・警告・送れなかった項目を出す。
 */
async function sendResult<T>(path: string, method: string, body: unknown): Promise<T> {
  const response = await masterFetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok || response.status === 502) {
    try {
      const parsed = (await response.json()) as T & { billing?: unknown; outcome?: unknown };
      if (parsed && (parsed.billing !== undefined || parsed.outcome !== undefined)) return parsed;
    } catch {
      // 結果の形でなければ下で例外にする。
    }
  }
  throw new MasterApiError(`${response.status} ${response.statusText}`, response.status);
}

export function fetchReceiptStatus(): Promise<ReceiptStatus> {
  return receiptJson<ReceiptStatus>(`${BASE}/status`);
}

/** 患者・保険をレセコンから取り直す。通知を取りこぼしたときの回復手段。 */
/** カルテで登録する患者を医事会計に登録し、医事会計の番号で作る。 */
export function createReceiptPatient(patient: fhir4.Patient, force: boolean): Promise<fhir4.Patient> {
  return send<{ patient: fhir4.Patient }>(`${BASE}/patients`, "POST", { patient, force }).then((r) => r.patient);
}

/** 仮番号の患者を医事会計に登録し、医事会計の番号に付け替える。 */
export function registerReceiptPatient(patientId: string, force: boolean): Promise<fhir4.Patient> {
  return send<{ patient: fhir4.Patient }>(`${BASE}/patients/register`, "POST", {
    patient_id: patientId,
    force,
  }).then((r) => r.patient);
}

/** 重複の候補から選んだ医事会計の患者を取り込む。仮番号の患者を渡すとその番号に付け替える。 */
export function adoptReceiptPatient(number: string, patientId?: string): Promise<fhir4.Patient> {
  return send<{ patient: fhir4.Patient }>(`${BASE}/patients/adopt`, "POST", {
    number,
    patient_id: patientId,
  }).then((r) => r.patient);
}

export function refreshReceiptPatient(patientId: string): Promise<PatientRefreshResult> {
  return send<PatientRefreshResult>(`${BASE}/patients/refresh`, "POST", { patient_id: patientId });
}

export function fetchBillingPreview(params: {
  patient_id: string;
  date: string;
  practitioner_id?: string;
  encounter_id?: string;
}): Promise<BillingPreview> {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v) as [string, string][],
  ).toString();
  return receiptJson<BillingPreview>(`${BASE}/billings/preview?${query}`);
}

/** レセコンで済んだ 1 件の会計(伝票)。金額は円、points は点数。 */
export interface Settlement {
  date: string;
  department_code: string | null;
  invoice_number: string | null;
  issued_on: string | null;
  /** 請求額 */
  charge: number;
  /** 入金額 */
  paid: number;
  /** 未収額 */
  unpaid: number;
  /** 自費分 */
  self_pay: number;
  /** 負担割合(%) */
  copay_rate: number | null;
  points: number;
}

/**
 * レセコン側での 1 受診の状態。none = 未送信、sent = カルテから送ってあり送り直し・取消ができる、
 * opened = レセコン側で展開・編集されていてカルテからは触れない、settled = 会計済み。
 * message は opened / settled の理由。
 */
export interface BillingStatus {
  sent: boolean;
  state: "none" | "sent" | "opened" | "settled";
  message?: string;
  /** 会計済みのときの会計(伝票ごと)。 */
  settlements?: Settlement[];
  /**
   * 送ったときの指紋。送信の控えがレセコンの登録と同じときだけ付く。レセコンに登録があるのに
   * 無ければ、送信後の変更は判定できない。
   */
  sent_fingerprint?: string;
}

/** 控えのある受診ごとの、送信後にカルテが変わったか。診療科はカルテのコード。 */
export interface BillingChange {
  patient_id: string;
  department_code: string | null;
  changed: boolean;
}

export function fetchBillingChanges(date: string): Promise<{ changes: BillingChange[] }> {
  const query = new URLSearchParams({ date }).toString();
  return receiptJson<{ changes: BillingChange[] }>(`${BASE}/billings/changes?${query}`);
}

/**
 * その日のレセコン側にある受診ごとの状態。未送信の受診は並ばない。患者番号はカルテの形
 * (ゼロ埋めなし)、診療科はカルテのコード。同じ受診が会計済みと送信済みの 2 行で並ぶことがある。
 */
export interface ReceptionBillingState {
  patient_number: string;
  department_code: string | null;
  state: "sent" | "opened" | "settled";
}

export function fetchReceptionBillingStates(
  date: string,
): Promise<{ states: ReceptionBillingState[] }> {
  const query = new URLSearchParams({ date }).toString();
  return receiptJson<{ states: ReceptionBillingState[] }>(`${BASE}/billings/states?${query}`);
}

/** レセコン側の状態。控えを持たずレセコンに訊く。encounter_id(入院)を渡すと入院中のその日の分。 */
export function fetchBillingStatus(params: {
  patient_id: string;
  date: string;
  department_code?: string;
  encounter_id?: string;
}): Promise<BillingStatus> {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v) as [string, string][],
  ).toString();
  return receiptJson<BillingStatus>(`${BASE}/billings/status?${query}`);
}

/** 入院の会計送信の一覧の 1 行(患者 + 診療日)。送る内容のある日と、送ったことのある日だけが並ぶ。 */
export interface InpatientBillingDay {
  encounter_id: string;
  patient_id: string;
  patient_number?: string;
  patient_name?: string;
  admitted_on: string;
  discharged_on?: string;
  ward_name?: string;
  room_name?: string;
  department_name?: string;
  date: string;
  /** unsent 送っていない / changed 送信後にカルテが変わった / sent 送信済。 */
  state: "unsent" | "changed" | "sent";
  sent_at?: string;
  /** 送れない理由(医事会計に入院が無い、保険が仮のまま など)。 */
  problem?: string;
}

export function fetchInpatientBillingDays(
  from: string,
  to: string,
): Promise<{ days: InpatientBillingDay[]; truncated: boolean }> {
  const query = new URLSearchParams({ from, to });
  return receiptJson<{ days: InpatientBillingDay[]; truncated: boolean }>(
    `${BASE}/billings/inpatient_days?${query}`,
  );
}

export function sendBilling(body: {
  patient_id: string;
  date: string;
  department_code?: string;
  practitioner_id?: string;
  coverage_set_key?: string;
  /** 入院の Encounter。渡すと入院中の診療行為として送る(診療科・担当医・保険は入院から決まる)。 */
  encounter_id?: string;
}): Promise<BillingSendResult> {
  return sendResult<BillingSendResult>(`${BASE}/billings`, "POST", body);
}

export function cancelBilling(body: {
  patient_id: string;
  date: string;
  department_code?: string;
  encounter_id?: string;
}): Promise<ReceiptResult> {
  return sendResult<ReceiptResult>(`${BASE}/billings`, "DELETE", body);
}

/**
 * 病名だけの送信で、カルテの保険病名 1 件がレセコンとどう違うか。
 * new = レセコンに無い(送る)、changed = 終了日・転帰・主病名が違う(送る)、same = 同じ、
 * ended = レセコンに無く終了済み(送らない)、unsendable = レセプト電算コードが無い(送れない)。
 */
export interface DiagnosisSyncRow {
  key: string | null;
  name: string | null;
  start_date: string | null;
  end_date: string | null;
  outcome: string | null;
  main: boolean;
  state: "new" | "changed" | "same" | "ended" | "unsendable";
  /** changed のとき何が違うか(「終了日」「転帰」「主病名」)。 */
  changes: string[];
}

/** レセコンにだけある病名(カルテで消した病名や、医事課がレセコンで付けた病名)。 */
export interface RecordedDiagnosisRow {
  key: string | null;
  name: string | null;
  start_date: string | null;
  end_date: string | null;
  outcome: string | null;
  main: boolean;
}

export interface DiagnosisSyncPreview {
  diagnoses: DiagnosisSyncRow[];
  record_only: RecordedDiagnosisRow[];
  /** レセコンの病名が多すぎて一部しか読めていない。 */
  overflow: boolean;
}

export function fetchDiagnosisSyncPreview(patientId: string): Promise<DiagnosisSyncPreview> {
  const query = new URLSearchParams({ patient_id: patientId }).toString();
  return receiptJson<DiagnosisSyncPreview>(`${BASE}/diagnoses/preview?${query}`);
}

export function sendDiagnosisSync(body: {
  patient_id: string;
  coverage_set_key?: string;
  delete_keys: string[];
}): Promise<ReceiptResult> {
  return sendResult<ReceiptResult>(`${BASE}/diagnoses`, "POST", body);
}

/**
 * 入院 1 件の医事会計との揃い具合。none = 対象外(入院予定など)、unregistered = 仮番号の患者、
 * unsent = 医事会計に入院が無い、different = 居場所・担当医・退院のどれかが違う、
 * coverage_pending = 仮の保険で登録されている、synced = 揃っている。
 */
export type AdmissionReceiptState =
  | "none"
  | "unregistered"
  | "unsent"
  | "different"
  | "coverage_pending"
  | "synced";

/** 入院を揃えるために送る処理 1 つ(「入院登録 12/01 東3階 301」など)。 */
export interface AdmissionSyncStep {
  kind: string;
  label: string;
  date?: string;
}

interface AdmissionSyncPlan {
  state: AdmissionReceiptState;
  /** これから送る処理(古い順)。 */
  steps: AdmissionSyncStep[];
  /** 送れない・送らなかった理由。 */
  problems: string[];
  /** 医事会計の今の居場所がカルテのどの時点か決められない(「今の居場所だけ送る」を選べる)。 */
  ambiguous: boolean;
}

export interface AdmissionSyncPreview extends AdmissionSyncPlan {
  /** 入院登録の保険が 1 つに決まらない(選ばなければ仮で登録する)。 */
  needs_coverage: boolean;
  /** 入院日に有効な請求セット。入院登録を送るときだけ付く。 */
  coverage_sets: { key: string; label: string }[];
}

/** 揃えた結果。steps は送り残した処理、sent は今回送った処理。 */
export interface AdmissionSyncResult extends AdmissionSyncPlan {
  outcome: "none" | "succeeded" | "failed";
  /** 失敗した処理と理由。 */
  message?: string;
  sent: { kind: string; label: string; outcome: ReceiptOutcome; message: string | null }[];
}

export function fetchAdmissionSyncPreview(encounterId: string): Promise<AdmissionSyncPreview> {
  const query = new URLSearchParams({ encounter_id: encounterId }).toString();
  return receiptJson<AdmissionSyncPreview>(`${BASE}/admissions/preview?${query}`);
}

/** 入院 1 件を医事会計と揃える。mode: "current" は「今の居場所だけ送る」。 */
export function syncAdmission(body: {
  encounter_id: string;
  coverage_set_key?: string;
  mode?: "current";
}): Promise<AdmissionSyncResult> {
  return send<AdmissionSyncResult>(`${BASE}/admissions/sync`, "POST", body);
}
