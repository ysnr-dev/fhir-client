import { useMemo, useState } from "react";
import { useKarteConditions, useTransferLabResults, useTransferOrders } from "../../api/queries";
import { TRANSFER_KIND_LABELS, type TransferKind } from "../../fhir/documentFormLayout";
import {
  groupTransferRowsByDay,
  transferLines,
  transferRowsOfConditions,
  transferRowsOfItems,
  transferRowsOfLabResults,
  withoutPartialDay,
  type TransferRow,
} from "../../fhir/documentFormTransfer";
import { addMonths, today } from "../../lib/dates";
import { foldText } from "../../lib/medicineNameMatch";
import { ErrorBanner } from "../ErrorBanner";
import { Modal } from "../Modal";
import { TransferPeriodSelect } from "../TransferPeriodSelect";
import { TruncatedNotice } from "../TruncatedNotice";

// 様式文書の項目に、患者のオーダー・病名・検査結果を文字で追記する。開いたタブのぶんだけ、
// 選んだ期間のぶんだけ読む(病名は期間で絞らない)。選んだ行はタブや期間を替えても残し、最後にまとめて追記する。
// フォームの中から開くので <form> は書かない(Modal はポータルではない)。

const DEFAULT_PERIOD_MONTHS = 3;

const ORDER_KINDS: TransferKind[] = ["prescription", "injection", "order"];

const rowKey = (row: TransferRow) => `${row.kind}:${row.id}`;

/** 展開して見せる内容があるか(1 行の行は一覧の表示そのままなので展開しない)。 */
function expandable(row: TransferRow): boolean {
  return row.lines.length > 1 || (row.lines.length === 1 && row.lines[0] !== row.label);
}

