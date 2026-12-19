import { today } from "../lib/dates";
import { useEffect, useMemo, useState, type ComponentProps, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useReturnLinkState } from "../returnTo";
import {
  useSelfDepartments,
  useTreatmentWorklist,
  useUpdateTreatmentTaskStatus,
  type TreatmentWorklistRow,
} from "../api/queries";
import type { TreatmentItem } from "../api/masterClient";
import { useTreatmentItemsByCodes } from "../api/masterQueries";
import { DateStepper } from "../components/DateStepper";
import { ErrorBanner } from "../components/ErrorBanner";
import { PatientProfileDrawer, useRowDrawer } from "../components/PatientProfileDrawer";
import { TreatmentPerformModal } from "../components/TreatmentPerformModal";
import { RowMenu } from "../components/RowMenu";
import {
  PatientKana,
  PatientProfileCells,
  PatientProfileHeadCells,
} from "../components/PatientRowCells";
import { RowPictograms } from "../components/PatientListRowParts";
import { displayName } from "../fhir/patientHelpers";
import { orderContextSummary, orderRequester, wardOf } from "../fhir/orderHeader";
import { SETTING_OPTIONS } from "../fhir/prescriptionHelpers";
import {
  entryLabel,
  orderEntries,
  treatmentOrderItems,
  treatmentOrderTime,
  summarizeTreatmentOrder,
} from "../fhir/treatmentOrderHelpers";
import {
  TREATMENT_TASK_STATUS_OPTIONS,
  treatmentTaskActions,
  treatmentTaskStatus,
  treatmentTaskStatusDisplay,
  type TreatmentTaskAction,
  type TreatmentTaskStatus,
} from "../fhir/treatmentTaskHelpers";
import {
  useRowPictogramSources,
  type RowPictogramSources,
} from "../hooks/useRowPictogramSources";
import { LoadingSpinner } from "../components/LoadingSpinner";

// 処置一覧(部門ワークリスト)。実施日を決めて、その日に行う処置を並べる。
//
// 1 行 = オーダー 1 件。人工透析のように 1 件に時間を要する項目は、マスタで
// 「単独」にしておけばオーダー登録の時点で 1 件ずつ別オーダーに分かれるので、
// 行がそのまま処置の単位になる(処置オーダー項目マスタの「オーダー単位」)。
//
// 実施日だけが上流での絞り込みで、残りは読み込んだ 1 日ぶんから画面側で絞る
// (理由は api/queries/rad.ts の「放射線検査一覧」の節)。

interface Filters {
  setting: string;
  wardId: string;
  departmentId: string;
  status: string;
}

const emptyFilters: Filters = {
  setting: "",
  wardId: "",
  departmentId: "",
  status: "",
};

