import { localDay } from "../lib/dates";
import { infectionLabCodeBelow, labResultOutcome, labType, type InfectionType } from "./infectionHelpers";
import { INTERPRETATION_SYSTEM, observationIdsFromReport } from "./labResultHelpers";
import { ORGANISM_SYSTEM } from "./microOrderHelpers";
import {
  ANTIMICROBIAL_SYSTEM,
  micDisplay,
  parseMicroResultForm,
  type MicroIsolateValues,
  type MicroSusceptibilityValues,
  type SirCode,
} from "./microResultHelpers";

// 検査結果からの届出対象の検知(docs/infectious-disease-report-design.md §2.4)。
// 細菌検査の分離菌(菌名、または菌名 + 薬剤感受性)と、検体検査の感染症の陽性を届出対象の候補にする。
// 病名が付く前に結果が出るものを一覧に出すためのもので、届け出るかどうかは医師が決める(保菌・既感染は対象外にする)。
//
// 菌は JANIS の菌コード、薬剤は JANIS の抗菌薬コードで引き当てる。どちらも全国共通の配布コードなので、
// 施設マスタにはせずここに定数で持つ。

export type NotifiableDetectionSource = "micro" | "lab";

export const NOTIFIABLE_DETECTION_SOURCE_LABELS: Record<NotifiableDetectionSource, string> = {
  micro: "細菌検査",
  lab: "検体検査",
};

/** 検査結果からの検知 1 件。 */
export interface NotifiableDetection {
  /** 根拠の Observation(細菌検査は分離菌、検体検査は結果)の id。発生届の回答と対象外の判定が指す。 */
  observationId: string;
  /** 結果のレポート(DiagnosticReport)の id。カルテで結果を開くのに使う。無ければ空。 */
  reportId: string;
  patientId: string;
  /** 届出基準の感染症名(NOTIFIABLE_DISEASES の name)。 */
  diseaseName: string;
  source: NotifiableDetectionSource;
  /** 採取日。 */
  date: string;
  /** 材料・菌名・耐性の根拠、または項目名と結果。 */
  summary: string;
  /** 中間報告の結果。 */
  preliminary: boolean;
}

// ---- 細菌検査 ----

const MEPM = "1411";
const IPM = "1401";
const VCM = "2301";
const AMK = "1816";
const CPFX = "2521";
/** イミペネム以外のカルバペネム系(メロペネム・ドリペネム・ビアペネム)。 */
const OTHER_CARBAPENEMS = [MEPM, "1421", "1416"];
/** シプロフロキサシン以外のフルオロキノロン系(レボフロキサシン)。 */
const OTHER_FLUOROQUINOLONES = ["2516"];

/** 耐性の条件 1 つ。MIC か阻止円径があればその値で、どちらも無ければ判定(S/I/R)で決める。 */
interface ResistanceCriterion {
  /** JANIS 抗菌薬コード。 */
  drug: string;
  /** MIC(µg/mL)がこの値以上。 */
  minMic: number;
  /** 阻止円径(mm)がこの値以下。届出基準に阻止円径の定めが無い薬剤は持たない。 */
  maxZone?: number;
  /** 値が無いときに条件を満たすとみなす判定。 */
  sir: SirCode[];
  /** 同じ系統の別の薬剤。届出基準は値を定めていないので、判定が R のときだけ条件を満たすとみなす。 */
  alternates?: string[];
}

interface OrganismRule {
  diseaseName: string;
  /** JANIS 菌コードの範囲(両端を含む)。 */
  organisms: [number, number][];
  /** 耐性の条件(すべて満たす)。無ければ菌名だけで候補にする。 */
  resistance?: ResistanceCriterion[];
  /** 菌名が耐性を表していて、感受性の結果が無くても候補にする菌コード。 */
  named?: number[];
}

/**
 * 分離菌から拾う届出対象(感染症法の届出基準)。
 * - 三類の腸管感染症は菌の分離で届け出る。コレラは O1・O139 を拾う(毒素産生の確認は結果に持たない)。
 * - カルバペネム耐性腸内細菌目細菌はメロペネムの MIC 2 以上(阻止円径 22 以下)。カルバペネマーゼ産生・遺伝子の確認による
 *   届出(2025 年 4 月の改正で追加)は結果に持たないので拾わない。
 * - バンコマイシン耐性腸球菌・黄色ブドウ球菌はバンコマイシンの MIC 16 以上。
 * - 薬剤耐性アシネトバクターはイミペネム 16 以上(13 以下)・アミカシン 32 以上(14 以下)・シプロフロキサシン 4 以上(15 以下)のすべて。
 */
