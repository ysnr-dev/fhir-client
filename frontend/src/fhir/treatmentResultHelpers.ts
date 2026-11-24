import {
  createExamResultHelpers,
  examPerformSummary,
  type ExamImmediatePerforms,
  type ExamPerformDisplay,
  type ExamPerformFormValues,
} from "./examResultHelpers";
import type { CodeOption } from "./injectionHelpers";
import {
  TREATMENT_ORDER_TYPE,
  buildTreatmentOrderSplitEntries,
  splitTreatmentOrderValues,
} from "./treatmentOrderHelpers";
import { buildTreatmentTaskUpdate } from "./treatmentTaskHelpers";

// 処置の実施記録。リソースの形と組み立ては examResultHelpers の共通のもので
// (生理検査 docs/physio-order-design.md と同じ形)、コード体系・投与経路の選択肢・
// ロット番号の扱いだけが部門ごと。投与経路は処置の実態(局所麻酔・洗浄・鎮痛)に合わせている。

/**
 * 薬剤の投与経路。局所麻酔・外用薬(消毒・軟膏)が処置の主役なので外用(TOP)を持ち、
 * 鎮痛・鎮静の静注・筋注・皮下注、内服、吸入(ネブライザー)、坐剤(直腸内)を並べる。
 * 生理検査にある動注(IA)は処置では使わないので含めない。
 * コード表は注射・放射線・生理検査と同じ JP Core route-codes。
 */
export const TREATMENT_ROUTE_OPTIONS: CodeOption[] = [
  { code: "TOP", display: "外用(局所)" },
  { code: "IV", display: "静脈内" },
  { code: "IM", display: "筋肉内" },
  { code: "SC", display: "皮下" },
  { code: "PO", display: "経口" },
  { code: "IH", display: "吸入" },
  { code: "PR", display: "直腸内" },
];

export type TreatmentPerformFormValues = ExamPerformFormValues;
/** 即実施の実施入力。キーは `splitTreatmentOrderValues` のキー(どのオーダーぶんか)。 */
export type TreatmentImmediatePerforms = ExamImmediatePerforms;
export type TreatmentPerformDisplay = ExamPerformDisplay;

const helpers = createExamResultHelpers({
  orderType: TREATMENT_ORDER_TYPE,
  procedureCodeSystem: "http://fhir-client.local/CodeSystem/treatment-procedure-code",
  materialQuantityExtUrl: "http://fhir-client.local/StructureDefinition/treatment-material-quantity",
  routeOptions: TREATMENT_ROUTE_OPTIONS,
  recordsLotNumber: true,
  buildTaskUpdate: buildTreatmentTaskUpdate,
  splitOrderValues: splitTreatmentOrderValues,
  buildOrderSplitEntries: buildTreatmentOrderSplitEntries,
});

export const treatmentRouteDisplay = helpers.routeDisplay;

/** 実施登録の transaction Bundle(実施記録一式 + Task の完了)。 */
export const buildTreatmentPerformBundle = helpers.buildPerformBundle;

/** 即実施でのオーダー登録(オーダー + 実施記録 + 実施済の Task)。 */
export const buildTreatmentOrderWithPerformBundle = helpers.buildOrderWithPerformBundle;

export const treatmentPerformSummary = examPerformSummary;

/** 実施の取消で実施記録を片付ける DELETE エントリ。 */
export const buildTreatmentPerformDeleteEntries = helpers.buildPerformDeleteEntries;

/** 実施記録をオーダー id ごとの表示内容にまとめる。 */
export const treatmentPerformsByOrderId = helpers.performsByOrderId;
