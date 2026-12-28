import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { usePathwayStats } from "../api/queries";
import { displayName, patientNumberOf } from "../fhir/patientHelpers";
import {
  mainReasonOf,
  pathwayDayRows,
  pathwayOutcomeRows,
  pathwayRateLabel,
  pathwayReasonRows,
  pathwayStatDayLabel,
  pathwayStatRows,
  pathwayStatSummary,
  pathwayVarianceItems,
  type PathwayStatSummary,
  type PathwayVarianceItem,
} from "../fhir/pathwayStatsHelpers";
import { varianceCategoryLabel } from "../fhir/pathwayVarianceReasonHelpers";
import { pathwayTabLink } from "../karteUrl";
import { csvBlob } from "../lib/csv";
import { addDays, today } from "../lib/dates";
import { downloadBlob } from "../lib/download";
import { useReturnLinkState } from "../returnTo";
import { DateInput } from "./DateInput";
import { ErrorBanner } from "./ErrorBanner";
import { HelpTip } from "./HelpTip";
import { LoadingSpinner } from "./LoadingSpinner";
import { Modal } from "./Modal";
import { StatCell, StatSection, StatSections, StatTile, StatTiles } from "./StatSummary";

// クリニカルパスのバリアンスの集計(docs/clinical-pathway-design.md §7.21)。パス一覧の「集計」タブ。
// 終了日が期間に入る適用を、パス・理由・アウトカム・病日ごとに数える。件数を押すと内訳を開き、カルテへ移れる。

/** 期間の既定(半年)。パスは 1 件が数日〜数週で、短い期間では件数がまとまらない。 */
const DEFAULT_DAYS = 180;

const FORMULA = {
  total: "終了日が期間に入る、終了・中止したパスの数。進行中のパスは数えない。",
  withVariance: "未達成のアウトカムが 1 件以上あるか、中止したパス ÷ 終了・中止したパス。",
  variance: "未達成のアウトカム ÷ 達成か未達成を記録したアウトカム。未評価は数えない。",
  days: "開始日から終了日までの日数(両端を含む)の平均。中止したパスは除く。",
  daysDiff: "パスの日数 − 予定日数の平均。中止したパスと、予定日数の無いパスは除く。",
  stayDays: "パスを適用した入院の在院日数(入院日と退院日を含む)の平均。中止したパスと、退院していない入院は除く。",
  reasoned: "理由を選んだ未達成・中止 ÷ 未達成・中止。",
};

function dayText(value: number | null): string {
  return value === null ? "" : String(Math.round(value * 10) / 10);
}

function diffText(value: number | null): string {
  if (value === null) return "";
  const rounded = Math.round(value * 10) / 10;
  return rounded > 0 ? `+${rounded}` : rounded < 0 ? `−${Math.abs(rounded)}` : "±0";
}

interface Breakdown {
  title: string;
  items: PathwayVarianceItem[];
}

