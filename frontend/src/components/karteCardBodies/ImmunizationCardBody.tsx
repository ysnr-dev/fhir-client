import { originLabel, programLabel, type ImmunizationRecord } from "../../fhir/immunizationHelpers";

/**
 * 予防接種のカードの本文。製品・ロット・部位・経路・接種量・接種者と、次回接種予定日・コメント。
 * 種類と回数は見出しに出す。未接種は理由、転記は出所を出す。
 */
export function ImmunizationCardBody({ record }: { record: ImmunizationRecord }) {
  const product = [record.productName, record.manufacturer].filter(Boolean).join(" ");
  const lot = [record.lotNumber && `ロット ${record.lotNumber}`, record.expirationDate && `期限 ${record.expirationDate}`]
    .filter(Boolean)
    .join(" ");
  const dose = [record.siteName, record.routeName, record.doseMl && `${record.doseMl} mL`].filter(Boolean).join(" ");
  const people = [
    record.performer?.display && `接種 ${record.performer.display}`,
    record.screener?.display && `予診 ${record.screener.display}`,
  ]
    .filter(Boolean)
    .join(" ・ ");
  return (
    <>
      <p className="karte-adverse-event__context">
        {record.transcribed && <span>{`転記(${originLabel(record.origin) || "出所不明"})`}</span>}
        {product && <span>{product}</span>}
        {lot && <span>{lot}</span>}
        {dose && <span>{dose}</span>}
        {programLabel(record.program) && <span>{programLabel(record.program)}</span>}
      </p>
      {record.status === "not-done" && record.reason && <p className="karte-pathway-eval__text">{record.reason}</p>}
      {people && <p className="karte-pathway-eval__text">{people}</p>}
      {record.nextDue && <p className="karte-pathway-eval__text">{`次回接種予定 ${record.nextDue}`}</p>}
      {record.note && <p className="karte-pathway-eval__text">{record.note}</p>}
    </>
  );
}
