import { useState } from "react";
import type { PathwayDetail } from "../api/masterClient";
import type { PathwayNextPhases } from "../fhir/pathwayApplyHelpers";
import { Modal } from "./Modal";
import { PathwayPhasePanel } from "./PathwayApplyPanel";
import { PathwayNextPhaseModal } from "./PathwayNextPhaseModal";

// 次のフェーズへ進む流れ。分岐の候補から選び、続けて同じ場所のモーダルでそのフェーズを適用する。
// パスタブとパス一覧から開く。「パスを終了」を選んだら呼ぶ側が終了・中止の入力を開く。

interface Props {
  patientId: string;
  applyId: string;
  pathway: PathwayDetail;
  next: PathwayNextPhases;
  /** 患者の見出しが無い画面で、モーダルの見出しに添える患者名。 */
  patientLabel?: string;
  onSelectClose: () => void;
  onClose: () => void;
}

export function PathwayNextPhaseFlow({ patientId, applyId, pathway, next, patientLabel, onSelectClose, onClose }: Props) {
  const [phaseKey, setPhaseKey] = useState<string | null>(null);

  if (!phaseKey) {
    return (
      <PathwayNextPhaseModal
        pathway={pathway}
        currentName={next.current?.name ?? ""}
        candidates={next.candidates}
        patientLabel={patientLabel}
        onSelectPhase={setPhaseKey}
        onSelectClose={onSelectClose}
        onClose={onClose}
      />
    );
  }
  // オーダーの初期値は適用のときと同じフォームで決める。
  return (
    <Modal
      title={["クリニカルパス(次のフェーズ)", patientLabel].filter(Boolean).join(" ")}
      className="modal--wide"
      onClose={onClose}
    >
      <PathwayPhasePanel patientId={patientId} applyId={applyId} phaseKey={phaseKey} onSaved={onClose} />
    </Modal>
  );
}
