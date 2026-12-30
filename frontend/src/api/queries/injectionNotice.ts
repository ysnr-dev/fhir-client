import { useQuery } from "@tanstack/react-query";
import { CARE_TEAM_KIND_SYSTEM } from "../../fhir/careTeamHelpers";
import { injectionChangeNoticeEntries, injectionWritesOf } from "../../fhir/injectionChangeNoticeHelpers";
import { searchResource } from "../fhirClient";
import { resourcesOfType, searchAllPages } from "./core";

/** 薬剤部のチーム(種別 pharmacy の有効なチームの先頭)。通知の宛先。未登録なら undefined。 */
async function fetchPharmacyTeam(): Promise<fhir4.Reference | undefined> {
  const params = new URLSearchParams({ status: "active", _sort: "name", _count: "1" });
  params.set("category", `${CARE_TEAM_KIND_SYSTEM}|pharmacy`);
  const { data } = await searchResource<fhir4.CareTeam>("CareTeam", params);
  const team = resourcesOfType<fhir4.CareTeam>(data, "CareTeam")[0];
  return team?.id ? { reference: `CareTeam/${team.id}`, display: team.name } : undefined;
}

/** 注射の変更連絡が届く薬剤部のチームが登録されているか。読み終わるまでは false(人が伝える側に倒す)。 */
export function useHasPharmacyTeam(): boolean {
  const team = useQuery({
    queryKey: ["CareTeam", "search", "pharmacy-team"],
    queryFn: async () => (await fetchPharmacyTeam()) ?? null,
    staleTime: 60 * 1000,
  });
  return Boolean(team.data);
}

/**
 * 注射を書き換える・消す Bundle に、薬剤部への変更連絡(fhir/injectionChangeNoticeHelpers)を足す。
 * 進捗は書き込む直前に引き直す(画面を開いた後に受付・払出されていることがある)。注射を含まない
 * Bundle はそのまま返す。注射のオーダーを書く経路は、送る前に必ずこれを通す。
 */
export async function withInjectionChangeNotices(
  bundle: fhir4.Bundle,
  requester: { practitionerId: string; display: string } | null,
): Promise<fhir4.Bundle> {
  const ids = [...injectionWritesOf(bundle).keys()];
  if (ids.length === 0) return bundle;
  const params = new URLSearchParams({ _id: ids.join(",") });
  params.append("_revinclude", "MedicationRequest:based-on");
  params.append("_revinclude", "Task:focus");
  const [{ matches, bundles }, team] = await Promise.all([
    searchAllPages<fhir4.ServiceRequest>("ServiceRequest", params, { page: 500, maxPages: 4, complete: true }),
    fetchPharmacyTeam(),
  ]);
  const notices = injectionChangeNoticeEntries(
    bundle,
    {
      orders: matches,
      medicationRequests: bundles.flatMap((b) => resourcesOfType<fhir4.MedicationRequest>(b, "MedicationRequest")),
      tasks: bundles.flatMap((b) => resourcesOfType<fhir4.Task>(b, "Task")),
    },
    team,
    requester ?? undefined,
  );
  return notices.length > 0 ? { ...bundle, entry: [...(bundle.entry ?? []), ...notices] } : bundle;
}
