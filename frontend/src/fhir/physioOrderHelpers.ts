import {
  buildDoExamOrderForm,
  buildExamOrderDeleteBundle,
  createExamOrderHelpers,
  emptyExamOrderForm,
  examOrderItemRequests,
  examOrderProblem,
  examOrderTime,
  splitExamOrderValues,
  summarizeExamOrder,
  type ExamOrderEntry,
  type ExamOrderFormValues,
  type ExamOrderItemLine,
  type ExamOrderPriority,
  type ExamOrderSplit,
} from "./examOrderHelpers";

export {
  EXAM_PRIORITY_OPTIONS,
  RETRO_PRIORITY,
  entryExamTypeName,
  entryLabel,
  membersOf,
  orderEntries,
  topLevelItems,
} from "./examOrderHelpers";

// 生理検査オーダー。リソースの形と組み立ては examOrderHelpers の共通のもので、
// オーダー種別とコード体系・拡張の URL だけが部門ごと。
//
// 検査種別は心電図・超音波検査など、検査室・装置の単位で施設が定義する。

// 処方・注射・検体検査・放射線検査の ServiceRequest と区別するオーダー種別。
export const PHYSIO_ORDER_TYPE = { code: "physio", display: "生理検査" };

// 生理検査オーダー項目マスタの独自コード。
export const PHYSIO_ORDER_ITEM_SYSTEM = "http://fhir-client.local/CodeSystem/physio-order-item";

export type PhysioOrderPriority = ExamOrderPriority;
export type PhysioOrderItemLine = ExamOrderItemLine;
export type PhysioOrderFormValues = ExamOrderFormValues;
export type PhysioOrderEntry = ExamOrderEntry;
export type PhysioOrderSplit = ExamOrderSplit;

const helpers = createExamOrderHelpers({
  orderType: PHYSIO_ORDER_TYPE,
  itemSystem: PHYSIO_ORDER_ITEM_SYSTEM,
  // 検査種別(心電図・超音波検査 など)。
  examTypeSystem: "http://fhir-client.local/CodeSystem/physio-exam-type",
  purposeExtUrl: "http://fhir-client.local/StructureDefinition/physio-exam-purpose",
  purposeResponseExtUrl:
    "http://fhir-client.local/StructureDefinition/physio-exam-purpose-questionnaire-response",
  remarksResponseExtUrl:
    "http://fhir-client.local/StructureDefinition/physio-remarks-questionnaire-response",
  itemNumberSystem: "http://fhir-client.local/IdSystem/physio-order-item-number",
});

export const emptyPhysioOrderForm = emptyExamOrderForm;

/** ServiceRequest が生理検査オーダーかどうか。処方・注射・検体検査との振り分けに使う。 */
export const isPhysioServiceRequest = helpers.isServiceRequest;

/** 明細が参照しているテンプレート回答の id 一覧(更新・削除で孤児を残さないために使う)。 */
export const physioOrderResponseIds = helpers.orderResponseIds;

/** 選んだオーダー項目を、登録する 1 オーダーぶんずつに分ける。 */
export const splitPhysioOrderValues = splitExamOrderValues;

/** 分割 1 件ぶんのエントリ(予約必須の項目は予約も同梱)。 */
export const buildPhysioOrderSplitEntries = helpers.buildOrderSplitEntries;

export const buildPhysioOrderBundle = helpers.buildOrderBundle;
export const buildPhysioOrderUpdateBundle = helpers.buildOrderUpdateBundle;
export const buildPhysioOrderDeleteBundle = buildExamOrderDeleteBundle;

/** 既存のオーダーを DO(流用)して新規登録するためのフォーム値。 */
export const buildDoPhysioOrderForm = buildDoExamOrderForm;

export const summarizePhysioOrder = summarizeExamOrder;

/** オーダーした検査(単独項目・セット・セットの構成項目をすべて含む平坦な一覧)。 */
export const physioOrderItems = helpers.orderItems;

/** ServiceRequest の一覧から、指定のオーダーにぶら下がる明細だけを取り出す。 */
export const physioOrderItemRequests = examOrderItemRequests;

/** 実施時刻(HH:mm)。時刻を指定せずにオーダーしたものは空。 */
export const physioOrderTime = examOrderTime;

export const physioOrderProblem = examOrderProblem;

export const parsePhysioOrderForm = helpers.parseOrderForm;
