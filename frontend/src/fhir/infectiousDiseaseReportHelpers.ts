import { addDays, diffDays, localDay, nowFhirDateTime } from "../lib/dates";
import { conditionIcd10 } from "./cancerRegistryHelpers";
import { ICD10_SYSTEM, summarizeCondition } from "./conditionHelpers";
import {
  matchConditionResponses,
  pickResponse,
  responseAnswer,
  templateRecordState,
  type TemplateRecordState,
} from "./conditionTemplateHelpers";
import { detectionEvidenceLine, type NotifiableDetection } from "./notifiableDetectionHelpers";
import { plainAnswerText } from "./questionnaireResponseHelpers";
import { transactionBundle } from "./shared";

// 感染症法の発生届(docs/infectious-disease-report-design.md)。届出対象の感染症(全数把握)に当たる病名を
// ICD-10 で、検査結果を菌名・薬剤感受性・陽性で見つけ、発生届のテンプレートの回答 1 件 = 届出 1 件として記録する。
// 回答は病名から書き始めたら対象プロブレムで病名を、検査結果から書き始めたら partOf で結果の Observation を指す。
// 届け出ないと決めたもの(保菌・既感染など)は対象外の判定(Observation)を残す。

/** 施設設定 infectious_disease_report(backend の DEFAULT_INFECTIOUS_DISEASE_REPORT と同じ形)。 */
export interface InfectiousDiseaseReportSettings {
  /** 発生届のテンプレートの url(版を問わない)。 */
  template: string;
}

export const DEFAULT_INFECTIOUS_DISEASE_REPORT: InfectiousDiseaseReportSettings = {
  template: "http://fhir-client.local/Questionnaire/idsc-notify-01",
};

export type NotifiableDiseaseClass = "一類" | "二類" | "三類" | "四類" | "五類" | "新型インフルエンザ等";

export interface NotifiableDisease {
  /** 届出基準の感染症名。 */
  name: string;
  class: NotifiableDiseaseClass;
  /** 届出期限(日)。0 = 直ちに、7 = 7 日以内。 */
  deadlineDays: 0 | 7;
  /** ICD-10(ピリオド無し)の前方一致。 */
  icd10: string[];
  /** 氏名・住所を届け出ない(年齢・性別などだけの)感染症。 */
  anonymous?: boolean;
}

const c = (
  name: string,
  cls: NotifiableDiseaseClass,
  icd10: string[],
  options: { deadlineDays?: 0 | 7; anonymous?: boolean } = {},
): NotifiableDisease => ({
  name,
  class: cls,
  icd10,
  deadlineDays: options.deadlineDays ?? (cls === "五類" ? 7 : 0),
  anonymous: options.anonymous,
});

/**
 * 全数把握の届出対象感染症と ICD-10 の対応(感染症法 第 12 条、届出基準)。定点把握の五類は含まない。
 * 届出期限は一類〜四類・新型インフルエンザ等が「直ちに」、五類が「7 日以内」(麻しん・風しん・侵襲性髄膜炎菌感染症は直ちに)。
 * 耐性菌(CRE・VRE・VRSA・MDRA)は ICD-10 で表せないので、病名からは拾わず細菌検査の結果から拾う
 * (notifiableDetectionHelpers)。
 */
