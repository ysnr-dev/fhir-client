import { useMemo, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useVaccineTypes } from "../api/masterQueries";
import { useImmunizationList, useOverdueNextDoses } from "../api/queries";
import { DateInput } from "../components/DateInput";
import { ErrorBanner } from "../components/ErrorBanner";
import { HelpTip } from "../components/HelpTip";
import { StatCell, StatSection, StatSections, StatTile, StatTiles } from "../components/StatSummary";
import { TruncatedNotice } from "../components/TruncatedNotice";
import {
  immunizationDay,
  immunizationLabel,
  immunizationListCsv,
  immunizationLotTotals,
  immunizationOccurredLabel,
} from "../fhir/immunizationHelpers";
import { today } from "../lib/dates";
import { downloadBlob } from "../lib/download";

// 予防接種の接種者一覧(docs/immunization-design.md §5.4)。期間に打った接種を患者をまたいで並べ、
// 上に件数の要約、ワクチン(種類・製品・ロット)ごとの本数、下に 1 件ずつの一覧を出す。

export function ImmunizationListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const from = searchParams.get("from") ?? today();
  const to = searchParams.get("to") ?? from;
  const types = useVaccineTypes();
  const list = useImmunizationList(from, to);
  const overdue = useOverdueNextDoses(today());
  const overdueRows = overdue.data?.items ?? [];
  const rows = useMemo(() => list.data?.items ?? [], [list.data]);
  const totals = useMemo(() => immunizationLotTotals(rows, types), [rows, types]);
  const given = rows.filter((row) => row.record.status === "completed");
  const patientCount = new Set(given.map((row) => row.patientId)).size;
  const notDone = rows.length - given.length;

  function setRange(next: { from?: string; to?: string }) {
    const nextFrom = next.from ?? from;
    const nextTo = next.to ?? to;
    setSearchParams({ from: nextFrom, to: nextTo < nextFrom ? nextFrom : nextTo }, { replace: true });
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>予防接種一覧</h1>
        <div className="page__header-actions">
          <button
            type="button"
            disabled={rows.length === 0}
            onClick={() => downloadBlob(immunizationListCsv(rows), `immunization_${from}_${to}.csv`)}
          >
            CSV
          </button>
        </div>
      </div>

      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label>
          開始日
          <DateInput type="date" value={from} onChange={(e) => e.target.value && setRange({ from: e.target.value })} />
        </label>
        <label>
          終了日
          <DateInput type="date" value={to} min={from} onChange={(e) => e.target.value && setRange({ to: e.target.value })} />
        </label>
      </form>

      <ErrorBanner error={list.error} />
      <ErrorBanner error={overdue.error} />
      <TruncatedNotice show={list.data?.truncated || overdue.data?.truncated} />

      {list.isLoading ? (
        <p>読み込み中...</p>
      ) : (
        <>
          <StatTiles>
            <StatTile label="接種" value={given.length} unit="件" />
            <StatTile label="接種者" value={patientCount} unit="人" help="期間に 1 件以上接種した患者の数。同時接種は 1 人に数える。" />
            <StatTile label="未接種" value={notDone} unit="件" help="予診のあと見合わせた記録の数。" />
          </StatTiles>
          <StatSections>
            <StatSection title="ワクチン別">
              <table className="lab-worklist stat-table">
                <thead>
                  <tr>
                    <th>種類</th>
                    <th>製品</th>
                    <th>ロット番号</th>
                    <th className="stat-table__num">本数</th>
                  </tr>
                </thead>
                <tbody>
                  {totals.map((total) => (
                    <tr key={total.key}>
                      <td>{total.typeName}</td>
                      <td>{total.productName || "-"}</td>
                      <td>{total.lotNumber || "-"}</td>
                      <StatCell value={total.count} strong />
                    </tr>
                  ))}
                  {totals.length === 0 && (
                    <tr>
                      <td colSpan={4} className="master-search__empty">
                        接種の記録がありません
                      </td>
                    </tr>
                  )}
                </tbody>
                {totals.length > 0 && (
                  <tfoot>
                    <tr>
                      <th colSpan={3}>合計</th>
                      <StatCell value={given.length} strong />
                    </tr>
                  </tfoot>
                )}
              </table>
            </StatSection>
            <StatSection title="接種者">
              <table className="lab-worklist">
                <thead>
                  <tr>
                    <th>接種日時</th>
                    <th>患者番号</th>
                    <th>氏名</th>
                    <th>種類</th>
                    <th>製品</th>
                    <th>ロット番号</th>
                    <th>部位</th>
                    <th>接種者</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ record, patientId, patientNumber, patientName }) => (
                    <tr key={record.id}>
                      <td className="lot-management__nowrap">{immunizationOccurredLabel(record)}</td>
                      <td className="lot-management__nowrap">{patientNumber || "-"}</td>
                      <td className="lot-management__nowrap">{patientName || "-"}</td>
                      <td>
                        {immunizationLabel(record)}
                        {record.transcribed && " (転記)"}
                      </td>
                      <td>{record.status === "not-done" ? record.reason : record.productName || "-"}</td>
                      <td className="lot-management__nowrap">{record.lotNumber || "-"}</td>
                      <td className="lot-management__nowrap">{record.siteName || "-"}</td>
                      <td className="lot-management__nowrap">{record.performer?.display ?? "-"}</td>
                      <td className="master-search__actions">
                        {patientId && (
                          <Link className="button rp-card__compact-button" to={`/patients/${patientId}/karte`}>
                            カルテ
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={9} className="master-search__empty">
                        接種の記録がありません
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </StatSection>
            <StatSection
              title={
                <>
                  次回接種予定の超過{" "}
                  <HelpTip text="期間に関わらず、次回接種予定日を過ぎていて、同じ種類の次の接種がまだ無い患者。予定日が 1 年より前のものは出さない。" />
                </>
              }
            >
              <table className="lab-worklist">
                <thead>
                  <tr>
                    <th>次回接種予定日</th>
                    <th>患者番号</th>
                    <th>氏名</th>
                    <th>種類</th>
                    <th>前回の接種日</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {overdueRows.map(({ record, patientId, patientNumber, patientName }) => (
                    <tr key={record.id}>
                      <td className="lot-management__nowrap">{record.nextDue}</td>
                      <td className="lot-management__nowrap">{patientNumber || "-"}</td>
                      <td className="lot-management__nowrap">{patientName || "-"}</td>
                      <td>{immunizationLabel(record)}</td>
                      <td className="lot-management__nowrap">{immunizationDay(record)}</td>
                      <td className="master-search__actions">
                        {patientId && (
                          <Link className="button rp-card__compact-button" to={`/patients/${patientId}/karte?tab=immunization`}>
                            カルテ
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                  {overdueRows.length === 0 && !overdue.isPending && (
                    <tr>
                      <td colSpan={6} className="master-search__empty">
                        次回接種予定を過ぎた患者はいません
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </StatSection>
          </StatSections>
        </>
      )}
    </div>
  );
}
