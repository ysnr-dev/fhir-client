import { rxInquiryBadge, rxInquiryTasksByOrderId } from "./rxInquiryHelpers";
import { rxTasksByOrderId } from "./rxTaskHelpers";
import { proxyEntererNamesByOrderId } from "./orderProxyEntererHelpers";
import { proxyEntererNamesByTarget } from "./provenanceHelpers";
import { epochOf, isDateOnly, localDay, WEEKDAY_LABELS, weekdayOf } from "../lib/dates";
import {
  clinicalNoteProblem,
  isDischargeSummary,
  isNursingSummary,
  referencedResponseIds,
} from "./clinicalNoteHelpers";
import type { ProblemRef } from "./conditionHelpers";
import {
  departmentOrderKindOf,
  isOrderKind,
  ORDER_KIND_CORE,
  ORDER_KIND_LABELS,
  type OrderKind,
} from "./orderKinds";
import { isInjectionServiceRequest } from "./injectionHelpers";
import {
  isLabServiceRequest,
  isOrderItemRequest,
  labOrderItemRequests,
} from "./labOrderHelpers";
import { labTaskStatus, labTasksByOrderId, type LabTaskStatus } from "./labTaskHelpers";
import { isMicroServiceRequest, microOrderItemRequests } from "./microOrderHelpers";
import { microOrderStatus, microTasksByOrderId, type MicroTaskStatus } from "./microTaskHelpers";
import {
  isPathoServiceRequest,
  pathoOrderItemRequests,
  pathoOrderResponseIds,
} from "./pathoOrderHelpers";
import { pathoTaskStatus, pathoTasksByOrderId, type PathoTaskStatus } from "./pathoTaskHelpers";
import { isDraftReportStatus, pathoReportImportance, pathoReportResponseIds } from "./pathoResultHelpers";
import { pathwayOf } from "./pathwayApplyHelpers";
import type { PathwayEvaluationCard } from "./pathwayKarteHelpers";
import { adverseEventLabel, type AdverseEventRecord } from "./adverseEventHelpers";
import { tumorAssessmentLabel, type TumorAssessment } from "./tumorResponseHelpers";
import { immunizationDay, immunizationLabel, type ImmunizationRecord } from "./immunizationHelpers";
import { lineDrainLabel, type LineDrainRecord } from "./lineDrainHelpers";
import { implantLabel, type ImplantRecord } from "./implantHelpers";
import { departmentOf, ORDER_TYPE_SYSTEM } from "./orderHeader";
import { isPrescriptionServiceRequest, prescriptionProblem } from "./prescriptionHelpers";
import { categoryCoding } from "./shared";
import {
  RAD_ORDER_TYPE,
  isRadServiceRequest,
  radOrderItemRequests,
  radOrderResponseIds,
} from "./radOrderHelpers";
import { radPerformsByOrderId, type RadPerformDisplay } from "./radResultHelpers";
import { radTaskStatus, radTasksByOrderId, type RadTaskStatus } from "./radTaskHelpers";
import {
  PHYSIO_ORDER_TYPE,
  isPhysioServiceRequest,
  physioOrderItemRequests,
  physioOrderResponseIds,
} from "./physioOrderHelpers";
import { physioPerformsByOrderId, type PhysioPerformDisplay } from "./physioResultHelpers";
import {
  physioTaskStatus,
  physioTasksByOrderId,
  type PhysioTaskStatus,
} from "./physioTaskHelpers";
import {
  isTreatmentServiceRequest,
  treatmentOrderItemRequests,
} from "./treatmentOrderHelpers";
import { treatmentPerformsByOrderId, type TreatmentPerformDisplay } from "./treatmentResultHelpers";
import {
  isMedicalManagementServiceRequest,
  medicalManagementItemsByOrderId,
  type MedicalManagementItemDisplay,
} from "./medicalManagementOrderHelpers";
import { isMealServiceRequest } from "./mealOrderHelpers";
import { isNursingServiceRequest } from "./nursingOrderHelpers";
import { isRegimenServiceRequest, regimenOrderOf } from "./regimenOrderHelpers";
import {
  consultOrderResponseIds,
  isConsultServiceRequest,
} from "./consultOrderHelpers";
import {
  consultTaskStatus,
  consultTasksByOrderId,
  type ConsultTaskStatus,
} from "./consultTaskHelpers";
import { isTeamRequestServiceRequest, teamRequestResponseIds } from "./teamRequestHelpers";
import { isDocumentFormResponse } from "./documentFormQuestionnaire";
import { documentReviewOf } from "./documentReviewHelpers";
import { teamRequestTaskStatus, teamRequestTasksByOrderId, type TeamRequestTaskStatus } from "./teamRequestTaskHelpers";
import {
  injectionTaskStatus,
  injectionTasksByOrderId,
  type InjectionTaskStatus,
} from "./injectionTaskHelpers";
import {
  injectionPerformsByOrderId,
  type InjectionPerformDisplay,
} from "./injectionPerformHelpers";
import {
  isTransfusionServiceRequest,
  transfusionOrderItemRequests,
} from "./transfusionOrderHelpers";
import {
  transfusionTaskStatus,
  transfusionTasksByOrderId,
  type TransfusionTaskStatus,
} from "./transfusionTaskHelpers";
import {
  transfusionPerformsByOrderId,
  type TransfusionPerformDisplay,
} from "./transfusionResultHelpers";
import {
  transfusionDispensesByOrderId,
  type TransfusionDispenseDisplay,
} from "./transfusionDispenseHelpers";
import { autologousUnitsByOrderId, type AutologousUnit } from "./autologousHelpers";
import {
  isRadiotherapyServiceRequest,
  radiotherapyConsultRequest,
} from "./radiotherapyOrderHelpers";
import {
  radiotherapyFractionsByOrderId,
  type RadiotherapyFractionDisplay,
} from "./radiotherapyResultHelpers";
import { radiotherapyCourseSummariesByOrderId } from "./radiotherapySummaryHelpers";
import {
  radiotherapyTaskStatus,
  radiotherapyTasksByOrderId,
  type RadiotherapyTaskStatus,
} from "./radiotherapyTaskHelpers";
import { isRehabServiceRequest } from "./rehabOrderHelpers";
import { rehabTaskStatus, rehabTasksByOrderId, type RehabTaskStatus } from "./rehabTaskHelpers";
import { rehabPerformsByOrderId, type RehabPerformDisplay } from "./rehabResultHelpers";
import { isDialysisServiceRequest } from "./dialysisOrderHelpers";
import { dialysisTaskStatus, dialysisTasksByOrderId, type DialysisTaskStatus } from "./dialysisTaskHelpers";
import {
  dialysisSessionsByOrderId,
  groupDialysisSessions,
  type DialysisSessionDisplay,
} from "./dialysisResultHelpers";
import {
  isNutritionGuidanceServiceRequest,
  nutritionGuidanceOrderResponseIds,
} from "./nutritionGuidanceOrderHelpers";
import {
  nutritionGuidanceTaskStatus,
  nutritionGuidanceTasksByOrderId,
  type NutritionGuidanceTaskStatus,
} from "./nutritionGuidanceTaskHelpers";
import {
  nutritionGuidancePerformsByOrderId,
  type NutritionGuidancePerformDisplay,
} from "./nutritionGuidanceResultHelpers";
import { isMedicationGuidanceServiceRequest } from "./medicationGuidanceOrderHelpers";
import {
  medicationGuidanceTaskStatus,
  medicationGuidanceTasksByOrderId,
  type MedicationGuidanceTaskStatus,
} from "./medicationGuidanceTaskHelpers";
import {
  medicationGuidancePerformsByOrderId,
  type MedicationGuidancePerformDisplay,
} from "./medicationGuidanceResultHelpers";
import {
  treatmentTaskStatus,
  treatmentTasksByOrderId,
  type TreatmentTaskStatus,
} from "./treatmentTaskHelpers";
import {
  SURGERY_ORDER_TYPE,
  isSurgeryServiceRequest,
  surgeryOrderItemRequests,
  surgeryOrderResponseIds,
} from "./surgeryOrderHelpers";
import {
  surgeryTaskStatus,
  surgeryTasksByOrderId,
  type SurgeryTaskStatus,
} from "./surgeryTaskHelpers";
import { surgeryPerformsByOrderId, type SurgeryPerformDisplay } from "./surgeryResultHelpers";
import { anesthesiaPreopsByOrderId } from "./anesthesiaPreopHelpers";
import {
  ENDOSCOPY_ORDER_TYPE,
  isEndoscopyServiceRequest,
  endoscopyOrderItemRequests,
  endoscopyOrderResponseIds,
} from "./endoscopyOrderHelpers";
import { endoscopyPerformsByOrderId, type EndoscopyPerformDisplay } from "./endoscopyResultHelpers";
import {
  endoscopyTaskStatus,
  endoscopyTasksByOrderId,
  type EndoscopyTaskStatus,
} from "./endoscopyTaskHelpers";
import {
  parseQuestionnaireResponseMeta,
  questionnaireCanonical,
  questionnaireResponseProblem,
} from "./questionnaireResponseHelpers";
import {
  groupVitalEntries,
  vitalEntryDepartment,
  vitalEntryProblem,
  type VitalEntry,
} from "./vitalHelpers";

// カルテ画面のタイムライン(診療日ごとの時系列表示)を組み立てる純粋ロジック。
//
// 診療記録(Composition) / 処方・注射(ServiceRequest + MedicationRequest) / 単独登録の
// テンプレート回答(QuestionnaireResponse) / バイタル(Observation)を 1 本の時系列に
// まとめる。検索は別々に
// ページングされるため、「どこまで表示してよいか」の判断が要になる
// (buildKarteTimeline の安全カットオフを参照)。
//
// 処方・注射・検体検査は同じ ServiceRequest 検索(1 本のページング)で取得し、
// category のオーダー種別でカードの種別に振り分ける。

export type KarteItemKind =
  | "note"
  | "vital"
  | "prescription"
  | "injection"
  | OrderKind
  | "qr"
  | "pathway-evaluation"
  | "adverse-event"
  | "tumor-response"
  | "line-drain"
  | "implant"
  | "immunization";

