import {
  usePhysioItemSearch,
  usePhysioItemsByCodes,
  usePhysioSetMembers,
  physioItemLayoutHooks,
} from "../api/masterQueries";
import { ExamOrderForm, type ExamOrderFormConfig, type ExamOrderFormProps } from "./ExamOrderForm";
import { PhysioPerformInputModal } from "./PhysioPerformModal";

// 生理検査オーダーの入力フォーム。入力欄は ExamOrderForm で、部門ごとの違いだけをここで渡す。

const CONFIG: ExamOrderFormConfig = {
  advisoryContext: "physio",
  itemNoun: "検査項目",
  skipsNativeValidationWhenStacked: false,
  masterHooks: {
    useItemSearch: usePhysioItemSearch,
    useItemsByCodes: usePhysioItemsByCodes,
    useSetMembers: usePhysioSetMembers,
    itemLayoutHooks: physioItemLayoutHooks,
  },
  PerformInputModal: PhysioPerformInputModal,
};

export function PhysioOrderForm(props: ExamOrderFormProps) {
  return <ExamOrderForm config={CONFIG} {...props} />;
}