export function TreatmentWorklistPage() {
  // 実施日は必須。未選択にはできないので当日から始める。
  const [date, setDate] = useState(today);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  // 実施入力を開いている行。「実施」だけはステータス変更ではなくモーダルを開く。
  const [performing, setPerforming] = useState<TreatmentWorklistRow | null>(null);

  // 列が多く、既定の幅では患者名や依頼科まで折り返すので、この画面だけ幅を広げる
  // (カルテと同じやり方)。
  useEffect(() => {
    document.body.classList.add("page-wide");
    return () => document.body.classList.remove("page-wide");
  }, []);

  const worklist = useTreatmentWorklist(date);
  const departments = useSelfDepartments();
  const updateStatus = useUpdateTreatmentTaskStatus();

  const rows = useMemo(
    () => (worklist.data?.rows ?? []).filter((row) => matchesFilters(row, filters)),
    [worklist.data, filters],
  );
  const total = worklist.data?.rows.length ?? 0;

  // 病棟の選択肢は読み込んだ 1 日ぶんのオーダーから拾う。病棟名はオーダー登録時に
  // 焼き付けてあるので病棟マスタを引く必要がなく、その日に無い病棟を並べても仕方がない。
  const wardOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const row of worklist.data?.rows ?? []) {
      const ward = wardOf(row.order);
      if (ward.wardId && !byId.has(ward.wardId)) {
        byId.set(ward.wardId, ward.wardName || ward.wardId);
      }
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [worklist.data]);

  // 「実施」で実施入力を開くかどうかは処置項目マスタが決めるので、この日の
  // オーダーに載っている項目をまとめて引いておく。
  const itemCodes = useMemo(
    () =>
      (worklist.data?.rows ?? []).flatMap((row) =>
        treatmentOrderItems(row.order, row.itemRequests).map((item) => item.code),
      ),
    [worklist.data],
  );
  const items = useTreatmentItemsByCodes(itemCodes);
  const masterByCode = useMemo(() => {
    const map = new Map<string, TreatmentItem>();
    for (const item of items.data?.items ?? []) map.set(item.item_code, item);
    return map;
  }, [items.data]);

  // 実施入力をする項目が 1 つでもあれば実施入力を開く。
  //
  // セットは処置そのものではなく依頼の束ね方なので、判定は構成項目だけで行う。
  // マスタに無いコード(項目を消した後のオーダーなど)は入力の機会を落とさないよう
  // 「あり」に倒す。
  function needsPerformInput(row: TreatmentWorklistRow): boolean {
    const codes = treatmentOrderItems(row.order, row.itemRequests)
      .map((item) => item.code)
      .filter((code) => masterByCode.get(code)?.kind !== "set");
    if (codes.length === 0) return true;

    return codes.some((code) => masterByCode.get(code)?.requires_perform_input ?? true);
  }

  // 実施入力をしない処置は、実施記録を作らずに Task を実施済にするだけ。
  function handlePerform(row: TreatmentWorklistRow) {
    if (needsPerformInput(row)) setPerforming(row);
    else updateStatus.mutate({ order: row.order, task: row.task, status: "completed" });
  }

  function changeStatus(row: TreatmentWorklistRow, status: TreatmentTaskStatus) {
    updateStatus.mutate({ order: row.order, task: row.task, status });
  }

  // マスタが読めるまでは実施入力の有無が決まらないので押させない。
  const pending = updateStatus.isPending || items.isLoading;

  const patientIds = useMemo(
    () => rows.flatMap((row) => (row.patient?.id ? [row.patient.id] : [])),
    [rows],
  );
  const pictograms = useRowPictogramSources(patientIds);

  // 行を押すと右に患者プロファイルを出す。行はオーダーごとなのでオーダーで選ぶ
  // (同じ患者が同じ日に複数の処置を持つこともある)。絞り込みで行が消えたら閉じる。
  const drawer = useRowDrawer();
  const selectedRow = rows.find((row) => row.patient?.id && row.order.id === drawer.selectedKey);
  const selectedButtonActions = selectedRow ? primaryActionsOf(selectedRow) : [];
  const selectedMenuActions = selectedRow ? secondaryActionsOf(selectedRow) : [];

  function handleDateChange(value: string) {
    // 日付を空にはさせない(空で検索すると全期間になってしまう)。
    if (value) setDate(value);
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>処置一覧</h1>
      </div>

      <FilterForm
        date={date}
        filters={filters}
        wards={wardOptions}
        departments={departments.departments}
        onDateChange={handleDateChange}
        onChange={setFilters}
      />

      <ErrorBanner error={worklist.error} />
      <ErrorBanner error={departments.error ?? items.error} />
      <ErrorBanner error={updateStatus.error} />

      {worklist.data?.truncated && (
        <p className="error-banner__line error-banner__line--error" role="status">
          この日のオーダーが多いため、一部のみ表示しています。
        </p>
      )}

      {worklist.isLoading ? (
        <LoadingSpinner />
      ) : (
        <>
          <div className="rad-worklist-wrap sticky-table-wrap">
            <table className="rad-worklist sticky-table">
              <thead>
                <tr>
                  {/* 横に送っても「いつ・誰の処置か」は残す(左 3 列を固定する)。 */}
                  <th className="rad-worklist__time sticky-table__fix-1">実施時刻</th>
                  <th className="sticky-table__fix-2">患者番号</th>
                  <th className="sticky-table__fix-3">患者氏名</th>
                  <PatientProfileHeadCells />
                  <th className="rad-worklist__content">処置内容</th>
                  <th className="rad-worklist__compact">区分</th>
                  <th className="rad-worklist__compact">病棟</th>
                  <th>依頼科 | 依頼医師</th>
                  <th className="rad-worklist__compact">ステータス</th>
                  <th className="rad-worklist__actions sticky-table__fix-actions"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <WorklistRow
                    key={row.order.id}
                    row={row}
                    pictograms={pictograms}
                    pending={pending}
                    onChangeStatus={(status) => changeStatus(row, status)}
                    onPerform={() => handlePerform(row)}
                    rowProps={drawer.rowProps(row.patient?.id && row.order.id)}
                  />
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="master-search__empty">
                      {total === 0
                        ? "この実施日の処置オーダーはありません"
                        : "絞り込みに該当する処置がありません"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="order-select__muted rad-worklist__count">{rows.length} 件</p>
        </>
      )}

      {selectedRow?.patient?.id && (
        <PatientProfileDrawer
          patientId={selectedRow.patient.id}
          patient={selectedRow.patient}
          actions={
            selectedButtonActions.length + selectedMenuActions.length > 0 ? (
              <>
                <WorklistRowButtons
                  actions={selectedButtonActions}
                  pending={pending}
                  onChangeStatus={(status) => changeStatus(selectedRow, status)}
                  onPerform={() => handlePerform(selectedRow)}
                />
                <WorklistMenuItems
                  actions={selectedMenuActions}
                  pending={pending}
                  onChangeStatus={(status) => changeStatus(selectedRow, status)}
                />
              </>
            ) : undefined
          }
          onClose={drawer.close}
        />
      )}
      {performing && (
        <TreatmentPerformModal row={performing} onClose={() => setPerforming(null)} />
      )}
    </div>
  );
}