export const KARTE_KIND_LABELS: Record<KarteItemKind, string> = {
  note: "診療記録",
  vital: "バイタル",
  prescription: "処方",
  injection: "注射",
  ...ORDER_KIND_LABELS,
  qr: "テンプレート",
  "pathway-evaluation": "パス評価",
  "adverse-event": "有害事象",
  "tumor-response": "治療効果",
  "line-drain": "留置物",
  implant: "植込み機器",
  immunization: "予防接種",
};

/** オーダーではない記録の種別(カルテ印刷の左段。オーダーのヘッダを持たない)。 */
const KARTE_RECORD_KINDS = [
  "note",
  "vital",
  "qr",
  "pathway-evaluation",
  "adverse-event",
  "tumor-response",
  "line-drain",
  "implant",
  "immunization",
] as const;
type KarteRecordKind = (typeof KARTE_RECORD_KINDS)[number];

export function isKarteRecordItem(item: Pick<KarteTimelineItem, "kind">): boolean {
  return (KARTE_RECORD_KINDS as readonly KarteItemKind[]).includes(item.kind);
}

/**
 * オーダーのヘッダ ServiceRequest の種別。buildKarteTimeline の振り分けと同じ順で判定する
 * (明細と看護指示を先に外す)。カルテ外の一覧(承認待ち)が種別名と詳細モーダルの kind を
 * 出すために使う。明細と、どの種別にも当たらない SR は null。
 */
export function orderKindOf(
  sr: fhir4.ServiceRequest,
): Exclude<KarteItemKind, KarteRecordKind> | "nursing-order" | "chemo-regimen" | null {
  if (isOrderItemRequest(sr)) return null;
  if (isNursingServiceRequest(sr)) return "nursing-order";
  if (isRegimenServiceRequest(sr)) return "chemo-regimen";
  const departmentKind = departmentOrderKindOf(sr);
  if (departmentKind) return departmentKind;
  if (isInjectionServiceRequest(sr)) return "injection";
  if (isPrescriptionServiceRequest(sr)) return "prescription";
  return null;
}

/**
 * カードに出す種別名。レジメンから出た注射・処方は、注射/処方であることより
 * 「化学療法の一部」であることが先に読めた方がよいので「化学療法」と出す
 * (どちらのオーダーかは副題に添える)。
 */
export function karteItemKindLabel(
  item: Pick<KarteTimelineItem, "kind"> & {
    serviceRequest?: fhir4.ServiceRequest;
    note?: fhir4.Composition;
    response?: fhir4.QuestionnaireResponse;
  },
): string {
  if ((item.kind === "injection" || item.kind === "prescription") && item.serviceRequest) {
    if (regimenOrderOf(item.serviceRequest)) return "化学療法";
  }
  // 退院時サマリーは診療記録と同じ器だが、バッジでは文書として見分けられるようにする。
  if (item.kind === "note" && item.note && isDischargeSummary(item.note)) return "退院時サマリー";
  if (item.kind === "note" && item.note && isNursingSummary(item.note)) return "看護サマリー";
  // 様式テンプレートで作った文書の回答は、テンプレート回答ではなく文書として見せる。
  if (item.kind === "qr" && item.response && isDocumentFormResponse(item.response)) return "文書作成";
  return KARTE_KIND_LABELS[item.kind];
}

/** 部門オーダー(orderKinds.ts の種別)のカード。 */
export type KarteOrderItem = Extract<KarteTimelineItem, { kind: OrderKind }>;

export function isOrderItem(item: KarteTimelineItem): item is KarteOrderItem {
  return isOrderKind(item.kind);
}

interface KarteItemBase {
  id: string;
  /** 診療日 "YYYY-MM-DD"。日付を持たないリソースは空文字。 */
  day: string;
  /** 同一診療日内の並び替えに使う元の日時文字列。 */
  dateTime: string;
  /** 診療日パネルに出す見出し。 */
  label: string;
  /** 代行入力した人の氏名(診療記録とオーダー)。代行入力でなければ無い。 */
  proxyEntererName?: string;
}

