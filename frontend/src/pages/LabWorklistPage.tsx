import { today } from "../lib/dates";
import {
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactElement,
} from "react";
import { Link } from "react-router-dom";
import { useReturnLinkState } from "../returnTo";
import {
  useSelfDepartments,
  useLabWorklist,
  useUpdateLabTaskStatus,
  type LabWorklistRow,
} from "../api/queries";
import { labLabelPdfUrl } from "../api/reportsClient";
import { DateStepper } from "../components/DateStepper";
import { ErrorBanner } from "../components/ErrorBanner";
import { LabOutsourceBadge } from "../components/LabOutsourceBadge";
import { LabLabelBatchModal } from "../components/LabLabelBatchModal";
import { LabOrderViewModal } from "../components/LabOrderViewModal";
import { LabResultEntryModal } from "../components/LabResultEntryModal";
import { PatientProfileDrawer, useRowDrawer } from "../components/PatientProfileDrawer";
import { RowMenu } from "../components/RowMenu";
import {
  PatientKana,
  PatientProfileCells,
  PatientProfileHeadCells,
} from "../components/PatientRowCells";
import { RowPictograms } from "../components/PatientListRowParts";
import {
  isOutsourcedItem,
  labOrderItems,
  outsourceOrganizationsOf,
  summarizeLabOrder,
  type LabSpecimenGroup,
} from "../fhir/labOrderHelpers";
import { labTubeGroups } from "../fhir/labSpecimenHelpers";
import {
  LAB_TASK_STATUS_OPTIONS,
  labTaskActions,
  labTaskStatus,
  labTaskStatusDisplay,
  type LabTaskStatus,
} from "../fhir/labTaskHelpers";
import { displayName } from "../fhir/patientHelpers";
import { orderContextSummary, orderRequester, wardOf } from "../fhir/orderHeader";
import { SETTING_OPTIONS } from "../fhir/prescriptionHelpers";
import {
  useRowPictogramSources,
  type RowPictogramSources,
} from "../hooks/useRowPictogramSources";
import { LoadingSpinner } from "../components/LoadingSpinner";

// 検体検査一覧(部門ワークリスト)。検査日を決めて、その日に検体を採る検査を並べる。
// 作りは放射線検査一覧(RadWorklistPage)に合わせてある。
//
// 1 行 = オーダー 1 件。1 行を 1 段に収めて件数を目で追えるよう、検査内容の列には
// 採る検体の名前だけを並べる。検査項目やラベルの番号は「表示」で開くモーダルに送る。
//
// 検体ラベル(採取管に貼るバーコード付きの PDF)の発行が受付を兼ねていて、
// 依頼済のオーダーは発行と同時に受付済へ進む(docs/lab-label-design.md)。
// 実施済へは検体到着確認画面のスキャン(全検体の到着)で進む。
// 管ごとの発行・到着と採取番号は「表示」のモーダル(LabOrderViewModal)で見せる
// (docs/lab-arrival-design.md §4-2)。
//
// 検査日だけが上流での絞り込みで、残りは読み込んだ 1 日ぶんから画面側で絞る
// (理由は api/queries/rad.ts の「放射線検査一覧」の節)。

interface Filters {
  specimenCode: string;
  /** 実施区分。in_house は院内で測る項目を含むオーダー、outsourced は外注の項目を含むオーダー。 */
  execution: string;
  setting: string;
  wardId: string;
  departmentId: string;
  status: string;
}

const emptyFilters: Filters = {
  specimenCode: "",
  execution: "",
  setting: "",
  wardId: "",
  departmentId: "",
  status: "",
};

