import { implantLotLabel, implantRemovalLabel, type ImplantRecord } from "../../fhir/implantHelpers";
import { dateTimeLabel } from "../../lib/dates";
import { ImplantMriBadge } from "../ImplantSection";

/**
 * 植込み機器のカードの本文。製品・ロット / シリアル・MRI 対応(取り出し済なら取り出し日時と区分)。
 * 種別と部位は見出しに出す。
 */
export function ImplantCardBody({ record }: { record: ImplantRecord }) {
  return (
    <>
      <p className="karte-adverse-event__context">
        {record.deviceLabel && <span>{record.deviceLabel}</span>}
        {implantLotLabel(record) && <span>{implantLotLabel(record)}</span>}
        <ImplantMriBadge record={record} inlineCondition />
        {record.reported && <span>他院</span>}
        {record.removedAt && (
          <span>{`取り出し ${dateTimeLabel(record.removedAt)} ${implantRemovalLabel(record.removalReason)}`.trim()}</span>
        )}
      </p>
      {record.note && <p className="karte-pathway-eval__text">{record.note}</p>}
    </>
  );
}