export const NOTIFIABLE_DISEASES: NotifiableDisease[] = [
  // 一類
  c("エボラ出血熱", "一類", ["A984"]),
  c("クリミア・コンゴ出血熱", "一類", ["A980"]),
  c("痘そう", "一類", ["B03"]),
  c("南米出血熱", "一類", ["A960", "A961", "A968"]),
  c("ペスト", "一類", ["A20"]),
  c("マールブルグ病", "一類", ["A983"]),
  c("ラッサ熱", "一類", ["A962"]),
  // 二類
  c("急性灰白髄炎", "二類", ["A80"]),
  c("結核", "二類", ["A15", "A16", "A17", "A18", "A19"]),
  c("ジフテリア", "二類", ["A36"]),
  c("重症急性呼吸器症候群(SARS)", "二類", ["U049"]),
  c("鳥インフルエンザ(H5N1・H7N9)", "二類", ["J09"]),
  // 三類
  c("コレラ", "三類", ["A00"]),
  c("細菌性赤痢", "三類", ["A03"]),
  c("腸管出血性大腸菌感染症", "三類", ["A043"]),
  c("腸チフス", "三類", ["A010"]),
  c("パラチフス", "三類", ["A011", "A012", "A013", "A014"]),
  // 四類
  c("E型肝炎", "四類", ["B172"]),
  c("A型肝炎", "四類", ["B15"]),
  c("ウエストナイル熱", "四類", ["A923"]),
  c("エキノコックス症", "四類", ["B67"]),
  c("黄熱", "四類", ["A95"]),
  c("オウム病", "四類", ["A70"]),
  c("オムスク出血熱", "四類", ["A981"]),
  c("回帰熱", "四類", ["A68"]),
  c("キャサヌル森林病", "四類", ["A982"]),
  c("Q熱", "四類", ["A78"]),
  c("狂犬病", "四類", ["A82"]),
  c("コクシジオイデス症", "四類", ["B38"]),
  c("エムポックス(サル痘)", "四類", ["B04"]),
  c("腎症候性出血熱", "四類", ["A985"]),
  c("西部ウマ脳炎", "四類", ["A831"]),
  c("ダニ媒介脳炎", "四類", ["A84"]),
  c("炭疽", "四類", ["A22"]),
  c("チクングニア熱", "四類", ["A920"]),
  c("つつが虫病", "四類", ["A753"]),
  c("デング熱", "四類", ["A90", "A91"]),
  c("東部ウマ脳炎", "四類", ["A832"]),
  c("ニパウイルス感染症", "四類", ["B338"]),
  c("日本紅斑熱", "四類", ["A778"]),
  c("日本脳炎", "四類", ["A830"]),
  c("ハンタウイルス肺症候群", "四類", ["B334"]),
  c("Bウイルス病", "四類", ["B004"]),
  c("鼻疽", "四類", ["A240"]),
  c("ブルセラ症", "四類", ["A23"]),
  c("ベネズエラウマ脳炎", "四類", ["A922"]),
  c("発しんチフス", "四類", ["A750"]),
  c("ボツリヌス症", "四類", ["A051"]),
  c("マラリア", "四類", ["B50", "B51", "B52", "B53", "B54"]),
  c("野兎病", "四類", ["A21"]),
  c("ライム病", "四類", ["A692"]),
  c("リフトバレー熱", "四類", ["A924"]),
  c("類鼻疽", "四類", ["A241", "A242", "A243", "A244"]),
  c("レジオネラ症", "四類", ["A481"]),
  c("レプトスピラ症", "四類", ["A27"]),
  c("ロッキー山紅斑熱", "四類", ["A770"]),
  // 五類(全数把握)
  c("アメーバ赤痢", "五類", ["A06"], { anonymous: true }),
  c("ウイルス性肝炎(E型・A型を除く)", "五類", ["B16", "B170", "B171", "B178", "B179"], { anonymous: true }),
  c("カルバペネム耐性腸内細菌目細菌感染症", "五類", [], { anonymous: true }),
  c("急性脳炎", "五類", ["A86", "G040"], { anonymous: true }),
  c("クリプトスポリジウム症", "五類", ["A072"], { anonymous: true }),
  c("クロイツフェルト・ヤコブ病", "五類", ["A810"], { anonymous: true }),
  c("劇症型溶血性レンサ球菌感染症", "五類", ["A400", "A401", "A402", "A483"], { anonymous: true }),
  c("後天性免疫不全症候群", "五類", ["B20", "B21", "B22", "B23", "B24", "Z21"], { anonymous: true }),
  c("ジアルジア症", "五類", ["A071"], { anonymous: true }),
  c("侵襲性インフルエンザ菌感染症", "五類", ["A413", "G000"], { anonymous: true }),
  c("侵襲性髄膜炎菌感染症", "五類", ["A39"], { deadlineDays: 0 }),
  c("侵襲性肺炎球菌感染症", "五類", ["A403", "G001"], { anonymous: true }),
  c("水痘(入院例)", "五類", ["B01"], { anonymous: true }),
  c("先天性風しん症候群", "五類", ["P350"], { anonymous: true }),
  c("梅毒", "五類", ["A50", "A51", "A52", "A53"], { anonymous: true }),
  c("播種性クリプトコックス症", "五類", ["B457"], { anonymous: true }),
  c("破傷風", "五類", ["A33", "A34", "A35"], { anonymous: true }),
  c("バンコマイシン耐性黄色ブドウ球菌感染症", "五類", [], { anonymous: true }),
  c("バンコマイシン耐性腸球菌感染症", "五類", [], { anonymous: true }),
  c("百日咳", "五類", ["A37"], { anonymous: true }),
  c("風しん", "五類", ["B06"], { deadlineDays: 0 }),
  c("麻しん", "五類", ["B05"], { deadlineDays: 0 }),
  c("薬剤耐性アシネトバクター感染症", "五類", [], { anonymous: true }),
];