function matchesFilters(row: TreatmentWorklistRow, filters: Filters): boolean {
  const summary = summarizeTreatmentOrder(row.order);
  if (filters.setting && summary.settingCode !== filters.setting) return false;

  // 病棟はオーダー登録時に焼き付けたもの。病棟を持たないオーダー(外来など)は、
  // 病棟で絞ると消える。
  if (filters.wardId && wardOf(row.order).wardId !== filters.wardId) return false;

  const requester = orderRequester(row.order);
  if (filters.departmentId && requester.departmentId !== filters.departmentId) return false;

  if (filters.status && treatmentTaskStatus(row.task) !== filters.status) return false;

  return true;
}

interface FilterFormProps {
  date: string;
  filters: Filters;
  wards: { id: string; name: string }[];
  departments: fhir4.Organization[];
  onDateChange: (value: string) => void;
  onChange: (filters: Filters) => void;
}

function FilterForm({
  date,
  filters,
  wards,
  departments,
  onDateChange,
  onChange,
}: FilterFormProps) {
  // 絞り込みは選んだ瞬間に効かせるので、Enter での送信は何もしない。
  function handleSubmit(e: FormEvent) {
    e.preventDefault();
  }

  return (
    <form className="patient-search-form" onSubmit={handleSubmit}>
      <label>
        実施日
        <DateStepper value={date} onChange={onDateChange} />
      </label>
      <label>
        入外区分
        <select
          value={filters.setting}
          onChange={(e) => onChange({ ...filters, setting: e.target.value })}
        >
          <option value="">すべて</option>
          {SETTING_OPTIONS.map((option) => (
            <option key={option.code} value={option.code}>
              {option.display}
            </option>
          ))}
        </select>
      </label>
      <label>
        病棟
        <select
          value={filters.wardId}
          onChange={(e) => onChange({ ...filters, wardId: e.target.value })}
        >
          <option value="">すべて</option>
          {wards.map((ward) => (
            <option key={ward.id} value={ward.id}>
              {ward.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        診療科
        <select
          value={filters.departmentId}
          onChange={(e) => onChange({ ...filters, departmentId: e.target.value })}
        >
          <option value="">すべて</option>
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        ステータス
        <select
          value={filters.status}
          onChange={(e) => onChange({ ...filters, status: e.target.value })}
        >
          <option value="">すべて</option>
          {TREATMENT_TASK_STATUS_OPTIONS.map((option) => (
            <option key={option.code} value={option.code}>
              {option.display}
            </option>
          ))}
        </select>
      </label>
      <div className="patient-search-form__actions">
        <button type="button" onClick={() => onChange(emptyFilters)}>
          クリア
        </button>
      </div>
    </form>
  );
}

/** 受付・実施など、行に直接並べる進捗の操作。 */
function primaryActionsOf(row: TreatmentWorklistRow) {
  return treatmentTaskActions(treatmentTaskStatus(row.task)).filter((action) => !action.secondary);
}

/** 訂正・取りやめ。押し間違えると進捗が巻き戻るので、行のケバブに畳む。 */
function secondaryActionsOf(row: TreatmentWorklistRow) {
  return treatmentTaskActions(treatmentTaskStatus(row.task)).filter((action) => action.secondary);
}

function WorklistRow({
  row,
  pictograms,
  pending,
  onChangeStatus,
  onPerform,
  rowProps,
}: {
  /** 患者氏名の後ろに並べる注意のピクトグラムの材料(一覧の患者ぶんをまとめて引いたもの)。 */
  pictograms: RowPictogramSources;
  row: TreatmentWorklistRow;
  pending: boolean;
  onChangeStatus: (status: TreatmentTaskStatus) => void;
  onPerform: () => void;
  /** 行を押してドロワーを開くための className と onClick。 */
  rowProps: ComponentProps<"tr">;
}) {
  // カルテの「戻る」でこの一覧に戻れるように遷移元を渡す。
  const returnLinkState = useReturnLinkState();
  const { order, patient, task } = row;
  const summary = summarizeTreatmentOrder(order);
  const entries = orderEntries(treatmentOrderItems(order, row.itemRequests));
  const status = treatmentTaskStatus(task);
  const requester = orderRequester(order);
  const primaryActions = primaryActionsOf(row);
  const secondaryActions = secondaryActionsOf(row);

  return (
    <tr {...rowProps}>
      <td className="rad-worklist__time sticky-table__fix-1">{treatmentOrderTime(order) || "-"}</td>
      <td className="sticky-table__fix-2">{patient?.identifier?.[0]?.value ?? "-"}</td>
      <td className="sticky-table__fix-3">
        {patient ? (
          <>
            {/* 実施時に前回結果や病名を見に行けるよう、カルテへ直接飛べるようにする。
                カナは列を分けず、氏名の後ろに小さめの括弧書きで添える。 */}
            <Link to={`/patients/${patient.id}/karte`} state={returnLinkState}>{displayName(patient)}</Link>
            <PatientKana patient={patient} />
            <RowPictograms patientId={patient.id ?? ""} {...pictograms} />
          </>
        ) : (
          "-"
        )}
      </td>
      <PatientProfileCells patient={patient} />
      <td className="rad-worklist__content">
        <ul className="rad-worklist__items">
          {entries.map((entry) => (
            <li key={entry.item.code}>{entryLabel(entry)}</li>
          ))}
          {entries.length === 0 && <li className="order-select__muted">処置項目なし</li>}
        </ul>
      </td>
      <td className="rad-worklist__compact">{summary.settingDisplay || "-"}</td>
      {/* オーダー登録時の入院病棟。病棟を持たないオーダー(外来など)は "-"。 */}
      <td className="rad-worklist__compact">{wardOf(order).wardName || "-"}</td>
      <td>{orderContextSummary(requester) || "-"}</td>
      <td className="rad-worklist__compact">
        <span className={`rad-worklist__status rad-worklist__status--${status}`}>
          {treatmentTaskStatusDisplay(status)}
        </span>
      </td>
      <td className="rad-worklist__actions sticky-table__fix-actions">
        <WorklistRowButtons
          actions={primaryActions}
          pending={pending}
          onChangeStatus={onChangeStatus}
          onPerform={onPerform}
        />
        {/* 訂正・取りやめは押し間違えると進捗が巻き戻るので、一段畳んで置く。
            一覧は横スクロールできるよう overflow を持つため、メニューは
            escapesClipping で領域の外に出す(でないと縁で切れる)。 */}
        {secondaryActions.length > 0 && (
          <RowMenu label="この処置の操作" escapesClipping>
            <WorklistMenuItems
              actions={secondaryActions}
              pending={pending}
              onChangeStatus={onChangeStatus}
            />
          </RowMenu>
        )}
      </td>
    </tr>
  );
}

/** 行に直接並べるボタン。ドロワーにもケバブの項目より先に同じものを並べる。 */
function WorklistRowButtons({
  actions,
  pending,
  onChangeStatus,
  onPerform,
}: {
  actions: TreatmentTaskAction[];
  pending: boolean;
  onChangeStatus: (status: TreatmentTaskStatus) => void;
  onPerform: () => void;
}) {
  return (
    <>
      {actions.map((action) => (
        <button
          key={action.next}
          type="button"
          disabled={pending}
          onClick={() => (action.opensPerformInput ? onPerform() : onChangeStatus(action.next))}
        >
          {action.label}
        </button>
      ))}
    </>
  );
}

/** 行のケバブの項目。ドロワーにも同じものをボタンとして並べる。 */
function WorklistMenuItems({
  actions,
  pending,
  onChangeStatus,
}: {
  actions: TreatmentTaskAction[];
  pending: boolean;
  onChangeStatus: (status: TreatmentTaskStatus) => void;
}) {
  return (
    <>
      {actions.map((action) => (
        <button
          key={action.next}
          type="button"
          // 中止は処置そのものを取りやめる操作なので目立たせる。取消は
          // 1 つ前に戻すだけの訂正なので通常の項目にする。
          className={`row-menu__item${
            action.next === "cancelled" ? " row-menu__item--danger" : ""
          }`}
          disabled={pending}
          onClick={() => onChangeStatus(action.next)}
        >
          {action.label}
        </button>
      ))}
    </>
  );
}
