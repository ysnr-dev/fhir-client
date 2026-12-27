import { useMemo, useState } from "react";
import { useRadCountSources } from "../api/queries";
import {
  isRadExamOverdue,
  RAD_COUNT_AXES,
  radCountRows,
  radCountTotal,
  radExamCounts,
  type RadCountRow,
} from "../fhir/radCountHelpers";
import { csvBlob } from "../lib/csv";
import { addDays, today } from "../lib/dates";
import { downloadBlob } from "../lib/download";
import { DateInput } from "./DateInput";
import { ErrorBanner } from "./ErrorBanner";
import { HelpTip } from "./HelpTip";
import { StatCell, StatSection, StatSections, StatTile, StatTiles } from "./StatSummary";
import { LoadingSpinner } from "./LoadingSpinner";

// 放射線検査の件数集計(docs/rad-result-design.md §8.5)。放射線検査一覧の「件数集計」タブ。
// 撮影日が期間に入るオーダーを撮影 1 件(セットは 1 件)に開き、実施済のものを種別・依頼科・月・
// 撮影項目ごとに数える。

const FORMULA = {
  performed: "撮影日が期間に入る、実施済の撮影の数。セットは 1 件と数える。",
  urgent: "至急区分が至急の撮影 ÷ 実施済の撮影。",
  contrast: "造影を伴う撮影(手技が造影、血管撮影) ÷ 実施済の撮影。",
  overdue: "撮影日を過ぎても依頼済・受付済のままの撮影の数。",
};

function percentLabel(numerator: number, denominator: number): string {
  return denominator > 0 ? `${Math.round((numerator / denominator) * 1000) / 10}%` : "";
}

export function RadExamStats() {
  const [to, setTo] = useState(today);
  const [from, setFrom] = useState(() => addDays(today(), -89));
  const query = useRadCountSources(from, to);

  const exams = useMemo(() => radExamCounts(query.data ?? []), [query.data]);
  const performed = useMemo(() => exams.filter((exam) => exam.status === "completed"), [exams]);
  const total = useMemo(() => radCountTotal(performed), [performed]);
  const tables = useMemo(
    () => ({
      modality: radCountRows(performed, RAD_COUNT_AXES.modality),
      department: radCountRows(performed, RAD_COUNT_AXES.department),
      month: radCountRows(performed, RAD_COUNT_AXES.month),
      item: radCountRows(performed, RAD_COUNT_AXES.item),
    }),
    [performed],
  );
  const cancelled = exams.filter((exam) => exam.status === "cancelled").length;
  const day = today();
  const overdue = exams.filter((exam) => isRadExamOverdue(exam, day)).length;
  const orders = new Set(performed.map((exam) => exam.orderId)).size;
  const fileSuffix = `${from}_${to}`;

  return (
    <>
      <div className="patient-search-form">
        <label>
          開始日
          <DateInput
            type="date"
            value={from}
            max={to}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
          />
        </label>
        <label>
          終了日
          <DateInput
            type="date"
            value={to}
            min={from}
            onChange={(e) => e.target.value && setTo(e.target.value)}
          />
        </label>
      </div>

      <ErrorBanner error={query.error} />

      {query.isLoading ? (
        <LoadingSpinner />
      ) : (
        <>
          <StatTiles>
            <StatTile
              label="実施"
              help={FORMULA.performed}
              value={total.total}
              unit="件"
              sub={`${orders} オーダー`}
            />
            <StatTile
              label="入外"
              counts={[
                { label: "外来", value: total.outpatient },
                { label: "入院", value: total.inpatient },
              ]}
            />
            <StatTile
              label="至急"
              help={FORMULA.urgent}
              value={total.urgent}
              unit="件"
              sub={percentLabel(total.urgent, total.total)}
            />
            <StatTile
              label="造影"
              help={FORMULA.contrast}
              value={total.contrast}
              unit="件"
              sub={percentLabel(total.contrast, total.total)}
            />
            <StatTile label="中止" value={cancelled} unit="件" />
            <StatTile label="未実施" help={FORMULA.overdue} value={overdue} unit="件" alert={overdue > 0} />
          </StatTiles>

          <StatSections>
            <CountTable title="種別ごと" axisLabel="種別" rows={tables.modality} total={total} file={`検査件数_種別_${fileSuffix}`} />
            <CountTable title="依頼科ごと" axisLabel="依頼科" rows={tables.department} total={total} file={`検査件数_依頼科_${fileSuffix}`} />
            <CountTable title="月ごと" axisLabel="撮影月" rows={tables.month} total={total} file={`検査件数_月_${fileSuffix}`} />
          </StatSections>
          <CountTable title="撮影項目ごと" axisLabel="撮影内容" rows={tables.item} total={total} file={`検査件数_撮影項目_${fileSuffix}`} />
        </>
      )}
    </>
  );
}

function CountTable({
  title,
  axisLabel,
  rows,
  total,
  file,
}: {
  title: string;
  axisLabel: string;
  rows: RadCountRow[];
  total: RadCountRow;
  file: string;
}) {
  function handleCsv() {
    const header = [axisLabel, "外来", "入院", "計", "至急", "造影"];
    const lines = [...rows, total].map((row) => [
      row.label,
      row.outpatient,
      row.inpatient,
      row.total,
      row.urgent,
      row.contrast,
    ]);
    downloadBlob(csvBlob(header, lines), `${file}.csv`);
  }

  return (
    <StatSection
      title={title}
      actions={
        <button type="button" className="rp-card__compact-button" disabled={rows.length === 0} onClick={handleCsv}>
          CSV
        </button>
      }
    >
      <table className="lab-worklist stat-table">
        <thead>
          <tr>
            <th>{axisLabel}</th>
            <th className="stat-table__num stat-table__group-start">外来</th>
            <th className="stat-table__num">入院</th>
            <th className="stat-table__num">計</th>
            <th className="stat-table__num stat-table__group-start">
              至急 <HelpTip text="計のうち、至急区分が至急の撮影。" />
            </th>
            <th className="stat-table__num">
              造影 <HelpTip text="計のうち、造影を伴う撮影。" />
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <td>{row.label}</td>
              <StatCell groupStart value={row.outpatient} />
              <StatCell value={row.inpatient} />
              <StatCell value={row.total} strong />
              <StatCell groupStart value={row.urgent} />
              <StatCell value={row.contrast} />
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} className="master-search__empty">
                この期間に実施済の検査はありません
              </td>
            </tr>
          )}
        </tbody>
        {rows.length > 0 && (
          <tfoot>
            <tr>
              <th>合計</th>
              <StatCell groupStart value={total.outpatient} />
              <StatCell value={total.inpatient} />
              <StatCell value={total.total} strong />
              <StatCell groupStart value={total.urgent} />
              <StatCell value={total.contrast} />
            </tr>
          </tfoot>
        )}
      </table>
    </StatSection>
  );
}
