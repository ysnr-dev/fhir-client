import { suspectDrugPeriod, type AdverseEventRecord } from "../../fhir/adverseEventHelpers";
import { immunizationOccurredLabel } from "../../fhir/immunizationHelpers";
import { suspectVaccineMeta } from "../../fhir/suspectVaccineHelpers";

/**
 * 有害事象のカードの本文。Grade(3 以上は赤)と発現〜回復の期間、対処・経過。
 * 用語と原因の治療は見出しに出す。薬剤の有害事象は被疑薬の投与期間・投与量、予防接種の有害事象は
 * 原因のワクチンの接種日時・製品・ロットも出す。
 */
export function AdverseEventCardBody({ record }: { record: AdverseEventRecord }) {
  return (
    <>
      <p className="karte-adverse-event__context">
        <span className={`regimen-adverse__grade regimen-adverse__grade--${record.grade}`}>Grade {record.grade}</span>
        <span>{`${record.onset} 〜 ${record.resolved || "継続中"}`}</span>
      </p>
      {record.suspectDrugs.length > 0 && (
        <ul className="regimen-adverse__list regimen-adverse__list--compact">
          {record.suspectDrugs.map((drug) => (
            <li key={drug.requestId} className="regimen-adverse__item">
              <span className="regimen-adverse__term">{drug.name}</span>
              <span className="regimen-adverse__period">{suspectDrugPeriod(drug)}</span>
              <span>{[drug.route, drug.dose].filter(Boolean).join(" ")}</span>
            </li>
          ))}
        </ul>
      )}
      {record.vaccines.length > 0 && (
        <ul className="regimen-adverse__list regimen-adverse__list--compact">
          {record.vaccines.map((vaccine) => (
            <li key={vaccine.immunizationId} className="regimen-adverse__item">
              <span className="regimen-adverse__term">{vaccine.type || vaccine.name}</span>
              <span className="regimen-adverse__period">{immunizationOccurredLabel(vaccine)}</span>
              <span>{suspectVaccineMeta(vaccine)}</span>
            </li>
          ))}
        </ul>
      )}
      {record.note && <p className="karte-pathway-eval__text">{record.note}</p>}
    </>
  );
}
