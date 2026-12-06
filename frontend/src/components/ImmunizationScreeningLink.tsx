import { Link } from "react-router-dom";
import { useFacilitySettings, usePatientImmunizationScreenings } from "../api/queries";
import { DEFAULT_IMMUNIZATION, screeningStateLabel } from "../fhir/immunizationHelpers";
import { immunizationScreeningKarteHref } from "../karteUrl";

/**
 * 接種記録の予診票を開くリンク(docs/immunization-design.md §5.1)。無ければ書き始め、記入中は続きを、
 * 記入済みは詳細を開く。予診票は接種記録を回答の対象(拡張)に持つ。
 */
export function ImmunizationScreeningLink({
  patientId,
  immunizationId,
  className,
}: {
  patientId: string;
  immunizationId: string;
  className?: string;
}) {
  const facility = useFacilitySettings();
  const templateUrl = (facility.data?.immunization ?? DEFAULT_IMMUNIZATION).screening_template;
  const screenings = usePatientImmunizationScreenings(patientId, templateUrl);
  const response = screenings.data?.byImmunizationId.get(immunizationId);
  const state = screeningStateLabel(response);
  return (
    <Link className={className} to={immunizationScreeningKarteHref(patientId, immunizationId, response, templateUrl)}>
      {state ? `予診票(${state})` : "予診票"}
    </Link>
  );
}
