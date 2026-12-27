import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { sendBilling, type InpatientBillingDay, type ReceiptResult } from "../api/receiptClient";
import { INPATIENT_BILLING_DAYS_KEY, useInpatientBillingDays, useReceiptStatus } from "../api/receiptQueries";
import { BillingSendModal } from "../components/BillingSendModal";
import { DateInput } from "../components/DateInput";
import { ErrorBanner } from "../components/ErrorBanner";
import { StatTile, StatTiles } from "../components/StatSummary";
import { TruncatedNotice } from "../components/TruncatedNotice";
import { addDays, today } from "../lib/dates";
import { LoadingSpinner } from "../components/LoadingSpinner";

// 入院会計送信。期間に在院していた入院の、送る内容のある日を「患者 × 診療日」で並べ、医事会計へまだ送っていない日・
// 送信後にカルテが変わった日を選んでまとめて送る。送信は 1 行ずつ順に行い(医事会計の API は同期・逐次)、
// 結果を行に出す。内容を確かめたい行は、行の「内容」から 1 日ぶんの会計送信のモーダルを開く。

type StateFilter = "todo" | "unsent" | "changed" | "sent" | "all";

const STATE_FILTERS: { value: StateFilter; label: string }[] = [
  { value: "todo", label: "未送信・変更あり" },
  { value: "unsent", label: "未送信" },
  { value: "changed", label: "変更あり" },
  { value: "sent", label: "送信済" },
  { value: "all", label: "すべて" },
];

const STATE_LABELS: Record<InpatientBillingDay["state"], string> = {
  unsent: "未送信",
  changed: "変更あり",
  sent: "送信済",
};

const rowKey = (row: InpatientBillingDay) => `${row.encounter_id}|${row.date}`;

/** 送れる行(送る必要があり、送れない理由が無い)。 */
const sendable = (row: InpatientBillingDay) => row.state !== "sent" && !row.problem;

function matchesState(row: InpatientBillingDay, filter: StateFilter) {
  if (filter === "all") return true;
  if (filter === "todo") return row.state !== "sent";
  return row.state === filter;
}

function resultNote(result: ReceiptResult): string {
  const extras = [
    result.warnings.length > 0 ? `警告 ${result.warnings.length} 件` : "",
    result.skipped.length > 0 ? `送れなかった項目 ${result.skipped.length} 件` : "",
  ].filter(Boolean);
  return [result.message ?? "", extras.length > 0 ? `（${extras.join("・")}）` : ""].join("");
}

