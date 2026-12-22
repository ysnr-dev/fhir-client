import type { TumorAssessment } from "../../fhir/tumorResponseHelpers";
import { TumorResponseBadge } from "../TumorResponseBadge";

/**
 * 治療効果のカードの本文。総合効果(ベースラインはその旨)と径和、根拠の読影レポート、コメント。
 * 治療の名前は見出しに出す。病変ごとの値と推移はタブ「治療効果」で見る。
 */
export function TumorResponseCardBody({ assessment }: { assessment: TumorAssessment }) {
  return (
    <>
      <p className="karte-adverse-event__context">
        {assessment.response ? (
          <TumorResponseBadge response={assessment.response} />
        ) : (
          assessment.baseline && <span>ベースライン</span>
        )}
        {assessment.sum !== null && <span>{`径和 ${assessment.sum} mm`}</span>}
        {assessment.sources.map((source) => (
          <span key={source.reportId}>{source.display}</span>
        ))}
      </p>
      {assessment.reason && <p className="karte-pathway-eval__text">{assessment.reason}</p>}
      {assessment.note && <p className="karte-pathway-eval__text">{assessment.note}</p>}
    </>
  );
}
