import { today } from "../lib/dates";
import { useEffect, useMemo, useState, type ComponentProps, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useReturnLinkState } from "../returnTo";
import {
  useHeldRegimenIds,
  useInjectionWorklist,
  useRxVerificationSettings,
  useSelfDepartments,
  useUpdateInjectionTaskStatus,
  type InjectionWorklistRow,
} from "../api/queries";
import { injectionLabelPdfUrl, injectionPdfUrl, injectionPrintUrl } from "../api/reportsClient";
import { DateStepper } from "../components/DateStepper";
import { ErrorBanner } from "../components/ErrorBanner";
import { InjectionBatchIssueModal } from "../components/InjectionBatchIssueModal";
import { InjectionDispenseModal } from "../components/InjectionDispenseModal";
import { InjectionOrderViewModal } from "../components/InjectionOrderViewModal";
import { RxInquiryModal } from "../components/RxInquiryModal";
import { RegimenDecisionMark, RegimenHeldMark } from "../components/RegimenDecision";
import { RxVerificationMark, RxVerificationModal } from "../components/RxVerificationModal";
import { rxVerificationStateOf } from "../fhir/rxVerificationHelpers";
import {
  PatientKana,
  PatientProfileCells,
  PatientProfileHeadCells,
} from "../components/PatientRowCells";
import { RowPictograms } from "../components/PatientListRowParts";
import { PatientProfileDrawer, useRowDrawer } from "../components/PatientProfileDrawer";
import { RowMenu } from "../components/RowMenu";
import {
  CATEGORY_OPTIONS,
  groupInjectionByRp,
  injectionDayOf,
  injectionSeriesLabel,
} from "../fhir/injectionHelpers";
import {
  INJECTION_TASK_STATUS_OPTIONS,
  injectionIssueOf,
  injectionTaskActions,
  injectionTaskStatus,
  injectionTaskStatusDisplay,
  type InjectionTaskStatus,
} from "../fhir/injectionTaskHelpers";
import { displayName } from "../fhir/patientHelpers";
import { cycleDayLabel, regimenOrderOf } from "../fhir/regimenOrderHelpers";
import {
  latestRxInquiryAnswerLabel,
  rxHoldReasonLabel,
  rxHoldReasonOf,
} from "../fhir/rxInquiryHelpers";
import { orderContextSummary, orderRequester, wardOf } from "../fhir/orderHeader";
import { SETTING_OPTIONS } from "../fhir/prescriptionHelpers";
import { categoryCoding, careSettingOf, careSettingLabel } from "../fhir/shared";
import {
  useRowPictogramSources,
  type RowPictogramSources,
} from "../hooks/useRowPictogramSources";
import { LoadingSpinner } from "../components/LoadingSpinner";

// 注射一覧(部門ワークリスト)。注射日を決めて、その日に払い出す注射を並べる。
// 作りは処方一覧(RxWorklistPage)に合わせてある。
//
// 進捗は 依頼済 → 受付済 → 払出済 → 実施済 と進む。注射箋の発行が受付を兼ねていて、
// 依頼済のオーダーは発行と同時に受付済へ進む(処方箋発行と同じ)。病棟ごとにまとめて
// 発行するときは「注射箋一括発行」から。払出済へは「払出登録」で
// 進み、払出結果の MedicationDispense と一緒に書き込む。実施済へはカルテの実施入力(病棟)で進む。
// 注射ラベル(RP ごと 1 枚)はどの進捗でも刷れる(混注の準備で使うので払出の前に刷ることが多い)。
//
// 注射日だけが上流での絞り込みで、残りは読み込んだ 1 日ぶんから画面側で絞る。

interface Filters {
  setting: string;
  category: string;
  wardId: string;
  departmentId: string;
  status: string;
  /** 化学療法(レジメンから出た日オーダー)だけに絞る。§7.6 E-7。 */
  chemoOnly: boolean;
}

const emptyFilters: Filters = {
  setting: "",
  category: "",
  wardId: "",
  departmentId: "",
  status: "",
  chemoOnly: false,
};

const INJECTION_CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/injection-category";
const ALL_CATEGORY_OPTIONS = [...CATEGORY_OPTIONS.inpatient, ...CATEGORY_OPTIONS.outpatient];