export function LabWorklistPage() {
  // 検査日は必須。未選択にはできないので当日から始める。
  const [date, setDate] = useState(today);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  // 内容を開いているオーダー。行そのものではなく id で覚えておき、読み直しの
  // たびに引き直す(受付・ラベル発行の後に開いたままのモーダルも追い付く)。
  const [viewingId, setViewingId] = useState<string | null>(null);
  // 結果を入力しているオーダー。同じ理由で id で覚えておく。
  const [enteringId, setEnteringId] = useState<string | null>(null);
  const [labelBatchOpen, setLabelBatchOpen] = useState(false);

  // 検査内容の列が長くなるので、この画面だけ幅を広げる(放射線検査一覧と同じ)。
  useEffect(() => {
    document.body.classList.add("page-wide");
    return () => document.body.classList.remove("page-wide");
  }, []);

  const worklist = useLabWorklist(date);
  const departments = useSelfDepartments();
  const updateStatus = useUpdateLabTaskStatus();

  const rows = useMemo(
    () => (worklist.data?.rows ?? []).filter((row) => matchesFilters(row, filters)),
    [worklist.data, filters],
  );
  const total = worklist.data?.rows.length ?? 0;
  const viewing = worklist.data?.rows.find((row) => row.order.id === viewingId);
  const entering = worklist.data?.rows.find((row) => row.order.id === enteringId);

  const patientIds = useMemo(
    () => rows.flatMap((row) => (row.patient?.id ? [row.patient.id] : [])),
    [rows],
  );
  const pictograms = useRowPictogramSources(patientIds);

  // 行を押すと右に患者プロファイルを出す。行はオーダーごとなのでオーダーで選ぶ
  // (同じ患者が 1 日に複数のオーダーを持つこともある)。絞り込みで行が消えたら閉じる。
  const drawer = useRowDrawer();
  const selectedRow = rows.find((row) => row.order.id && row.order.id === drawer.selectedKey);

  // 病棟の選択肢は読み込んだ 1 日ぶんのオーダーから拾う。病棟名はオーダー登録時に
  // 焼き付けてあるので病棟マスタを引く必要がなく、その日に無い病棟を並べても仕方が
  // ないのは検体・モダリティの選択肢と同じ考え方。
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

  // 検体の選択肢は読み込んだ 1 日ぶんのオーダーから拾う。マスタ全件を出しても
  // その日に採らない検体ばかりが並ぶだけなので、実際にある検体だけにする。
  const specimenOptions = useMemo(() => {
    const byCode = new Map<string, string>();
    for (const row of worklist.data?.rows ?? []) {
      for (const item of labOrderItems(row.order, row.itemRequests)) {
        if (item.specimenCode && !byCode.has(item.specimenCode)) {
          byCode.set(item.specimenCode, item.specimenName || item.specimenCode);
        }
      }
    }
    return Array.from(byCode, ([code, name]) => ({ code, name })).sort((a, b) =>
      a.code.localeCompare(b.code),
    );
  }, [worklist.data]);

  // 行の操作。行のボタン・ケバブと、ドロワーに並べるボタン・ケバブの項目で共有する。
  function actionsFor(row: LabWorklistRow): WorklistRowActions {
    return {
      pending: updateStatus.isPending,
      onChangeStatus: (status) =>
        updateStatus.mutate({ order: row.order, task: row.task, status }),
      onView: () => setViewingId(row.order.id ?? null),
      onEnterResult: () => setEnteringId(row.order.id ?? null),
    };
  }

  // ドロワーには行のボタン(カルテを除く)を先に、ケバブの項目を後に並べる。
  // どちらも無い行では操作の欄そのものを出さない。
  function drawerActionsFor(row: LabWorklistRow) {
    const actions = actionsFor(row);
    const buttons = worklistRowButtons(row, actions);
    if (buttons.length === 0 && secondaryActionsOf(row).length === 0) return undefined;
    return (
      <>
        {buttons}
        <WorklistMenuItems row={row} {...actions} />
      </>
    );
  }

  async function reloadRows() {
    const { data } = await worklist.refetch({ throwOnError: true });
    return data?.rows ?? [];
  }

  function handleDateChange(value: string) {
    // 日付を空にはさせない(空で検索すると全期間になってしまう)。
    if (value) setDate(value);
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>検体検査一覧</h1>
        <div>
          <button
            type="button"
            disabled={wardOptions.length === 0}
            onClick={() => setLabelBatchOpen(true)}
          >
            ラベル一括発行
          </button>
        </div>
      </div>

      <FilterForm
        date={date}
        filters={filters}
        specimens={specimenOptions}
        wards={wardOptions}
        departments={departments.departments}
        onDateChange={handleDateChange}
        onChange={setFilters}
      />

      <ErrorBanner error={worklist.error} />
      <ErrorBanner error={departments.error} />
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
          <div className="lab-worklist-wrap sticky-table-wrap">
            <table className="lab-worklist sticky-table">
              <thead>
                <tr>
                  {/* 横に送っても「誰の検査か」は残す(左 2 列を固定する)。 */}
                  <th className="sticky-table__fix-1">患者番号</th>
                  <th className="sticky-table__fix-2">患者氏名</th>
                  <PatientProfileHeadCells />
                  <th className="lab-worklist__content">検査内容</th>
                  <th className="lab-worklist__compact">区分</th>
                  <th className="lab-worklist__compact">病棟</th>
                  <th>依頼科 | 依頼医師</th>
                  <th className="lab-worklist__compact">ステータス</th>
                  <th className="lab-worklist__actions sticky-table__fix-actions"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <WorklistRow
                    key={row.order.id}
                    row={row}
                    pictograms={pictograms}
                    rowProps={drawer.rowProps(
                      row.patient?.id && row.order.id,
                      summarizeLabOrder(row.order).urgent ? "lab-worklist__row--urgent" : undefined,
                    )}
                    {...actionsFor(row)}
                  />
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="master-search__empty">
                      {total === 0
                        ? "この検査日の検体検査オーダーはありません"
                        : "絞り込みに該当する検査がありません"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="order-select__muted lab-worklist__count">{rows.length} 件</p>
        </>
      )}

      {selectedRow?.patient?.id && (
        <PatientProfileDrawer
          patientId={selectedRow.patient.id}
          patient={selectedRow.patient}
          actions={drawerActionsFor(selectedRow)}
          onClose={drawer.close}
        />
      )}
      {viewing && <LabOrderViewModal row={viewing} onClose={() => setViewingId(null)} />}
      {entering && <LabResultEntryModal row={entering} onClose={() => setEnteringId(null)} />}
      {labelBatchOpen && (
        <LabLabelBatchModal
          date={date}
          wards={wardOptions}
          rows={worklist.data?.rows ?? []}
          truncated={worklist.data?.truncated}
          reloadRows={reloadRows}
          onClose={() => setLabelBatchOpen(false)}
        />
      )}
    </div>
  );
}

