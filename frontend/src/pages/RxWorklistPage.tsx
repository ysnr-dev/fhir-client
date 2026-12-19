import { collapsePromised } from "../fhir/promisedPrescriptionHelpers";
import { today } from "../lib/dates";
import { useEffect, useMemo, useState, type ComponentProps, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useReturnLinkState } from "../returnTo";
import {
  useHeldRegimenIds,
  useSelfDepartments,
  useRxVerificationSettings,
  useRxWorklist,
  useUpdateRxTaskStatus,
  type RxWorklistRow,
} from "../api/queries";
import { prescriptionPdfUrl } from "../api/reportsClient";
import { DateStepper } from "../components/DateStepper";
import { ErrorBanner } from "../components/ErrorBanner";
import { PatientProfileDrawer, useRowDrawer } from "../components/PatientProfileDrawer";
import { RowMenu } from "../components/RowMenu";
import {
  PatientKana,
  PatientProfileCells,
  PatientProfileHeadCells,
} from "../components/PatientRowCells";
import { RowPictograms } from "../components/PatientListRowParts";
import { RegimenDecisionMark, RegimenHeldMark } from "../components/RegimenDecision";
import { RxBatchIssueModal } from "../components/RxBatchIssueModal";
import { RxDispenseModal } from "../components/RxDispenseModal";
import { RxInquiryModal } from "../components/RxInquiryModal";
import { RxOrderViewModal } from "../components/RxOrderViewModal";
import { RxVerificationMark, RxVerificationModal } from "../components/RxVerificationModal";
import { rxVerificationStateOf } from "../fhir/rxVerificationHelpers";
import { displayName } from "../fhir/patientHelpers";
import { orderContextSummary, orderRequester, wardOf } from "../fhir/orderHeader";
import {
  BROUGHT_CATEGORY,
  CATEGORY_OPTIONS,
  isBroughtPrescription,
  SETTING_OPTIONS,
  groupByRp,
  summarizeServiceRequest,
} from "../fhir/prescriptionHelpers";
import { cycleDayLabel, regimenOrderOf } from "../fhir/regimenOrderHelpers";
import {
  latestRxInquiryAnswerLabel,
  rxHoldReasonLabel,
  rxHoldReasonOf,
} from "../fhir/rxInquiryHelpers";
import {
  RX_TASK_STATUS_OPTIONS,
  rxPrescriptionIssueOf,
  rxTaskActions,
  rxTaskStatus,
  rxTaskStatusDisplay,
  type RxTaskStatus,
} from "../fhir/rxTaskHelpers";
import {
  useRowPictogramSources,
  type RowPictogramSources,
} from "../hooks/useRowPictogramSources";
import { LoadingSpinner } from "../components/LoadingSpinner";

// 処方一覧(部門ワークリスト)。処方日を決めて、その日に調剤する処方を並べる。
// 作りは検体検査一覧(LabWorklistPage)に合わせてある。
//
// 1 行 = オーダー 1 件。1 行を 1 段に収めて件数を目で追えるよう、処方内容の列には
// 医薬品の名前だけを並べる。用法や用量は「表示」で開くモーダルに送る。
//
// 進捗は 依頼済 → 受付済 → 調剤済 と進む。処方箋の発行が受付を兼ねていて、
// 依頼済のオーダーは発行と同時に受付済へ進む(検体検査のラベル発行と同じ考え方)。
// 病棟ごとにまとめて発行するときは「処方箋一括発行」から。調剤済へは「調剤登録」で
// 進み、調剤結果の MedicationDispense と一緒に書き込む。
//
// 処方日だけが上流での絞り込みで、残りは読み込んだ 1 日ぶんから画面側で絞る
// (理由は api/queries/rad.ts の「放射線検査一覧」の節)。

interface Filters {
  setting: string;
  category: string;
  wardId: string;
  departmentId: string;
  status: string;
}

const emptyFilters: Filters = {
  setting: "",
  category: "",
  wardId: "",
  departmentId: "",
  status: "",
};