export function InpatientBillingPage() {
  const receiptStatus = useReceiptStatus();
  const receiptEnabled = receiptStatus.data?.enabled === true;
  const yesterday = addDays(today(), -1);
  const [from, setFrom] = useState(() => `${yesterday.slice(0, 7)}-01`);
  const [to, setTo] = useState(yesterday);
  const [ward, setWard] = useState("");
  const [stateFilter, setStateFilter] = useState<StateFilter>("todo");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<Map<string, ReceiptResult>>(new Map());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [detail, setDetail] = useState<InpatientBillingDay | null>(null);
  const stopRequested = useRef(false);
  const queryClient = useQueryClient();

  const days = useInpatientBillingDays(from, to, { enabled: receiptEnabled });
  const rows = useMemo(() => days.data?.days ?? [], [days.data]);
  const wards = useMemo(() => [...new Set(rows.map((r) => r.ward_name ?? "").filter(Boolean))].sort(), [rows]);
  const inWard = rows.filter((row) => !ward || row.ward_name === ward);
  // この画面で送った行は、状態が変わって絞り込みから外れても結果を見せるために残す。
  const shown = inWard.filter((row) => results.has(rowKey(row)) || matchesState(row, stateFilter));
  const countOf = (test: (row: InpatientBillingDay) => boolean) =>
    days.data ? inWard.filter(test).length : undefined;
  const selectable = shown.filter(sendable);
  const targets = selectable.filter((row) => selected.has(rowKey(row)));
  const allSelected = selectable.length > 0 && targets.length === selectable.length;
  const sending = progress !== null;

  function toggle(row: InpatientBillingDay) {
    setSelected((current) => {
      const next = new Set(current);
      const key = rowKey(row);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(selectable.map(rowKey)));
  }

  async function sendSelected() {
    stopRequested.current = false;
    setProgress({ done: 0, total: targets.length });
    let done = 0;
    for (const row of targets) {
      if (stopRequested.current) break;
      const key = rowKey(row);
      let result: ReceiptResult;
      try {
        result = (await sendBilling({ patient_id: row.patient_id, date: row.date, encounter_id: row.encounter_id }))
          .billing;
      } catch (error) {
        result = {
          outcome: "failed",
          code: null,
          message: error instanceof Error ? error.message : String(error),
          warnings: [],
          skipped: [],
        };
      }
      setResults((current) => new Map(current).set(key, result));
      done += 1;
      setProgress({ done, total: targets.length });
    }
    setProgress(null);
    setSelected(new Set());
    await queryClient.invalidateQueries({ queryKey: INPATIENT_BILLING_DAYS_KEY });
  }

  if (receiptStatus.isPending) return <LoadingSpinner />;
  if (!receiptEnabled) {
    return (
      <div className="page">
        <div className="page__header">
          <h1>入院会計送信</h1>
        </div>
        <p>医事会計システムとの連携が設定されていません。</p>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>入院会計送信</h1>
        <div className="page__header-actions">
          {sending && (
            <span className="inpatient-billing__progress" role="status">
              {progress.done} / {progress.total}
            </span>
          )}
          {sending ? (
            <button type="button" onClick={() => (stopRequested.current = true)}>
              中止
            </button>
          ) : (
            <button type="button" onClick={sendSelected} disabled={targets.length === 0}>
              送信{targets.length > 0 ? `（${targets.length}）` : ""}
            </button>
          )}
        </div>
      </div>

      <StatTiles>
        <StatTile
          label="未送信"
          help="送る診療行為があり、まだ医事会計へ送っていない日の数"
          value={countOf((r) => r.state === "unsent")}
          unit="日"
        />
        <StatTile
          label="変更あり"
          help="送信後にカルテの記録が変わり、送った内容と違っている日の数"
          value={countOf((r) => r.state === "changed")}
          unit="日"
        />
        <StatTile
          label="送れない"
          help="未送信・変更ありのうち、医事会計に入院が無い・保険が仮のままなどで送れない日の数"
          value={countOf((r) => r.state !== "sent" && !!r.problem)}
          unit="日"
        />
        <StatTile label="送信済" value={countOf((r) => r.state === "sent")} unit="日" />
      </StatTiles>

      <div className="master-search__form master-search__form--row">
        <label className="inpatient-billing__narrow">
          診療日
          <DateInput
            type="date"
            value={from}
            max={to}
            disabled={sending}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
          />
        </label>
        <label className="inpatient-billing__narrow">
          終了日
          <DateInput
            type="date"
            value={to}
            min={from}
            max={today()}
            disabled={sending}
            onChange={(e) => e.target.value && setTo(e.target.value)}
          />
        </label>
        <label className="inpatient-billing__narrow">
          病棟
          <select value={ward} onChange={(e) => setWard(e.target.value)}>
            <option value="">すべて</option>
            {wards.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="inpatient-billing__narrow">
          状態
          <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value as StateFilter)}>
            {STATE_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ErrorBanner error={days.error} />
      <TruncatedNotice show={days.data?.truncated} />

      {days.isPending ? (
        <LoadingSpinner />
      ) : (
        <table className="patient-table inpatient-billing">
          <thead>
            <tr>
              <th className="inpatient-billing__check">
                <input
                  type="checkbox"
                  aria-label="すべて選択"
                  checked={allSelected}
                  disabled={sending || selectable.length === 0}
                  onChange={toggleAll}
                />
              </th>
              <th>診療日</th>
              <th>患者番号</th>
              <th>氏名</th>
              <th>病棟</th>
              <th>病室</th>
              <th>診療科</th>
              <th>状態</th>
              <th>結果</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const key = rowKey(row);
              const result = results.get(key);
              return (
                <tr key={key}>
                  <td className="inpatient-billing__check">
                    <input
                      type="checkbox"
                      aria-label={`${row.date} ${row.patient_name ?? ""} を選択`}
                      checked={selected.has(key) && sendable(row)}
                      disabled={sending || !sendable(row)}
                      onChange={() => toggle(row)}
                    />
                  </td>
                  <td>{row.date}</td>
                  <td>{row.patient_number}</td>
                  <td>{row.patient_name}</td>
                  <td>{row.ward_name}</td>
                  <td>{row.room_name}</td>
                  <td>{row.department_name}</td>
                  <td>
                    <span className={`outpatient__billing outpatient__billing--${row.state}`}>
                      {STATE_LABELS[row.state]}
                    </span>
                  </td>
                  <td className="inpatient-billing__note">
                    {result ? (
                      <span
                        className={
                          result.outcome === "failed"
                            ? "inpatient-billing__note--failed"
                            : "inpatient-billing__note--done"
                        }
                      >
                        {resultNote(result)}
                      </span>
                    ) : (
                      row.state !== "sent" &&
                      row.problem && <span className="inpatient-billing__note--problem">{row.problem}</span>
                    )}
                  </td>
                  <td className="patient-table__actions">
                    <button
                      type="button"
                      className="rp-card__compact-button"
                      disabled={sending}
                      onClick={() => setDetail(row)}
                    >
                      内容
                    </button>
                  </td>
                </tr>
              );
            })}
            {!days.isFetching && shown.length === 0 && (
              <tr>
                <td colSpan={10} className="patient-table__empty">
                  該当する日はありません。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}

      {detail && (
        <BillingSendModal
          target={{
            patientId: detail.patient_id,
            patientName: detail.patient_name ?? "",
            performDate: detail.date,
            admission: {
              encounterId: detail.encounter_id,
              admittedOn: detail.admitted_on,
              lastDate: detail.discharged_on ?? today(),
            },
          }}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}
