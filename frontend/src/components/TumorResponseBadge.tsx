import { RESPONSE_OPTIONS, responseLabel, type ResponseCode } from "../fhir/tumorResponseRules";

/** 総合効果の印(CR・PR・SD・PD・NE)。色だけに頼らず、略語をそのまま出す。判定方式を渡すと、その方式の略語(iCR など)にする。 */
export function TumorResponseBadge({ response, criteria }: { response: ResponseCode; criteria?: string }) {
  const display = RESPONSE_OPTIONS.find((option) => option.code === response)?.display;
  return (
    <span className={`tumor-response__badge tumor-response__badge--${response}`} title={display}>
      {responseLabel(response, criteria)}
    </span>
  );
}