export type KarteTimelineItem = KarteItemBase &
  (
    | { kind: "note"; note: fhir4.Composition }
    // 1 回の測定は項目ごとの Observation に分かれるので、束ねたものを 1 枚のカードにする。
    | { kind: "vital"; entry: VitalEntry }
    | {
        kind: "prescription";
        serviceRequest: fhir4.ServiceRequest;
        medicationRequests: fhir4.MedicationRequest[];
        /** 疑義照会の状態(「疑義照会中」「処方変更待ち」)。無ければ空。 */
        inquiryBadge: string;
      }
    | {
        kind: "injection";
        serviceRequest: fhir4.ServiceRequest;
        medicationRequests: fhir4.MedicationRequest[];
        /** 注射の進捗。Task がまだ無いオーダー(誰も触っていない)は依頼済。 */
        status: InjectionTaskStatus;
        /**
         * 進捗の Task そのもの。輸血と同じく、カルテのカードから中止を書き込むのに
         * 既にある Task を渡す必要がある(status だけだと二重に作ってしまう)。
         */
        task: fhir4.Task | undefined;
        /**
         * 実施記録(施用)。1 日に複数回の施用があるので配列。進捗に関わらず常に出す
         * (実施せず の記録は Task を動かさないが、記録としては見せる)。
         */
        performs: InjectionPerformDisplay[];
        /** 疑義照会の状態(「疑義照会中」「処方変更待ち」)。無ければ空。 */
        inquiryBadge: string;
      }
    // 検体検査の明細(検査項目・パネルの構成項目)も ServiceRequest なので、
    // オーダーのヘッダにぶら下がるぶんを itemRequests に集めて渡す。
    | {
        kind: "lab-order";
        serviceRequest: fhir4.ServiceRequest;
        itemRequests: fhir4.ServiceRequest[];
        /** このオーダーを元に登録された検査結果の id。空なら結果はまだ無い。 */
        reportId: string;
        /** 結果の報告区分。"preliminary" なら中間、"corrected" なら訂正のバッジを出す。 */
        reportStatus: string;
        /** 部門の進捗。Task がまだ無いオーダー(部門が触っていない)は依頼済。 */
        status: LabTaskStatus;
      }
    // 細菌検査も明細(検体グループ・検査項目)が ServiceRequest なので同じ形。
    | {
        kind: "micro-order";
        serviceRequest: fhir4.ServiceRequest;
        itemRequests: fhir4.ServiceRequest[];
        /** このオーダーを元に登録された細菌検査結果の id。空なら結果はまだ無い。 */
        reportId: string;
        /** 結果の報告区分。"preliminary" なら中間報告のバッジを出す。 */
        reportStatus: string;
        /** 部門の進捗。Task がまだ無いオーダー(部門が触っていない)は依頼済。 */
        status: MicroTaskStatus;
      }
    // 病理検査は明細が検体で、進捗(Task)と病理レポートの両方を持つ。
    | {
        kind: "patho-order";
        serviceRequest: fhir4.ServiceRequest;
        /** 検体明細。多部位の生検があるので複数になる。 */
        itemRequests: fhir4.ServiceRequest[];
        /** このオーダーを元に登録された病理レポートの id。空ならレポートはまだ無い。 */
        reportId: string;
        /** レポートの報告区分。中間・訂正・追加のときにバッジを出す。 */
        reportStatus: string;
        /** レポートの重要度(悪性・悪性疑い)。指定なしは空。 */
        reportImportance: string;
        /** 部門の進捗。Task がまだ無いオーダー(部門が触っていない)は依頼済。 */
        status: PathoTaskStatus;
      }
    // 放射線検査も明細(撮影項目・セットの構成項目)が ServiceRequest なので、
    // オーダーのヘッダにぶら下がるぶんを itemRequests に集めて渡す。
    | {
        kind: "rad-order";
        serviceRequest: fhir4.ServiceRequest;
        itemRequests: fhir4.ServiceRequest[];
        /** 読影レポートの id。空ならまだ読影していない。 */
        reportId: string;
        /** 読影レポートの報告区分。"preliminary" なら暫定、"amended" なら訂正のバッジを出す。 */
        reportStatus: string;
        /** 部門の進捗。Task がまだ無いオーダー(部門が触っていない)は依頼済。 */
        status: RadTaskStatus;
        /** 実施記録。未実施なら空。取消 → 再実施で複数残ることがある。 */
        performs: RadPerformDisplay[];
      }
    // 生理検査も明細(検査項目・セットの構成項目)が ServiceRequest なので、
    // オーダーのヘッダにぶら下がるぶんを itemRequests に集めて渡す。
    // 放射線と違い被曝線量は持たない。
    | {
        kind: "physio-order";
        serviceRequest: fhir4.ServiceRequest;
        itemRequests: fhir4.ServiceRequest[];
        /** 所見レポートの id。空ならまだ書いていない。 */
        reportId: string;
        /** 所見レポートの報告区分。"preliminary" なら暫定、"amended" なら訂正のバッジを出す。 */
        reportStatus: string;
        /** 部門の進捗。Task がまだ無いオーダー(部門が触っていない)は依頼済。 */
        status: PhysioTaskStatus;
        /** 実施記録。未実施なら空。取消 → 再実施で複数残ることがある。 */
        performs: PhysioPerformDisplay[];
      }
    // 内視鏡も生理検査と同型。
    | {
        kind: "endoscopy-order";
        serviceRequest: fhir4.ServiceRequest;
        itemRequests: fhir4.ServiceRequest[];
        /** 所見レポートの id。空ならまだ書いていない。 */
        reportId: string;
        /** 所見レポートの報告区分。"preliminary" なら暫定、"amended" なら訂正のバッジを出す。 */
        reportStatus: string;
        /** 部門の進捗。Task がまだ無いオーダー(部門が触っていない)は依頼済。 */
        status: EndoscopyTaskStatus;
        /** 実施記録。未実施なら空。取消 → 再実施で複数残ることがある。 */
        performs: EndoscopyPerformDisplay[];
      }
    // 処置も同型。違うのは明細が検査目的・特別指示(テンプレート回答)を持たないこと。
    | {
        kind: "treatment-order";
        serviceRequest: fhir4.ServiceRequest;
        itemRequests: fhir4.ServiceRequest[];
        /** 部門の進捗。Task がまだ無いオーダー(部門が触っていない)は依頼済。 */
        status: TreatmentTaskStatus;
        /** 実施記録。未実施なら空。取消 → 再実施で複数残ることがある。 */
        performs: TreatmentPerformDisplay[];
      }
    // 手術(申込)。他部門と同じく実施記録を持つが、進捗に入室中が挟まる。
    | {
        kind: "surgery-order";
        serviceRequest: fhir4.ServiceRequest;
        itemRequests: fhir4.ServiceRequest[];
        /** 手術部の進捗。Task がまだ無いオーダーは申込済。 */
        status: SurgeryTaskStatus;
        /** 実施記録。未実施なら空。 */
        performs: SurgeryPerformDisplay[];
        /** 麻酔科術前診察の回答。まだ書かれていなければ無い。 */
        anesthesiaPreop?: fhir4.QuestionnaireResponse;
      }
    // 食事(給食)。他のオーダーと違い明細も進捗 Task も実施記録も持たないので、
    // カードに出すものは ServiceRequest 1 本の中で完結する。
    | { kind: "meal-order"; serviceRequest: fhir4.ServiceRequest }
    // 輸血。病理と同じくヘッダ + 製剤明細の 2 層で、手術と同じく実施記録を持つ。
    | {
        kind: "transfusion-order";
        serviceRequest: fhir4.ServiceRequest;
        /** 製剤明細。1 オーダーに複数の製剤を混ぜられる。 */
        itemRequests: fhir4.ServiceRequest[];
        /** 輸血部門の進捗。Task がまだ無いオーダー(部門が触っていない)は依頼済。 */
        status: TransfusionTaskStatus;
        /**
         * 進捗の Task そのもの。他の種別は status しか持たないが、輸血は
         * 投与するのが病棟なのでカルテのカードからも実施入力を開く
         * (docs/transfusion-order-design.md §5.1)。実施登録は Task を実施済へ
         * 更新する transaction なので、実物が要る(無いまま POST すると
         * 既にある Task と二重になる)。
         */
        task: fhir4.Task | undefined;
        /** 実施記録。未実施なら空。 */
        performs: TransfusionPerformDisplay[];
        /** 出庫記録。出庫前なら空。 */
        dispenses: TransfusionDispenseDisplay[];
        /** 自己血の採血記録。 */
        collections: AutologousUnit[];
      }
    // リハビリ。食事と同じ期間継続型で明細は持たないが、進捗 Task と実施記録は持つ。
    // 1 オーダーに実施が何十件も積み上がるので、カードは先頭数件と件数だけを出す。
    | {
        kind: "rehab-order";
        serviceRequest: fhir4.ServiceRequest;
        /** リハ部門の受け入れ状態。Task がまだ無いオーダーは依頼済。 */
        status: RehabTaskStatus;
        /** 実施記録(新しい順)。 */
        performs: RehabPerformDisplay[];
      }
    // 透析。リハビリと同じ期間継続型で、Task は部門の受け入れ状態。
    | {
        kind: "dialysis-order";
        serviceRequest: fhir4.ServiceRequest;
        /** 透析部門の受け入れ状態。Task がまだ無いオーダーは依頼済。 */
        status: DialysisTaskStatus;
        /** 各回の実施(新しい順)。 */
        performs: DialysisSessionDisplay[];
      }
    // 栄養指導。リハビリと同じ期間継続型で、進捗 Task と実施記録(指導 1 回ぶん)を持つ。
    // カードは先頭数件と件数だけを出す。
    | {
        kind: "nutrition-guidance-order";
        serviceRequest: fhir4.ServiceRequest;
        /** 栄養部門の受け入れ状態。Task がまだ無いオーダーは依頼済。 */
        status: NutritionGuidanceTaskStatus;
        /** 実施記録(新しい順)。 */
        performs: NutritionGuidancePerformDisplay[];
      }
    // 服薬指導。栄養指導と同じ期間継続型(docs/medication-guidance-order-design.md)。
    | {
        kind: "medication-guidance-order";
        serviceRequest: fhir4.ServiceRequest;
        /** 薬剤部の受け入れ状態。Task がまだ無いオーダーは依頼済。 */
        status: MedicationGuidanceTaskStatus;
        /** 実施記録(新しい順)。 */
        performs: MedicationGuidancePerformDisplay[];
      }
    // 指導・管理料。登録と同時に実施済で進捗 Task は持たず、算定した項目(実施記録)を並べる。
    | {
        kind: "medical-management-order";
        serviceRequest: fhir4.ServiceRequest;
        items: MedicalManagementItemDisplay[];
      }
    // 他科依頼。明細も実施記録も持たず、返ってくるのは回答の診療記録。
    // 回答への参照はオーダー自身が持つ(ServiceRequest のローカル拡張。
    // docs/consult-order-design.md §2.3)ので、ここで別に突き合わせる必要は無い。
    | {
        kind: "consult-order";
        serviceRequest: fhir4.ServiceRequest;
        /** 依頼先科の対応状況。Task がまだ無いオーダーは依頼済。 */
        status: ConsultTaskStatus;
        /**
         * この依頼を受けて書かれた放射線治療の治療処方(ServiceRequest.id)。参照は治療処方の
         * 側だけが持つので、ここで逆引きする(docs/radiotherapy-order-design.md §2.5)。
         */
        radiotherapyOrderIds: string[];
      }
    // チーム依頼。明細も実施記録も持たず、回診記録は診療記録(経過記録 + category)として別のカードになる。
    | {
        kind: "team-request";
        serviceRequest: fhir4.ServiceRequest;
        /** チームの対応状況。Task がまだ無い依頼は依頼済。 */
        status: TeamRequestTaskStatus;
      }
    // 放射線治療の治療処方。明細を持たないヘッダ 1 本に、照射記録(1 回の照射)が積み上がる。
    | {
        kind: "radiotherapy-order";
        serviceRequest: fhir4.ServiceRequest;
        status: RadiotherapyTaskStatus;
        /** 照射記録(新しい順)。 */
        fractions: RadiotherapyFractionDisplay[];
        /** 治療終了サマリーを書いてあるか(中身は詳細で見る)。 */
        hasCourseSummary: boolean;
      }
    | { kind: "qr"; response: fhir4.QuestionnaireResponse; questionnaire?: fhir4.Questionnaire }
    // クリニカルパスのアウトカムの評価のうち、記載(S/O/A/P・自由記載・コメント)のあるもの。
    | { kind: "pathway-evaluation"; evaluation: PathwayEvaluationCard }
    // 化学療法・放射線治療の有害事象(CTCAE Grade)。
    | { kind: "adverse-event"; record: AdverseEventRecord }
    // 治療効果の評価 1 回(ベースラインと効果判定)。評価日に置く。
    | { kind: "tumor-response"; assessment: TumorAssessment }
    // 留置物(挿入の Procedure)。
    | { kind: "line-drain"; record: LineDrainRecord }
    // 植込み機器(植込みの Procedure)。
    | { kind: "implant"; record: ImplantRecord }
    // 予防接種(接種 1 件)。
    | { kind: "immunization"; record: ImmunizationRecord }
  );

export interface KarteDayGroup {
  day: string;
  items: KarteTimelineItem[];
}

export interface KarteTimelineInput {
  noteBundles: fhir4.Bundle[];
  prescriptionBundles: fhir4.Bundle[];
  /**
   * 先読みしたオーダー(日付未定 / 開始日が今日より後)。オーダーのページングは
   * 開始日(occurrence)が今日以前のものを新しい順に読むので、日付未定のものや開始日が
   * 先のものはそこに含まれない。件数で切らずに全件読めるよう、状態で切った別クエリの
   * 結果をここで受ける(未定は未処理の仕事なので溜まらず、未来の予定も有限)。
   * ページング側と同じオーダーが入りうるが、id で寄せるので二重には出ない。
   */
  pendingBundles: fhir4.Bundle[];
  responseBundles: fhir4.Bundle[];
  vitalBundles: fhir4.Bundle[];
  /**
   * パス評価のカード(記載のある評価)。患者ぶんを全部読んであるので、ページングの判定(カットオフ)には
   * 加わらず、表示範囲に入った日から出る。
   */
  pathwayEvaluations: PathwayEvaluationCard[];
  /** 有害事象。パス評価と同じく患者ぶんを全部読んであり、カットオフには加わらない。 */
  adverseEvents: AdverseEventRecord[];
  /** 治療効果の評価。有害事象と同じく患者ぶんを全部読んであり、カットオフには加わらない。 */
  tumorResponses: TumorAssessment[];
  /** 留置物。有害事象と同じく患者ぶんを全部読んであり、カットオフには加わらない。 */
  lineDrains: LineDrainRecord[];
  /** 植込み機器。有害事象と同じく患者ぶんを全部読んであり、カットオフには加わらない。 */
  implants: ImplantRecord[];
  /** 予防接種。有害事象と同じく患者ぶんを全部読んであり、カットオフには加わらない。 */
  immunizations: ImmunizationRecord[];
  noteHasNext: boolean;
  prescriptionHasNext: boolean;
  responseHasNext: boolean;
  vitalHasNext: boolean;
}

export interface KarteTimelineResult {
  groups: KarteDayGroup[];
  /** まだ読み込んでいない、より古いデータが残っているか。 */
  hasMore: boolean;
  /**
   * 表示してよい範囲の境界。この日付より新しい日だけが groups に出ている
   * (undefined は全件読み込み済み)。診療日ペインが「どの日まで読み込み済みか」の
   * 判定に使う。
   */
  cutoff: string | undefined;
  /**
   * 次ページを読むべきソース。表示範囲(カットオフ)を押し下げているものだけを
   * 対象にして、片方に大量データがある患者で無駄な取得をしないようにする。
   */
  pending: { note: boolean; prescription: boolean; qr: boolean; vital: boolean };
}

/** 未ロードのソースがあるうちは何も表示できないことを表す番兵(どの日付文字列よりも大きい)。 */
const CUTOFF_BLOCK_ALL = "￿";

/** カルテ内で一意なアイテムキー。スクロール先の特定に使う。 */
export function karteItemKey(item: Pick<KarteTimelineItem, "kind" | "id">): string {
  return `${item.kind}:${item.id}`;
}

/**
 * カードを消すと削除される本体の参照。削除の理由をリクエストへ渡す相手(lib/deleteReasonStage)と、
 * カルテ印刷で削除の来歴を引く相手に使う。
 */