// 入外区分を選んでいないときの処方区分の候補。入院・外来で区分のコードは重ならない
// ので、そのまま繋げて全部出す。
// 「持参」は医師が選ぶ区分ではないが、薬剤部が一覧で見分けられるよう絞り込みには出す。
const ALL_CATEGORY_OPTIONS = [
  ...CATEGORY_OPTIONS.inpatient,
  BROUGHT_CATEGORY,
  ...CATEGORY_OPTIONS.outpatient,
];

export function RxWorklistPage() {
  // 処方日は必須。未選択にはできないので当日から始める。
  const [date, setDate] = useState(today);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  // 内容を開いているオーダー。行そのものではなく id で覚えておき、読み直しの
  // たびに引き直す(発行・調剤の後に開いたままのモーダルも追い付く)。
  const [viewingId, setViewingId] = useState<string | null>(null);
  // 調剤を入力しているオーダー。同じ理由で id で覚えておく。
  const [dispensingId, setDispensingId] = useState<string | null>(null);
  // 疑義照会を開いているオーダー。
  const [inquiringId, setInquiringId] = useState<string | null>(null);
  // 監査を開いているオーダー。
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [batchIssueOpen, setBatchIssueOpen] = useState(false);

  // 処方内容の列が長くなるので、この画面だけ幅を広げる(検体検査一覧と同じ)。
  useEffect(() => {
    document.body.classList.add("page-wide");
    return () => document.body.classList.remove("page-wide");
  }, []);

  const worklist = useRxWorklist(date);
  const departments = useSelfDepartments();
  const updateStatus = useUpdateRxTaskStatus();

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

  // 行を押すと右に患者プロファイルを出す。行はオーダーごとなのでオーダーで選ぶ。
  // 絞り込みで行が消えたら閉じる。
  const drawer = useRowDrawer();
  const selectedRow = rows.find(
    (row) => row.patient?.id && row.order.id === drawer.selectedKey,
  );

  // 病棟の選択肢は読み込んだ 1 日ぶんのオーダーから拾う。病棟名はオーダー登録時に
  // 焼き付けてあるので病棟マスタを引く必要がなく、その日に無い病棟を並べても仕方が
  // ないのは処方区分の選択肢と同じ考え方。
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

  function changeStatus(row: RxWorklistRow, status: RxTaskStatus) {
    updateStatus.mutate({ row, status });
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
        <h1>処方一覧</h1>
        <div>
          <button
            type="button"
            disabled={wardOptions.length === 0}
            onClick={() => setBatchIssueOpen(true)}
          >
            処方箋一括発行
          </button>
        </div>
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
      <ErrorBanner error={departments.error} />
      <ErrorBanner error={updateStatus.error} />

      {worklist.data?.truncated && (
        <p className="error-banner__line error-banner__line--error" role="status">
          この日の処方が多いため、一部のみ表示しています。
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
                  {/* 横に送っても「誰の処方か」は残す(左 2 列を固定する)。 */}
                  <th className="sticky-table__fix-1">患者番号</th>
                  <th className="sticky-table__fix-2">患者氏名</th>
                  <PatientProfileHeadCells />
                  <th className="rx-worklist__content">処方内容</th>
                  {/* 一覧は処方日(交付日)で引くので、入院の定期・退院処方のように投与が先の
                      日から始まるものは開始日を見て調剤の段取りを付ける。 */}
                  <th className="lab-worklist__compact">投与開始日</th>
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
                    rowProps={drawer.rowProps(row.patient?.id && row.order.id)}
                    onView={() => setViewingId(row.order.id ?? null)}
                    onDispense={() => setDispensingId(row.order.id ?? null)}
                    onInquire={() => setInquiringId(row.order.id ?? null)}
                    onVerify={() => setVerifyingId(row.order.id ?? null)}
                    onChangeStatus={(status) => changeStatus(row, status)}
                  />
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="master-search__empty">
                      {total === 0
                        ? "この処方日の処方オーダーはありません"
                        : "絞り込みに該当する処方がありません"}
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
            // 「表示」はどの行にもあるので、ボタンが空になることはない。
            <>
              <RxRowButtons
                row={selectedRow}
                onView={() => setViewingId(selectedRow.order.id ?? null)}
                onDispense={() => setDispensingId(selectedRow.order.id ?? null)}
                onInquire={() => setInquiringId(selectedRow.order.id ?? null)}
                onVerify={() => setVerifyingId(selectedRow.order.id ?? null)}
                onChangeStatus={(status) => changeStatus(selectedRow, status)}
              />
              {hasRxMenuItems(selectedRow) && (
                <RxMenuItems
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
      {viewing && <RxOrderViewModal row={viewing} onClose={() => setViewingId(null)} />}
      {dispensing && (
        <RxDispenseModal row={dispensing} onClose={() => setDispensingId(null)} />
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
          kind="prescription"
          order={inquiring.order}
          orderLabel={rxOrderLabel(inquiring)}
          onClose={() => setInquiringId(null)}
        />
      )}
      {batchIssueOpen && (
        <RxBatchIssueModal
          date={date}
          wards={wardOptions}
          rows={worklist.data?.rows ?? []}
          truncated={worklist.data?.truncated}
          heldRegimenIds={heldRegimenIds}
          reloadRows={reloadRows}
          onClose={() => setBatchIssueOpen(false)}
        />
      )}
    </div>
  );
}

function matchesFilters(row: RxWorklistRow, filters: Filters): boolean {
  const summary = summarizeServiceRequest(row.order);
  if (filters.setting && summary.settingCode !== filters.setting) return false;
  if (filters.category && summary.categoryCode !== filters.category) return false;

  // 病棟はオーダー登録時に焼き付けたもの。病棟を持たないオーダー(外来など)は、
  // 病棟で絞ると消える。
  if (filters.wardId && wardOf(row.order).wardId !== filters.wardId) return false;

  const requester = orderRequester(row.order);
  if (filters.departmentId && requester.departmentId !== filters.departmentId) return false;

  if (filters.status && rxTaskStatus(row.task) !== filters.status) return false;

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

  const categoryOptions = filters.setting
    ? CATEGORY_OPTIONS[filters.setting as "inpatient" | "outpatient"]
    : ALL_CATEGORY_OPTIONS;

  function handleSettingChange(setting: string) {
    // 入外区分を変えると、選んでいた処方区分がその区分に無いことがあるので落とす。
    onChange({ ...filters, setting, category: "" });
  }

  return (
    <form className="patient-search-form" onSubmit={handleSubmit}>
      <label>
        処方日
        <DateStepper value={date} onChange={onDateChange} />
      </label>
      <label>
        入外区分
        <select value={filters.setting} onChange={(e) => handleSettingChange(e.target.value)}>
          <option value="">すべて</option>
          {SETTING_OPTIONS.map((option) => (
            <option key={option.code} value={option.code}>
              {option.display}
            </option>
          ))}
        </select>
      </label>
      <label>
        処方区分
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
          {RX_TASK_STATUS_OPTIONS.map((option) => (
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

function WorklistRow({
  row,
  pictograms,
  heldRegimenIds,
  pending,
  rowProps,
  onView,
  onDispense,
  onInquire,
  onVerify,
  onChangeStatus,
}: {
  /** 患者氏名の後ろに並べる注意のピクトグラムの材料(一覧の患者ぶんをまとめて引いたもの)。 */
  pictograms: RowPictogramSources;
  /** 休止中の適用ヘッダ id(§7.6 A-8)。 */
  heldRegimenIds: Set<string>;
  row: RxWorklistRow;
  pending: boolean;
  /** 行を押してドロワーを開くための className と onClick。 */
  rowProps: ComponentProps<"tr">;
  onView: () => void;
  onDispense: () => void;
  onInquire: () => void;
  onVerify: () => void;
  onChangeStatus: (status: RxTaskStatus) => void;
}) {
  // カルテの「戻る」でこの一覧に戻れるように遷移元を渡す。
  const returnLinkState = useReturnLinkState();
  const { order, patient } = row;
  const summary = summarizeServiceRequest(order);
  const requester = orderRequester(order);
  const status = rxTaskStatus(row.task);
  const brought = isBroughtPrescription(order);

  // 処方内容の列。薬袋を作る側が何を揃えるかが分かればよいので、医薬品の名前だけを
  // 横に並べる。用法・用量まで要るときは「表示」か「調剤登録」で開く。
  const medicineNames = rxMedicineNames(row);
  const holdReason = rxHoldReasonOf(row.task);
  const answerLabel = latestRxInquiryAnswerLabel(row.inquiries);
  // 化学療法(レジメン)から出た内服オーダーか。日オーダーの拡張で判る。
  const regimen = regimenOrderOf(order);

  return (
    <tr {...rowProps}>
      <td className="sticky-table__fix-1">{patient?.identifier?.[0]?.value ?? "-"}</td>
      <td className="sticky-table__fix-2">
        {patient ? (
          <>
            {/* 調剤の前に病名や検査結果を見に行けるよう、カルテへ直接飛べるようにする。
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
      <td className="rx-worklist__content">
        {medicineNames ? (
          <span className="rx-worklist__medicines" title={medicineNames}>
            {medicineNames}
          </span>
        ) : (
          <span className="order-select__muted">医薬品なし</span>
        )}
        {/* 化学療法(内服)は投与量が力価で、休薬期間の管理もあるので一覧で見分けられるようにする
            (注射一覧と同じ形。§7.6 E-5)。 */}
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
      <td className="lab-worklist__compact">{summary.startDate || "-"}</td>
      <td className="lab-worklist__compact">
        {[summary.settingDisplay, summary.categoryDisplay].filter(Boolean).join(" ") || "-"}
      </td>
      {/* オーダー登録時の入院病棟。病棟を持たないオーダー(外来など)は "-"。 */}
      <td className="lab-worklist__compact">{wardOf(order).wardName || "-"}</td>
      <td>{orderContextSummary(requester) || "-"}</td>
      <td className="lab-worklist__compact">
        <span className={`lab-worklist__status lab-worklist__status--${status}`}>
          {brought && status === "requested"
            ? "持参(調剤なし)"
            : holdReason
              ? rxHoldReasonLabel(holdReason)
              : rxTaskStatusDisplay(status)}
        </span>
        {/* 疑義照会に回答があった処方は、調剤の前に回答を読めるよう印を出す。 */}
        {!holdReason && answerLabel && status === "accepted" && (
          <span className="rx-inquiry__answer" title="疑義照会の回答">
            {answerLabel}
          </span>
        )}
        <RxVerificationMark task={row.verification} />
      </td>
      <td className="lab-worklist__actions sticky-table__fix-actions">
        <RxRowButtons
          row={row}
          onView={onView}
          onDispense={onDispense}
          onInquire={onInquire}
          onVerify={onVerify}
          onChangeStatus={onChangeStatus}
        />
        {/* 取消・中止は押し間違えると進捗が巻き戻るので一段畳む(検体検査一覧と同じ)。
            処方箋の再発行も同じメニューに置く(進捗は動かさず、同じ処方箋を開くだけ)。 */}
        {hasRxMenuItems(row) && (
          <RowMenu label="この処方の操作" escapesClipping>
            <RxMenuItems row={row} pending={pending} onChangeStatus={onChangeStatus} />
          </RowMenu>
        )}
      </td>
    </tr>
  );
}

/** 処方の行の操作列に直接並べるボタン。ドロワーにも同じものを並べる。 */
function RxRowButtons({
  row,
  onView,
  onDispense,
  onInquire,
  onVerify,
  onChangeStatus,
}: {
  row: RxWorklistRow;
  onView: () => void;
  onDispense: () => void;
  onInquire: () => void;
  onVerify: () => void;
  onChangeStatus: (status: RxTaskStatus) => void;
}) {
  const { order, patient } = row;
  const status = rxTaskStatus(row.task);
  const brought = isBroughtPrescription(order);
  const verification = rxVerificationStateOf(row.verification);
  // 施設設定で、監査済になるまで調剤登録を出さない。
  const blocked = useRxVerificationSettings().block_dispense_before_verified && verification === "pending";
  return (
    <>
      {/* 処方箋の発行が受付を兼ねる(検体検査のラベル発行と同じ)。薬剤部が最初に
          するのが処方箋の発行なので、依頼済のオーダーは PDF を開くと同時に受付済へ
          進める。院外・院内どちらの様式で刷るかは backend がオーダーの区分で決める。
          発行済みの再発行はケバブメニューへ畳む(同じ内容が刷られるだけの操作なので、
          主ボタンの列には出さない)。 */}
      {rxPrescriptionIssueOf(status) === "unissued" && !brought && (
        <a
          className="button"
          href={prescriptionPdfUrl(order.id ?? "")}
          target="_blank"
          rel="noopener"
          title="処方箋の PDF を新規タブで開く"
          onClick={() => onChangeStatus("accepted")}
        >
          処方箋発行
        </a>
      )}
      {/* 受付が済んだら調剤の結果を登録できる。紐付け先はこの行のオーダーで決まって
          いるので、モーダルの中でオーダーを選ばせない(RxDispenseModal)。 */}
      {verification === "pending" && (
        <button type="button" onClick={onVerify}>
          監査
        </button>
      )}
      {status === "accepted" && !brought && !blocked && (
        <button type="button" disabled={!patient?.id} onClick={onDispense}>
          調剤登録
        </button>
      )}
      {/* 調剤の前に処方医へ問い合わせる。照会中は回答があるまで調剤登録を出さない
          (照会の取下げもここから開く)。 */}
      {(status === "requested" || status === "accepted" || status === "on-hold") && !brought && (
        <button type="button" onClick={onInquire}>
          疑義照会
        </button>
      )}
      {/* 一覧には医薬品名しか出さないので、用法・用量はここから開く。行によって
          数が変わる進捗のボタンより右に置いて、どの行でも同じ位置で押せるようにする。 */}
      <button type="button" onClick={onView}>
        表示
      </button>
    </>
  );
}

/** 処方の医薬品名を並べたもの。約束処方は名称の後ろに構成薬を括弧で添える。一覧の処方内容の列と、疑義照会の通知に出すオーダーの要約に使う。 */
function rxMedicineNames(row: RxWorklistRow): string {
  return groupByRp(row.medicationRequests)
    .flatMap((rp) =>
      collapsePromised(rp.medicines).map((entry) =>
        entry.kind === "promised"
          ? `${entry.promised.name}(${entry.lines.map((line) => line.name).join("・")})`
          : entry.line.name,
      ),
    )
    .filter(Boolean)
    .join("・");
}

/** 疑義照会の通知に出すオーダーの要約(処方日と医薬品)。 */
function rxOrderLabel(row: RxWorklistRow): string {
  return ["処方", summarizeServiceRequest(row.order).date, rxMedicineNames(row)].filter(Boolean).join(" ");
}

// ケバブに並べる操作。行のケバブとドロワーで共有する。
function rxMenuState(row: RxWorklistRow) {
  const status = rxTaskStatus(row.task);
  // 持参の処方は薬剤部が調剤しない(持参薬を使う)。処方箋も刷らず、操作は中止と中止の取消だけ。
  const brought = isBroughtPrescription(row.order);
  const actions = brought
    ? rxTaskActions(status).filter((a) => a.next === "cancelled" || a.next === "requested")
    : rxTaskActions(status);
  // 発行済み(受付済以降)は処方箋を刷り直せる。中止した処方は刷らせない。
  const canReissue = !brought && rxPrescriptionIssueOf(status) === "issued";
  return { actions, canReissue };
}

function hasRxMenuItems(row: RxWorklistRow): boolean {
  const { actions, canReissue } = rxMenuState(row);
  return actions.length > 0 || canReissue;
}

/** 処方の行のケバブの項目。ドロワーにも同じものをボタンとして並べる。 */
function RxMenuItems({
  row,
  pending,
  onChangeStatus,
}: {
  row: RxWorklistRow;
  pending: boolean;
  onChangeStatus: (status: RxTaskStatus) => void;
}) {
  const { actions, canReissue } = rxMenuState(row);
  return (
    <>
      {canReissue && (
        <a
          className="row-menu__item"
          href={prescriptionPdfUrl(row.order.id ?? "")}
          target="_blank"
          rel="noopener"
        >
          処方箋再発行
        </a>
      )}
      {actions.map((action) => (
        <button
          key={action.next}
          type="button"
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
