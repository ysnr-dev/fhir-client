import { Link } from "react-router-dom";
import { useOverdueNextDoses } from "../../api/queries";
import { useReturnLinkState } from "../../returnTo";
import { ErrorBanner } from "../ErrorBanner";
import { HomeCardFrame, HomeCardLoading, HomeCardTruncated, type HomeCardProps } from "./shared";

const ROWS = 5;

/** 次回接種予定日を過ぎて、同じ種類の次の接種がまだ無い患者(docs/immunization-design.md §5.6)。 */
export function ImmunizationDueCard({ date }: HomeCardProps<"immunizationDue">) {
  const list = useOverdueNextDoses(date);
  const linkState = useReturnLinkState();
  const rows = list.data?.items ?? [];
  const link = "/immunization-list";

  return (
    <HomeCardFrame title="予防接種の予定超過" link={{ to: link, label: "一覧" }}>
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <HomeCardLoading />
      ) : (
        <>
          <p className="home__counts">
            <span className={rows.length > 0 ? "home__count home__count--big home__count--alert" : "home__count home__count--big"}>
              予定超過 <strong>{rows.length}</strong>
            </span>
          </p>
          {list.data?.truncated && <HomeCardTruncated>件数が多いため、一部のみ数えています。</HomeCardTruncated>}
          {rows.length === 0 ? (
            <p className="home__empty">次回接種予定を過ぎた患者はいません。</p>
          ) : (
            <div className="home__table-wrap">
              <table className="home__table">
                <thead>
                  <tr>
                    <th>予定日</th>
                    <th>患者氏名</th>
                    <th>種類</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, ROWS).map(({ record, patientId, patientName }) => (
                    <tr key={record.id}>
                      <td className="home__cell-compact">{record.nextDue}</td>
                      <td>
                        <Link className="home__row-link" to={`/patients/${patientId}/karte?tab=immunization`} state={linkState}>
                          {patientName || patientId}
                        </Link>
                      </td>
                      <td className="home__cell-compact">{record.typeName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > ROWS && (
            <p className="home__more">
              <Link to={link}>他 {rows.length - ROWS} 件</Link>
            </p>
          )}
        </>
      )}
    </HomeCardFrame>
  );
}