export function PathwayStats({
  searchParams,
  setParams,
}: {
  searchParams: URLSearchParams;
  setParams: (next: Record<string, string>, replace?: boolean) => void;
}) {
  const todayValue = today();
  const to = searchParams.get("to") || todayValue;
  const from = searchParams.get("from") || addDays(to, -DEFAULT_DAYS);
  const pathwayKey = searchParams.get("pathway") ?? "";
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);
  const query = usePathwayStats(from, to);

  const allCases = useMemo(() => query.data?.cases ?? [], [query.data]);
  const pathways = useMemo(() => pathwayStatRows(allCases), [allCases]);
  const stats = useMemo(() => {
    const cases = pathwayKey ? allCases.filter((c) => c.pathwayKey === pathwayKey) : allCases;
    const items = pathwayVarianceItems(cases);
    return {
      total: pathwayStatSummary(cases),
      rows: pathwayStatRows(cases),
      items,
      reasons: pathwayReasonRows(items),
      outcomes: pathwayOutcomeRows(cases),
      days: pathwayKey ? pathwayDayRows(cases) : [],
    };
  }, [allCases, pathwayKey]);
  const { total } = stats;
  const outcomeItems = stats.items.filter((i) => i.outcome);
  const stopItems = stats.items.filter((i) => !i.outcome);

  const count = (title: string, items: PathwayVarianceItem[]) =>
    items.length > 0 ? (
      <button type="button" className="stat-table__open" onClick={() => setBreakdown({ title, items })}>
        {items.length}
      </button>
    ) : null;
  const saveCsv = (name: string, header: string[], rows: (string | number)[][]) =>
    downloadBlob(csvBlob(header, rows), `パス集計_${name}_${from}_${to}.csv`);

  return (
    <>
      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label>
          開始日
          <DateInput type="date" value={from} max={to} onChange={(e) => setParams({ from: e.target.value })} />
        </label>
        <label>
          終了日
          <DateInput type="date" value={to} min={from} onChange={(e) => setParams({ to: e.target.value, from })} />
        </label>
        <label>
          パス
          <select value={pathwayKey} onChange={(e) => setParams({ pathway: e.target.value })}>
            <option value="">すべて</option>
            {pathways.map((row) => (
              <option key={row.key} value={row.key}>
                {row.label}
              </option>
            ))}
            {pathwayKey && !pathways.some((row) => row.key === pathwayKey) && (
              <option value={pathwayKey}>{pathwayKey}</option>
            )}
          </select>
        </label>
      </form>

      <ErrorBanner error={query.error} />

      {query.isLoading ? (
        <LoadingSpinner />
      ) : !query.data ? null : total.total === 0 ? (
        <p className="patient-table__empty">この期間に終了・中止したパスはありません。</p>
      ) : (
        <>
          <StatTiles>
            <StatTile
              label="終了・中止"
              help={FORMULA.total}
              value={total.total}
              unit="件"
              sub={`終了 ${total.total - total.stopped}・中止 ${total.stopped}`}
            />
            <StatTile
              label="バリアンスのあったパス"
              help={FORMULA.withVariance}
              value={pathwayRateLabel(total.withVariance, total.total)}
              sub={`${total.withVariance} / ${total.total} 件`}
            />
            <StatTile
              label="未達成率"
              help={FORMULA.variance}
              value={pathwayRateLabel(total.variance, total.evaluated) || "-"}
              sub={`${total.variance} / ${total.evaluated} 件`}
            />
            <StatTile
              label="平均日数"
              help={FORMULA.days}
              value={dayText(total.days) || "-"}
              unit={total.days === null ? undefined : "日"}
              sub={total.daysDiff === null ? undefined : `予定との差 ${diffText(total.daysDiff)} 日`}
            />
            <StatTile
              label="平均在院日数"
              help={FORMULA.stayDays}
              value={dayText(total.stayDays) || "-"}
              unit={total.stayDays === null ? undefined : "日"}
              sub={`${total.stayCases} 件の平均`}
            />
            <StatTile
              label="理由の記録"
              help={FORMULA.reasoned}
              value={pathwayRateLabel(total.reasoned, stats.items.length) || "-"}
              sub={`${total.reasoned} / ${stats.items.length} 件`}
            />
          </StatTiles>

          <StatSection
            title="パスごと"
            actions={
              <CsvButton
                onClick={() =>
                  saveCsv(
                    "パス",
                    [
                      "パス", "パスコード", "件数", "中止", "中止率", "バリアンスあり", "バリアンスありの割合", "評価", "未達成",
                      "未達成率", "平均日数", "予定との差", "平均在院日数",
                    ],
                    [...stats.rows, { ...total, label: "合計" }].map((row) => [
                      row.label,
                      row.key,
                      row.total,
                      row.stopped,
                      pathwayRateLabel(row.stopped, row.total),
                      row.withVariance,
                      pathwayRateLabel(row.withVariance, row.total),
                      row.evaluated,
                      row.variance,
                      pathwayRateLabel(row.variance, row.evaluated),
                      dayText(row.days),
                      row.daysDiff === null ? "" : String(Math.round(row.daysDiff * 10) / 10),
                      dayText(row.stayDays),
                    ]),
                  )
                }
              />
            }
          >
            <table className="lab-worklist stat-table">
              <thead>
                <tr>
                  <th>パス</th>
                  <th className="stat-table__num stat-table__group-start">件数</th>
                  <th className="stat-table__num">中止</th>
                  <th className="stat-table__num">中止率</th>
                  <th className="stat-table__num stat-table__group-start">
                    バリアンスあり <HelpTip text={FORMULA.withVariance} />
                  </th>
                  <th className="stat-table__num">割合</th>
                  <th className="stat-table__num stat-table__group-start">評価</th>
                  <th className="stat-table__num">未達成</th>
                  <th className="stat-table__num">
                    未達成率 <HelpTip text={FORMULA.variance} />
                  </th>
                  <th className="stat-table__num stat-table__group-start">
                    平均日数 <HelpTip text={FORMULA.days} />
                  </th>
                  <th className="stat-table__num">
                    予定との差 <HelpTip text={FORMULA.daysDiff} />
                  </th>
                  <th className="stat-table__num">
                    平均在院日数 <HelpTip text={FORMULA.stayDays} />
                  </th>
                </tr>
              </thead>
              <tbody>
                {stats.rows.map((row) => {
                  const own = (item: PathwayVarianceItem) => item.case.pathwayKey === row.key;
                  return (
                    <tr key={row.key}>
                      <td>{row.label}</td>
                      <SummaryCells
                        row={row}
                        stopped={count(`${row.label} 中止`, stopItems.filter(own))}
                        variance={count(`${row.label} 未達成`, outcomeItems.filter(own))}
                      />
                    </tr>
                  );
                })}
              </tbody>
              {stats.rows.length > 1 && (
                <tfoot>
                  <tr>
                    <th>合計</th>
                    <SummaryCells row={total} stopped={total.stopped} variance={total.variance} />
                  </tr>
                </tfoot>
              )}
            </table>
          </StatSection>

          <StatSections>
            <StatSection
              title="理由ごと"
              actions={
                <CsvButton
                  onClick={() =>
                    saveCsv(
                      "理由",
                      ["分類", "理由", "未達成", "中止"],
                      stats.reasons
                        .filter((row) => !row.category || row.key === "none")
                        .map((row) => [
                          row.category ? "" : varianceCategoryLabel(row.key.split(".")[0]) || "その他",
                          row.label,
                          row.outcomes.length,
                          row.stops.length,
                        ]),
                    )
                  }
                />
              }
            >
              <table className="lab-worklist stat-table">
                <thead>
                  <tr>
                    <th>分類・理由</th>
                    <th className="stat-table__num stat-table__group-start">未達成</th>
                    <th className="stat-table__num">割合</th>
                    <th className="stat-table__num stat-table__group-start">中止</th>
                    <th className="stat-table__num">割合</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.reasons.map((row) => (
                    <tr key={row.key}>
                      <td className={row.category ? "stat-table__strong" : "stat-table__label--child"}>{row.label}</td>
                      <StatCell groupStart strong={row.category} value={count(`${row.label} 未達成`, row.outcomes)} />
                      <StatCell
                        value={row.outcomes.length > 0 ? pathwayRateLabel(row.outcomes.length, outcomeItems.length) : null}
                      />
                      <StatCell groupStart strong={row.category} value={count(`${row.label} 中止`, row.stops)} />
                      <StatCell
                        value={row.stops.length > 0 ? pathwayRateLabel(row.stops.length, stopItems.length) : null}
                      />
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>合計</th>
                    <StatCell groupStart value={outcomeItems.length} />
                    <StatCell value={null} />
                    <StatCell groupStart value={stopItems.length} />
                    <StatCell value={null} />
                  </tr>
                </tfoot>
              </table>
            </StatSection>

            {pathwayKey && (
              <StatSection
                title="病日ごと"
                actions={
                  <CsvButton
                    onClick={() =>
                      saveCsv(
                        "病日",
                        ["病日", "評価", "未達成", "未達成率"],
                        stats.days.map((row) => [
                          row.label,
                          row.evaluated,
                          row.items.length,
                          pathwayRateLabel(row.items.length, row.evaluated),
                        ]),
                      )
                    }
                  />
                }
              >
                <table className="lab-worklist stat-table">
                  <thead>
                    <tr>
                      <th>病日</th>
                      <th className="stat-table__num stat-table__group-start">評価</th>
                      <th className="stat-table__num">未達成</th>
                      <th className="stat-table__num">未達成率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.days.map((row) => (
                      <tr key={row.key}>
                        <td>{row.label}</td>
                        <StatCell groupStart value={row.evaluated} />
                        <StatCell value={count(`${row.label} 未達成`, row.items)} />
                        <StatCell
                          value={row.items.length > 0 ? pathwayRateLabel(row.items.length, row.evaluated) : null}
                        />
                      </tr>
                    ))}
                    {stats.days.length === 0 && (
                      <tr>
                        <td colSpan={4} className="master-search__empty">
                          評価の記録はありません
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </StatSection>
            )}
          </StatSections>

          <StatSection
            title="未達成のあったアウトカム"
            actions={
              <CsvButton
                onClick={() =>
                  saveCsv(
                    "アウトカム",
                    ["パス", "アウトカム", "評価", "未達成", "未達成率", "最も多い理由"],
                    stats.outcomes.map((row) => [
                      row.pathwayName,
                      row.label,
                      row.evaluated,
                      row.items.length,
                      pathwayRateLabel(row.items.length, row.evaluated),
                      mainReasonOf(row.items),
                    ]),
                  )
                }
              />
            }
          >
            <table className="lab-worklist stat-table">
              <thead>
                <tr>
                  {!pathwayKey && <th>パス</th>}
                  <th>アウトカム</th>
                  <th className="stat-table__num stat-table__group-start">評価</th>
                  <th className="stat-table__num">未達成</th>
                  <th className="stat-table__num">未達成率</th>
                  <th className="stat-table__group-start">最も多い理由</th>
                </tr>
              </thead>
              <tbody>
                {stats.outcomes.map((row) => (
                  <tr key={row.key}>
                    {!pathwayKey && <td>{row.pathwayName}</td>}
                    <td className="stat-table__text">{row.label}</td>
                    <StatCell groupStart value={row.evaluated} />
                    <StatCell value={count(`${row.label} 未達成`, row.items)} />
                    <StatCell value={pathwayRateLabel(row.items.length, row.evaluated)} />
                    <td className="stat-table__group-start">{mainReasonOf(row.items) || "-"}</td>
                  </tr>
                ))}
                {stats.outcomes.length === 0 && (
                  <tr>
                    <td colSpan={pathwayKey ? 5 : 6} className="master-search__empty">
                      未達成のアウトカムはありません
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </StatSection>
        </>
      )}

      {breakdown && query.data && (
        <BreakdownModal {...breakdown} patients={query.data.patients} onClose={() => setBreakdown(null)} />
      )}
    </>
  );
}

function CsvButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="rp-card__compact-button" onClick={onClick}>
      CSV
    </button>
  );
}

function SummaryCells({
  row,
  stopped,
  variance,
}: {
  row: PathwayStatSummary;
  stopped: ReactNode;
  variance: ReactNode;
}) {
  return (
    <>
      <StatCell groupStart strong value={row.total} />
      <StatCell value={stopped} />
      <StatCell value={row.stopped > 0 ? pathwayRateLabel(row.stopped, row.total) : null} />
      <StatCell groupStart value={row.withVariance} />
      <StatCell value={row.withVariance > 0 ? pathwayRateLabel(row.withVariance, row.total) : null} />
      <StatCell groupStart value={row.evaluated} />
      <StatCell value={variance} />
      <StatCell value={row.variance > 0 ? pathwayRateLabel(row.variance, row.evaluated) : null} />
      <StatCell groupStart value={dayText(row.days)} />
      <StatCell value={diffText(row.daysDiff)} />
      <StatCell value={dayText(row.stayDays)} />
    </>
  );
}

/** 件数の内訳。新しい順に並べ、行からカルテのパスタブを開く。 */
function BreakdownModal({
  title,
  items,
  patients,
  onClose,
}: Breakdown & { patients: Map<string, fhir4.Patient>; onClose: () => void }) {
  const linkState = useReturnLinkState();
  const dateOf = (item: PathwayVarianceItem) => item.outcome?.date || item.case.end;
  const sorted = [...items].sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
  return (
    <Modal title={title} className="modal--pathway-stats" onClose={onClose}>
      <div className="home__table-wrap">
        <table className="home__table">
          <thead>
            <tr>
              <th>患者番号</th>
              <th>患者氏名</th>
              <th>パス</th>
              <th>日付</th>
              <th>病日</th>
              <th>アウトカム</th>
              <th>理由</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((item) => {
              const patient = patients.get(item.case.patientId);
              return (
                <tr key={item.key}>
                  <td className="home__cell-compact">{patient ? patientNumberOf(patient) : ""}</td>
                  <td className="home__cell-compact">{patient ? displayName(patient) : item.case.patientId}</td>
                  <td>{item.case.pathwayName}</td>
                  <td className="home__cell-compact">{dateOf(item)}</td>
                  <td className="home__cell-compact">{item.outcome ? pathwayStatDayLabel(item.outcome.day) : ""}</td>
                  <td>{item.outcome ? item.outcome.name : "(中止)"}</td>
                  <td>{[item.reason?.name, item.outcome ? "" : item.case.stopNote].filter(Boolean).join(" ")}</td>
                  <td className="home__cell-compact">
                    <Link to={pathwayTabLink(item.case.patientId, item.case.id)} state={linkState}>
                      カルテ
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
