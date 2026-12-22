import { useCurrentPractitioner } from "../api/authQueries";
import { usePractitionerRoles } from "../api/queries";
import { baseRoleOf, isDoctorRoleCode, parsePractitionerRole } from "../fhir/practitionerRoleHelpers";

/** ログイン中の医療従事者が医師か。職種は基本ロールの code で見る。 */
export function useIsDoctorLogin(): boolean {
  const { practitionerId } = useCurrentPractitioner();
  const roles = usePractitionerRoles(practitionerId ?? undefined);
  const base = baseRoleOf(roles.roles);
  return isDoctorRoleCode(base ? parsePractitionerRole(base).roleCode : undefined);
}
