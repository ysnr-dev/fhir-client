import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { IncidentReport, IncidentStatsCell } from "../api/masterClient";
import { useIncidentReports, useIncidentStats } from "../api/masterQueries";
import { usePatientsByIds } from "../api/queries";
import { DateInput } from "../components/DateInput";
import { ErrorBanner } from "../components/ErrorBanner";
import { HelpTip } from "../components/HelpTip";
import { IncidentReviewModal } from "../components/IncidentReviewModal";
import { StatCell, StatSection, StatSections, StatTile, StatTiles } from "../components/StatSummary";
import { TruncatedNotice } from "../components/TruncatedNotice";
import { displayName, patientNumberOf } from "../fhir/patientHelpers";
import { csvBlob } from "../lib/csv";
import { addDays, today } from "../lib/dates";
import { downloadBlob } from "../lib/download";
import {
  INCIDENT_ACCIDENT_LEVELS,
  INCIDENT_CATEGORIES,
  INCIDENT_CSV_HEADER,
  INCIDENT_EXTERNAL_DUE_DAYS,
  INCIDENT_EXTERNAL_LABELS,
  INCIDENT_FALL_SUBCATEGORIES,
  INCIDENT_LEVELS,
  INCIDENT_STATUS_LABELS,
  NEAR_MISS_COLUMNS,
  incidentCategoryLabel,
  incidentCount,
  incidentCsvCells,
  incidentExternalDueDate,
  incidentLabel,
  incidentPivot,
  nearMissColumnOf,
  recentIncidentQuarters,
  type IncidentOption,
  type IncidentPivotRow,
} from "../lib/incidentReport";
import { useReturnLinkState } from "../returnTo";
import { LoadingSpinner } from "../components/LoadingSpinner";

// インシデント集計(docs/incident-report-design.md §4・§5)。「一覧」は報告を発生日の期間で並べ、医療安全管理者が
// 確認する。「集計」は同じ期間を概要・部署・月でまとめる。「外部報告」は医療事故情報収集等事業へ出す
// ヒヤリ・ハットの発生件数情報(四半期)と、医療事故情報の報告の候補。確認はタブの中のモーダルで書く。

type Tab = "list" | "stats" | "external";

const TABS: [Tab, string][] = [
  ["list", "一覧"],
  ["stats", "集計"],
  ["external", "外部報告"],
];

const DEFAULT_PERIOD_DAYS = 90;
const QUARTER_CHOICES = 8;

export function IncidentReviewPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab: Tab = tabParam === "stats" || tabParam === "external" ? tabParam : "list";

  useEffect(() => {
    document.body.classList.add("page-wide");
    return () => document.body.classList.remove("page-wide");
  }, []);

  function setParams(next: Record<string, string>) {
    const params = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    setSearchParams(params);
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>インシデント集計</h1>
      </div>

      <div className="order-select__tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? "order-select__tab is-active" : "order-select__tab"}
            onClick={() => setParams({ tab: key === "list" ? "" : key })}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "external" ? (
        <ExternalTab searchParams={searchParams} setParams={setParams} />
      ) : tab === "stats" ? (
        <StatsTab searchParams={searchParams} setParams={setParams} />
      ) : (
        <ListTab searchParams={searchParams} setParams={setParams} />
      )}
    </div>
  );
}

interface TabProps {
  searchParams: URLSearchParams;
  setParams: (next: Record<string, string>) => void;
}

function usePeriod(searchParams: URLSearchParams) {
  const todayValue = today();
  return {
    from: searchParams.get("from") || addDays(todayValue, -DEFAULT_PERIOD_DAYS),
    to: searchParams.get("to") || todayValue,
  };
}

function PeriodFields({ from, to, setParams }: { from: string; to: string; setParams: TabProps["setParams"] }) {
  return (
    <label>
      発生日
      <span className="cancer-registry__range">
        <DateInput type="date" value={from} onChange={(e) => setParams({ from: e.target.value })} />
        〜
        <DateInput type="date" aria-label="発生日の終わり" value={to} onChange={(e) => setParams({ to: e.target.value })} />
      </span>
    </label>
  );
}

function OptionSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: IncidentOption[];
  onChange: (value: string) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">すべて</option>
        {options.map((option) => (
          <option key={option.code} value={option.code}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const STATUS_OPTIONS = Object.entries(INCIDENT_STATUS_LABELS).map(([code, label]) => ({ code, label }));
const LEVEL_OPTIONS = INCIDENT_LEVELS.map((level) => ({ code: level.code, label: `${level.code} ${level.label}` }));

// ---- 一覧 ----

function ListTab({ searchParams, setParams }: TabProps) {
  const { from, to } = usePeriod(searchParams);
  const status = searchParams.get("status") ?? "";
  const category = searchParams.get("category") ?? "";
  const level = searchParams.get("level") ?? "";
  const list = useIncidentReports({ from, to, status, category, level });
  const items = list.data?.items ?? [];

  return (
    <>
      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <PeriodFields from={from} to={to} setParams={setParams} />
        <OptionSelect label="状態" value={status} options={STATUS_OPTIONS} onChange={(v) => setParams({ status: v })} />
        <OptionSelect
          label="概要"
          value={category}
          options={INCIDENT_CATEGORIES}
          onChange={(v) => setParams({ category: v })}
        />
        <OptionSelect label="レベル" value={level} options={LEVEL_OPTIONS} onChange={(v) => setParams({ level: v })} />
      </form>

      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <LoadingSpinner />
      ) : (
        <IncidentTable
          reports={items}
          truncated={list.data?.truncated}
          csvName={`incident-reports-${from}-${to}.csv`}
          footer={`${items.length} 件 / 未確認 ${items.filter((report) => report.status === "submitted").length} 件`}
        />
      )}
    </>
  );
}

/** 報告の表。行の「確認」で確認のモーダルを開く。external は医療事故情報の報告の列(期限・状況)を足す。 */
function IncidentTable({
  reports,
  truncated,
  csvName,
  footer,
  external = false,
}: {
  reports: IncidentReport[];
  truncated?: boolean;
  csvName?: string;
  footer?: string;
  external?: boolean;
}) {
  const todayValue = today();
  const returnLinkState = useReturnLinkState();
  const [dialogId, setDialogId] = useState<number | null>(null);
  const patientIds = useMemo(() => reports.flatMap((report) => report.patient_id ?? []), [reports]);
  const patients = usePatientsByIds(patientIds);
  const patientOf = (report: IncidentReport) => (report.patient_id ? patients.data?.get(report.patient_id) : undefined);
  const numberOf = (report: IncidentReport) => {
    const patient = patientOf(report);
    return patient ? (patientNumberOf(patient) ?? "") : "";
  };
  const dialogReport = dialogId === null ? undefined : reports.find((report) => report.id === dialogId);
  const dialogPatient = dialogReport ? patientOf(dialogReport) : undefined;

  function exportCsv() {
    if (!csvName) return;
    const body = reports.map((report) => incidentCsvCells(report, numberOf(report)));
    downloadBlob(csvBlob(INCIDENT_CSV_HEADER, body), csvName);
  }

  return (
    <>
      <ErrorBanner error={patients.error} />
      <TruncatedNotice show={truncated} />
      <div className="lab-worklist-wrap sticky-table-wrap">
        <table className="lab-worklist sticky-table">
          <thead>
            <tr>
              <th className="lab-worklist__compact">発生日</th>
              <th className="lab-worklist__compact">概要</th>
              <th className="lab-worklist__compact">レベル</th>
              <th className="lab-worklist__compact">発生部署</th>
              <th className="lab-worklist__compact">患者番号</th>
              <th className="lab-worklist__compact">患者</th>
              <th>事例の内容</th>
              {external ? (
                <>
                  <th className="lab-worklist__compact">
                    期限 <HelpTip text={`発生日から ${INCIDENT_EXTERNAL_DUE_DAYS} 日`} />
                  </th>
                  <th className="lab-worklist__compact">報告</th>
                </>
              ) : (
                <>
                  <th className="lab-worklist__compact">報告者</th>
                  <th className="lab-worklist__compact">状態</th>
                </>
              )}
              <th className="lab-worklist__compact sticky-table__fix-actions"></th>
            </tr>
          </thead>
          <tbody>
            {reports.map((report) => {
              const patient = patientOf(report);
              const due = incidentExternalDueDate(report);
              const overdue = report.external_report === "target" && due < todayValue;
              return (
                <tr key={report.id}>
                  <td className="lab-worklist__compact">
                    {report.occurred_on} {report.occurred_time ?? ""}
                  </td>
                  <td className="lab-worklist__compact">{incidentCategoryLabel(report)}</td>
                  <td
                    className={
                      INCIDENT_ACCIDENT_LEVELS.includes(report.level)
                        ? "lab-worklist__compact incident__level--accident"
                        : "lab-worklist__compact"
                    }
                    title={incidentLabel(INCIDENT_LEVELS, report.level)}
                  >
                    {report.level}
                  </td>
                  <td className="lab-worklist__compact">{report.unit_name ?? ""}</td>
                  <td className="lab-worklist__compact">{numberOf(report)}</td>
                  <td className="lab-worklist__compact">
                    {patient && report.patient_id && (
                      <Link to={`/patients/${report.patient_id}/karte`} state={returnLinkState}>
                        {displayName(patient)}
                      </Link>
                    )}
                  </td>
                  <td>
                    <div className="incident__summary">{report.summary}</div>
                  </td>
                  {external ? (
                    <>
                      <td
                        className={
                          overdue ? "lab-worklist__compact admission-documents__overdue" : "lab-worklist__compact"
                        }
                      >
                        {report.external_report === "target" ? due : ""}
                      </td>
                      <td className="lab-worklist__compact">
                        {INCIDENT_EXTERNAL_LABELS[report.external_report]} {report.external_reported_on ?? ""}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="lab-worklist__compact">{report.reporter_name ?? ""}</td>
                      <td className={`lab-worklist__compact incident__status--${report.status}`}>
                        {INCIDENT_STATUS_LABELS[report.status]}
                      </td>
                    </>
                  )}
                  <td className="lab-worklist__compact lab-worklist__actions sticky-table__fix-actions">
                    <button type="button" onClick={() => setDialogId(report.id)}>
                      確認
                    </button>
                  </td>
                </tr>
              );
            })}
            {reports.length === 0 && (
              <tr>
                <td colSpan={10} className="master-search__empty">
                  報告はありません。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {(footer || csvName) && (
        <p className="order-select__muted lab-worklist__count incident__footer">
          {footer}
          {csvName && (
            <button type="button" className="rp-card__compact-button" onClick={exportCsv} disabled={reports.length === 0}>
              CSV
            </button>
          )}
        </p>
      )}

      {dialogReport && (
        <IncidentReviewModal
          report={dialogReport}
          patientLabel={dialogPatient ? `${patientNumberOf(dialogPatient) ?? ""} ${displayName(dialogPatient)}` : ""}
          onClose={() => setDialogId(null)}
        />
      )}
    </>
  );
}

// ---- 集計 ----

const LEVEL_CODES = INCIDENT_LEVELS.map((level) => level.code);
const CATEGORY_LABELS = INCIDENT_CATEGORIES.map((category) => category.label);

function StatsTab({ searchParams, setParams }: TabProps) {
  const { from, to } = usePeriod(searchParams);
  const stats = useIncidentStats({ from, to });
  const cells = useMemo(() => stats.data ?? [], [stats.data]);

  const total = incidentCount(cells, () => true);
  const accidents = incidentCount(cells, (cell) => INCIDENT_ACCIDENT_LEVELS.includes(cell.level));
  const falls = incidentCount(cells, (cell) => INCIDENT_FALL_SUBCATEGORIES.includes(cell.subcategory ?? ""));
  const levelOf = (cell: IncidentStatsCell) => cell.level;

  return (
    <>
      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <PeriodFields from={from} to={to} setParams={setParams} />
      </form>
      <ErrorBanner error={stats.error} />
      {stats.isPending ? (
        <LoadingSpinner />
      ) : (
        <>
          <StatTiles>
            <StatTile label="報告件数" value={total} />
            <StatTile
              label="レベル0"
              help="誤った医療が実施される前に気付いた報告"
              value={incidentCount(cells, (cell) => cell.level === "0")}
            />
            <StatTile label="レベル3b以上" value={accidents} alert={accidents > 0} />
            <StatTile label="転倒・転落" value={falls} />
            <StatTile label="未確認" value={incidentCount(cells, (cell) => cell.status === "submitted")} />
          </StatTiles>
          <StatSections>
            <LevelTable
              title="概要別"
              rows={incidentPivot(
                cells,
                (cell) => incidentLabel(INCIDENT_CATEGORIES, cell.category),
                levelOf,
                LEVEL_CODES,
                CATEGORY_LABELS,
              )}
            />
            <LevelTable
              title="部署別"
              rows={incidentPivot(cells, (cell) => cell.unit_name || "(部署なし)", levelOf, LEVEL_CODES)}
            />
            <LevelTable title="月別" rows={incidentPivot(cells, (cell) => cell.month, levelOf, LEVEL_CODES)} />
          </StatSections>
        </>
      )}
    </>
  );
}

/** 行の見出し × 影響度レベルの件数の表。末尾の行(合計)は tfoot に出す。 */
function LevelTable({ title, rows }: { title: string; rows: IncidentPivotRow[] }) {
  return (
    <PivotTable
      title={title}
      rows={rows}
      columns={INCIDENT_LEVELS.map((level) => ({ code: level.code, label: level.code, title: level.label }))}
      alertFrom={LEVEL_CODES.indexOf(INCIDENT_ACCIDENT_LEVELS[0])}
    />
  );
}

function PivotTable({
  title,
  rows,
  columns,
  alertFrom,
  actions,
}: {
  title: ReactNode;
  rows: IncidentPivotRow[];
  columns: { code: string; label: string; title?: string }[];
  /** この列から右を危険色にする。 */
  alertFrom?: number;
  actions?: ReactNode;
}) {
  const body = rows.slice(0, -1);
  const total = rows[rows.length - 1];
  const line = (row: IncidentPivotRow) => (
    <>
      <th className="stat-table__label">{row.label}</th>
      {row.counts.map((count, index) => (
        <StatCell
          key={columns[index].code}
          value={count}
          groupStart={index === 0}
          tone={alertFrom != null && index >= alertFrom ? "alert" : undefined}
        />
      ))}
      <StatCell value={row.total} groupStart strong />
    </>
  );
  return (
    <StatSection title={title} actions={actions}>
      <table className="lab-worklist stat-table">
        <thead>
          <tr>
            <th></th>
            {columns.map((column, index) => (
              <th
                key={column.code}
                className={index === 0 ? "stat-table__num stat-table__group-start" : "stat-table__num"}
                title={column.title}
              >
                {column.label}
              </th>
            ))}
            <th className="stat-table__num stat-table__group-start">合計</th>
          </tr>
        </thead>
        <tbody>
          {body.map((row) => (
            <tr key={row.label}>{line(row)}</tr>
          ))}
          {body.length === 0 && (
            <tr>
              <td colSpan={columns.length + 2} className="master-search__empty">
                報告はありません。
              </td>
            </tr>
          )}
        </tbody>
        {body.length > 1 && (
          <tfoot>
            <tr>{line(total)}</tr>
          </tfoot>
        )}
      </table>
    </StatSection>
  );
}

// ---- 外部報告 ----

const NEAR_MISS_FORMULA =
  "レベル0 は実施されていた場合の影響の列に、レベル1〜3a は「実施あり」に数える。レベル3b 以上は医療事故情報の側なので数えない";

function ExternalTab({ searchParams, setParams }: TabProps) {
  const quarters = recentIncidentQuarters(today(), QUARTER_CHOICES);
  const quarter = quarters.find((q) => q.key === searchParams.get("quarter")) ?? quarters[0];
  const stats = useIncidentStats({ from: quarter.from, to: quarter.to });
  // 報告の済んでいない候補は四半期をまたいで残すので期間を付けず、報告済はその四半期に起きたものだけ出す。
  const targets = useIncidentReports({ external_report: "target" });
  const reported = useIncidentReports({ external_report: "reported", from: quarter.from, to: quarter.to });

  const columnCodes = NEAR_MISS_COLUMNS.map((column) => column.code);
  const rows = incidentPivot(
    stats.data ?? [],
    (cell) => incidentLabel(INCIDENT_CATEGORIES, cell.category),
    nearMissColumnOf,
    columnCodes,
    CATEGORY_LABELS,
  );
  const accidentReports = [...(targets.data?.items ?? []), ...(reported.data?.items ?? [])];

  function exportCsv() {
    const header = ["概要", ...NEAR_MISS_COLUMNS.map((column) => column.label), "合計"];
    downloadBlob(
      csvBlob(
        header,
        rows.map((row) => [row.label, ...row.counts, row.total]),
      ),
      `near-miss-counts-${quarter.key}.csv`,
    );
  }

  return (
    <>
      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label>
          四半期
          <select value={quarter.key} onChange={(e) => setParams({ quarter: e.target.value })}>
            {quarters.map((q) => (
              <option key={q.key} value={q.key}>
                {q.label}
              </option>
            ))}
          </select>
        </label>
      </form>
      <ErrorBanner error={stats.error} />
      <ErrorBanner error={targets.error} />
      <ErrorBanner error={reported.error} />

      {stats.isPending ? (
        <LoadingSpinner />
      ) : (
        <PivotTable
          title={
            <>
              ヒヤリ・ハットの発生件数 <HelpTip text={NEAR_MISS_FORMULA} />
            </>
          }
          rows={rows}
          columns={NEAR_MISS_COLUMNS}
          actions={
            <button type="button" className="rp-card__compact-button" onClick={exportCsv}>
              CSV
            </button>
          }
        />
      )}

      <StatSection title="医療事故情報の報告">
        {targets.isPending || reported.isPending ? (
          <LoadingSpinner />
        ) : (
          <IncidentTable
            reports={accidentReports}
            truncated={targets.data?.truncated || reported.data?.truncated}
            external
          />
        )}
      </StatSection>
    </>
  );
}
