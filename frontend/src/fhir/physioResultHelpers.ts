import {
  createExamResultHelpers,
  examPerformSummary,
  type ExamImmediatePerforms,
  type ExamPerformDisplay,
  type ExamPerformFormValues,
} from "./examResultHelpers";
import type { CodeOption } from "./injectionHelpers";
import {
  PHYSIO_ORDER_TYPE,
  buildPhysioOrderSplitEntries,
  splitPhysioOrderValues,
} from "./physioOrderHelpers";
import { buildPhysioTaskUpdate } from "./physioTaskHelpers";

// 生理検査の実施記録。リソースの形と組み立ては examResultHelpers の共通のもので、
// コード体系・投与経路の選択肢・ロット番号の扱いだけが部門ごと。
//
// - 器材: 生理検査で個別算定できる特定器材はほとんど無く(電極・プローブカバーは技術料に包括)、
//   施設内コードを別に持つ動機が無いため、特定保険医療材料を直接指す。
// - 薬剤: 負荷心電図の薬剤負荷・超音波造影剤など。ロット番号は書かない。

/**
 * 薬剤の投与経路。注射の ROUTE_OPTIONS(静注・動注)に、生理検査で使う経口と
 * 吸入(呼吸機能検査の気道可逆性試験で気管支拡張薬を吸わせる)を足したもの。
 * 放射線の RAD_ROUTE_OPTIONS にある注腸・膀胱内・髄腔内は生理検査では使わない。
 * コード表は注射・放射線と同じ JP Core route-codes。
 */
export const PHYSIO_ROUTE_OPTIONS: CodeOption[] = [
  { code: "IV", display: "静脈内" },
  { code: "IA", display: "動脈内" },
  { code: "IM", display: "筋肉内" },
  { code: "SC", display: "皮下" },
  { code: "PO", display: "経口" },
  { code: "IH", display: "吸入" },
];

export type PhysioPerformFormValues = ExamPerformFormValues;
/** 即実施の実施入力。キーは `splitPhysioOrderValues` のキー(どのオーダーぶんか)。 */
export type PhysioImmediatePerforms = ExamImmediatePerforms;
export type PhysioPerformDisplay = ExamPerformDisplay;

const helpers = createExamResultHelpers({
  orderType: PHYSIO_ORDER_TYPE,
  procedureCodeSystem: "http://fhir-client.local/CodeSystem/physio-procedure-code",
  materialQuantityExtUrl: "http://fhir-client.local/StructureDefinition/physio-material-quantity",
  routeOptions: PHYSIO_ROUTE_OPTIONS,
  recordsLotNumber: false,
  buildTaskUpdate: buildPhysioTaskUpdate,
  splitOrderValues: splitPhysioOrderValues,
  buildOrderSplitEntries: buildPhysioOrderSplitEntries,
});

export const physioRouteDisplay = helpers.routeDisplay;

/** 実施登録の transaction Bundle(実施記録一式 + Task の完了)。 */
export const buildPhysioPerformBundle = helpers.buildPerformBundle;

/** 即実施でのオーダー登録(オーダー + 実施記録 + 実施済の Task)。 */
export const buildPhysioOrderWithPerformBundle = helpers.buildOrderWithPerformBundle;

export const physioPerformSummary = examPerformSummary;

/** 実施の取消で実施記録を片付ける DELETE エントリ。 */
export const buildPhysioPerformDeleteEntries = helpers.buildPerformDeleteEntries;

/** 生理検査の実施記録か。他部門の Procedure と振り分ける。 */
export const isPhysioProcedure = helpers.isProcedure;

/** 実施記録をオーダー id ごとの表示内容にまとめる。 */
export const physioPerformsByOrderId = helpers.performsByOrderId;
