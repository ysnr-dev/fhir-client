import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useActiveRegimens, useRegimenListRecords } from "../api/queries";
import { ErrorBanner } from "../components/ErrorBanner";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { Modal } from "../components/Modal";
import { RegimenDecisionMark } from "../components/RegimenDecision";
import { RegimenCompleteLoader, RegimenCycleLoader } from "../components/RegimenPanels";
import { RegimenStats } from "../components/RegimenStats";
import { TruncatedNotice } from "../components/TruncatedNotice";
import { adverseEventLabel, type AdverseEventRecord } from "../fhir/adverseEventHelpers";
import { orderRequester } from "../fhir/orderHeader";
import { displayName, patientNumberOf } from "../fhir/patientHelpers";
import {
  compareRegimenListRows,
  matchesRegimenListFilter,
  REGIMEN_LIST_ISSUE_LABELS,
  regimenListRow,
  type RegimenListFilter,
  type RegimenListRow,
} from "../fhir/regimenListHelpers";
import { parseRegimenApplication, type RegimenDayOrder } from "../fhir/regimenOrderHelpers";
import { findSettingDisplay, SETTING_OPTIONS } from "../fhir/shared";
import { chemoTabLink } from "../karteUrl";
import { shortDate, today } from "../lib/dates";
import { useReturnLinkState } from "../returnTo";

// 化学療法一覧(docs/chemo-regimen-design.md §8.38)。適用中・休止中のレジメンを 1 件 1 行で並べ、次クールの未登録・
// 完了待ち・今日の投与可否・実施の記録漏れで絞る。次クールの登録と完了は、カルテへ移らずにこの画面のモーダルで行う。
// 「集計」タブは、期間に始めたレジメンの中止・減量・有害事象の集計(components/RegimenStats.tsx)。

const FILTERS: { key: RegimenListFilter; label: string }[] = [
  { key: "decision", label: REGIMEN_LIST_ISSUE_LABELS.decision },
  { key: "unperformed", label: REGIMEN_LIST_ISSUE_LABELS.unperformed },
  { key: "next-cycle", label: REGIMEN_LIST_ISSUE_LABELS["next-cycle"] },
  { key: "finished", label: REGIMEN_LIST_ISSUE_LABELS.finished },
  { key: "severe", label: "有害事象 G3以上" },
  { key: "held", label: REGIMEN_LIST_ISSUE_LABELS.held },
];

interface PatientRegimenRow extends RegimenListRow {
  patientId: string;
  patientNumber: string;
  patientName: string;
  departmentId: string;
  departmentName: string;
  practitionerId: string;
  practitionerName: string;
}

type Dialog = { kind: "cycle" | "complete"; row: PatientRegimenRow };

type Tab = "active" | "stats";

const TABS: { key: Tab; label: string }[] = [
  { key: "active", label: "適用中" },
  { key: "stats", label: "集計" },
];

export function RegimenWorklistPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = searchParams.get("tab") === "stats" ? "stats" : "active";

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
        <h1>化学療法一覧</h1>
      </div>

      <div className="order-select__tabs" role="tablist">
        {TABS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? "order-select__tab is-active" : "order-select__tab"}
            onClick={() => setParams({ tab: key === "active" ? "" : key })}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "stats" ? (
        <RegimenStats searchParams={searchParams} setParams={setParams} />
      ) : (
        <ActiveRegimens searchParams={searchParams} setParams={setParams} />
      )}
    </div>
  );
}

const NO_HEADERS: fhir4.ServiceRequest[] = [];

function groupById<T>(items: T[], idOf: (item: T) => string): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const item of items) {
    const list = result.get(idOf(item));
    if (list) list.push(item);
    else result.set(idOf(item), [item]);
  }
  return result;
}