export function karteItemMainReferences(item: KarteTimelineItem): string[] {
  switch (item.kind) {
    case "note":
      return [`Composition/${item.id}`];
    case "qr":
      return [`QuestionnaireResponse/${item.id}`];
    case "vital":
      return item.entry.observations.flatMap((observation) =>
        observation.id ? [`Observation/${observation.id}`] : [],
      );
    case "pathway-evaluation":
      return item.evaluation.observation.id ? [`Observation/${item.evaluation.observation.id}`] : [];
    case "adverse-event":
    case "tumor-response":
      return [`Observation/${item.id}`];
    case "line-drain":
    case "implant":
      return [`Procedure/${item.id}`];
    case "immunization":
      return [`Immunization/${item.id}`];
    default:
      return [`ServiceRequest/${item.id}`];
  }
}

function dedupeById<T extends fhir4.Resource>(resources: T[]): T[] {
  const byId = new Map<string, T>();
  for (const resource of resources) {
    // オフセットページングは保存と競合すると同じリソースが複数ページに現れうる。
    if (resource.id) byId.set(resource.id, resource);
  }
  return Array.from(byId.values());
}

function resourcesOf(bundles: fhir4.Bundle[]): fhir4.Resource[] {
  return bundles.flatMap((bundle) =>
    (bundle.entry ?? []).map((entry) => entry.resource).filter((r): r is fhir4.Resource => Boolean(r)),
  );
}

function pickByType<T extends fhir4.Resource>(
  resources: fhir4.Resource[],
  resourceType: T["resourceType"],
): T[] {
  return dedupeById(resources.filter((r): r is T => r.resourceType === resourceType));
}

function dayOf(dateTime: string | undefined): string {
  return localDay(dateTime);
}

// ---- 日付未定 ----
//
// 「実施予定日がまだ決まっていない」オーダーを置く仮想の診療日。時系列の最上部に出す。
//
// 既にある「日付なし」(day = "")とは別物。あちらは日付を持たないリソース(データ不備)を
// 最下部に集めるもので、こちらは予定が未定という正常な状態を指す。混ぜると
// 「入れ忘れ」と「これから決める」が同じ見た目になってしまう。
export const KARTE_UNSCHEDULED_DAY = "unscheduled";

/**
 * 日付未定を許すオーダー種別(CodeSystem/order-type のコード)。
 *
 * 全種別が開始日を occurrence に書く(fhir/shared.ts 冒頭)ので、occurrence が無いのは
 * 「未定」か「occurrence を持たないオーダー」のどちらか。ここに無い種別は
 * 後者とみなして登録日(authoredOn)の日に出し、「日付未定」には落とさない。
 * 他の種別で未定を許したくなったら、フォームの必須検証を外してここに足す。
 */
const UNSCHEDULABLE_ORDER_TYPES = new Set<string>([
  SURGERY_ORDER_TYPE.code,
  RAD_ORDER_TYPE.code,
  PHYSIO_ORDER_TYPE.code,
  ENDOSCOPY_ORDER_TYPE.code,
]);

/** 診療日の降順比較。日付未定は常に先頭。localeCompare の照合順に依存させない。 */
export function compareKarteDaysDesc(a: string, b: string): number {
  if (a === b) return 0;
  if (a === KARTE_UNSCHEDULED_DAY) return -1;
  if (b === KARTE_UNSCHEDULED_DAY) return 1;
  return b.localeCompare(a);
}

/** 診療日の表示名。タイムラインの見出しと診療日ペインで共用する。 */
export function karteDayLabel(day: string): string {
  if (day === KARTE_UNSCHEDULED_DAY) return "日付未定";
  return day || "日付なし";
}

/** 診療日の年(YYYY)。日付未定・日付なしは年が無いので undefined。 */
export function karteDayYear(day: string): string | undefined {
  const parts = /^(\d{4})-\d{2}-\d{2}$/.exec(day);
  return parts ? parts[1] : undefined;
}

/**
 * 診療日ペイン用の短い表示名(例: 09/01(火))。
 *
 * 年はペイン側の見出しにまとめて出すので、ここでは月日と曜日だけにする。
 */
export function karteDayShortLabel(day: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!parts) return karteDayLabel(day);
  const [, , month, date] = parts;
  const weekday = WEEKDAY_LABELS[weekdayOf(day) ?? 0];
  return `${month}/${date}(${weekday})`;
}

/**
 * タイムラインの見出し用の表示名(例: 2026-09-01 (火))。日付未定・日付なしは
 * karteDayLabel のまま。
 */
export function karteDayHeadingLabel(day: string): string {
  if (!isDateOnly(day)) return karteDayLabel(day);
  const weekday = WEEKDAY_LABELS[weekdayOf(day) ?? 0];
  return `${day} (${weekday})`;
}

export interface KarteDayYearGroup<T> {
  /** 年(YYYY)。日付未定・日付なしは年が無いので undefined(見出しを出さない)。 */
  year: string | undefined;
  entries: T[];
}

/**
 * 日付の並び順を保ったまま、年の変わり目で区切る。年ごとの見出しを出す一覧
 * (カルテの診療日ペイン・検査結果の検体採取日ペイン)で共用する。
 * 年を持たない日付未定・日付なしはそれぞれ単独の区切りになる。
 */
export function groupByKarteDayYear<T>(
  entries: readonly T[],
  dayOf: (entry: T) => string,
): KarteDayYearGroup<T>[] {
  const groups: KarteDayYearGroup<T>[] = [];
  for (const entry of entries) {
    const year = karteDayYear(dayOf(entry));
    const last = groups[groups.length - 1];
    if (last && year !== undefined && last.year === year) last.entries.push(entry);
    else groups.push({ year, entries: [entry] });
  }
  return groups;
}

// パス評価は記録日時の日に置く(他の記載と同じく「いつ書いたか」の軸。どの病日の評価かは本文に出す)。
function pathwayEvaluationItem(evaluation: PathwayEvaluationCard): KarteTimelineItem {
  return {
    kind: "pathway-evaluation",
    id: evaluation.observation.id ?? "",
    day: dayOf(evaluation.recordedAt),
    dateTime: evaluation.recordedAt,
    label: KARTE_KIND_LABELS["pathway-evaluation"],
    evaluation,
  };
}

// 植込み機器は植込み日に置く(取り出しはカードの本文に出す)。
function implantItem(record: ImplantRecord): KarteTimelineItem {
  return {
    kind: "implant",
    id: record.id,
    day: localDay(record.implantedAt),
    dateTime: record.implantedAt,
    label: implantLabel(record),
    record,
  };
}

// 有害事象は発現日に置く(記録した日ではなく「いつ起きたか」で読むもの。回復日はカードの本文に出す)。
function lineDrainItem(record: LineDrainRecord): KarteTimelineItem {
  return {
    kind: "line-drain",
    id: record.id,
    day: localDay(record.insertedAt),
    dateTime: record.insertedAt,
    label: lineDrainLabel(record),
    record,
  };
}

// 予防接種は接種日に置く(転記した過去の接種も、打った日のカードになる)。
function immunizationItem(record: ImmunizationRecord): KarteTimelineItem {
  return {
    kind: "immunization",
    id: record.id,
    day: immunizationDay(record),
    dateTime: record.occurredAt,
    label: immunizationLabel(record),
    record,
  };
}

function adverseEventItem(record: AdverseEventRecord): KarteTimelineItem {
  return {
    kind: "adverse-event",
    id: record.id,
    day: record.onset,
    dateTime: record.onset,
    label: adverseEventLabel(record),
    record,
  };
}

function tumorResponseItem(assessment: TumorAssessment): KarteTimelineItem {
  return {
    kind: "tumor-response",
    id: assessment.id,
    day: assessment.date,
    dateTime: assessment.date,
    label: tumorAssessmentLabel(assessment),
    assessment,
  };
}

/**
 * オーダーのカードを置く診療日 = オーダー開始日(occurrence)。
 *
 * 無ければ、未定を許す種別なら「日付未定」、それ以外は登録日(authoredOn の日付)。後者は
 * occurrence を持たないオーダーのためのフォールバック。本流の検索もこの軸(occurrence)で読む(api/queries/karte.ts の
 * useKartePrescriptionsInfinite)ので、カットオフ判定と配置が食い違わない。
 *
 * **診療日ペイン(useKarteDayIndex)も occurrence の無いオーダーをこの関数で写す。**
 * サーバー集計($distinct-dates)は「occurrence が無い」までしか分からないので、
 * ここを通さないと「日付未定」がカード無しで並ぶ。
 */
export function orderCardDay(sr: fhir4.ServiceRequest): string {
  if (sr.occurrenceDateTime) return dayOf(sr.occurrenceDateTime);
  const orderType = categoryCoding(sr, ORDER_TYPE_SYSTEM)?.code ?? "";
  if (UNSCHEDULABLE_ORDER_TYPES.has(orderType)) return KARTE_UNSCHEDULED_DAY;
  return dayOf(sr.authoredOn);
}

// ロード済みの中で最も古い診療日。まだ 1 件も無ければ undefined。
function oldestDayOfDates(days: string[]): string | undefined {
  let oldest: string | undefined;
  for (const day of days) {
    if (oldest === undefined || day < oldest) oldest = day;
  }
  return oldest;
}

function oldestDay(items: KarteTimelineItem[]): string | undefined {
  return oldestDayOfDates(items.map((item) => item.day));
}

// 「この日付より新しいグループだけなら、以降のページを読んでも増減しない」という
// 境界を求める。まだ次ページがあるソースそれぞれについて、ロード済みの最古日より
// 古い側は歯抜けになりうる。最も新しい所で止める必要があるので max を取り、
// 同日にさらに項目が来る可能性があるためカットオフ当日も表示しない。
function safeCutoff(
  sources: { hasNext: boolean; oldest: string | undefined }[],
): string | undefined {
  let cutoff: string | undefined;
  for (const source of sources) {
    if (!source.hasNext) continue;
    const oldest = source.oldest ?? CUTOFF_BLOCK_ALL;
    if (cutoff === undefined || oldest > cutoff) cutoff = oldest;
  }
  return cutoff;
}

