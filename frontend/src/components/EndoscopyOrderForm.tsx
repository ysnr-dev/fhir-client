import {
  useEndoscopyItemSearch,
  useEndoscopyItemsByCodes,
  useEndoscopySetMembers,
  endoscopyItemLayoutHooks,
} from "../api/masterQueries";
import { ExamOrderForm, type ExamOrderFormProps } from "./ExamOrderForm";
import { examTypeOrderFormConfig } from "./examTypeOrderFormConfig";
import { EndoscopyPerformInputModal } from "./EndoscopyPerformModal";

// 内視鏡オーダーの入力フォーム。入力欄は ExamOrderForm で、部門ごとの違いだけをここで渡す。
//
// JED(Japan Endoscopy Database)の「検査目的」「治療目的」の用語は、項目マスタの既定テンプレート
// (END_*_PUR_01 系)の選択肢として入れる。フォームに専用のセレクタは持たない。

const CONFIG = examTypeOrderFormConfig({
  advisoryContext: "endoscopy",
  itemNoun: "オーダー項目",
  skipsNativeValidationWhenStacked: true,
  masterHooks: {
    useItemSearch: useEndoscopyItemSearch,
    useItemsByCodes: useEndoscopyItemsByCodes,
    useSetMembers: useEndoscopySetMembers,
    itemLayoutHooks: endoscopyItemLayoutHooks,
  },
  PerformInputModal: EndoscopyPerformInputModal,
});

export function EndoscopyOrderForm(props: ExamOrderFormProps) {
  return <ExamOrderForm config={CONFIG} {...props} />;
}