function matchesFilters(row: LabWorklistRow, filters: Filters): boolean {
  if (
    filters.specimenCode &&
    !labOrderItems(row.order, row.itemRequests).some(
      (item) => item.specimenCode === filters.specimenCode,
    )
  ) {
    return false;
  }

  if (filters.execution) {
    const outsourced = filters.execution === "outsourced";
    const items = labOrderItems(row.order, row.itemRequests);
    if (!items.some((item) => isOutsourcedItem(item) === outsourced)) return false;
  }

  const summary = summarizeLabOrder(row.order);
  if (filters.setting && summary.settingCode !== filters.setting) return false;

  // 病棟はオーダー登録時に焼き付けたもの。病棟を持たないオーダー(外来など)は、
  // 病棟で絞ると消える。
  if (filters.wardId && wardOf(row.order).wardId !== filters.wardId) return false;

  const requester = orderRequester(row.order);
  if (filters.departmentId && requester.departmentId !== filters.departmentId) return false;

  if (filters.status && labTaskStatus(row.task) !== filters.status) return false;

  return true;
}

interface FilterFormProps {
  date: string;
  filters: Filters;
  specimens: { code: string; name: string }[];
  wards: { id: string; name: string }[];
  departments: fhir4.Organization[];
  onDateChange: (value: string) => void;
  onChange: (filters: Filters) => void;
}