export function notifiableDiseaseByName(name: string): NotifiableDisease | undefined {
  return NOTIFIABLE_DISEASES.find((disease) => disease.name === name);
}

/** 病名(ICD-10)に当たる届出対象感染症。無ければ undefined。長い(細かい)コードを優先する。 */
export function notifiableDiseaseOfIcd10(icd10: string): NotifiableDisease | undefined {
  const code = icd10.replace(".", "").toUpperCase();
  if (!code) return undefined;
  let best: { disease: NotifiableDisease; length: number } | undefined;
  for (const disease of NOTIFIABLE_DISEASES) {
    for (const prefix of disease.icd10) {
      if (code.startsWith(prefix) && (!best || prefix.length > best.length)) best = { disease, length: prefix.length };
    }
  }
  return best?.disease;
}

export function notifiableDiseaseOf(condition: fhir4.Condition): NotifiableDisease | undefined {
  return notifiableDiseaseOfIcd10(conditionIcd10(condition));
}

/** 届出対象の病名を引く `code:below=`(前方一致)のトークン。 */
export function notifiableIcd10Tokens(): string[] {
  const prefixes = new Set(NOTIFIABLE_DISEASES.flatMap((disease) => disease.icd10));
  return [...prefixes].map((prefix) => `${ICD10_SYSTEM}|${prefix}`);
}

export function deadlineLabel(disease: NotifiableDisease): string {
  return disease.deadlineDays === 0 ? "直ちに" : `${disease.deadlineDays} 日以内`;
}

/** 届出期限(含む)。診断日(病名の開始日)が無ければ空。 */
export function notifiableDueDate(diagnosisDate: string, disease: NotifiableDisease): string {
  return diagnosisDate ? addDays(diagnosisDate, disease.deadlineDays) : "";
}

// ---- 発生届の回答 ----

/** 発生届テンプレートの届出状況(未届出 / 届出済)と届出年月日の linkId。 */
export const IDN_STATUS_LINK_ID = "idn_status";
export const IDN_NOTIFY_DATE_LINK_ID = "idn_notify-date";
export const IDN_STATUS_REPORTED = "reported";

export type InfectiousReportState = TemplateRecordState | "written" | "excluded";

export const INFECTIOUS_REPORT_STATE_LABELS: Record<InfectiousReportState, string> = {
  missing: "未届出",
  draft: "記入中",
  written: "記入済",
  done: "届出済",
  excluded: "対象外",
};

/** 発生届テンプレートの感染症名と診断年月日の linkId。検査結果からの検知と届出を感染症名で突き合わせるのに使う。 */
const IDN_DISEASE_LINK_ID = "idn_disease";
const IDN_DIAGNOSIS_DATE_LINK_ID = "idn_diagnosis-date";