const ORGANISM_RULES: OrganismRule[] = [
  { diseaseName: "コレラ", organisms: [[3001, 3002]] },
  { diseaseName: "細菌性赤痢", organisms: [[2500, 2504]] },
  { diseaseName: "腸管出血性大腸菌感染症", organisms: [[2003, 2003]] },
  { diseaseName: "腸チフス", organisms: [[2451, 2451]] },
  { diseaseName: "パラチフス", organisms: [[2452, 2452]] },
  {
    diseaseName: "カルバペネム耐性腸内細菌目細菌感染症",
    organisms: [[2000, 2699]],
    resistance: [{ drug: MEPM, minMic: 2, maxZone: 22, sir: ["I", "R"] }],
  },
  {
    diseaseName: "バンコマイシン耐性腸球菌感染症",
    organisms: [[1200, 1299]],
    named: [1202, 1206, 1210],
    resistance: [{ drug: VCM, minMic: 16, sir: ["R"] }],
  },
  {
    diseaseName: "バンコマイシン耐性黄色ブドウ球菌感染症",
    organisms: [[1301, 1306]],
    resistance: [{ drug: VCM, minMic: 16, sir: ["R"] }],
  },
  {
    diseaseName: "薬剤耐性アシネトバクター感染症",
    organisms: [[4400, 4449]],
    resistance: [
      { drug: IPM, minMic: 16, maxZone: 13, sir: ["R"], alternates: OTHER_CARBAPENEMS },
      { drug: AMK, minMic: 32, maxZone: 14, sir: ["R"] },
      { drug: CPFX, minMic: 4, maxZone: 15, sir: ["R"], alternates: OTHER_FLUOROQUINOLONES },
    ],
  },
];

function organismToken(code: number): string {
  return `${ORGANISM_SYSTEM}|${code}`;
}

/** 菌名だけで候補になる分離菌を引く `value-concept=` のトークン。 */
export function notifiableOrganismTokens(): string[] {
  const codes = ORGANISM_RULES.flatMap((rule) => {
    if (rule.named) return rule.named;
    if (rule.resistance) return [];
    return rule.organisms.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i));
  });
  return codes.map(organismToken);
}

/** 条件の最初に置いた薬剤。この薬剤で感受性でなかった結果を手がかりに株を引く。 */
function screeningCriteria(): ResistanceCriterion[] {
  return ORGANISM_RULES.flatMap((rule) => rule.resistance?.[0] ?? []);
}

/** 耐性の候補を引く薬剤の `code=` のトークン(判定が I・R の結果と組み合わせる)。 */
export function resistanceScreeningDrugTokens(): string[] {
  const drugs = new Set(screeningCriteria().flatMap((criterion) => [criterion.drug, ...(criterion.alternates ?? [])]));
  return [...drugs].map((drug) => `${ANTIMICROBIAL_SYSTEM}|${drug}`);
}

/** 判定が感受性でない(I・R)結果を引く `interpretation=` のトークン。 */
export const NON_SUSCEPTIBLE_TOKENS = ["I", "R"].map((code) => `${INTERPRETATION_SYSTEM}|${code}`);

/** MIC が届出基準の値以上の結果を引く `code-value-quantity=` の値(判定が S でも値で拾う)。 */
export function resistanceScreeningMicTokens(): string[] {
  const thresholds = new Map<string, number>();
  for (const criterion of screeningCriteria()) {
    thresholds.set(criterion.drug, Math.min(thresholds.get(criterion.drug) ?? Infinity, criterion.minMic));
  }
  return [...thresholds].map(([drug, minMic]) => `${ANTIMICROBIAL_SYSTEM}|${drug}$ge${minMic}`);
}

/**
 * 感受性の結果が条件の値を満たすか。値が無ければ null。
 * 「>8」は倍数希釈の次の濃度(16)以上を表すので、仕切りが「>」の MIC は 2 倍して比べる。
 */
