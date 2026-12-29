import { withheldOnDay, withheldText, type RegimenOrderRef } from "../fhir/regimenOrderHelpers";

/** 化学療法の日オーダーに添える「減量」「休薬」の印。理由と休薬した薬剤は title で読む。 */
export function RegimenDoseMarks({ regimen }: { regimen: RegimenOrderRef }) {
  const withheld = withheldText(withheldOnDay(regimen), regimen.withheldReason);
  return (
    <>
      {regimen.reduction && (
        <span className="injection-worklist__reduced" title={regimen.reduction}>
          減量
        </span>
      )}
      {withheld && (
        <span className="injection-worklist__reduced" title={withheld}>
          休薬
        </span>
      )}
    </>
  );
}
