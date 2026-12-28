import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { PathwayDetail } from "../api/masterClient";
import { usePathwaysByCode } from "../api/masterQueries";
import { useActivePathways, useBedWardIndex, usePathwayListTrees, useWardOptions } from "../api/queries";
import { ErrorBanner } from "../components/ErrorBanner";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { Modal } from "../components/Modal";
import { PathwayClosePanel } from "../components/PathwayClosePanel";
import { PathwayNameLinks } from "../components/PathwayNameLinks";
import { PathwayNextPhaseFlow } from "../components/PathwayNextPhaseFlow";
import { PathwayStats } from "../components/PathwayStats";
import { TruncatedNotice } from "../components/TruncatedNotice";
import {
  DISCHARGED_STATUS,
  encounterAttendingId,
  encounterAttendingName,
  encounterBedId,
  encounterBedLabel,
  PLANNED_STATUS,
  plannedWardId,
} from "../fhir/encounterHelpers";
import { locationDisplayName } from "../fhir/locationHelpers";
import { displayName } from "../fhir/patientHelpers";
import { pathwayCodeOf } from "../fhir/pathwayApplyHelpers";
import {
  matchesPathwayListFilter,
  PATHWAY_LIST_STATE_LABELS,
  pathwayListRow,
  type PathwayListFilter,
  type PathwayListRow,
} from "../fhir/pathwayListHelpers";
import { shortDate, today } from "../lib/dates";
import { useReturnLinkState } from "../returnTo";

// パス一覧(docs/clinical-pathway-design.md §7.19)。進行中のパスを 1 件 1 行で並べ、次のフェーズ待ち・終了漏れ・
// 未評価・バリアンスで絞る。次のフェーズの適用と終了は、カルテへ移らずにこの画面のモーダルで行う。
// 「集計」タブは、終わったパスのバリアンスの集計(§7.21、components/PathwayStats.tsx)。

/** 病棟の選択肢「すべて」の値。 */
const ALL_WARDS = "all";

const FILTERS: { key: PathwayListFilter; label: string }[] = [
  { key: "next-phase", label: "次のフェーズ待ち" },
  { key: "overdue", label: "最終病日超過・退院済み" },
  { key: "pending", label: "未評価" },
  { key: "variance", label: "バリアンス" },
];

interface PatientPathwayRow extends PathwayListRow {
  patientId: string;
  patientName: string;
  bedLabel: string;
  wardName: string;
  attendingId: string;
  attendingName: string;
}

type Dialog =
  | { kind: "next"; row: PatientPathwayRow; pathway: PathwayDetail }
  | { kind: "close"; row: PatientPathwayRow };

type Tab = "active" | "stats";

const TABS: { key: Tab; label: string }[] = [
  { key: "active", label: "進行中" },
  { key: "stats", label: "集計" },
];

export function PathwayWorklistPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = searchParams.get("tab") === "stats" ? "stats" : "active";

  useEffect(() => {
    document.body.classList.add("page-wide");
    return () => document.body.classList.remove("page-wide");
  }, []);

  function setParams(next: Record<string, string>, replace = false) {
    const params = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    setSearchParams(params, { replace });
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>パス一覧</h1>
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
        <PathwayStats searchParams={searchParams} setParams={setParams} />
      ) : (
        <ActivePathways searchParams={searchParams} setParams={setParams} />
      )}
    </div>
  );
}