/** 届出の状態。回答が確定していても、届出状況が「届出済」でなければ「記入済」。 */
export function infectiousReportStateOf(
  response: fhir4.QuestionnaireResponse | undefined,
): Exclude<InfectiousReportState, "excluded"> {
  const state = templateRecordState(response);
  if (state !== "done") return state;
  return responseAnswer(response, IDN_STATUS_LINK_ID)?.valueCoding?.code === IDN_STATUS_REPORTED ? "done" : "written";
}

// ---- 同じ感染の範囲 ----

/** 抗体が生涯陽性のまま残る感染症。再検査の陽性を新しい検知にしない。 */
const LIFELONG_DISEASE_NAMES = ["梅毒", "後天性免疫不全症候群"];
/** 同じ患者・同じ感染症の検知と届出・判定を同じ感染とみなす日数。 */
const SAME_EPISODE_DAYS = 90;

/** 2 つの日付が同じ感染の範囲か。日付が欠けていたら、生涯陽性の感染症だけ同じとみなす。 */
function sameEpisode(disease: NotifiableDisease, a: string, b: string): boolean {
  if (LIFELONG_DISEASE_NAMES.includes(disease.name)) return true;
  return Boolean(a) && Boolean(b) && Math.abs(diffDays(a, b)) <= SAME_EPISODE_DAYS;
}

// ---- 対象外の判定 ----

const OBSERVATION_CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/observation-category";
const NOTIFIABLE_EXCLUSION_CATEGORY = { code: "notifiable-exclusion", display: "届出対象外の判定" } as const;
export const NOTIFIABLE_EXCLUSION_CATEGORY_TOKEN = `${OBSERVATION_CATEGORY_SYSTEM}|${NOTIFIABLE_EXCLUSION_CATEGORY.code}`;
const NOTIFIABLE_DISEASE_SYSTEM = "http://fhir-client.local/CodeSystem/notifiable-disease";
const NOTIFIABLE_EXCLUSION_REASON_SYSTEM = "http://fhir-client.local/CodeSystem/notifiable-exclusion-reason";

export const NOTIFIABLE_EXCLUSION_REASONS = [
  { code: "carrier", display: "保菌・定着" },
  { code: "past-infection", display: "既感染・治療済" },
  { code: "false-positive", display: "偽陽性" },
  { code: "reported", display: "届出済(他院・過去)" },
  { code: "other", display: "その他" },
] as const;

type NotifiableExclusionReason = (typeof NOTIFIABLE_EXCLUSION_REASONS)[number]["code"];

/**
 * 届け出ないと決めた判定。Observation 1 件で、感染症名を code、理由を valueCodeableConcept、判定の対象の日
 * (診断日、または検知の採取日)を effectiveDateTime、判定した日時を issued に持つ。
 * 対象の病名は focus、検査結果は derivedFrom で指す。
 */
export interface NotifiableExclusion {
  id: string;
  patientId: string;
  diseaseName: string;
  reason: string;
  reasonLabel: string;
  /** 判定の対象の日。 */
  date: string;
  /** 判定した日。 */
  judgedOn: string;
  note: string;
  performerName: string;
  /** 判定が指す病名・検査結果(「Condition/<id>」「Observation/<id>」)。 */
  targets: string[];
}

export function parseNotifiableExclusion(observation: fhir4.Observation): NotifiableExclusion | null {
  const isExclusion = observation.category?.some((category) =>
    category.coding?.some((c) => c.system === OBSERVATION_CATEGORY_SYSTEM && c.code === NOTIFIABLE_EXCLUSION_CATEGORY.code),
  );
  const diseaseName = observation.code?.coding?.find((c) => c.system === NOTIFIABLE_DISEASE_SYSTEM)?.code ?? "";
  if (!observation.id || !isExclusion || !diseaseName || observation.status === "entered-in-error") return null;
  const reason = observation.valueCodeableConcept?.coding?.find((c) => c.system === NOTIFIABLE_EXCLUSION_REASON_SYSTEM);
  return {
    id: observation.id,
    patientId: observation.subject?.reference?.split("/").pop() ?? "",
    diseaseName,
    reason: reason?.code ?? "",
    reasonLabel: reason?.display ?? "",
    date: localDay(observation.effectiveDateTime),
    judgedOn: localDay(observation.issued),
    note: observation.note?.[0]?.text ?? "",
    performerName: observation.performer?.[0]?.display ?? "",
    targets: [...(observation.focus ?? []), ...(observation.derivedFrom ?? [])].flatMap((r) => r.reference ?? []),
  };
}