function FilterForm({
  date,
  filters,
  specimens,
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
        検査日
        <DateStepper value={date} onChange={onDateChange} />
      </label>
      <label>
        検体
        <select
          value={filters.specimenCode}
          onChange={(e) => onChange({ ...filters, specimenCode: e.target.value })}
        >
          <option value="">すべて</option>
          {specimens.map((specimen) => (
            <option key={specimen.code} value={specimen.code}>
              {specimen.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        実施区分
        <select
          value={filters.execution}
          onChange={(e) => onChange({ ...filters, execution: e.target.value })}
        >
          <option value="">すべて</option>
          <option value="in_house">院内</option>
          <option value="outsourced">外注</option>
        </select>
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
          {LAB_TASK_STATUS_OPTIONS.map((option) => (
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

/**
 * 検査内容の列。採る検体の名前だけを横に並べる(「血清・全血」)。採血の現場が
 * 用意するものが一目で分かればよく、項目まで要るときは「表示」で開く。
 * 採取管まで添えないのは、行が伸びると 1 行に収まらなくなるため。
 */
function specimenNames(groups: LabSpecimenGroup[]): string {
  // 同じ検体が院内と外注の管に分かれていても、名前は 1 回だけ出す。
  const names = groups.map((group) => group.specimenName || group.specimenCode || "検体未設定");
  return Array.from(new Set(names)).join("・");
}

interface WorklistRowActions {
  pending: boolean;
  onChangeStatus: (status: LabTaskStatus) => void;
  /** 検査項目・採取番号のモーダルを開く。 */
  onView: () => void;
  /** 結果入力のモーダルを開く。 */
  onEnterResult: () => void;
}

/** ケバブに畳む操作(取消・中止など)。 */
function secondaryActionsOf(row: LabWorklistRow) {
  return labTaskActions(labTaskStatus(row.task)).filter((action) => action.secondary);
}

function WorklistRow({
  row,
  pictograms,
  rowProps,
  ...rowActions
}: {
  /** 患者氏名の後ろに並べる注意のピクトグラムの材料(一覧の患者ぶんをまとめて引いたもの)。 */
  pictograms: RowPictogramSources;
  row: LabWorklistRow;
  /** 行を押してドロワーを開くための className と onClick。 */
  rowProps: ComponentProps<"tr">;
} & WorklistRowActions) {
  // カルテの「戻る」でこの一覧に戻れるように遷移元を渡す。
  const returnLinkState = useReturnLinkState();
  const { order, patient } = row;
  const summary = summarizeLabOrder(order);
  const items = labOrderItems(order, row.itemRequests);
  const groups = labTubeGroups(items, row.specimens);
  const requester = orderRequester(order);
  const status = labTaskStatus(row.task);

  return (
    <tr {...rowProps}>
      <td className="sticky-table__fix-1">{patient?.identifier?.[0]?.value ?? "-"}</td>
      <td className="sticky-table__fix-2">
        {patient ? (
          <>
            {/* 採血の前に病名や前回結果を見に行けるよう、カルテへ直接飛べるようにする。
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
      <td className="lab-worklist__content">
        {groups.length > 0 ? (
          <>
            {specimenNames(groups)}
            <LabOutsourceBadge organizations={outsourceOrganizationsOf(items)} />
          </>
        ) : (
          <span className="order-select__muted">検査項目なし</span>
        )}
      </td>
      <td className="lab-worklist__compact">
        {summary.settingDisplay || "-"}
        {summary.urgent && <span className="dose-conversion__badge">至急</span>}
      </td>
      {/* オーダー登録時の入院病棟。病棟を持たないオーダー(外来など)は "-"。 */}
      <td className="lab-worklist__compact">{wardOf(order).wardName || "-"}</td>
      <td>{orderContextSummary(requester) || "-"}</td>
      <td className="lab-worklist__compact">
        <span className={`lab-worklist__status lab-worklist__status--${status}`}>
          {labTaskStatusDisplay(status)}
        </span>
      </td>
      <td className="lab-worklist__actions sticky-table__fix-actions">
        {worklistRowButtons(row, rowActions)}
        {/* 取消・中止は押し間違えると進捗が巻き戻るので一段畳む(放射線検査一覧と同じ)。 */}
        {secondaryActionsOf(row).length > 0 && (
          <RowMenu label="この検査の操作" escapesClipping>
            <WorklistMenuItems row={row} {...rowActions} />
          </RowMenu>
        )}
      </td>
    </tr>
  );
}

/**
 * 行の操作セルに直接並べるボタン(カルテへのリンクは除く)。ドロワーにも同じものを並べる。
 */
function worklistRowButtons(
  row: LabWorklistRow,
  { pending, onChangeStatus, onView, onEnterResult }: WorklistRowActions,
): ReactElement[] {
  const { order, patient } = row;
  const status = labTaskStatus(row.task);
  const buttons = labTaskActions(status)
    .filter((action) => !action.secondary)
    .map((action) => (
      <button
        key={action.next}
        type="button"
        disabled={pending}
        onClick={() => onChangeStatus(action.next)}
      >
        {action.label}
      </button>
    ));
  // 検体ラベルの発行が受付を兼ねる(docs/lab-label-design.md §4)。採血室が
  // 最初にするのがラベルの発行なので、依頼済のオーダーはこの操作で受付済へ
  // 進める。受付済で押したときは再発行(同じ番号が刷られるだけなので文言も
  // 進捗も変えない)。中止のオーダーには出さない。
  if (status === "requested" || status === "accepted") {
    buttons.push(
      <a
        key="label"
        className="button"
        href={labLabelPdfUrl(order.id ?? "")}
        target="_blank"
        rel="noopener"
        title="検体ラベルの PDF を新規タブで開く"
        onClick={() => {
          if (status === "requested") onChangeStatus("accepted");
        }}
      >
        ラベル発行
      </a>,
    );
  }
  // 検体が着いたら結果を入力できる。紐付け先はこの行のオーダーで決まっているので、
  // モーダルの中でオーダーを選ばせない(LabResultEntryModal)。
  // 結果が登録済みのオーダーは 1 件目と二重にならないよう押させない
  // (中間報告の確定・訂正はカルテの検査結果タブで行う)。
  if (status === "completed") {
    buttons.push(
      row.reportId ? (
        <button key="result" type="button" disabled title="この検査の結果は登録済みです">
          結果登録
        </button>
      ) : (
        <button key="result" type="button" disabled={!patient?.id} onClick={onEnterResult}>
          結果登録
        </button>
      ),
    );
  }
  // 一覧には検体しか出さないので、検査項目・採取番号はここから開く。行によって
  // 数が変わる進捗のボタンより右に置いて、どの行でも同じ位置で押せるようにする。
  buttons.push(
    <button key="view" type="button" onClick={onView}>
      表示
    </button>,
  );
  return buttons;
}

/** 検査の行のケバブの項目。ドロワーにも同じものをボタンとして並べる。 */
function WorklistMenuItems({
  row,
  pending,
  onChangeStatus,
}: { row: LabWorklistRow } & WorklistRowActions) {
  return (
    <>
      {secondaryActionsOf(row).map((action) => (
        <button
          key={action.next}
          type="button"
          className={`row-menu__item${action.next === "cancelled" ? " row-menu__item--danger" : ""}`}
          disabled={pending}
          onClick={() => onChangeStatus(action.next)}
        >
          {action.label}
        </button>
      ))}
    </>
  );
}