function ActivePathways({
  searchParams,
  setParams,
}: {
  searchParams: URLSearchParams;
  setParams: (next: Record<string, string>, replace?: boolean) => void;
}) {
  const wardId = searchParams.get("ward") ?? "";
  const attendingId = searchParams.get("attending") ?? "";
  const filter = FILTERS.find((f) => f.key === searchParams.get("filter"))?.key ?? null;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const returnLinkState = useReturnLinkState();
  const todayValue = today();

  const wardOptions = useWardOptions();
  const bedWard = useBedWardIndex();
  const active = useActivePathways();

  // 病棟が未指定なら先頭の病棟を開く(入院患者一覧と同じ)。
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current || wardId) return;
    const first = wardOptions.wards[0];
    if (!first?.id) return;
    initialized.current = true;
    setParams({ ward: first.id }, true);
    // 初回に一度だけ動けばよい。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wardId, wardOptions.wards]);

  // 適用した入院のベッド(入院予定なら予定の病棟)から病棟を決める。退院した患者は最後にいた病棟に出す。
  const encounterOf = (root: fhir4.CarePlan) =>
    active.data?.encounters.get(root.encounter?.reference?.split("/").pop() ?? "");
  const wardIdOf = (encounter: fhir4.Encounter | undefined) =>
    !encounter
      ? ""
      : encounter.status === PLANNED_STATUS
        ? (plannedWardId(encounter) ?? "")
        : (bedWard.bedWards.get(encounterBedId(encounter) ?? "")?.wardId ?? "");
  const roots =
    !wardId || bedWard.isLoading
      ? []
      : (active.data?.roots ?? []).filter((root) => wardId === ALL_WARDS || wardIdOf(encounterOf(root)) === wardId);

  const trees = usePathwayListTrees(roots);
  const definitions = usePathwaysByCode(roots.map(pathwayCodeOf));
  const wardNames = useMemo(
    () => new Map(wardOptions.wards.map((ward) => [ward.id ?? "", locationDisplayName(ward)])),
    [wardOptions.wards],
  );

  const wardRows = roots
    .flatMap((root): PatientPathwayRow[] => {
      const tree = trees.data?.get(root.id ?? "");
      if (!tree) return [];
      const encounter = encounterOf(root);
      const patientId = root.subject.reference?.split("/").pop() ?? "";
      const patient = active.data?.patients.get(patientId);
      return [
        {
          ...pathwayListRow(
            tree,
            definitions.byCode.get(pathwayCodeOf(root)),
            encounter?.status === DISCHARGED_STATUS,
            todayValue,
          ),
          patientId,
          patientName: patient ? displayName(patient) : "(患者不明)",
          bedLabel: !encounter ? "-" : encounter.status === PLANNED_STATUS ? "入院予定" : encounterBedLabel(encounter),
          wardName: wardNames.get(wardIdOf(encounter)) ?? "",
          attendingId: encounter ? (encounterAttendingId(encounter) ?? "") : "",
          attendingName: encounter ? encounterAttendingName(encounter) : "-",
        },
      ];
    })
    .sort(
      (a, b) =>
        a.wardName.localeCompare(b.wardName, "ja", { numeric: true }) ||
        a.bedLabel.localeCompare(b.bedLabel, "ja", { numeric: true }) ||
        a.patientName.localeCompare(b.patientName, "ja"),
    );
  const attendings = [...new Map(wardRows.filter((r) => r.attendingId).map((r) => [r.attendingId, r.attendingName]))];
  const attendingRows = attendingId ? wardRows.filter((row) => row.attendingId === attendingId) : wardRows;
  const rows = filter ? attendingRows.filter((row) => matchesPathwayListFilter(row, filter)) : attendingRows;
  const lastDates = new Map(rows.map((row) => [row.application.id, row.lastDate]));

  // 病棟を替えた直後は前の病棟の木が残っているので、いまの適用が揃うまで待つ。
  const treesReady = !trees.isPlaceholderData || roots.every((root) => trees.data?.has(root.id ?? ""));
  const loading =
    active.isLoading ||
    bedWard.isLoading ||
    (roots.length > 0 && (trees.isLoading || !treesReady || definitions.isLoading));
  const patientLabel = (row: PatientPathwayRow) => `${row.patientName}(${row.bedLabel})`;

  return (
    <>
      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label>
          病棟
          <select value={wardId} onChange={(e) => setParams({ ward: e.target.value, attending: "" })}>
            <option value={ALL_WARDS}>すべて</option>
            {wardOptions.wards.map((ward) => (
              <option key={ward.id} value={ward.id}>
                {locationDisplayName(ward)}
              </option>
            ))}
          </select>
        </label>
        <label>
          主治医
          <select value={attendingId} onChange={(e) => setParams({ attending: e.target.value })}>
            <option value="">すべて</option>
            {attendings.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <div className="pathway-worklist__filters" role="group" aria-label="絞り込み">
          {FILTERS.map(({ key, label }) => {
            const count = attendingRows.filter((row) => matchesPathwayListFilter(row, key)).length;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                className={`pathway-sheet__issue pathway-sheet__issue--${key}${filter === key ? " pathway-sheet__issue--active" : ""}`}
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

      <ErrorBanner error={wardOptions.error ?? bedWard.error ?? active.error} />
      <ErrorBanner error={trees.error ?? definitions.error} />
      <TruncatedNotice show={active.data?.truncated} />

      {loading ? (
        <LoadingSpinner />
      ) : rows.length === 0 ? (
        <p className="patient-table__empty">該当するパスはありません。</p>
      ) : (
        <div className="lab-worklist-wrap sticky-table-wrap">
          <table className="lab-worklist sticky-table pathway-worklist">
            <thead>
              <tr>
                <th className="sticky-table__fix-1">病室</th>
                <th className="sticky-table__fix-2">患者氏名</th>
                {wardId === ALL_WARDS && <th>病棟</th>}
                <th>主治医</th>
                <th>パス</th>
                <th>今日の病日</th>
                <th>フェーズ</th>
                <th className="lab-worklist__compact">最終病日</th>
                <th className="lab-worklist__compact">未評価</th>
                <th className="lab-worklist__compact">バリアンス</th>
                <th>状態</th>
                <th className="lab-worklist__actions sticky-table__fix-actions"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const pathway = definitions.byCode.get(row.application.pathwayCode);
                return (
                  <tr key={row.application.id}>
                    <td className="sticky-table__fix-1">{row.bedLabel}</td>
                    <td className="sticky-table__fix-2">
                      <Link to={`/patients/${row.patientId}/karte`} state={returnLinkState}>
                        {row.patientName}
                      </Link>
                    </td>
                    {wardId === ALL_WARDS && <td>{row.wardName || "-"}</td>}
                    <td>{row.attendingName}</td>
                    <td>
                      <PathwayNameLinks
                        patientId={row.patientId}
                        applications={[row.application]}
                        lastDates={lastDates}
                        returnLinkState={returnLinkState}
                      />
                    </td>
                    <td>{row.dayLabel || "-"}</td>
                    <td>{row.phaseName || "-"}</td>
                    <td className="lab-worklist__compact">{row.lastDate ? shortDate(row.lastDate) : "-"}</td>
                    <td className="lab-worklist__compact">{row.pending || "-"}</td>
                    <td className={`lab-worklist__compact${row.variance > 0 ? " pathway-worklist__variance" : ""}`}>
                      {row.variance || "-"}
                    </td>
                    <td className={row.state ? "pathway-worklist__state" : undefined}>
                      {row.state ? PATHWAY_LIST_STATE_LABELS[row.state] : "-"}
                    </td>
                    <td className="lab-worklist__actions sticky-table__fix-actions">
                      {pathway && row.state !== "discharged" && row.next && row.next.candidates.length > 0 && (
                        <button
                          type="button"
                          className="rp-card__compact-button"
                          onClick={() => setDialog({ kind: "next", row, pathway })}
                        >
                          次のフェーズ
                        </button>
                      )}
                      <button
                        type="button"
                        className="rp-card__compact-button"
                        onClick={() => setDialog({ kind: "close", row })}
                      >
                        終了
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {dialog?.kind === "next" && dialog.row.next && (
        <PathwayNextPhaseFlow
          patientId={dialog.row.patientId}
          applyId={dialog.row.application.id}
          pathway={dialog.pathway}
          next={dialog.row.next}
          patientLabel={patientLabel(dialog.row)}
          onSelectClose={() => setDialog({ kind: "close", row: dialog.row })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "close" && (
        <Modal
          title={`クリニカルパス(終了・中止) ${patientLabel(dialog.row)}`}
          className="modal--wide pathway-evaluate-modal"
          onClose={() => setDialog(null)}
        >
          <PathwayClosePanel
            patientId={dialog.row.patientId}
            applyId={dialog.row.application.id}
            onSaved={() => setDialog(null)}
          />
        </Modal>
      )}
    </>
  );
}
