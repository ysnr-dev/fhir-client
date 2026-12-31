import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useRegimenStats } from "../api/queries";
import { adverseEventLabel } from "../fhir/adverseEventHelpers";
import { displayName, patientNumberOf } from "../fhir/patientHelpers";
import { discontinuationReasonLabel, regimenStatusLabel } from "../fhir/regimenOrderHelpers";
import {
  isSevereCase,
  regimenAdverseRows,
  regimenReasonRows,
  regimenStatRows,
  regimenStatSummary,
  type RegimenStatCase,
  type RegimenStatSummary,
} from "../fhir/regimenStatsHelpers";
import { chemoTabLink } from "../karteUrl";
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

// 化学療法レジメンの集計(docs/chemo-regimen-design.md §8.38)。化学療法一覧の「集計」タブ。
// 開始日が期間に入る適用を、レジメン・中止理由・有害事象ごとに数える。件数を押すと内訳を開き、カルテへ移れる。

/** 期間の既定(1 年)。1 つの適用が数か月続くので、短い期間では終わったものが入らない。 */
const DEFAULT_DAYS = 365;

const FORMULA = {
  total: "開始日が期間に入る適用の数。適用中・休止中も数える。",
  revoked: "中止 ÷ 完了と中止。適用中・休止中は分母に入れない。",
  averageCycles:
    "完了・中止した適用の、投与したクール数の平均。1 日でも投与したクールを数える(注射は実施済、内服は処方箋を発行して投与日が来たもの)。",
  reduced: "減量して投与したクール ÷ 投与したクール。",
  delay:
    "クールの Day 1 と、前のクールの Day 1 + 1 クールの日数 との差の平均。遅れたら +。前のクールを投与していないクールは除く。",
  severe: "Grade 3 以上の有害事象を 1 件以上記録した適用 ÷ 適用。",
  adverse: "1 つの適用に同じ用語が何度あっても、最も重い Grade で 1 件と数える。",
};

function percentLabel(numerator: number, denominator: number): string {
  return denominator > 0 ? `${Math.round((numerator / denominator) * 1000) / 10}%` : "";
}

function decimalText(value: number | null): string {
  return value === null ? "" : String(Math.round(value * 10) / 10);
}

function diffText(value: number | null): string {
  if (value === null) return "";
  const rounded = Math.round(value * 10) / 10;
  return rounded > 0 ? `+${rounded}` : rounded < 0 ? `−${Math.abs(rounded)}` : "±0";
}

const ended = (row: RegimenStatSummary) => row.completed + row.revoked;

interface Breakdown {
  title: string;
  cases: RegimenStatCase[];
}

