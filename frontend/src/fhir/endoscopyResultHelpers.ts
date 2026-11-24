import {
  createExamResultHelpers,
  examPerformSummary,
  type ExamImmediatePerforms,
  type ExamPerformDisplay,
  type ExamPerformFormValues,
} from "./examResultHelpers";
import type { CodeOption } from "./injectionHelpers";
import {
  ENDOSCOPY_ORDER_TYPE,
  buildEndoscopyOrderSplitEntries,
  splitEndoscopyOrderValues,
} from "./endoscopyOrderHelpers";
import { buildEndoscopyTaskUpdate } from "./endoscopyTaskHelpers";

// 内視鏡の実施記録。リソースの形と組み立ては examResultHelpers の共通のもので、
// コード体系・投与経路の選択肢・ロット番号の扱いだけが部門ごと。
//
// - 器材: 内視鏡は止血クリップ等の特定保険医療材料が実在するが、算定コードで直接足りるので
//   施設内コードの段は挟まない(生理検査と同じ判断)。
// - 薬剤: 鎮静剤・鎮痙剤・咽頭麻酔・前処置薬など。

/**
 * 薬剤の投与経路。内視鏡の実態(鎮静剤=静注、鎮痙剤=静注・筋注、咽頭麻酔=局所、
 * 前処置=経口・直腸内)に合わせて、生理検査の PHYSIO_ROUTE_OPTIONS から吸入と
 * 動注を外し、外用(咽頭麻酔・スプレー)と直腸内(前処置の坐剤・浣腸)を足した。
 * コード表は注射・放射線と同じ JP Core route-codes。
 */
export const ENDOSCOPY_ROUTE_OPTIONS: CodeOption[] = [
  { code: "IV", display: "静脈内" },
  { code: "IM", display: "筋肉内" },
  { code: "SC", display: "皮下" },
  { code: "PO", display: "経口" },
  { code: "TOP", display: "外用(局所)" },
  { code: "PR", display: "直腸内" },
];

export type EndoscopyPerformFormValues = ExamPerformFormValues;
/** 即実施の実施入力。キーは `splitEndoscopyOrderValues` のキー(どのオーダーぶんか)。 */
export type EndoscopyImmediatePerforms = ExamImmediatePerforms;
export type EndoscopyPerformDisplay = ExamPerformDisplay;

const helpers = createExamResultHelpers({
  orderType: ENDOSCOPY_ORDER_TYPE,
  procedureCodeSystem: "http://fhir-client.local/CodeSystem/endoscopy-procedure-code",
  materialQuantityExtUrl: "http://fhir-client.local/StructureDefinition/endoscopy-material-quantity",
  routeOptions: ENDOSCOPY_ROUTE_OPTIONS,
  recordsLotNumber: true,
  buildTaskUpdate: buildEndoscopyTaskUpdate,
  splitOrderValues: splitEndoscopyOrderValues,
  buildOrderSplitEntries: buildEndoscopyOrderSplitEntries,
});

export const endoscopyRouteDisplay = helpers.routeDisplay;

/** 実施登録の transaction Bundle(実施記録一式 + Task の完了)。 */
export const buildEndoscopyPerformBundle = helpers.buildPerformBundle;

/** 即実施でのオーダー登録(オーダー + 実施記録 + 実施済の Task)。 */
export const buildEndoscopyOrderWithPerformBundle = helpers.buildOrderWithPerformBundle;

export const endoscopyPerformSummary = examPerformSummary;

/** 実施の取消で実施記録を片付ける DELETE エントリ。 */
export const buildEndoscopyPerformDeleteEntries = helpers.buildPerformDeleteEntries;

/** 内視鏡の実施記録か。他部門の Procedure と振り分ける。 */
export const isEndoscopyProcedure = helpers.isProcedure;

/** 実施記録をオーダー id ごとの表示内容にまとめる。 */
export const endoscopyPerformsByOrderId = helpers.performsByOrderId;