export function InjectionWorklistPage() {
  const [date, setDate] = useState(today);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [dispensingId, setDispensingId] = useState<string | null>(null);
  // 疑義照会を開いているオーダー。
  const [inquiringId, setInquiringId] = useState<string | null>(null);
  // 監査を開いているオーダー。
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [batchIssueOpen, setBatchIssueOpen] = useState(false);

  useEffect(() => {
    document.body.classList.add("page-wide");
    return () => document.body.classList.remove("page-wide");
  }, []);

  const worklist = useInjectionWorklist(date);
  const departments = useSelfDepartments();
  const updateStatus = useUpdateInjectionTaskStatus();

  const rows = useMemo(
    () => (worklist.data?.rows ?? []).filter((row) => matchesFilters(row, filters)),
    [worklist.data, filters],
  );
  const total = worklist.data?.rows.length ?? 0;
  const viewing = worklist.data?.rows.find((row) => row.order.id === viewingId);
  const dispensing = worklist.data?.rows.find((row) => row.order.id === dispensingId);
  const inquiring = worklist.data?.rows.find((row) => row.order.id === inquiringId);
  const verifying = worklist.data?.rows.find((row) => row.order.id === verifyingId);

  const patientIds = useMemo(
    () => rows.flatMap((row) => (row.patient?.id ? [row.patient.id] : [])),
    [rows],
  );
  const pictograms = useRowPictogramSources(patientIds);
  const heldRegimenIds = useHeldRegimenIds((worklist.data?.rows ?? []).map((row) => row.order));

  // 行を押すと右に患者プロファイルを出す。行はオーダーごとなのでオーダーで選ぶ
  // (同じ患者が同じ日に複数の注射を持つこともある)。絞り込みで行が消えたら閉じる。
  const drawer = useRowDrawer();
  const selectedRow = rows.find((row) => row.patient?.id && row.order.id === drawer.selectedKey);

  function changeStatus(row: InjectionWorklistRow, status: InjectionTaskStatus) {
    updateStatus.mutate({
      targets: [{ serviceRequest: row.order, medicationRequests: row.medicationRequests, task: row.task }],
      status,
      byPharmacy: true,
    });
  }

  const wardOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const row of worklist.data?.rows ?? []) {
      const ward = wardOf(row.order);
      if (ward.wardId && !byId.has(ward.wardId)) byId.set(ward.wardId, ward.wardName || ward.wardId);
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [worklist.data]);

  async function reloadRows() {
    const { data } = await worklist.refetch({ throwOnError: true });
    return data?.rows ?? [];
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>注射一覧</h1>
        <div>
          <button
            type="button"
            disabled={wardOptions.length === 0}
            onClick={() => setBatchIssueOpen(true)}
          >
            注射箋一括発行
          </button>
        </div>
      </div>

      <FilterForm
        date={date}
        filters={filters}
        wards={wardOptions}
        departments={departments.departments}
        onDateChange={(value) => value && setDate(value)}
        onChange={setFilters}
      />

      <ErrorBanner error={worklist.error} />
      <ErrorBanner error={departments.error} />
      <ErrorBanner error={updateStatus.error} />

      {worklist.data?.truncated && (
        <p className="error-banner__line error-banner__line--error" role="status">
          この日の注射が多いため、一部のみ表示しています。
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
                  <th className="sticky-table__fix-1">患者番号</th>
                  <th className="sticky-table__fix-2">患者氏名</th>
                  <PatientProfileHeadCells />
                  <th className="rx-worklist__content">注射内容</th>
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
                    heldRegimenIds={heldRegimenIds}
                    pending={updateStatus.isPending}
                    onView={() => setViewingId(row.order.id ?? null)}
                    onDispense={() => setDispensingId(row.order.id ?? null)}
                    onInquire={() => setInquiringId(row.order.id ?? null)}
                    onVerify={() => setVerifyingId(row.order.id ?? null)}
                    onChangeStatus={(status) => changeStatus(row, status)}
                    rowProps={drawer.rowProps(row.patient?.id && row.order.id)}
                  />
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="master-search__empty">
                      {total === 0
                        ? "この注射日の注射オーダーはありません"
                        : "絞り込みに該当する注射がありません"}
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
          actions={
            <>
              <WorklistRowButtons
                row={selectedRow}
                onView={() => setViewingId(selectedRow.order.id ?? null)}
                onDispense={() => setDispensingId(selectedRow.order.id ?? null)}
                onInquire={() => setInquiringId(selectedRow.order.id ?? null)}
                onVerify={() => setVerifyingId(selectedRow.order.id ?? null)}
                onChangeStatus={(status) => changeStatus(selectedRow, status)}
              />
              {hasMenuItems(selectedRow) && (
                <WorklistMenuItems
                  row={selectedRow}
                  pending={updateStatus.isPending}
                  onChangeStatus={(status) => changeStatus(selectedRow, status)}
                />
              )}
            </>
          }
          onClose={drawer.close}
        />
      )}
      {viewing && <InjectionOrderViewModal row={viewing} onClose={() => setViewingId(null)} />}
      {dispensing && (
        <InjectionDispenseModal row={dispensing} onClose={() => setDispensingId(null)} />
      )}
      {batchIssueOpen && (
        <InjectionBatchIssueModal
          date={date}
          wards={wardOptions}
          rows={worklist.data?.rows ?? []}
          truncated={worklist.data?.truncated}
          heldRegimenIds={heldRegimenIds}
          reloadRows={reloadRows}
          onClose={() => setBatchIssueOpen(false)}
        />
      )}
      {verifying?.verification && (
        <RxVerificationModal
          task={verifying.verification}
          patient={verifying.patient}
          onInquire={() => {
            setVerifyingId(null);
            setInquiringId(verifying.order.id ?? null);
          }}
          onClose={() => setVerifyingId(null)}
        />
      )}
      {inquiring && (
        <RxInquiryModal
          kind="injection"
          order={inquiring.order}
          orderLabel={injectionOrderLabel(inquiring)}
          onClose={() => setInquiringId(null)}
        />
      )}
    </div>
  );
}