export function buildKarteTimeline(input: KarteTimelineInput): KarteTimelineResult {
  const noteResources = resourcesOf(input.noteBundles);
  // 先読み分を後ろに足す。pickByType の dedupeById は後勝ちなので、同じオーダーが
  // 両方に入っていても先読み側(新しく読んだ方)が残る。
  const prescriptionResources = [
    ...resourcesOf(input.prescriptionBundles),
    ...resourcesOf(input.pendingBundles),
  ];
  const responseResources = resourcesOf(input.responseBundles);
  const vitalResources = resourcesOf(input.vitalBundles);

  const compositions = pickByType<fhir4.Composition>(noteResources, "Composition");
  const serviceRequests = pickByType<fhir4.ServiceRequest>(prescriptionResources, "ServiceRequest");
  const medicationRequests = pickByType<fhir4.MedicationRequest>(
    prescriptionResources,
    "MedicationRequest",
  );
  const responses = pickByType<fhir4.QuestionnaireResponse>(
    responseResources,
    "QuestionnaireResponse",
  );
  const questionnaires = pickByType<fhir4.Questionnaire>(responseResources, "Questionnaire");

  // 診療記録のセクション・放射線オーダーの検査目的/特別指示・手術オーダーの術前指示・
  // 病理オーダーの臨床経過・栄養指導オーダーの指導目的から参照されている回答は、
  // そのカードの本文として既に描画されるので単独カードにしない。
  const linkedResponseIds = new Set([
    ...compositions.flatMap((c) => referencedResponseIds(c)),
    ...radOrderResponseIds(serviceRequests),
    ...physioOrderResponseIds(serviceRequests),
    ...endoscopyOrderResponseIds(serviceRequests),
    ...surgeryOrderResponseIds(serviceRequests),
    ...pathoOrderResponseIds(serviceRequests),
    // 病理レポートの診断(シノプティック)の回答も、レポートの診断欄に平文で入っているので単独カードにしない。
    ...pathoReportResponseIds(pickByType<fhir4.DiagnosticReport>(prescriptionResources, "DiagnosticReport")),
    ...consultOrderResponseIds(serviceRequests),
    ...teamRequestResponseIds(serviceRequests),
    ...nutritionGuidanceOrderResponseIds(serviceRequests),
  ]);

  // canonical("<url>|<version>")と url 単独の両方で引けるようにしておく
  // (QuestionnaireResponse.questionnaire はバージョン無しのこともある)。
  const questionnaireByCanonical = new Map<string, fhir4.Questionnaire>();
  for (const questionnaire of questionnaires) {
    questionnaireByCanonical.set(questionnaireCanonical(questionnaire), questionnaire);
    if (questionnaire.url && !questionnaireByCanonical.has(questionnaire.url)) {
      questionnaireByCanonical.set(questionnaire.url, questionnaire);
    }
  }

  // オーダー id → そのオーダーを元にした検査結果(検体検査・細菌検査・病理・読影・生理検査・内視鏡の所見)の id と status
  // (DiagnosticReport.basedOn。カードの「検査結果表示」を出せるかの判定と、
  // 中間報告・訂正報告と病理の重要度のバッジに使う)。
  const reportByOrderId = new Map<string, fhir4.DiagnosticReport & { id: string; status: string }>();
  for (const report of pickByType<fhir4.DiagnosticReport>(
    prescriptionResources,
    "DiagnosticReport",
  )) {
    for (const basedOn of report.basedOn ?? []) {
      const srId = basedOn.reference?.match(/^ServiceRequest\/(.+)$/)?.[1];
      if (srId && report.id) {
        reportByOrderId.set(srId, { ...report, id: report.id, status: report.status ?? "" });
      }
    }
  }

  // 検体検査・放射線検査オーダー id → 部門の進捗(Task)。カードのステータス表示に使う
  // (Task は部門ごとに code が違うだけで同じ検索結果に混ざって届く)。
  const tasks = pickByType<fhir4.Task>(prescriptionResources, "Task");
  const labTaskByOrderId = labTasksByOrderId(tasks);
  const pathoTaskByOrderId = pathoTasksByOrderId(tasks);
  const microTaskByOrderId = microTasksByOrderId(tasks);
  // 放射線検査は実施記録(Procedure 一式)も「実施情報」の出力に使う。
  const radTaskByOrderId = radTasksByOrderId(tasks);
  const procedures = pickByType<fhir4.Procedure>(prescriptionResources, "Procedure");
  const administrations = pickByType<fhir4.MedicationAdministration>(
    prescriptionResources,
    "MedicationAdministration",
  );
  const radPerformByOrderId = radPerformsByOrderId(
    procedures,
    administrations,
    pickByType<fhir4.Observation>(prescriptionResources, "Observation"),
  );
  // 生理検査も同じ検索結果に Procedure が混ざって届く。振り分けは
  // physioPerformsByOrderId が category(order-type)で行うので、同じ配列を渡してよい。
  const physioTaskByOrderId = physioTasksByOrderId(tasks);
  const physioPerformByOrderId = physioPerformsByOrderId(procedures, administrations);
  const endoscopyTaskByOrderId = endoscopyTasksByOrderId(tasks);
  const endoscopyPerformByOrderId = endoscopyPerformsByOrderId(procedures, administrations);
  const transfusionTaskByOrderId = transfusionTasksByOrderId(tasks);
  // 輸血も副作用の Observation を持つので、手術と同じく Observation も渡す。
  // 振り分けは transfusionPerformsByOrderId が category(order-type)で行う。
  const transfusionPerformByOrderId = transfusionPerformsByOrderId(
    procedures,
    administrations,
    pickByType<fhir4.Observation>(prescriptionResources, "Observation"),
  );
  // 出庫記録はハブの category が別(procedure-category)なので、実施記録とは別に振り分ける。
  const transfusionDispenseByOrderId = transfusionDispensesByOrderId(
    procedures,
    pickByType<fhir4.MedicationDispense>(prescriptionResources, "MedicationDispense"),
  );
  const autologousByOrderId = autologousUnitsByOrderId(
    procedures,
    pickByType<fhir4.MedicationDispense>(prescriptionResources, "MedicationDispense"),
  );
  const treatmentTaskByOrderId = treatmentTasksByOrderId(tasks);
  const surgeryTaskByOrderId = surgeryTasksByOrderId(tasks);
  // 手術は出血量などの測定値も持つので、放射線と同じく Observation も渡す。
  const surgeryPerformByOrderId = surgeryPerformsByOrderId(
    procedures,
    administrations,
    pickByType<fhir4.Observation>(prescriptionResources, "Observation"),
  );
  const anesthesiaPreopByOrderId = anesthesiaPreopsByOrderId(
    pickByType<fhir4.QuestionnaireResponse>(prescriptionResources, "QuestionnaireResponse"),
  );
  const treatmentPerformByOrderId = treatmentPerformsByOrderId(procedures, administrations);
  // リハビリも同じ検索結果に Task と Procedure が混ざって届く。振り分けは
  // rehabPerformsByOrderId が category(order-type)で行うので同じ配列を渡してよい。
  const rehabTaskByOrderId = rehabTasksByOrderId(tasks);
  const rehabPerformByOrderId = rehabPerformsByOrderId(procedures);
  const dialysisTaskByOrderId = dialysisTasksByOrderId(tasks);
  // 透析の回は測定値(Observation)と薬剤を子に持つ。振り分けは category(order-type)で行う。
  const dialysisPerformByOrderId = dialysisSessionsByOrderId(
    groupDialysisSessions(
      procedures,
      pickByType<fhir4.Observation>(prescriptionResources, "Observation"),
      administrations,
    ),
  );
  // 栄養指導もリハビリと同じ形(Task + Procedure がまとめて届く)。
  const nutritionGuidanceTaskByOrderId = nutritionGuidanceTasksByOrderId(tasks);
  const nutritionGuidancePerformByOrderId = nutritionGuidancePerformsByOrderId(procedures);
  // 服薬指導も同じ形(Task + Procedure がまとめて届く)。
  const medicationGuidanceTaskByOrderId = medicationGuidanceTasksByOrderId(tasks);
  const medicationGuidancePerformByOrderId = medicationGuidancePerformsByOrderId(procedures);
  const medicalManagementItemsByOrder = medicalManagementItemsByOrderId(procedures);
  // 他科依頼は実施記録を持たない(返ってくるのは回答の診療記録)ので Task だけ。
  const consultTaskByOrderId = consultTasksByOrderId(tasks);
  const teamRequestTaskByOrderId = teamRequestTasksByOrderId(tasks);
  // 放射線治療もリハビリと同じ形(Task と Procedure がまとめて届く)。
  const radiotherapyTaskByOrderId = radiotherapyTasksByOrderId(tasks);
  const radiotherapyFractionByOrderId = radiotherapyFractionsByOrderId(procedures);
  const radiotherapySummaryByOrderId = radiotherapyCourseSummariesByOrderId(procedures);
  const injectionTaskByOrderId = injectionTasksByOrderId(tasks);
  // 処方・注射の疑義照会。照会の通知も進捗と同じくオーダーを焦点にするので一緒に届く。
  const rxTaskByOrderId = rxTasksByOrderId(tasks);
  const inquiriesByOrderId = rxInquiryTasksByOrderId(tasks);
  const inquiryBadgeOf = (orderId: string, progress: fhir4.Task | undefined) =>
    rxInquiryBadge(inquiriesByOrderId.get(orderId) ?? [], progress);
  // 注射の実施記録も同じ検索結果の Procedure + MedicationAdministration に混ざって届く。
  const injectionPerformByOrderId = injectionPerformsByOrderId(procedures, administrations);

  const medicationRequestsBySr = new Map<string, fhir4.MedicationRequest[]>();
  for (const mr of medicationRequests) {
    for (const basedOn of mr.basedOn ?? []) {
      const srId = basedOn.reference?.match(/^ServiceRequest\/(.+)$/)?.[1];
      if (!srId) continue;
      const list = medicationRequestsBySr.get(srId);
      if (list) list.push(mr);
      else medicationRequestsBySr.set(srId, [mr]);
    }
  }

  // 代行入力の記録は来歴(入力した本人)が一緒に届く。
  const noteEntererByReference = proxyEntererNamesByTarget(
    pickByType<fhir4.Provenance>(noteResources, "Provenance"),
  );
  const noteItems: KarteTimelineItem[] = compositions.map((note) => ({
    kind: "note",
    id: note.id ?? "",
    day: dayOf(note.date),
    dateTime: note.date ?? "",
    label: note.title || KARTE_KIND_LABELS.note,
    proxyEntererName: noteEntererByReference.get(`Composition/${note.id}`),
    note,
  }));

  // 検体検査・放射線検査の明細(検査項目・構成項目)は ServiceRequest だが単独の
  // カードにはしない。オーダーのヘッダに紐づけて、カードの中身として出す。
  // 看護指示はカルテのカードにせず指示簿タブで見せる。
  // 化学療法のレジメン適用(ヘッダ)も同じで、化学療法タブの暦で見せる(日ごとの
  // 注射・処方は通常のカードとして出る)。
  const orderRequests = serviceRequests.filter(
    (sr) => !isOrderItemRequest(sr) && !isNursingServiceRequest(sr) && !isRegimenServiceRequest(sr),
  );
  const itemRequests = serviceRequests.filter(isOrderItemRequest);

  // 処方・注射・検体検査・放射線検査は同じ検索結果に混ざって届くので、category の
  // オーダー種別で振り分ける。どの種別にも当たらない SR はカードにしない。
  // 他科依頼 → それを受けた放射線治療の治療処方。
  const radiotherapyByConsultId = new Map<string, string[]>();
  for (const request of orderRequests) {
    if (!isRadiotherapyServiceRequest(request) || !request.id) continue;
    const consult = radiotherapyConsultRequest(request);
    if (!consult) continue;
    radiotherapyByConsultId.set(consult.id, [
      ...(radiotherapyByConsultId.get(consult.id) ?? []),
      request.id,
    ]);
  }

  const prescriptionItems = orderRequests.map((serviceRequest): KarteTimelineItem | null => {
    const base = {
      id: serviceRequest.id ?? "",
      day: orderCardDay(serviceRequest),
      // 同じ日の中での並び順。日をずらしても並びが変わらないよう authoredOn のまま。
      dateTime: serviceRequest.authoredOn ?? "",
      serviceRequest,
    };
    if (isLabServiceRequest(serviceRequest)) {
      const report = reportByOrderId.get(serviceRequest.id ?? "");
      return {
        ...base,
        kind: "lab-order" as const,
        label: KARTE_KIND_LABELS["lab-order"],
        itemRequests: labOrderItemRequests(itemRequests, serviceRequest.id ?? ""),
        reportId: report?.id ?? "",
        reportStatus: report?.status ?? "",
        status: labTaskStatus(labTaskByOrderId.get(serviceRequest.id ?? "")),
      };
    }
    if (isMicroServiceRequest(serviceRequest)) {
      const report = reportByOrderId.get(serviceRequest.id ?? "");
      return {
        ...base,
        kind: "micro-order" as const,
        label: KARTE_KIND_LABELS["micro-order"],
        itemRequests: microOrderItemRequests(itemRequests, serviceRequest.id ?? ""),
        reportId: report?.id ?? "",
        reportStatus: report?.status ?? "",
        status: microOrderStatus(microTaskByOrderId.get(serviceRequest.id ?? ""), report?.status ?? ""),
      };
    }
    if (isPathoServiceRequest(serviceRequest)) {
      // 下書き(一時保存)は公開前なので、カードではまだレポートが無いものとして扱う。
      const found = reportByOrderId.get(serviceRequest.id ?? "");
      const report = found && !isDraftReportStatus(found.status) ? found : undefined;
      return {
        ...base,
        kind: "patho-order" as const,
        label: KARTE_KIND_LABELS["patho-order"],
        itemRequests: pathoOrderItemRequests(itemRequests, serviceRequest.id ?? ""),
        reportId: report?.id ?? "",
        reportStatus: report?.status ?? "",
        reportImportance: pathoReportImportance(report),
        status: pathoTaskStatus(pathoTaskByOrderId.get(serviceRequest.id ?? "")),
      };
    }
    if (isRadServiceRequest(serviceRequest)) {
      const status = radTaskStatus(radTaskByOrderId.get(serviceRequest.id ?? ""));
      const report = reportByOrderId.get(serviceRequest.id ?? "");
      return {
        ...base,
        kind: "rad-order" as const,
        label: KARTE_KIND_LABELS["rad-order"],
        itemRequests: radOrderItemRequests(itemRequests, serviceRequest.id ?? ""),
        reportId: report?.id ?? "",
        reportStatus: report?.status ?? "",
        status,
        // 実施情報は実施済のときだけ出す。実施の取消は Task を受付済へ戻すだけで
        // 実施記録を消していない(docs/rad-result-design.md §7-6)ため、取り消した
        // 検査に実施情報が残って見えてしまう。カルテに出す「実施したこと」は
        // 進捗が実施済であることと一致していなければならない。
        performs: status === "completed" ? (radPerformByOrderId.get(serviceRequest.id ?? "") ?? []) : [],
      };
    }
    if (isPhysioServiceRequest(serviceRequest)) {
      const status = physioTaskStatus(physioTaskByOrderId.get(serviceRequest.id ?? ""));
      const report = reportByOrderId.get(serviceRequest.id ?? "");
      return {
        ...base,
        kind: "physio-order" as const,
        label: KARTE_KIND_LABELS["physio-order"],
        itemRequests: physioOrderItemRequests(itemRequests, serviceRequest.id ?? ""),
        reportId: report?.id ?? "",
        reportStatus: report?.status ?? "",
        status,
        // 放射線検査と同じく、実施情報は進捗が実施済のときだけ出す。
        performs:
          status === "completed" ? (physioPerformByOrderId.get(serviceRequest.id ?? "") ?? []) : [],
      };
    }
    if (isEndoscopyServiceRequest(serviceRequest)) {
      const status = endoscopyTaskStatus(endoscopyTaskByOrderId.get(serviceRequest.id ?? ""));
      const report = reportByOrderId.get(serviceRequest.id ?? "");
      return {
        ...base,
        kind: "endoscopy-order" as const,
        label: KARTE_KIND_LABELS["endoscopy-order"],
        itemRequests: endoscopyOrderItemRequests(itemRequests, serviceRequest.id ?? ""),
        reportId: report?.id ?? "",
        reportStatus: report?.status ?? "",
        status,
        performs:
          status === "completed"
            ? (endoscopyPerformByOrderId.get(serviceRequest.id ?? "") ?? [])
            : [],
      };
    }
    if (isTreatmentServiceRequest(serviceRequest)) {
      const status = treatmentTaskStatus(treatmentTaskByOrderId.get(serviceRequest.id ?? ""));
      return {
        ...base,
        kind: "treatment-order" as const,
        label: KARTE_KIND_LABELS["treatment-order"],
        itemRequests: treatmentOrderItemRequests(itemRequests, serviceRequest.id ?? ""),
        status,
        performs:
          status === "completed"
            ? (treatmentPerformByOrderId.get(serviceRequest.id ?? "") ?? [])
            : [],
      };
    }
    if (isSurgeryServiceRequest(serviceRequest)) {
      const status = surgeryTaskStatus(surgeryTaskByOrderId.get(serviceRequest.id ?? ""));
      return {
        ...base,
        kind: "surgery-order" as const,
        label: KARTE_KIND_LABELS["surgery-order"],
        itemRequests: surgeryOrderItemRequests(itemRequests, serviceRequest.id ?? ""),
        status,
        // 他部門と同じく、実施情報は進捗が実施済のときだけ出す。
        performs:
          status === "completed" ? (surgeryPerformByOrderId.get(serviceRequest.id ?? "") ?? []) : [],
        anesthesiaPreop: anesthesiaPreopByOrderId.get(serviceRequest.id ?? ""),
      };
    }
    if (isMealServiceRequest(serviceRequest)) {
      return {
        ...base,
        kind: "meal-order" as const,
        label: KARTE_KIND_LABELS["meal-order"],
      };
    }
    if (isTransfusionServiceRequest(serviceRequest)) {
      const task = transfusionTaskByOrderId.get(serviceRequest.id ?? "");
      const status = transfusionTaskStatus(task);
      return {
        ...base,
        kind: "transfusion-order" as const,
        label: KARTE_KIND_LABELS["transfusion-order"],
        itemRequests: transfusionOrderItemRequests(itemRequests, serviceRequest.id ?? ""),
        status,
        task,
        // 他部門と同じく、実施情報は進捗が実施済のときだけ出す。輸血は実施取消で
        // 記録ごと消す(手術と同じ)ので、取り消した輸血の記録が残ることは無い。
        performs:
          status === "completed"
            ? (transfusionPerformByOrderId.get(serviceRequest.id ?? "") ?? [])
            : [],
        // 出庫記録は出庫取消で消すので、出庫済以降だけ出す(中止でも出したものは残す)。
        dispenses:
          status === "in-progress" || status === "completed" || status === "cancelled"
            ? (transfusionDispenseByOrderId.get(serviceRequest.id ?? "") ?? [])
            : [],
        collections: autologousByOrderId.get(serviceRequest.id ?? "") ?? [],
      };
    }
    if (isRehabServiceRequest(serviceRequest)) {
      const status = rehabTaskStatus(rehabTaskByOrderId.get(serviceRequest.id ?? ""));
      return {
        ...base,
        kind: "rehab-order" as const,
        label: KARTE_KIND_LABELS["rehab-order"],
        status,
        // **実施情報の表示条件だけ他部門と違う**(docs/rehab-order-design.md §5)。
        //
        // 他部門は status === "completed" のときだけ実施情報を出す。取り消した検査に
        // 実施情報が残らないようにするためで、1 オーダー 1 実施だから成り立つ条件。
        // リハビリは受付済(accepted)のまま期間中ずっと実施が積み上がるので、同じ条件に
        // すると期間中は 1 件も実施が見えない。**受付済以降は常に出す。**
        // 他部門と揃える統一リファクタで壊さないこと。
        performs:
          status === "accepted" || status === "completed"
            ? (rehabPerformByOrderId.get(serviceRequest.id ?? "") ?? [])
            : [],
      };
    }
    if (isDialysisServiceRequest(serviceRequest)) {
      const status = dialysisTaskStatus(dialysisTaskByOrderId.get(serviceRequest.id ?? ""));
      return {
        ...base,
        kind: "dialysis-order" as const,
        label: KARTE_KIND_LABELS["dialysis-order"],
        status,
        // リハビリと同じく期間中ずっと受付済のまま実施が積み上がるので、受付済以降は常に出す
        // (他部門の「実施済のときだけ」に揃えると期間中は 1 件も見えない)。
        performs:
          status === "accepted" || status === "on-hold" || status === "completed"
            ? (dialysisPerformByOrderId.get(serviceRequest.id ?? "") ?? [])
            : [],
      };
    }
    if (isNutritionGuidanceServiceRequest(serviceRequest)) {
      const status = nutritionGuidanceTaskStatus(
        nutritionGuidanceTaskByOrderId.get(serviceRequest.id ?? ""),
      );
      return {
        ...base,
        kind: "nutrition-guidance-order" as const,
        label: KARTE_KIND_LABELS["nutrition-guidance-order"],
        status,
        // リハビリと同じ期間継続型なので、実施情報の表示条件も同じ(受付済以降は
        // 常に出す)。理由は上のリハビリ分岐のコメントを参照。
        performs:
          status === "accepted" || status === "completed"
            ? (nutritionGuidancePerformByOrderId.get(serviceRequest.id ?? "") ?? [])
            : [],
      };
    }
    if (isMedicationGuidanceServiceRequest(serviceRequest)) {
      const status = medicationGuidanceTaskStatus(medicationGuidanceTaskByOrderId.get(serviceRequest.id ?? ""));
      return {
        ...base,
        kind: "medication-guidance-order" as const,
        label: KARTE_KIND_LABELS["medication-guidance-order"],
        status,
        // 栄養指導と同じ期間継続型なので、受付済以降は実施情報を常に出す。
        performs:
          status === "accepted" || status === "completed"
            ? (medicationGuidancePerformByOrderId.get(serviceRequest.id ?? "") ?? [])
            : [],
      };
    }
    if (isMedicalManagementServiceRequest(serviceRequest)) {
      return {
        ...base,
        kind: "medical-management-order" as const,
        label: KARTE_KIND_LABELS["medical-management-order"],
        items: medicalManagementItemsByOrder.get(serviceRequest.id ?? "") ?? [],
      };
    }
    if (isConsultServiceRequest(serviceRequest)) {
      return {
        ...base,
        kind: "consult-order" as const,
        label: KARTE_KIND_LABELS["consult-order"],
        status: consultTaskStatus(consultTaskByOrderId.get(serviceRequest.id ?? "")),
        radiotherapyOrderIds: radiotherapyByConsultId.get(serviceRequest.id ?? "") ?? [],
      };
    }
    if (isTeamRequestServiceRequest(serviceRequest)) {
      return {
        ...base,
        kind: "team-request" as const,
        label: KARTE_KIND_LABELS["team-request"],
        status: teamRequestTaskStatus(teamRequestTaskByOrderId.get(serviceRequest.id ?? "")),
      };
    }
    if (isRadiotherapyServiceRequest(serviceRequest)) {
      const status = radiotherapyTaskStatus(radiotherapyTaskByOrderId.get(serviceRequest.id ?? ""));
      return {
        ...base,
        kind: "radiotherapy-order" as const,
        label: KARTE_KIND_LABELS["radiotherapy-order"],
        status,
        // リハビリと同じ期間継続型だが、**進捗に関わらず常に出す**。部門がカレンダーの空き枠から
        // 自分で登録したコースは、処方済のまま照射予定が付く(docs/radiotherapy-order-design.md §7.4)。
        // 取消した記録(entered-in-error)は radiotherapyFractionsByOrderId が落としている。
        fractions: radiotherapyFractionByOrderId.get(serviceRequest.id ?? "") ?? [],
        hasCourseSummary: radiotherapySummaryByOrderId.has(serviceRequest.id ?? ""),
      };
    }
    const withMedications = {
      ...base,
      medicationRequests: medicationRequestsBySr.get(serviceRequest.id ?? "") ?? [],
    };
    if (isInjectionServiceRequest(serviceRequest)) {
      const task = injectionTaskByOrderId.get(serviceRequest.id ?? "");
      return {
        ...withMedications,
        kind: "injection" as const,
        label: KARTE_KIND_LABELS.injection,
        status: injectionTaskStatus(task),
        task,
        performs: injectionPerformByOrderId.get(serviceRequest.id ?? "") ?? [],
        inquiryBadge: inquiryBadgeOf(serviceRequest.id ?? "", task),
      };
    }
    if (!isPrescriptionServiceRequest(serviceRequest)) return null;
    return {
      ...withMedications,
      kind: "prescription" as const,
      label: KARTE_KIND_LABELS.prescription,
      inquiryBadge: inquiryBadgeOf(serviceRequest.id ?? "", rxTaskByOrderId.get(serviceRequest.id ?? "")),
    };
  }).filter((item): item is KarteTimelineItem => item !== null);

  // 実施記録(輸血の観察)にぶら下がるバイタルは、その実施記録のカードに出すのでバイタルの
  // カードにはしない(経過表には他のバイタルと同じく載る)。
  const vitalEntries = groupVitalEntries(
    pickByType<fhir4.Observation>(vitalResources, "Observation").filter(
      (observation) => !observation.partOf?.length,
    ),
  );
  const vitalItems: KarteTimelineItem[] = vitalEntries.map((entry) => ({
    kind: "vital",
    id: entry.entryId,
    day: dayOf(entry.effectiveDateTime),
    dateTime: entry.effectiveDateTime,
    label: KARTE_KIND_LABELS.vital,
    entry,
  }));

  const qrItems: KarteTimelineItem[] = responses
    .filter((response) => !linkedResponseIds.has(response.id ?? ""))
    .map((response) => {
      const questionnaire = response.questionnaire
        ? questionnaireByCanonical.get(response.questionnaire)
        : undefined;
      return {
        kind: "qr",
        id: response.id ?? "",
        day: dayOf(response.authored),
        dateTime: response.authored ?? "",
        label: questionnaire?.title ?? questionnaire?.name ?? KARTE_KIND_LABELS.qr,
        proxyEntererName: documentReviewOf(response)?.enterer.display,
        response,
        questionnaire,
      };
    });

  // 単独回答は除外後だと 0 件になりうるので、最古日は除外前の回答で測る
  // (紐付き回答しか無いページでもカットオフを前に進められる)。
  const sources = [
    { hasNext: input.noteHasNext, oldest: oldestDay(noteItems) },
    { hasNext: input.prescriptionHasNext, oldest: oldestDay(prescriptionItems) },
    {
      hasNext: input.responseHasNext,
      oldest: oldestDayOfDates(responses.map((r) => dayOf(r.authored))),
    },
    { hasNext: input.vitalHasNext, oldest: oldestDay(vitalItems) },
  ];
  const cutoff = safeCutoff(sources);
  const [notePending, prescriptionPending, qrPending, vitalPending] = sources.map(
    (source) => source.hasNext && (source.oldest ?? CUTOFF_BLOCK_ALL) >= (cutoff ?? ""),
  );

  const pathwayEvaluationItems = input.pathwayEvaluations.map(pathwayEvaluationItem);
  const adverseEventItems = input.adverseEvents.filter((r) => r.onset).map(adverseEventItem);
  const tumorResponseItems = input.tumorResponses.filter((a) => a.date).map(tumorResponseItem);
  const lineDrainItems = input.lineDrains.filter((r) => r.insertedAt).map(lineDrainItem);
  const implantItems = input.implants.filter((r) => r.implantedAt).map(implantItem);
  const immunizationItems = input.immunizations.map(immunizationItem);

  // オーダーの代行入力者は、代行の活動にだけ作られる承認の通知から読む。
  const orderEntererById = proxyEntererNamesByOrderId(tasks);
  const visible = [
    ...noteItems,
    ...prescriptionItems.map((item) =>
      orderEntererById.has(item.id) ? { ...item, proxyEntererName: orderEntererById.get(item.id) } : item,
    ),
    ...qrItems,
    ...vitalItems,
    ...pathwayEvaluationItems,
    ...adverseEventItems,
    ...tumorResponseItems,
    ...lineDrainItems,
    ...implantItems,
    ...immunizationItems,
  ].filter(
    // 日付未定は先読みで全件持っているので、カットオフで隠さない。
    (item) =>
      item.day === KARTE_UNSCHEDULED_DAY || cutoff === undefined || item.day > cutoff,
  );

  const byDay = new Map<string, KarteTimelineItem[]>();
  for (const item of visible) {
    const list = byDay.get(item.day);
    if (list) list.push(item);
    else byDay.set(item.day, [item]);
  }

  const groups = Array.from(byDay.entries())
    .map(([day, items]) => ({
      day,
      items: items.sort(
        (a, b) => epochOf(b.dateTime) - epochOf(a.dateTime) || b.dateTime.localeCompare(a.dateTime),
      ),
    }))
    .sort((a, b) => compareKarteDaysDesc(a.day, b.day));

  return {
    groups,
    hasMore:
      input.noteHasNext || input.prescriptionHasNext || input.responseHasNext || input.vitalHasNext,
    cutoff,
    pending: {
      note: notePending,
      prescription: prescriptionPending,
      qr: qrPending,
      vital: vitalPending,
    },
  };
}

