import { Modal } from "./Modal";
import { RadAdverseEventPanel } from "./RadAdverseEventPanel";
import { RadiotherapyAdverseEventPanel } from "./RadiotherapyAdverseEventPanel";
import { RadiotherapyReviewPanel } from "./RadiotherapyReviewPanel";
import { RegimenAdverseEventPanel } from "./RegimenAdverseEventPanel";
import {
  TumorResponsePanel,
  type TumorResponseSourceTarget,
  type TumorResponseTreatmentTarget,
} from "./TumorResponsePanel";

// 治療(化学療法のクール・放射線治療のコース)と放射線検査に付ける記録のモーダル。有害事象・週次レビュー・治療効果は
// 治療の評価なので、右ペインではなく開いた場所(化学療法タブ・治療効果タブ・読影レポートのタブ・カルテのカード・通知のリンク)に重ねる。

/** 放射線治療のカードから開く記録。 */
export type RadiotherapyRecordKind = "adverse" | "review" | "response";

export type TreatmentRecordTarget =
  /** クールの有害事象(CTCAE Grade)。regimenSrId は適用のヘッダ ServiceRequest。 */
  | { kind: "regimen-adverse"; regimenSrId: string; cycle: number }
  /** 放射線治療コースの有害事象。srId は治療処方。 */
  | { kind: "radiotherapy-adverse"; srId: string }
  /** 放射線検査の副作用(造影剤など)。srId は放射線検査オーダー。 */
  | { kind: "rad-adverse"; srId: string }
  /** 放射線治療コースの週次レビュー(治療中の診察)。テンプレート回答として残す。 */
  | { kind: "radiotherapy-review"; srId: string }
  /**
   * 治療効果の評価(docs/tumor-response-design.md)。treatment は開いた側の治療、seriesKey はタブで選んでいる系列、
   * assessmentId は編集する評価、source は開いた読影レポート(根拠の初期値)。どれも無ければ、治療に結び付かない新しい系列の評価。
   */
  | {
      kind: "tumor-response";
      treatment?: TumorResponseTreatmentTarget;
      seriesKey?: string;
      assessmentId?: string;
      source?: TumorResponseSourceTarget;
    };

const TITLES: Record<TreatmentRecordTarget["kind"], string> = {
  "regimen-adverse": "化学療法(有害事象)",
  "radiotherapy-adverse": "放射線治療(有害事象)",
  "rad-adverse": "放射線検査(副作用)",
  "radiotherapy-review": "放射線治療(週次レビュー)",
  "tumor-response": "治療効果(評価)",
};

export function TreatmentRecordModal({
  patientId,
  target,
  onClose,
}: {
  patientId: string;
  target: TreatmentRecordTarget;
  onClose: () => void;
}) {
  return (
    <Modal title={TITLES[target.kind]} className="modal--wide" onClose={onClose}>
      {target.kind === "regimen-adverse" ? (
        <RegimenAdverseEventPanel patientId={patientId} regimenSrId={target.regimenSrId} cycle={target.cycle} />
      ) : target.kind === "radiotherapy-adverse" ? (
        <RadiotherapyAdverseEventPanel patientId={patientId} srId={target.srId} />
      ) : target.kind === "rad-adverse" ? (
        <RadAdverseEventPanel patientId={patientId} srId={target.srId} />
      ) : target.kind === "tumor-response" ? (
        <TumorResponsePanel
          patientId={patientId}
          treatment={target.treatment}
          seriesKey={target.seriesKey}
          assessmentId={target.assessmentId}
          source={target.source}
          onSaved={onClose}
        />
      ) : (
        <RadiotherapyReviewPanel patientId={patientId} srId={target.srId} onSaved={onClose} />
      )}
    </Modal>
  );
}