export interface NotifiableExclusionValues {
  reason: NotifiableExclusionReason | "";
  note: string;
}

/** 行を対象外にする判定の transaction。 */
export function buildNotifiableExclusionBundle(
  row: InfectiousDiseaseReportRow,
  values: NotifiableExclusionValues,
  performer: fhir4.Reference | undefined,
): fhir4.Bundle {
  const reason = NOTIFIABLE_EXCLUSION_REASONS.find((r) => r.code === values.reason);
  const resource: fhir4.Observation = {
    resourceType: "Observation",
    status: "final",
    category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, ...NOTIFIABLE_EXCLUSION_CATEGORY }] }],
    code: {
      coding: [{ system: NOTIFIABLE_DISEASE_SYSTEM, code: row.disease.name, display: row.disease.name }],
      text: row.disease.name,
    },
    subject: { reference: `Patient/${row.patientId}` },
    ...(row.condition?.id ? { focus: [{ reference: `Condition/${row.condition.id}` }] } : {}),
    ...(row.baseDate ? { effectiveDateTime: row.baseDate } : {}),
    issued: nowFhirDateTime(),
    ...(performer ? { performer: [performer] } : {}),
    valueCodeableConcept: {
      coding: [{ system: NOTIFIABLE_EXCLUSION_REASON_SYSTEM, code: values.reason, display: reason?.display ?? "" }],
    },
    ...(row.detections.length
      ? { derivedFrom: row.detections.map((d) => ({ reference: `Observation/${d.observationId}` })) }
      : {}),
    ...(values.note.trim() ? { note: [{ text: values.note.trim() }] } : {}),
  };
  return transactionBundle([
    { fullUrl: `urn:uuid:${crypto.randomUUID()}`, resource, request: { method: "POST", url: "Observation" } },
  ]);
}

// ---- 一覧の行 ----

/** 一覧の 1 行。届出対象の病名 1 件、または病名の無い検査結果からの検知(患者 × 感染症)。 */
export interface InfectiousDiseaseReportRow {
  key: string;
  patientId: string;
  disease: NotifiableDisease;
  /** 届出対象の病名。検査結果だけの行には無い。 */
  condition?: fhir4.Condition;
  /** 同じ患者・同じ感染症の検査結果からの検知(採取日の古い順)。 */
  detections: NotifiableDetection[];
  /** 診断日(病名の開始日)。病名が無ければ空。 */
  diagnosisDate: string;
  /** 期限を数え始める日。診断日、病名が無ければ最初の検知の採取日。 */
  baseDate: string;
  dueDate: string;
  /** 期限までの日数(負は超過)。期限が無ければ null。 */
  daysLeft: number | null;
  state: InfectiousReportState;
  response?: fhir4.QuestionnaireResponse;
  /** 回答の届出年月日。 */
  notifiedOn: string;
  /** 対象外の判定。届出の回答がある行では使わない。 */
  exclusion?: NotifiableExclusion;
}

/** 回答が partOf で指す検査結果(Observation)の id。 */
function responseObservationIds(response: fhir4.QuestionnaireResponse): string[] {
  return (response.partOf ?? []).flatMap((reference) => reference.reference?.match(/^Observation\/(.+)$/)?.[1] ?? []);
}

function responsePatientId(response: fhir4.QuestionnaireResponse): string {
  return response.subject?.reference?.split("/").pop() ?? "";
}

/** 回答の診断年月日。無ければ記入日。 */
function responseDate(response: fhir4.QuestionnaireResponse): string {
  return responseAnswer(response, IDN_DIAGNOSIS_DATE_LINK_ID)?.valueDate || localDay(response.authored);
}

/**
 * 検査結果からの検知に当たる届出の回答。検知の結果を指す回答が先で、無ければ同じ患者・同じ感染症名で
 * 同じ感染の範囲に書かれた回答(病名から届け出たもの、手で書いたもの)。
 */