// ---- カード種での絞り込み ----

/**
 * 診療記録(Composition)の中の種別。「診療記録」は経過記録と他科依頼回答、
 * 「退院時サマリー」は 1 入院 1 件の文書。同じ検索・同じカードの器だが、
 * 左ペインの種別では分けて選べるようにする。
 */
export const KARTE_NOTE_TYPES = [
  { code: "progress", label: "診療記録" },
  { code: "discharge-summary", label: "退院時サマリー" },
  { code: "nursing-summary", label: "看護サマリー" },
] as const;
export type KarteNoteType = (typeof KARTE_NOTE_TYPES)[number]["code"];

export function isKarteNoteType(value: string): value is KarteNoteType {
  return KARTE_NOTE_TYPES.some((t) => t.code === value);
}

export function karteNoteTypeOf(note: fhir4.Composition): KarteNoteType {
  if (isDischargeSummary(note)) return "discharge-summary";
  return isNursingSummary(note) ? "nursing-summary" : "progress";
}

/**
 * タイムラインに出す情報の種別。テンプレートは種別が 1 つしか無いので、
 * どのテンプレートかまで指定できるようにする(社会歴だけを時系列で読む、など)。
 */
export interface KarteCardFilter {
  kind: KarteItemKind;
  /** kind が "note" のときの、診療記録の中の種別。無ければ診療記録すべて。 */
  noteType?: KarteNoteType;
  /**
   * kind が "qr" のときの絞り込み先テンプレート(canonical ではなく url)。
   * テンプレートのバージョンを上げても過去の回答が外れないよう、版は見ない。
   */
  questionnaireUrl?: string;
}