function meetsThreshold(susceptibility: MicroSusceptibilityValues, criterion: ResistanceCriterion): boolean | null {
  const mic = Number(susceptibility.mic);
  if (susceptibility.mic && Number.isFinite(mic)) {
    if (susceptibility.comparator === "<" || susceptibility.comparator === "<=") return false;
    return (susceptibility.comparator === ">" ? mic * 2 : mic) >= criterion.minMic;
  }
  const zone = Number(susceptibility.zone);
  if (criterion.maxZone !== undefined && susceptibility.zone && Number.isFinite(zone)) return zone <= criterion.maxZone;
  return null;
}

function susceptibilityLabel(susceptibility: MicroSusceptibilityValues): string {
  const name = susceptibility.drugAbbreviation || susceptibility.drugName;
  const mic = micDisplay(susceptibility);
  const value = mic ? `MIC ${mic}` : susceptibility.zone ? `阻止円 ${susceptibility.zone} mm` : susceptibility.sir;
  return [name, value].filter(Boolean).join(" ");
}

/** 条件を満たした感受性の結果。満たさなければ undefined。 */
function criterionEvidence(
  isolate: MicroIsolateValues,
  criterion: ResistanceCriterion,
): MicroSusceptibilityValues | undefined {
  const primary = isolate.susceptibilities.find((s) => {
    if (s.drugCode !== criterion.drug) return false;
    return meetsThreshold(s, criterion) ?? criterion.sir.includes(s.sir);
  });
  if (primary) return primary;
  return isolate.susceptibilities.find((s) => criterion.alternates?.includes(s.drugCode) && s.sir === "R");
}

/** 分離菌が当たる届出対象と、その根拠(耐性の値)。当たらなければ null。 */
function organismRuleOf(isolate: MicroIsolateValues): { diseaseName: string; evidence: string } | null {
  const code = Number(isolate.organismCode);
  if (!isolate.organismCode || !Number.isInteger(code)) return null;
  for (const rule of ORGANISM_RULES) {
    if (!rule.organisms.some(([from, to]) => code >= from && code <= to)) continue;
    if (!rule.resistance || rule.named?.includes(code)) return { diseaseName: rule.diseaseName, evidence: "" };
    const evidences = rule.resistance.map((criterion) => criterionEvidence(isolate, criterion));
    if (evidences.every((evidence) => evidence !== undefined)) {
      return { diseaseName: rule.diseaseName, evidence: evidences.flatMap((e) => (e ? susceptibilityLabel(e) : [])).join("、") };
    }
  }
  return null;
}

/** 細菌検査結果(レポート・結果・検体)から届出対象の分離菌を拾う。取消・誤登録のレポートは見ない。 */
function microNotifiableDetections(
  reports: fhir4.DiagnosticReport[],
  observations: Map<string, fhir4.Observation>,
  specimens: Map<string, fhir4.Specimen>,
): NotifiableDetection[] {
  const detections: NotifiableDetection[] = [];
  for (const report of reports) {
    if (report.status === "entered-in-error" || report.status === "cancelled") continue;
    const reportObservations = observationIdsFromReport(report).flatMap((id) => observations.get(id) ?? []);
    const reportSpecimens = (report.specimen ?? []).flatMap(
      (reference) => specimens.get(reference.reference?.split("/").pop() ?? "") ?? [],
    );
    const values = parseMicroResultForm(report, reportObservations, reportSpecimens);
    for (const isolate of values.isolates) {
      const rule = organismRuleOf(isolate);
      if (!rule || !isolate.id) continue;
      detections.push({
        observationId: isolate.id,
        reportId: report.id ?? "",
        patientId: report.subject?.reference?.split("/").pop() ?? "",
        diseaseName: rule.diseaseName,
        source: "micro",
        date: localDay(report.effectiveDateTime),
        summary: [values.specimenTypeName, isolate.organismName, rule.evidence && `(${rule.evidence})`].filter(Boolean).join(" "),
        preliminary: report.status === "preliminary",
      });
    }
  }
  return detections;
}

// ---- 検体検査 ----

/** 検体検査の陽性から拾う感染症(infectionHelpers の種類)と届出基準の感染症名。 */
const LAB_RULES: { type: InfectionType; diseaseName: string }[] = [
  { type: "syphilis", diseaseName: "梅毒" },
  { type: "hiv", diseaseName: "後天性免疫不全症候群" },
];