function detectionResponse(
  patientId: string,
  disease: NotifiableDisease,
  detections: NotifiableDetection[],
  baseDate: string,
  responses: fhir4.QuestionnaireResponse[],
): fhir4.QuestionnaireResponse | undefined {
  const mine = responses.filter((response) => responsePatientId(response) === patientId);
  const ids = new Set(detections.map((d) => d.observationId));
  const linked = mine.filter((response) => responseObservationIds(response).some((id) => ids.has(id)));
  if (linked.length > 0) return pickResponse(linked);
  return pickResponse(
    mine.filter(
      (response) =>
        responseAnswer(response, IDN_DISEASE_LINK_ID)?.valueString === disease.name &&
        sameEpisode(disease, baseDate, responseDate(response)),
    ),
  );
}

/** 行に当たる対象外の判定。行の病名・検査結果を指すものが先で、無ければ同じ感染の範囲の判定。新しいものを採る。 */
function exclusionOf(
  row: Pick<InfectiousDiseaseReportRow, "patientId" | "disease" | "condition" | "detections" | "baseDate">,
  exclusions: NotifiableExclusion[],
): NotifiableExclusion | undefined {
  const targets = new Set([
    ...(row.condition?.id ? [`Condition/${row.condition.id}`] : []),
    ...row.detections.map((d) => `Observation/${d.observationId}`),
  ]);
  const mine = exclusions
    .filter((e) => e.patientId === row.patientId && e.diseaseName === row.disease.name)
    .sort((a, b) => b.judgedOn.localeCompare(a.judgedOn));
  return (
    mine.find((e) => e.targets.some((target) => targets.has(target))) ??
    mine.find((e) => sameEpisode(row.disease, row.baseDate, e.date))
  );
}

/**
 * 一覧の行。届出対象の病名と、検査結果からの検知を患者 × 感染症でまとめたものを並べる。
 * 同じ患者に同じ感染症の病名があれば、検知はその病名の行に寄せる。行は期限を数え始める日の新しい順。
 */
export function infectiousDiseaseReportRows(
  conditions: fhir4.Condition[],
  detections: NotifiableDetection[],
  responses: fhir4.QuestionnaireResponse[],
  exclusions: NotifiableExclusion[],
  today: string,
): InfectiousDiseaseReportRow[] {
  const live = responses.filter((r) => r.status !== "entered-in-error" && r.status !== "stopped");
  // 検査結果から書き始めた回答は病名を指さないので、病名との突き合わせ(対象の無い回答を最初の病名に当てる)から外す。
  const conditionResponses = live.filter((response) => responseObservationIds(response).length === 0);

  const groups = new Map<string, NotifiableDetection[]>();
  for (const detection of detections) {
    const key = `${detection.patientId}|${detection.diseaseName}`;
    groups.set(key, [...(groups.get(key) ?? []), detection]);
  }

  type Draft = Pick<InfectiousDiseaseReportRow, "key" | "patientId" | "disease" | "condition" | "detections" | "diagnosisDate" | "baseDate"> & {
    response?: fhir4.QuestionnaireResponse;
  };
  const drafts: Draft[] = [];
  for (const { condition, patientId, response } of matchConditionResponses(conditions, conditionResponses)) {
    const disease = notifiableDiseaseOf(condition);
    if (!disease) continue;
    const key = `${patientId}|${disease.name}`;
    const diagnosisDate = summarizeCondition(condition).startDate;
    drafts.push({
      key: `condition:${condition.id}`,
      patientId,
      disease,
      condition,
      detections: groups.get(key) ?? [],
      diagnosisDate,
      baseDate: diagnosisDate,
      response,
    });
    groups.delete(key);
  }
  for (const [key, group] of groups) {
    const disease = notifiableDiseaseByName(group[0].diseaseName);
    if (!disease) continue;
    drafts.push({
      key: `detection:${key}`,
      patientId: group[0].patientId,
      disease,
      detections: group,
      diagnosisDate: "",
      baseDate: group[0].date,
    });
  }

  return drafts
    .map((draft): InfectiousDiseaseReportRow => {
      const response =
        draft.response ??
        (draft.detections.length > 0
          ? detectionResponse(draft.patientId, draft.disease, draft.detections, draft.baseDate, live)
          : undefined);
      const exclusion = response ? undefined : exclusionOf(draft, exclusions);
      const dueDate = notifiableDueDate(draft.baseDate, draft.disease);
      return {
        ...draft,
        response,
        exclusion,
        dueDate,
        daysLeft: dueDate ? diffDays(today, dueDate) : null,
        state: response ? infectiousReportStateOf(response) : exclusion ? "excluded" : "missing",
        notifiedOn: plainAnswerText(responseAnswer(response, IDN_NOTIFY_DATE_LINK_ID) ?? {}),
      };
    })
    .sort((a, b) => b.baseDate.localeCompare(a.baseDate) || a.patientId.localeCompare(b.patientId));
}