/** 回答が指しているテンプレートの url(canonical からバージョンを落としたもの)。 */
function responseQuestionnaireUrl(item: KarteTimelineItem): string {
  if (item.kind !== "qr") return "";
  const canonical = item.response.questionnaire ?? "";
  return canonical ? canonical.split("|")[0] : (item.questionnaire?.url ?? "");
}

export function matchesCardFilter(item: KarteTimelineItem, filter: KarteCardFilter): boolean {
  if (item.kind !== filter.kind) return false;
  if (item.kind === "note" && filter.noteType) return karteNoteTypeOf(item.note) === filter.noteType;
  if (!filter.questionnaireUrl) return true;
  return responseQuestionnaireUrl(item) === filter.questionnaireUrl;
}

/**
 * 指定した種別の情報だけを残す。空になった診療日のグループは落とす。
 * 種別は 4 つの検索をまたぐ(テンプレートは版を問わない URL で突き合わせる)のでここで絞る。
 * ページングの判定は読み込み済みの全データで決まるので、ここで件数が減っても
 * 読み進みには影響しない。
 */
export function filterKarteGroupsByCard(
  groups: KarteDayGroup[],
  filter: KarteCardFilter,
): KarteDayGroup[] {
  return groups
    .map((group) => ({ ...group, items: group.items.filter((item) => matchesCardFilter(item, filter)) }))
    .filter((group) => group.items.length > 0);
}

