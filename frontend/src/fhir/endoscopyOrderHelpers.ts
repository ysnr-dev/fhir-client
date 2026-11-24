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

// 内視鏡オーダー。リソースの形と組み立ては examOrderHelpers の共通のもので、
// オーダー種別とコード体系・拡張の URL だけが部門ごと。
//
// 検査種別は上部消化管内視鏡・下部消化管内視鏡など、施設が定義する。
//
// 検査目的・特別指示の JED(Japan Endoscopy Database)用語は、専用のマスタや
// coding ではなく Questionnaire テンプレートの選択肢(統一表記の転記)で入れる。
// JED 用語集にはコード体系が無く統一表記が本体なので、選択値が
// QuestionnaireResponse に残れば将来の JED 出力にも足りる。

// 処方・注射・検体検査・放射線検査の ServiceRequest と区別するオーダー種別。
export const ENDOSCOPY_ORDER_TYPE = { code: "endoscopy", display: "内視鏡" };

// 内視鏡オーダー項目マスタの独自コード。
export const ENDOSCOPY_ORDER_ITEM_SYSTEM = "http://fhir-client.local/CodeSystem/endoscopy-order-item";

export type EndoscopyOrderPriority = ExamOrderPriority;
export type EndoscopyOrderItemLine = ExamOrderItemLine;
export type EndoscopyOrderFormValues = ExamOrderFormValues;
export type EndoscopyOrderEntry = ExamOrderEntry;
export type EndoscopyOrderSplit = ExamOrderSplit;

const helpers = createExamOrderHelpers({
  orderType: ENDOSCOPY_ORDER_TYPE,
  itemSystem: ENDOSCOPY_ORDER_ITEM_SYSTEM,
  // 検査種別(上部消化管内視鏡・下部消化管内視鏡 など)。
  examTypeSystem: "http://fhir-client.local/CodeSystem/endoscopy-exam-type",
  purposeExtUrl: "http://fhir-client.local/StructureDefinition/endoscopy-exam-purpose",
  purposeResponseExtUrl:
    "http://fhir-client.local/StructureDefinition/endoscopy-exam-purpose-questionnaire-response",
  remarksResponseExtUrl:
    "http://fhir-client.local/StructureDefinition/endoscopy-remarks-questionnaire-response",
  itemNumberSystem: "http://fhir-client.local/IdSystem/endoscopy-order-item-number",
});

export const emptyEndoscopyOrderForm = emptyExamOrderForm;

/** ServiceRequest が内視鏡オーダーかどうか。処方・注射・検体検査との振り分けに使う。 */
export const isEndoscopyServiceRequest = helpers.isServiceRequest;

/** 明細が参照しているテンプレート回答の id 一覧(更新・削除で孤児を残さないために使う)。 */
export const endoscopyOrderResponseIds = helpers.orderResponseIds;

/** 選んだオーダー項目を、登録する 1 オーダーぶんずつに分ける。 */
export const splitEndoscopyOrderValues = splitExamOrderValues;

/** 分割 1 件ぶんのエントリ(予約必須の項目は予約も同梱)。 */
export const buildEndoscopyOrderSplitEntries = helpers.buildOrderSplitEntries;

export const buildEndoscopyOrderBundle = helpers.buildOrderBundle;
export const buildEndoscopyOrderUpdateBundle = helpers.buildOrderUpdateBundle;
export const buildEndoscopyOrderDeleteBundle = buildExamOrderDeleteBundle;

/** 既存のオーダーを DO(流用)して新規登録するためのフォーム値。 */
export const buildDoEndoscopyOrderForm = buildDoExamOrderForm;

export const summarizeEndoscopyOrder = summarizeExamOrder;

/** オーダーした検査(単独項目・セット・セットの構成項目をすべて含む平坦な一覧)。 */
export const endoscopyOrderItems = helpers.orderItems;

/** ServiceRequest の一覧から、指定のオーダーにぶら下がる明細だけを取り出す。 */
export const endoscopyOrderItemRequests = examOrderItemRequests;

/** 実施時刻(HH:mm)。時刻を指定せずにオーダーしたものは空。 */
export const endoscopyOrderTime = examOrderTime;

export const endoscopyOrderProblem = examOrderProblem;

export const parseEndoscopyOrderForm = helpers.parseOrderForm;