/** 届出対象の検知に使う検体検査の結果を引く `code:below=` の値。 */
export const NOTIFIABLE_LAB_CODE_BELOW = infectionLabCodeBelow(LAB_RULES.map((rule) => rule.type));

/** 判定値がコードの項目(陽性 / 陰性 / 判定保留)の「陽性」を引く `value-concept=` のトークン。 */
export const POSITIVE_VALUE_TOKENS = ["http://jpfhir.jp/fhir/LaboResult/CodeSystem/JP_PosNegHold_CS|1"];

/** 異常と判定された結果を引く `interpretation=` のトークン(数値・文字の結果のため)。 */
export const ABNORMAL_INTERPRETATION_TOKENS = ["A", "AA", "H", "HH", "POS"].map(
  (code) => `${INTERPRETATION_SYSTEM}|${code}`,
);

function labValueText(observation: fhir4.Observation): string {
  if (observation.valueQuantity?.value != null) {
    return [observation.valueQuantity.value, observation.valueQuantity.unit].filter((v) => v !== undefined && v !== "").join(" ");
  }
  return (
    observation.valueCodeableConcept?.coding?.[0]?.display ??
    observation.valueCodeableConcept?.text ??
    observation.valueString ??
    ""
  );
}

/**
 * 検体検査の結果から届出対象の陽性を拾う。陽性と読めない結果(陰性・判定不明)は候補にしない。
 * reportIdByObservation は結果 → レポートの id(カルテで結果を開くのに使う)。
 */
function labNotifiableDetections(
  observations: fhir4.Observation[],
  reportIdByObservation: Map<string, string>,
): NotifiableDetection[] {
  return observations.flatMap((observation) => {
    if (!observation.id || observation.status === "entered-in-error" || observation.status === "cancelled") return [];
    const rule = LAB_RULES.find((r) => r.type === labType(observation));
    if (!rule || labResultOutcome(observation) !== "positive") return [];
    const name = observation.code?.coding?.find((c) => c.display)?.display ?? observation.code?.text ?? "";
    return [
      {
        observationId: observation.id,
        reportId: reportIdByObservation.get(observation.id) ?? "",
        patientId: observation.subject?.reference?.split("/").pop() ?? "",
        diseaseName: rule.diseaseName,
        source: "lab" as const,
        date: localDay(observation.effectiveDateTime),
        summary: [name, labValueText(observation)].filter(Boolean).join(" "),
        preliminary: observation.status === "preliminary",
      },
    ];
  });
}

/** 検知の根拠を 1 行にする(「2026-12-05 細菌検査 静脈血 Escherichia coli(MEPM MIC 4)」)。発生届の診断方法の初期値に使う。 */
export function detectionEvidenceLine(detection: NotifiableDetection): string {
  return [
    detection.date,
    NOTIFIABLE_DETECTION_SOURCE_LABELS[detection.source],
    detection.summary,
    detection.preliminary ? "(中間報告)" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * 検索結果のリソース(細菌検査・検体検査のレポートと結果、検体が混ざったもの)から検知を拾う。
 * 同じ Observation を 2 つの検索が返しても 1 件にする。
 */
export function notifiableDetectionsOf(resources: fhir4.Resource[]): NotifiableDetection[] {
  const reports = new Map<string, fhir4.DiagnosticReport>();
  const observations = new Map<string, fhir4.Observation>();
  const specimens = new Map<string, fhir4.Specimen>();
  for (const resource of resources) {
    if (!resource.id) continue;
    if (resource.resourceType === "DiagnosticReport") reports.set(resource.id, resource as fhir4.DiagnosticReport);
    if (resource.resourceType === "Observation") observations.set(resource.id, resource as fhir4.Observation);
    if (resource.resourceType === "Specimen") specimens.set(resource.id, resource as fhir4.Specimen);
  }
  const microReports = [...reports.values()].filter((report) =>
    report.category?.some((category) => category.coding?.some((c) => c.code === "MB")),
  );
  const reportIdByObservation = new Map<string, string>();
  for (const report of reports.values()) {
    for (const id of observationIdsFromReport(report)) reportIdByObservation.set(id, report.id ?? "");
  }
  return [
    ...microNotifiableDetections(microReports, observations, specimens),
    ...labNotifiableDetections([...observations.values()], reportIdByObservation),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.observationId.localeCompare(b.observationId));
}