export function RegimenStats({
  searchParams,
  setParams,
}: {
  searchParams: URLSearchParams;
  setParams: (next: Record<string, string>) => void;
}) {
  const to = searchParams.get("to") || today();
  const from = searchParams.get("from") || addDays(to, -DEFAULT_DAYS);
  const code = searchParams.get("regimen") ?? "";
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);
  const query = useRegimenStats(from, to);

  const allCases = useMemo(() => query.data?.cases ?? [], [query.data]);
  const regimens = useMemo(() => regimenStatRows(allCases), [allCases]);
  const { total, rows, reasons, adverse } = useMemo(() => {
    const cases = code ? allCases.filter((c) => c.application.code === code) : allCases;
    return {
      total: regimenStatSummary(cases),
      rows: regimenStatRows(cases),
      reasons: regimenReasonRows(cases),
      adverse: regimenAdverseRows(cases),
    };
  }, [allCases, code]);

  const count = (title: string, cases: RegimenStatCase[]) =>
    cases.length > 0 ? (
      <button type="button" className="stat-table__open" onClick={() => setBreakdown({ title, cases })}>
        {cases.length}
      </button>
    ) : null;
  const saveCsv = (name: string, header: string[], lines: (string | number)[][]) =>
    downloadBlob(csvBlob(header, lines), `化学療法集計_${name}_${from}_${to}.csv`);

  return (
    <>
      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label>
          適用の開始日
          <DateInput type="date" value={from} max={to} onChange={(e) => setParams({ from: e.target.value })} />
        </label>
        <label>
          〜
          <DateInput type="date" value={to} min={from} onChange={(e) => setParams({ to: e.target.value, from })} />
        </label>
        <label>
          レジメン
          <select value={code} onChange={(e) => setParams({ regimen: e.target.value })}>
            <option value="">すべて</option>
            {regimens.map((row) => (
              <option key={row.code} value={row.code}>
                {`${row.name}（${row.code}）`}
              </option>
            ))}
            {code && !regimens.some((row) => row.code === code) && <option value={code}>{code}</option>}
          </select>
        </label>
      </form>

      <ErrorBanner error={query.error} />

      {query.isLoading ? (
        <LoadingSpinner />
      ) : !query.data ? null : total.total === 0 ? (
        <p className="patient-table__empty">この期間に始めたレジメンはありません。</p>
      ) : (
        <>
          <StatTiles>
            <StatTile
              label="適用"
              help={FORMULA.total}
              value={total.total}
              unit="件"
              sub={`適用中 ${total.active}・完了 ${total.completed}・中止 ${total.revoked}`}
            />
            <StatTile
              label="中止率"
              help={FORMULA.revoked}
              value={percentLabel(total.revoked, ended(total)) || "-"}
              sub={`${total.revoked} / ${ended(total)} 件`}
            />
            <StatTile
              label="平均クール数"
              help={FORMULA.averageCycles}
              value={decimalText(total.averageCycles) || "-"}
              unit={total.averageCycles === null ? undefined : "クール"}
              sub={`${ended(total)} 件の平均`}
            />
            <StatTile
              label="減量したクール"
              help={FORMULA.reduced}
              value={percentLabel(total.reducedCycles, total.cycles) || "-"}
              sub={`${total.reducedCycles} / ${total.cycles} クール`}
            />
            <StatTile
              label="クール間隔のずれ"
              help={FORMULA.delay}
              value={diffText(total.delay) || "-"}
              unit={total.delay === null ? undefined : "日"}
              sub={`${total.delayCycles} クールの平均`}
            />
            <StatTile
              label="G3以上の有害事象"
              help={FORMULA.severe}
              value={percentLabel(total.severe, total.total)}
              sub={`${total.severe} / ${total.total} 件`}
            />
          </StatTiles>

          <StatSection
            title="レジメンごと"
            actions={
              <CsvButton
                onClick={() =>
                  saveCsv(
                    "レジメン",
                    [
                      "レジメン", "レジメンコード", "適用", "適用中", "完了", "中止", "中止率", "平均クール数", "投与クール",
                      "減量クール", "減量率", "クール間隔のずれ(日)", "G3以上", "G3以上の割合",
                    ],
                    [...rows, { ...total, name: "合計", code: "" }].map((row) => [
                      row.name,
                      row.code,
                      row.total,
                      row.active,
                      row.completed,
                      row.revoked,
                      percentLabel(row.revoked, ended(row)),
                      decimalText(row.averageCycles),
                      row.cycles,
                      row.reducedCycles,
                      percentLabel(row.reducedCycles, row.cycles),
                      decimalText(row.delay),
                      row.severe,
                      percentLabel(row.severe, row.total),
                    ]),
                  )
                }
              />
            }
          >
            <table className="lab-worklist stat-table">
              <thead>
                <tr>
                  <th>レジメン</th>
                  <th className="stat-table__num stat-table__group-start">適用</th>
                  <th className="stat-table__num">適用中</th>
                  <th className="stat-table__num">完了</th>
                  <th className="stat-table__num">中止</th>
                  <th className="stat-table__num">
                    中止率 <HelpTip text={FORMULA.revoked} />
                  </th>
                  <th className="stat-table__num stat-table__group-start">
                    平均クール数 <HelpTip text={FORMULA.averageCycles} />
                  </th>
                  <th className="stat-table__num">投与クール</th>
                  <th className="stat-table__num">減量</th>
                  <th className="stat-table__num">
                    減量率 <HelpTip text={FORMULA.reduced} />
                  </th>
                  <th className="stat-table__num">
                    間隔のずれ <HelpTip text={FORMULA.delay} />
                  </th>
                  <th className="stat-table__num stat-table__group-start">G3以上</th>
                  <th className="stat-table__num">
                    割合 <HelpTip text={FORMULA.severe} />
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.code}>
                    <td>
                      {row.name}
                      <span className="lab-order-item__code">（{row.code}）</span>
                    </td>
                    <SummaryCells
                      row={row}
                      total={count(row.name, row.cases)}
                      revoked={count(
                        `${row.name} 中止`,
                        row.cases.filter((c) => c.application.status === "revoked"),
                      )}
                      severe={count(`${row.name} Grade 3 以上`, row.cases.filter(isSevereCase))}
                    />
                  </tr>
                ))}
              </tbody>
              {rows.length > 1 && (
                <tfoot>
                  <tr>
                    <th>合計</th>
                    <SummaryCells row={total} total={total.total} revoked={total.revoked} severe={total.severe} />
                  </tr>
                </tfoot>
              )}
            </table>
          </StatSection>

          <StatSections>
            <StatSection
              title="中止理由"
              actions={
                <CsvButton
                  onClick={() =>
                    saveCsv(
                      "中止理由",
                      ["理由", "件数", "割合"],
                      reasons.map((row) => [row.label, row.cases.length, percentLabel(row.cases.length, total.revoked)]),
                    )
                  }
                />
              }
            >
              <table className="lab-worklist stat-table">
                <thead>
                  <tr>
                    <th>理由</th>
                    <th className="stat-table__num stat-table__group-start">件数</th>
                    <th className="stat-table__num">割合</th>
                  </tr>
                </thead>
                <tbody>
                  {reasons.map((row) => (
                    <tr key={row.key}>
                      <td>{row.label}</td>
                      <StatCell groupStart value={count(`中止 ${row.label}`, row.cases)} />
                      <StatCell value={percentLabel(row.cases.length, total.revoked)} />
                    </tr>
                  ))}
                  {reasons.length === 0 && (
                    <tr>
                      <td colSpan={3} className="master-search__empty">
                        中止したレジメンはありません
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </StatSection>

            <StatSection
              title={
                <>
                  有害事象 <HelpTip text={FORMULA.adverse} />
                </>
              }
              actions={
                <CsvButton
                  onClick={() =>
                    saveCsv(
                      "有害事象",
                      ["有害事象", "適用", "割合", "G1", "G2", "G3", "G4", "G5", "G3以上", "G3以上の割合"],
                      adverse.map((row) => [
                        row.term,
                        row.cases.length,
                        percentLabel(row.cases.length, total.total),
                        ...row.byGrade,
                        row.severe.length,
                        percentLabel(row.severe.length, total.total),
                      ]),
                    )
                  }
                />
              }
            >
              <table className="lab-worklist stat-table">
                <thead>
                  <tr>
                    <th>有害事象</th>
                    <th className="stat-table__num stat-table__group-start">適用</th>
                    <th className="stat-table__num">割合</th>
                    {[1, 2, 3, 4, 5].map((grade) => (
                      <th key={grade} className={`stat-table__num${grade === 1 ? " stat-table__group-start" : ""}`}>
                        G{grade}
                      </th>
                    ))}
                    <th className="stat-table__num stat-table__group-start">G3以上</th>
                    <th className="stat-table__num">割合</th>
                  </tr>
                </thead>
                <tbody>
                  {adverse.map((row) => (
                    <tr key={row.term}>
                      <td className="stat-table__text">{row.term}</td>
                      <StatCell groupStart value={count(row.term, row.cases)} />
                      <StatCell value={percentLabel(row.cases.length, total.total)} />
                      {row.byGrade.map((value, index) => (
                        <StatCell
                          key={index}
                          groupStart={index === 0}
                          value={value}
                          tone={index >= 2 ? "alert" : undefined}
                        />
                      ))}
                      <StatCell groupStart value={count(`${row.term} Grade 3 以上`, row.severe)} />
                      <StatCell value={row.severe.length > 0 ? percentLabel(row.severe.length, total.total) : null} />
                    </tr>
                  ))}
                  {adverse.length === 0 && (
                    <tr>
                      <td colSpan={10} className="master-search__empty">
                        有害事象の記録はありません
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </StatSection>
          </StatSections>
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
  total,
  revoked,
  severe,
}: {
  row: RegimenStatSummary;
  total: ReactNode;
  revoked: ReactNode;
  severe: ReactNode;
}) {
  return (
    <>
      <StatCell groupStart strong value={total} />
      <StatCell value={row.active} />
      <StatCell value={row.completed} />
      <StatCell value={revoked} />
      <StatCell value={row.revoked > 0 ? percentLabel(row.revoked, ended(row)) : null} />
      <StatCell groupStart value={decimalText(row.averageCycles)} />
      <StatCell value={row.cycles} />
      <StatCell value={row.reducedCycles} />
      <StatCell value={row.reducedCycles > 0 ? percentLabel(row.reducedCycles, row.cycles) : null} />
      <StatCell value={diffText(row.delay)} />
      <StatCell groupStart value={severe} />
      <StatCell value={row.severe > 0 ? percentLabel(row.severe, row.total) : null} />
    </>
  );
}

/** 件数の内訳。開始日の新しい順に並べ、行からカルテのレジメン詳細を開く。 */
function BreakdownModal({
  title,
  cases,
  patients,
  onClose,
}: Breakdown & { patients: Map<string, fhir4.Patient>; onClose: () => void }) {
  const linkState = useReturnLinkState();
  const sorted = [...cases].sort((a, b) => b.application.startDate.localeCompare(a.application.startDate));
  return (
    <Modal title={title} className="modal--pathway-stats" onClose={onClose}>
      <div className="home__table-wrap">
        <table className="home__table">
          <thead>
            <tr>
              <th>患者番号</th>
              <th>患者氏名</th>
              <th>レジメン</th>
              <th>開始日</th>
              <th>クール</th>
              <th>状態</th>
              <th>中止理由</th>
              <th>有害事象</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ application, patientId, cycles, adverseEvents }) => {
              const patient = patients.get(patientId);
              const { discontinuation } = application;
              return (
                <tr key={application.id}>
                  <td className="home__cell-compact">{patient ? patientNumberOf(patient) : ""}</td>
                  <td className="home__cell-compact">{patient ? displayName(patient) : patientId}</td>
                  <td>{application.name}</td>
                  <td className="home__cell-compact">{application.startDate}</td>
                  <td className="home__cell-compact">{cycles.length}</td>
                  <td className="home__cell-compact">{regimenStatusLabel(application.status)}</td>
                  <td>
                    {discontinuation
                      ? [discontinuationReasonLabel(discontinuation.reason), discontinuation.note]
                          .filter(Boolean)
                          .join(" ")
                      : ""}
                  </td>
                  <td>
                    {[...new Set([...adverseEvents].sort((a, b) => b.grade - a.grade).map(adverseEventLabel))].join("、")}
                  </td>
                  <td className="home__cell-compact">
                    <Link to={chemoTabLink(patientId, application.id)} state={linkState}>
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
