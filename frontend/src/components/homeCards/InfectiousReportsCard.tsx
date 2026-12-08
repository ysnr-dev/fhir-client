import {
  defaultInfectiousReportFrom,
  isOverdueInfectiousReport,
  isPendingInfectiousReport,
} from "../../fhir/infectiousDiseaseReportHelpers";
import { useInfectiousDiseaseReportRows } from "../../hooks/useInfectiousDiseaseReportRows";
import { ErrorBanner } from "../ErrorBanner";
import { HomeCardFrame, HomeCardLoading, type HomeCardProps } from "./shared";

// 感染症の発生届(docs/infectious-disease-report-design.md)。直近 90 日の届出対象の病名と検査結果からの検知のうち、
// 届出も対象外の判定も済んでいないものと期限を過ぎたものの件数。内訳は一覧(/infectious-disease-reports)で見る。

export function InfectiousReportsCard({ date }: HomeCardProps<"infectiousReports">) {
  const { rows, loading, errors } = useInfectiousDiseaseReportRows(defaultInfectiousReportFrom(date), date, date);
  const pending = rows.filter(isPendingInfectiousReport);
  const overdue = pending.filter(isOverdueInfectiousReport).length;

  return (
    <HomeCardFrame title="感染症発生届" link={{ to: "/infectious-disease-reports", label: "すべて見る" }}>
      {errors.map((error, index) => (
        <ErrorBanner key={index} error={error} />
      ))}
      {loading ? (
        <HomeCardLoading />
      ) : (
        <p className="home__counts">
          <span className={`home__count home__count--big${pending.length > 0 ? " home__count--alert" : ""}`}>
            未届出 <strong>{pending.length}</strong>
          </span>
          {overdue > 0 && (
            <span className="home__count">
              期限超過 <strong>{overdue}</strong>
            </span>
          )}
        </p>
      )}
    </HomeCardFrame>
  );
}