/** 届出も対象外の判定も済んでいない行。 */
export function isPendingInfectiousReport(row: InfectiousDiseaseReportRow): boolean {
  return row.state !== "done" && row.state !== "excluded";
}

/** 届出が済まないまま期限を過ぎた行。 */
export function isOverdueInfectiousReport(row: InfectiousDiseaseReportRow): boolean {
  return isPendingInfectiousReport(row) && row.daysLeft !== null && row.daysLeft < 0;
}

/** 一覧の既定の期間(今日までの 90 日)。 */
export function defaultInfectiousReportFrom(today: string): string {
  return addDays(today, -90);
}

// ---- 初期値変数 ----

/**
 * 記入の対象の病名。対象プロブレムが届出対象ならそれ、そうでなければ届出対象の病名のうち
 * 開始日が最も新しいもの(conditions は開始日の新しい順)。
 */
export function focusNotifiableCondition(
  conditions: fhir4.Condition[],
  focusConditionId: string | undefined,
): fhir4.Condition | undefined {
  const focused = focusConditionId ? conditions.find((c) => c.id === focusConditionId) : undefined;
  if (focused && notifiableDiseaseOf(focused)) return focused;
  return conditions.find((condition) => Boolean(notifiableDiseaseOf(condition)));
}

/** 発生届の初期値の変数名。式が参照しているときだけ、記入の対象の検査結果を読む。 */
export const NOTIFIABLE_POPULATE_VARIABLES = [
  "notifiableDiseaseName",
  "notifiableDiseaseClass",
  "notifiableDiseaseDeadline",
  "notifiableDueDate",
  "notifiableDiagnosisDate",
  "notifiableLabEvidence",
] as const;

/**
 * 初期値式の環境に足す「発生届」の変数。対象が無いときも変数名は必ず置く。
 * 検査結果から書き始めたとき(focusDetection)はその検知の感染症が対象で、診断日は医師が入れるので空、
 * 期限は採取日から数える。
 */
export function infectiousDiseaseValues(
  conditions: fhir4.Condition[],
  focusConditionId: string | undefined,
  focusDetection?: NotifiableDetection,
): Record<string, string> {
  const detected = focusDetection ? notifiableDiseaseByName(focusDetection.diseaseName) : undefined;
  const condition = detected ? undefined : focusNotifiableCondition(conditions, focusConditionId);
  const disease = detected ?? (condition ? notifiableDiseaseOf(condition) : undefined);
  const diagnosisDate = condition ? summarizeCondition(condition).startDate : "";
  const baseDate = detected ? (focusDetection?.date ?? "") : diagnosisDate;
  return {
    notifiableDiseaseName: disease?.name ?? "",
    notifiableDiseaseClass: disease?.class ?? "",
    notifiableDiseaseDeadline: disease ? deadlineLabel(disease) : "",
    notifiableDueDate: disease ? notifiableDueDate(baseDate, disease) : "",
    notifiableDiagnosisDate: diagnosisDate,
    notifiableLabEvidence: detected && focusDetection ? detectionEvidenceLine(focusDetection) : "",
  };
}