// ---- 診療科・記録者での絞り込み ----

/**
 * 誰の情報を出すか。
 *   all        … すべて
 *   department … ヘッダーで選択中の診療科で記録・依頼したもの
 *   self       … ログイン中の医療従事者が記録・依頼したもの
 */
export type KarteScopeFilter = "all" | "department" | "self";

/** 記録した診療科(オーダーは依頼科)の id。持たない情報は空。 */
function itemDepartmentId(item: KarteTimelineItem): string {
  switch (item.kind) {
    case "note":
      return departmentOf(item.note).departmentId;
    case "qr":
      return departmentOf(item.response).departmentId;
    case "vital":
      return vitalEntryDepartment(item.entry).departmentId;
    case "pathway-evaluation":
      return departmentOf(item.evaluation.observation).departmentId;
    case "adverse-event":
    case "tumor-response":
      return "";
    case "line-drain":
    case "implant":
      return departmentOf(item.record.procedure).departmentId;
    case "immunization":
      return departmentOf(item.record.immunization).departmentId;
    default:
      return departmentOf(item.serviceRequest).departmentId;
  }
}

/**
 * 記録者(オーダーは依頼医師)。テンプレート回答の記入者は contained の Practitioner で
 * 実参照を持たないので名前だけ。バイタルは記録者を持たない。
 */
function itemRecorder(item: KarteTimelineItem): { practitionerId: string; name: string } | null {
  const fromReference = (reference: fhir4.Reference | undefined) =>
    reference?.reference?.startsWith("Practitioner/")
      ? { practitionerId: reference.reference.split("/").pop() ?? "", name: reference.display ?? "" }
      : null;
  switch (item.kind) {
    case "note":
      return fromReference(item.note.author?.[0]);
    case "qr":
      return { practitionerId: "", name: parseQuestionnaireResponseMeta(item.response).authorName };
    case "vital":
      return null;
    case "pathway-evaluation":
      return fromReference(item.evaluation.observation.performer?.[0]);
    case "adverse-event":
      return fromReference(item.record.performer);
    case "tumor-response":
      return fromReference(item.assessment.performer);
    case "line-drain":
      return fromReference(item.record.performer);
    case "implant":
      return fromReference(item.record.performer);
    case "immunization":
      return fromReference(item.record.performer);
    default:
      return fromReference(item.serviceRequest.requester);
  }
}

// 記入者名は手入力もできるので、空白(全角を含む)の有無の違いは同じ名前とみなす。
function normalizeName(name: string): string {
  return name.replace(/\s/g, "");
}

export interface KarteScopeTarget {
  departmentId: string;
  practitionerId: string;
  /** テンプレート回答の記入者(名前しか持たない)と突き合わせる表示名。 */
  practitionerName: string;
}

export function matchesScopeFilter(
  item: KarteTimelineItem,
  scope: Exclude<KarteScopeFilter, "all">,
  target: KarteScopeTarget,
): boolean {
  if (scope === "department") {
    return Boolean(target.departmentId) && itemDepartmentId(item) === target.departmentId;
  }
  const recorder = itemRecorder(item);
  if (!recorder) return false;
  if (recorder.practitionerId) {
    return Boolean(target.practitionerId) && recorder.practitionerId === target.practitionerId;
  }
  const name = normalizeName(recorder.name);
  return Boolean(name) && name === normalizeName(target.practitionerName);
}

/**
 * 全件読んである情報(パス評価・有害事象)のうち絞り込みに合うものの日付。診療日ペインの索引に足す。
 * 種別で絞り込み中は、その種別のものだけ。
 */
export function preloadedItemDays(
  preloaded: {
    pathwayEvaluations: PathwayEvaluationCard[];
    adverseEvents: AdverseEventRecord[];
    tumorResponses: TumorAssessment[];
    lineDrains: LineDrainRecord[];
    implants: ImplantRecord[];
    immunizations: ImmunizationRecord[];
  },
  cardFilter: KarteCardFilter | null,
  scope: KarteScopeFilter,
  target: KarteScopeTarget,
): string[] {
  return [
    ...preloaded.pathwayEvaluations.map(pathwayEvaluationItem),
    ...preloaded.adverseEvents.filter((r) => r.onset).map(adverseEventItem),
    ...preloaded.tumorResponses.filter((a) => a.date).map(tumorResponseItem),
    ...preloaded.lineDrains.filter((r) => r.insertedAt).map(lineDrainItem),
    ...preloaded.implants.filter((r) => r.implantedAt).map(implantItem),
    ...preloaded.immunizations.map(immunizationItem),
  ]
    .filter((item) => !cardFilter || item.kind === cardFilter.kind)
    .filter((item) => scope === "all" || matchesScopeFilter(item, scope, target))
    .map((item) => item.day);
}

/**
 * 診療科・記録者で絞り込む。空になった診療日のグループは落とす。種別の絞り込み
 * (filterKarteGroupsByCard)と同じく、ページングの判定より後に行う。自科・個人はサーバー検索でも
 * 絞るので、ここで効くのは全件読んであるパス評価と、診療科を選んでいないときの空表示。
 */
export function filterKarteGroupsByScope(
  groups: KarteDayGroup[],
  scope: KarteScopeFilter,
  target: KarteScopeTarget,
): KarteDayGroup[] {
  if (scope === "all") return groups;
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => matchesScopeFilter(item, scope, target)),
    }))
    .filter((group) => group.items.length > 0);
}

// ---- 診療日インデックスとの突き合わせ ----

/** 診療日ペインの 1 日分。まだタイムラインを読み込んでいない日は items が null。 */
export interface KarteDayEntry {
  day: string;
  items: KarteTimelineItem[] | null;
}

/**
 * 全診療日のインデックス(useKarteDayIndex)と読み込み済みのタイムラインを重ねる。
 * 診療日ペインはタイムラインのスクロール(読み込み状況)に関係なく全日付を出す
 * ためのもので、読み込み済みの日は項目付き、まだの日は日付だけ(items: null)に
 * なる。インデックスと実データの食い違いで「読み込み済みなのに項目が無い」日は
 * 空配列で返す(読み込み中と区別が付くように)。
 */
export function mergeDayIndex(
  groups: KarteDayGroup[],
  indexDays: string[],
  cutoff: string | undefined,
): KarteDayEntry[] {
  const byDay = new Map(groups.map((group) => [group.day, group.items]));
  // 登録直後などインデックスがまだ古いことがあるので、読み込み済みの日は常に足す。
  const days = new Set([...indexDays, ...groups.map((group) => group.day)]);
  return Array.from(days)
    .sort(compareKarteDaysDesc)
    .map((day) => ({
      day,
      items:
        byDay.get(day) ??
        (day === KARTE_UNSCHEDULED_DAY || cutoff === undefined || day > cutoff ? [] : null),
    }));
}

// ---- クリニカルパスとの紐付け ----

/**
 * この情報がクリニカルパスのオーダー雛形から出たものなら、そのパスのコードと名前。
 * 印はオーダーのヘッダ(ServiceRequest)に焼いてあるので、ヘッダを持つ種別だけが対象。
 */
export function itemPathway(item: KarteTimelineItem): { code: string; name: string } | null {
  if (item.kind === "pathway-evaluation") {
    return { code: item.evaluation.pathwayCode, name: item.evaluation.pathwayTitle };
  }
  return "serviceRequest" in item ? pathwayOf(item.serviceRequest) : null;
}

// ---- プロブレム(POMR)との紐付け ----

// この情報が対象としているプロブレム。診療記録とテンプレート回答はアプリローカル
// 拡張、オーダー系は reasonReference(処方と同じ関数で引ける)。
export function itemProblem(item: KarteTimelineItem): ProblemRef | null {
  if (item.kind === "note") return clinicalNoteProblem(item.note);
  if (item.kind === "qr") return questionnaireResponseProblem(item.response);
  if (item.kind === "vital") return vitalEntryProblem(item.entry);
  if (isOrderItem(item)) return ORDER_KIND_CORE[item.kind].problem(item.serviceRequest);
  if (item.kind === "prescription" || item.kind === "injection") {
    return prescriptionProblem(item.serviceRequest);
  }
  return null;
}

/**
 * この情報が対象プロブレムのいずれかを指しているか(減光の判定)。
 * 集合で受けるのは、親プロブレムを選んだときに下位プロブレムの記録も
 * 同じ扱いにするため(conditionHelpers の problemWithDescendantIds で作る)。
 */
export function referencesProblem(
  item: KarteTimelineItem,
  conditionIds: ReadonlySet<string> | null,
): boolean {
  if (!conditionIds?.size) return false;
  const id = itemProblem(item)?.conditionId;
  return Boolean(id && conditionIds.has(id));
}


// ---- カルテ印刷(2 号用紙)の段 ----

/** 2 号用紙の段。左「既往症・原因・主要症状・経過等」、右「処方・手術・処置等」。 */
export type KartePrintColumn = "record" | "order";

/** 記録(診療記録・テンプレート・バイタル・パス評価・有害事象)は左段、処方・注射・部門オーダーは右段。 */
export function kartePrintColumn(item: Pick<KarteTimelineItem, "kind">): KartePrintColumn {
  return isKarteRecordItem(item) ? "record" : "order";
}
