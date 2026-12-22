import { RESPONSE_OPTIONS, responseLabel, type ResponseCode } from "../fhir/tumorResponseRules";

/** 総合効果の印(CR・PR・SD・PD・NE)。色だけに頼らず、略語をそのまま出す。 */
export function TumorResponseBadge({ response }: { response: ResponseCode }) {
  const display = RESPONSE_OPTIONS.find((option) => option.code === response)?.display;
  return (
    <span className={`tumor-response__badge tumor-response__badge--${response}`} title={display}>
      {responseLabel(response)}
    </span>
  );
}