export function OrderTransferModal({
  patientId,
  kinds,
  onAppend,
  onClose,
}: {
  patientId: string;
  kinds: TransferKind[];
  onAppend: (lines: string[]) => void;
  onClose: () => void;
}) {
  const [active, setActive] = useState<TransferKind>(kinds[0] ?? "prescription");
  const [periodMonths, setPeriodMonths] = useState(DEFAULT_PERIOD_MONTHS);
  const [selected, setSelected] = useState<Map<string, TransferRow>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const [labName, setLabName] = useState("");
  const [abnormalOnly, setAbnormalOnly] = useState(false);

  const since = useMemo(() => (periodMonths ? addMonths(today(), -periodMonths) : ""), [periodMonths]);
  const isOrderTab = ORDER_KINDS.includes(active);
  const orders = useTransferOrders(patientId, since, isOrderTab);
  const conditions = useKarteConditions(active === "condition" ? patientId : undefined);
  const labs = useTransferLabResults(patientId, since, active === "lab");

  const loaded = useMemo<TransferRow[]>(() => {
    if (active === "condition") return transferRowsOfConditions(conditions.conditions);
    if (active === "lab") {
      const observations = labs.data?.observations ?? [];
      return transferRowsOfLabResults(labs.data?.truncated ? withoutPartialDay(observations) : observations);
    }
    return transferRowsOfItems(orders.data?.items ?? [], active);
  }, [active, conditions.conditions, labs.data, orders.data]);

  // 選んだ行は、期間や絞り込みから外れても一覧に残す(見えない行が転記されないように)。
  const rows = useMemo(() => {
    const name = foldText(labName.trim());
    const matched = loaded.filter(
      (row) =>
        selected.has(rowKey(row)) ||
        active !== "lab" ||
        ((!abnormalOnly || row.abnormal) && foldText(row.testName ?? "").includes(name)),
    );
    const shown = new Set(matched.map(rowKey));
    const kept = [...selected.values()].filter((row) => row.kind === active && !shown.has(rowKey(row)));
    return kept.length > 0 ? [...matched, ...kept].sort((a, b) => a.position - b.position) : matched;
  }, [active, loaded, selected, labName, abnormalOnly]);

  const loading =
    active === "condition" ? conditions.isLoading : active === "lab" ? labs.isLoading : orders.isLoading;
  const error = active === "condition" ? conditions.error : active === "lab" ? labs.error : orders.error;
  const truncated = active === "lab" ? labs.data?.truncated : isOrderTab ? orders.data?.truncated : false;
  const expandableRows = rows.filter(expandable);
  const allExpanded = expandableRows.length > 0 && expandableRows.every((row) => expanded.has(row.id));

  function toggleExpanded(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function select(targets: TransferRow[], on: boolean) {
    setSelected((prev) => {
      const next = new Map(prev);
      for (const row of targets) {
        if (on) next.set(rowKey(row), row);
        else next.delete(rowKey(row));
      }
      return next;
    });
  }

  function handleAppend() {
    onAppend(transferLines([...selected.values()], kinds));
    onClose();
  }

  const checkbox = (row: TransferRow) => (
    <label>
      <input
        type="checkbox"
        checked={selected.has(rowKey(row))}
        onChange={(e) => select([row], e.target.checked)}
      />
      {row.label}
    </label>
  );

  return (
    <Modal title="転記" onClose={onClose} className="modal--wide">
      <div className="order-transfer">
        {(kinds.length > 1 || active !== "condition" || expandableRows.length > 0) && (
          <div className="order-transfer__toolbar">
            {kinds.length > 1 && (
              <div className="order-transfer__tabs" role="tablist">
                {kinds.map((kind) => {
                  const count = [...selected.values()].filter((row) => row.kind === kind).length;
                  return (
                    <button
                      type="button"
                      key={kind}
                      role="tab"
                      aria-selected={kind === active}
                      className={`rp-card__compact-button${kind === active ? " is-selected" : ""}`}
                      onClick={() => setActive(kind)}
                    >
                      {TRANSFER_KIND_LABELS[kind]}
                      {count > 0 && ` ${count}`}
                    </button>
                  );
                })}
              </div>
          )}
          <div className="order-transfer__controls">
            {active === "lab" && (
              <>
                <input
                  type="search"
                  className="order-transfer__search"
                  aria-label="検査名"
                  placeholder="検査名"
                  value={labName}
                  onChange={(e) => setLabName(e.target.value)}
                />
                <label className="order-transfer__abnormal">
                  <input type="checkbox" checked={abnormalOnly} onChange={(e) => setAbnormalOnly(e.target.checked)} />
                  異常値のみ
                </label>
              </>
            )}
            {active !== "condition" && <TransferPeriodSelect value={periodMonths} onChange={setPeriodMonths} />}
            {expandableRows.length > 0 && (
              <button
                type="button"
                className="rp-card__compact-button"
                onClick={() =>
                  setExpanded(allExpanded ? new Set() : new Set(expandableRows.map((row) => row.id)))
                }
              >
                {allExpanded ? "すべて閉じる" : "すべて展開"}
              </button>
            )}
          </div>
        </div>
        )}
        <ErrorBanner error={error} />
        {loading ? (
          <p>読み込み中...</p>
        ) : rows.length === 0 ? (
          <p className="order-select__muted">該当なし</p>
        ) : active === "lab" ? (
          <div className="order-transfer__list order-transfer__days">
            {groupTransferRowsByDay(rows).map((group) => {
              const count = group.rows.filter((row) => selected.has(rowKey(row))).length;
              return (
                <section key={group.day} aria-label={group.label}>
                  <div className="order-transfer__row order-transfer__day">
                    <label>
                      <input
                        type="checkbox"
                        checked={count === group.rows.length}
                        ref={(input) => {
                          if (input) input.indeterminate = count > 0 && count < group.rows.length;
                        }}
                        onChange={() => select(group.rows, count < group.rows.length)}
                      />
                      {group.label}
                    </label>
                  </div>
                  <div className="order-transfer__results">
                    {group.rows.map((row) => (
                      <div key={row.id} className="order-transfer__row">
                        {checkbox(row)}
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <ul className="discharge-summary__checklist order-transfer__list">
            {rows.map((row) => {
              const isOpen = expanded.has(row.id);
              return (
                <li key={row.id}>
                  <div className="order-transfer__row">
                    {checkbox(row)}
                    {expandable(row) && (
                      <button
                        type="button"
                        className="order-transfer__toggle"
                        aria-expanded={isOpen}
                        aria-label={`${row.label} の内容を${isOpen ? "閉じる" : "開く"}`}
                        onClick={() => toggleExpanded(row.id)}
                      >
                        {isOpen ? "▾" : "▸"}
                      </button>
                    )}
                  </div>
                  {isOpen && <pre className="order-transfer__preview">{row.lines.join("\n")}</pre>}
                </li>
              );
            })}
          </ul>
        )}
        <TruncatedNotice show={truncated} />
        <div className="order-transfer__actions">
          <button type="button" disabled={selected.size === 0} onClick={handleAppend}>
            転記
          </button>
          <button type="button" onClick={onClose}>
            キャンセル
          </button>
        </div>
      </div>
    </Modal>
  );
}