/** 行に出ている値から作る絞り込みの選択肢。 */
function optionsOf(
  rows: PatientRegimenRow[],
  pick: (row: PatientRegimenRow) => { id: string; name: string },
): { id: string; name: string }[] {
  const byId = new Map(rows.map(pick).filter((o) => o.id).map((o) => [o.id, o]));
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

function ActiveRegimens({
  searchParams,
  setParams,
}: {
  searchParams: URLSearchParams;
  setParams: (next: Record<string, string>) => void;
}) {
  const setting = searchParams.get("setting") ?? "";
  const departmentId = searchParams.get("department") ?? "";
  const practitionerId = searchParams.get("doctor") ?? "";
  const filter = FILTERS.find((f) => f.key === searchParams.get("filter"))?.key ?? null;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const returnLinkState = useReturnLinkState();
  const todayValue = today();

  const active = useActiveRegimens();
  const headers = active.data?.headers ?? NO_HEADERS;
  const patients = active.data?.patients;
  const records = useRegimenListRecords(headers);

  const allRows = useMemo(() => {
    const orders = groupById<RegimenDayOrder>(records.data?.orders ?? [], (o) => o.ref.regimenSrId);
    const events = groupById<AdverseEventRecord>(records.data?.adverseEvents ?? [], (r) => r.treatmentSrId);
    return headers
      .flatMap((header): PatientRegimenRow[] => {
        const application = parseRegimenApplication(header);
        if (!application) return [];
        const patientId = header.subject.reference?.split("/").pop() ?? "";
        const patient = patients?.get(patientId);
        const requester = orderRequester(header);
        return [
          {
            ...regimenListRow(
              application,
              orders.get(application.id) ?? [],
              events.get(application.id) ?? [],
              todayValue,
            ),
            patientId,
            patientNumber: patient ? (patientNumberOf(patient) ?? "") : "",
            patientName: patient ? displayName(patient) : "(患者不明)",
            departmentId: requester.departmentId,
            departmentName: requester.departmentName,
            practitionerId: requester.practitionerId,
            practitionerName: requester.practitionerName,
          },
        ];
      })
      .sort(compareRegimenListRows);
  }, [headers, patients, records.data, todayValue]);

  const scoped = allRows.filter(
    (row) =>
      (!setting || row.application.setting === setting) &&
      (!departmentId || row.departmentId === departmentId) &&
      (!practitionerId || row.practitionerId === practitionerId),
  );
  const rows = filter ? scoped.filter((row) => matchesRegimenListFilter(row, filter)) : scoped;

  // 適用が増えた直後は前の内容にその日オーダーが無い。揃うまで「次クール未登録」と誤って出さない。
  const recordsReady = headers.every((header) => records.data?.headerIds.has(header.id ?? ""));
  const loading = active.isLoading || (headers.length > 0 && !recordsReady && !records.error);
  const patientLabel = (row: PatientRegimenRow) => `${row.patientName} ${row.application.name}`;

  return (
    <>
      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label>
          入外区分
          <select value={setting} onChange={(e) => setParams({ setting: e.target.value })}>
            <option value="">すべて</option>
            {SETTING_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        <label>
          診療科
          <select value={departmentId} onChange={(e) => setParams({ department: e.target.value })}>
            <option value="">すべて</option>
            {optionsOf(allRows, (row) => ({ id: row.departmentId, name: row.departmentName })).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          依頼医師
          <select value={practitionerId} onChange={(e) => setParams({ doctor: e.target.value })}>
            <option value="">すべて</option>
            {optionsOf(allRows, (row) => ({ id: row.practitionerId, name: row.practitionerName })).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <div className="pathway-worklist__filters" role="group" aria-label="絞り込み">
          {FILTERS.map(({ key, label }) => {
            const count = scoped.filter((row) => matchesRegimenListFilter(row, key)).length;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                className={`pathway-sheet__issue${key === "severe" ? " pathway-sheet__issue--variance" : ""}${filter === key ? " pathway-sheet__issue--active" : ""}`}
                disabled={count === 0 && filter !== key}
                onClick={() => setParams({ filter: filter === key ? "" : key })}
              >
                {`${label} ${count}`}
                {filter === key && (
                  <span className="pathway-sheet__issue-clear" aria-hidden="true">
                    ×
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </form>

      <ErrorBanner error={active.error ?? records.error} />
      <TruncatedNotice show={active.data?.truncated} />

      {loading ? (
        <LoadingSpinner />
      ) : active.error || records.error ? null : rows.length === 0 ? (
        <p className="patient-table__empty">該当するレジメンはありません。</p>
      ) : (
        <>
          <div className="lab-worklist-wrap sticky-table-wrap">
            <table className="lab-worklist sticky-table regimen-worklist">
              <thead>
                <tr>
                  <th className="sticky-table__fix-1">患者番号</th>
                  <th className="sticky-table__fix-2">患者氏名</th>
                  <th>診療科</th>
                  <th>依頼医師</th>
                  <th className="lab-worklist__compact">入外</th>
                  <th>レジメン</th>
                  <th className="lab-worklist__compact">開始日</th>
                  <th className="lab-worklist__compact">今日</th>
                  <th className="lab-worklist__compact">登録クール</th>
                  <th className="lab-worklist__compact">次の投与日</th>
                  <th className="lab-worklist__compact">次クール予定</th>
                  <th>継続中の有害事象</th>
                  <th>状態</th>
                  <th className="lab-worklist__actions sticky-table__fix-actions"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <RegimenTableRow
                    key={row.application.id}
                    row={row}
                    returnLinkState={returnLinkState}
                    onOpen={(kind) => setDialog({ kind, row })}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <p className="order-select__muted lab-worklist__count">{rows.length} 件</p>
        </>
      )}

      {dialog?.kind === "cycle" && (
        <Modal
          title={`化学療法(クール登録) ${patientLabel(dialog.row)}`}
          className="modal--wide"
          onClose={() => setDialog(null)}
        >
          <RegimenCycleLoader
            patientId={dialog.row.patientId}
            regimenSrId={dialog.row.application.id}
            onSaved={() => setDialog(null)}
          />
        </Modal>
      )}
      {dialog?.kind === "complete" && (
        <RegimenCompleteLoader
          patientId={dialog.row.patientId}
          regimenSrId={dialog.row.application.id}
          patientLabel={dialog.row.patientName}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

function RegimenTableRow({
  row,
  returnLinkState,
  onOpen,
}: {
  row: PatientRegimenRow;
  returnLinkState: ReturnType<typeof useReturnLinkState>;
  onOpen: (kind: Dialog["kind"]) => void;
}) {
  const { application, nextDose, nextCycle } = row;
  return (
    <tr>
      <td className="sticky-table__fix-1">{row.patientNumber || "-"}</td>
      <td className="sticky-table__fix-2">
        <Link to={chemoTabLink(row.patientId, application.id)} state={returnLinkState}>
          {row.patientName}
        </Link>
      </td>
      <td>{row.departmentName || "-"}</td>
      <td>{row.practitionerName || "-"}</td>
      <td className="lab-worklist__compact">{application.setting ? findSettingDisplay(application.setting) : "-"}</td>
      <td>{application.name}</td>
      <td className="lab-worklist__compact">{application.startDate}</td>
      <td className="lab-worklist__compact">{row.position || "-"}</td>
      <td className="lab-worklist__compact">
        {`${row.registeredCycles} / ${application.plannedCycles ?? "継続"}`}
      </td>
      <td className="lab-worklist__compact">
        {nextDose ? (
          <>
            {`${shortDate(nextDose.date)} ${nextDose.label}`}
            {application.status !== "on-hold" && (
              <RegimenDecisionMark
                task={nextDose.order.decision}
                order={nextDose.order.serviceRequest}
                status={nextDose.order.status}
              />
            )}
          </>
        ) : (
          "-"
        )}
      </td>
      <td className="lab-worklist__compact">{nextCycle ? `C${nextCycle.cycle} ${nextCycle.startDate}` : "-"}</td>
      <td>
        {row.adverseEvents.length === 0
          ? "-"
          : row.adverseEvents.map((record) => (
              <span
                key={record.id}
                className={`regimen-adverse__grade regimen-adverse__grade--${record.grade}`}
                title={`第 ${record.cycle} クール ${record.onset} 〜`}
              >
                {adverseEventLabel(record)}
              </span>
            ))}
      </td>
      <td>
        {row.issues.length === 0
          ? "-"
          : row.issues.map((issue) => (
              <span
                key={issue}
                className="regimen-worklist__issue"
                title={issue === "unperformed" ? row.unperformedDates.join("\n") : undefined}
              >
                {REGIMEN_LIST_ISSUE_LABELS[issue]}
                {issue === "unperformed" && ` ${row.unperformedDates.length}日`}
              </span>
            ))}
      </td>
      <td className="lab-worklist__actions sticky-table__fix-actions">
        {application.status === "active" && nextCycle && (
          <button type="button" className="rp-card__compact-button" onClick={() => onOpen("cycle")}>
            次クール
          </button>
        )}
        {row.issues.includes("finished") && (
          <button type="button" className="rp-card__compact-button" onClick={() => onOpen("complete")}>
            完了
          </button>
        )}
      </td>
    </tr>
  );
}
