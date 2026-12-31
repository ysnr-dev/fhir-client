import { useMemo } from "react";
import { useCurrentPractitioner } from "../api/authQueries";
import { usePractitionerRoles } from "../api/queries";
import { isProxyNoteRoleCode, parsePractitionerRole } from "../fhir/practitionerRoleHelpers";
import { useOrderContext } from "./useOrderContext";

export interface ProxyEntry {
  /** 事務職の代行入力か。 */
  proxy: boolean;
  /** ヘッダーで選んだ指示医師。代行入力でないか、選んでいなければ null。 */
  author: { id: string; name: string } | null;
  /** 職種が分かったか。分かるまでは代行かどうか決められない。 */
  ready: boolean;
  error: unknown;
}

/** 事務職(clerk / medical-clerk)が、ヘッダーで選んだ指示医師の代わりに入力しているか。 */
export function useProxyEntry(): ProxyEntry {
  const { practitionerId, sessionLoading } = useCurrentPractitioner();
  const roles = usePractitionerRoles(practitionerId ?? undefined);
  const context = useOrderContext();
  const proxy = isProxyNoteRoleCode(roles.role ? parsePractitionerRole(roles.role).roleCode : "");
  const author = useMemo(
    () => (proxy && context.practitionerId ? { id: context.practitionerId, name: context.practitionerName } : null),
    [proxy, context.practitionerId, context.practitionerName],
  );
  return { proxy, author, ready: !sessionLoading && (!practitionerId || roles.isSuccess), error: roles.error };
}