function matchesFilters(row: InjectionWorklistRow, filters: Filters): boolean {
  const setting = careSettingOf(row.order);
  const category = categoryCoding(row.order, INJECTION_CATEGORY_SYSTEM)?.code ?? "";
  if (filters.setting && setting !== filters.setting) return false;
  if (filters.category && category !== filters.category) return false;
  if (filters.wardId && wardOf(row.order).wardId !== filters.wardId) return false;
  const requester = orderRequester(row.order);
  if (filters.departmentId && requester.departmentId !== filters.departmentId) return false;
  if (filters.status && injectionTaskStatus(row.task) !== filters.status) return false;
  // 化学療法は調製・監査の手順が違うので、その日のぶんだけを抜き出せるようにする。
  if (filters.chemoOnly && !regimenOrderOf(row.order)) return false;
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

function FilterForm({ date, filters, wards, departments, onDateChange, onChange }: FilterFormProps) {
  function handleSubmit(e: FormEvent) {
    e.preventDefault();
  }
  const categoryOptions = filters.setting
    ? CATEGORY_OPTIONS[filters.setting as "inpatient" | "outpatient"]
    : ALL_CATEGORY_OPTIONS;

  return (
    <form className="patient-search-form" onSubmit={handleSubmit}>
      <label>
        注射日
        <DateStepper value={date} onChange={onDateChange} />
      </label>
      <label>
        入外区分
        <select
          value={filters.setting}
          onChange={(e) => onChange({ ...filters, setting: e.target.value, category: "" })}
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
        注射区分
        <select
          value={filters.category}
          onChange={(e) => onChange({ ...filters, category: e.target.value })}
        >
          <option value="">すべて</option>
          {categoryOptions.map((option) => (
            <option key={option.code} value={option.code}>
              {option.display}
            </option>
          ))}
        </select>
      </label>
      <label>
        病棟
        <select value={filters.wardId} onChange={(e) => onChange({ ...filters, wardId: e.target.value })}>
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
      <label className="dose-conversion__checkbox">
        <input
          type="checkbox"
          checked={filters.chemoOnly}
          onChange={(e) => onChange({ ...filters, chemoOnly: e.target.checked })}
        />
        化学療法のみ
      </label>
      <label>
        ステータス
        <select value={filters.status} onChange={(e) => onChange({ ...filters, status: e.target.value })}>
          <option value="">すべて</option>
          {INJECTION_TASK_STATUS_OPTIONS.map((option) => (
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

/** 行のケバブに畳む操作。 */
function menuContents(row: InjectionWorklistRow) {
  const status = injectionTaskStatus(row.task);
  return {
    status,
    actions: injectionTaskActions(status),
    // 発行済み(受付済以降)は注射箋を刷り直せる。中止した注射は刷らせない。
    canReissue: injectionIssueOf(status) === "issued",
  };
}

function hasMenuItems(row: InjectionWorklistRow): boolean {
  const { status, actions, canReissue } = menuContents(row);
  return actions.length > 0 || canReissue || status !== "cancelled";
}

function WorklistRow({
  row,
  pictograms,
  heldRegimenIds,
  pending,
  onView,
  onDispense,
  onInquire,
  onVerify,
  onChangeStatus,
  rowProps,
}: {
  /** 患者氏名の後ろに並べる注意のピクトグラムの材料(一覧の患者ぶんをまとめて引いたもの)。 */
  pictograms: RowPictogramSources;
  /** 休止中の適用ヘッダ id(§7.6 A-8)。 */
  heldRegimenIds: Set<string>;
  row: InjectionWorklistRow;
  pending: boolean;
  onView: () => void;
  onDispense: () => void;
  onInquire: () => void;
  onVerify: () => void;
  onChangeStatus: (status: InjectionTaskStatus) => void;
  /** 行を押してドロワーを開くための className と onClick。 */
  rowProps: ComponentProps<"tr">;
}) {
  const returnLinkState = useReturnLinkState();
  const { order, patient } = row;
  const requester = orderRequester(order);
  const status = injectionTaskStatus(row.task);
  const settingDisplay = careSettingLabel(order);
  const categoryDisplay = categoryCoding(order, INJECTION_CATEGORY_SYSTEM)?.display ?? "";
  const seriesLabel = injectionSeriesLabel(order);
  // 化学療法(レジメン)から出たオーダーか。日オーダーの拡張で判る(§7.6 E-1)。
  const regimen = regimenOrderOf(order);

  // 注射内容の列。払い出す側が何を揃えるかが分かればよいので医薬品の名前だけを並べ、
  // 用法・用量は「表示」か「払出登録」で開く。
  const medicineNames = injectionMedicineNames(row);
  const holdReason = rxHoldReasonOf(row.task);
  const answerLabel = latestRxInquiryAnswerLabel(row.inquiries);

  return (
    <tr {...rowProps}>
      <td className="sticky-table__fix-1">{patient?.identifier?.[0]?.value ?? "-"}</td>
      <td className="sticky-table__fix-2">
        {patient ? (
          <>
            <Link to={`/patients/${patient.id}/karte`} state={returnLinkState}>
              {displayName(patient)}
            </Link>
            <PatientKana patient={patient} />
            <RowPictograms patientId={patient.id ?? ""} {...pictograms} />
          </>
        ) : (
          "-"
        )}
      </td>
      <PatientProfileCells patient={patient} />
      <td className="rx-worklist__content">
        {medicineNames ? (
          <span className="rx-worklist__medicines" title={medicineNames}>
            {medicineNames}
          </span>
        ) : (
          <span className="order-select__muted">医薬品なし</span>
        )}
        {/* 連日オーダーの何日目かは払出の段取り(明日も同じものが出る)に関わるので添える。 */}
        {seriesLabel && <span className="injection-series-label">{seriesLabel}</span>}
        {/* 化学療法は調製・監査の手順が違うので、一覧で見分けられるようにする。
            減量しているクールはその印も出す(薬剤部が疑義照会するかの判断材料)。 */}
        {regimen && (
          <span className="injection-worklist__chemo">
            {`${regimen.name} ${cycleDayLabel(regimen)}`}
            {regimen.reduction && (
              <span className="injection-worklist__reduced" title={regimen.reduction}>
                減量
              </span>
            )}
            {heldRegimenIds.has(regimen.regimenSrId) ? (
              <RegimenHeldMark held status={status} />
            ) : (
              <RegimenDecisionMark task={row.decision} order={order} status={status} />
            )}
          </span>
        )}
      </td>
      <td className="lab-worklist__compact">
        {[settingDisplay, categoryDisplay].filter(Boolean).join(" ") || "-"}
      </td>
      <td className="lab-worklist__compact">{wardOf(order).wardName || "-"}</td>
      <td>{orderContextSummary(requester) || "-"}</td>
      <td className="lab-worklist__compact">
        <span className={`lab-worklist__status lab-worklist__status--${status}`}>
          {holdReason ? rxHoldReasonLabel(holdReason) : injectionTaskStatusDisplay(status)}
        </span>
        {/* 疑義照会に回答があった注射は、払出の前に回答を読めるよう印を出す。 */}
        {!holdReason && answerLabel && status === "accepted" && (
          <span className="rx-inquiry__answer" title="疑義照会の回答">
            {answerLabel}
          </span>
        )}
        <RxVerificationMark task={row.verification} />
      </td>
      <td className="lab-worklist__actions sticky-table__fix-actions">
        <WorklistRowButtons
          row={row}
          onView={onView}
          onDispense={onDispense}
          onInquire={onInquire}
          onVerify={onVerify}
          onChangeStatus={onChangeStatus}
        />
        {hasMenuItems(row) && (
          <RowMenu label="この注射の操作" escapesClipping>
            <WorklistMenuItems row={row} pending={pending} onChangeStatus={onChangeStatus} />
          </RowMenu>
        )}
      </td>
    </tr>
  );
}

/** 注射の医薬品名を並べたもの。一覧の注射内容の列と、疑義照会の通知に出すオーダーの要約に使う。 */
function injectionMedicineNames(row: InjectionWorklistRow): string {
  return groupInjectionByRp(row.medicationRequests)
    .flatMap((rp) => rp.medicines.map((medicine) => medicine.name))
    .filter(Boolean)
    .join("・");
}

/** 疑義照会の通知に出すオーダーの要約(注射日と医薬品)。 */
function injectionOrderLabel(row: InjectionWorklistRow): string {
  return ["注射", injectionDayOf(row.order), injectionMedicineNames(row)].filter(Boolean).join(" ");
}

/** 行に直接並べるボタン。ドロワーにもケバブの項目より先に同じものを並べる。 */
function WorklistRowButtons({
  row,
  onView,
  onDispense,
  onInquire,
  onVerify,
  onChangeStatus,
}: {
  row: InjectionWorklistRow;
  onView: () => void;
  onDispense: () => void;
  onInquire: () => void;
  onVerify: () => void;
  onChangeStatus: (status: InjectionTaskStatus) => void;
}) {
  const status = injectionTaskStatus(row.task);
  const verification = rxVerificationStateOf(row.verification);
  // 施設設定で、監査済になるまで払出登録を出さない。
  const blocked = useRxVerificationSettings().block_dispense_before_verified && verification === "pending";

  return (
    <>
      {/* 注射箋の発行が受付を兼ねる(処方箋発行と同じ)。依頼済のオーダーは注射箋と注射ラベルを
          並べたタブを開くと同時に受付済へ進める。再発行はケバブメニューへ畳む。 */}
      {status === "requested" && (
        <a
          className="button"
          href={injectionPrintUrl(row.order.id ?? "")}
          target="_blank"
          rel="noopener"
          title="注射箋と注射ラベルを新規タブで開く"
          onClick={() => onChangeStatus("accepted")}
        >
          注射箋発行
        </a>
      )}
      {verification === "pending" && (
        <button type="button" onClick={onVerify}>
          監査
        </button>
      )}
      {status === "accepted" && !blocked && (
        <button type="button" disabled={!row.patient?.id} onClick={onDispense}>
          払出登録
        </button>
      )}
      {/* 払出の前に依頼医へ問い合わせる。照会中は回答があるまで払出登録を出さない
          (照会の取下げもここから開く)。 */}
      {(status === "requested" || status === "accepted" || status === "on-hold") && (
        <button type="button" onClick={onInquire}>
          疑義照会
        </button>
      )}
      <button type="button" onClick={onView}>
        表示
      </button>
    </>
  );
}

/** 行のケバブの項目。ドロワーにも同じものをボタンとして並べる。 */
function WorklistMenuItems({
  row,
  pending,
  onChangeStatus,
}: {
  row: InjectionWorklistRow;
  pending: boolean;
  onChangeStatus: (status: InjectionTaskStatus) => void;
}) {
  const { status, actions, canReissue } = menuContents(row);
  const orderId = row.order.id ?? "";

  return (
    <>
      {canReissue && (
        <a className="row-menu__item" href={injectionPdfUrl(orderId)} target="_blank" rel="noopener">
          注射箋再発行
        </a>
      )}
      {/* ラベルは進捗を動かさない。混注の準備で使うので払出前でも刷れる。 */}
      {status !== "cancelled" && (
        <a
          className="row-menu__item"
          href={injectionLabelPdfUrl(orderId)}
          target="_blank"
          rel="noopener"
        >
          注射ラベル発行
        </a>
      )}
      {actions.map((action) => (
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
