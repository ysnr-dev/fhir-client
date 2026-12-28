import { Link } from "react-router-dom";
import type { PathwayApplicationSummary } from "../api/queries";
import { KARTE_TAB_PARAM } from "../karteUrl";
import { today } from "../lib/dates";
import type { useReturnLinkState } from "../returnTo";

// 進行中のパスの名前(病棟の一覧の「パス」列と患者ヘッダ)。名前だけを出し、押すとカルテのパスタブを
// その適用で開く(表示はパスタブの既定のオーバービュー)。最終病日を過ぎても進行中のパスは色を変える(幅は変えない)。設計は docs/clinical-pathway-design.md §6(病棟の一覧と患者ヘッダ)。

function pathwayTabLink(patientId: string, applicationId: string): string {
  return `/patients/${patientId}/karte?${KARTE_TAB_PARAM}=pathway&view=${encodeURIComponent(applicationId)}`;
}

export function PathwayNameLinks({
  patientId,
  applications,
  lastDates,
  returnLinkState,
}: {
  patientId: string;
  applications: PathwayApplicationSummary[];
  /** 適用の id → 最終病日(usePathwayLastDates)。 */
  lastDates?: Map<string, string>;
  returnLinkState?: ReturnType<typeof useReturnLinkState>;
}) {
  return (
    <>
      {applications.map((application) => {
        const lastDate = lastDates?.get(application.id) ?? "";
        const overdue = Boolean(lastDate) && lastDate < today();
        return (
          <Link
            key={application.id}
            className={`pathway-name-link${overdue ? " pathway-name-link--overdue" : ""}`}
            to={pathwayTabLink(patientId, application.id)}
            state={returnLinkState}
            title={overdue ? `${application.title}(最終病日 ${lastDate} を過ぎています)` : application.title}
          >
            {application.title}
          </Link>
        );
      })}
    </>
  );
}
