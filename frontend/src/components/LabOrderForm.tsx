import { makeFieldUpdater } from "../lib/form";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { LabOrderItem } from "../api/masterClient";
import {
  labOrderItemLayoutHooks,
  useLabContainers,
  useLabOrderItemSearch,
  useLabOrderItemsByCodes,
  useLabPanelMembers,
  useLabSpecimenOptions,
} from "../api/masterQueries";
import { useClinicalLabOptions, useFacilitySettings } from "../api/queries";
import { refreshProblemDisplay } from "../fhir/conditionHelpers";
import {
  PRIORITY_OPTIONS,
  emptyLabOrderForm,
  entryOutsourceOrganizations,
  groupBySpecimen,
  specimenGroupLabel,
  type LabOrderFormValues,
  type LabOrderItemLine,
  type LabOrderPriority,
} from "../fhir/labOrderHelpers";
import {
  dropCoveredPanels,
  expandLabPanels,
  isOrderableLabItem,
  labLineOf,
  labPanelFor,
  optionalLabItems,
  removeLabItem,
  resolveLabLines,
  settledPanelCodes,
  unorderableLabLines,
  type LabLineMaster,
  type LabPanelMembers,
} from "../fhir/labOrderSelection";
import { DEFAULT_LAB_OUTSOURCE } from "../fhir/labOutsourceHelpers";
import { SETTING_OPTIONS, type PrescriptionSetting } from "../fhir/prescriptionHelpers";
import { useBulkStartDate } from "../hooks/useBulkStartDate";
import { useProblemOptions } from "../hooks/useProblemOptions";
import { useValidationError } from "../hooks/useValidationError";
import { today } from "../lib/dates";
import type { ValidationFailure } from "../lib/validation";
import { ErrorBanner } from "./ErrorBanner";
import { OrderCommonComment } from "./OrderCommonComment";
import { LabOutsourceBadge } from "./LabOutsourceBadge";
import { shownValidationError, useFieldAlert } from "./FieldAlert";
import { ProblemSelect } from "./ProblemSelect";

// 検体検査オーダーの入力フォーム。検査伝票(検査オーダーレイアウト)のタブと
// 個別検索から項目を選び、選んだ内容を検体ごとにまとめて確認してから登録する。
//
// パネル検査を選ぶと、その構成項目もマスタから引いてオーダーに入れる(FHIR には
// パネルとその構成項目を親子で保存する)。パネルの中のパネルも末端まで入れる。構成項目が
// 伝票にも載っていればチェックが連動し、外せばそのパネルからその項目だけを除いて
// オーダーできる。任意の構成項目は入れず、「任意の項目」に候補として並べる。同じ項目が
// 「パネルの構成項目」と「単独の項目」で二重に入ることはない。
//
// 選んだ項目は、オーダー時点のマスタの内容(名称・JLAC コード・検体・採取管)を
// 写して持つ。マスタを直しても過去のオーダーの中身が変わらないようにするため。
// 選択の規則(展開・取り外し・写す値)は fhir/labOrderSelection.ts。

const NO_PANELS: LabPanelMembers = new Map();

/** 必須チェックで弾いた項目の鍵。ラベルの印(FieldAlert)の宛先になる。 */
type LabField = "items" | "startDate";

/**
 * 登録前の入力検証。最初に落ちた項目と文言を返す(無ければ null)。
 * 登録時に弾くのと、弾いた項目が直されたかを表示側で見るのとで同じ規則を使う。
 */
function findValidationFailure(
  values: LabOrderFormValues,
  setMode: boolean,
  unorderable: LabOrderItemLine[],
): ValidationFailure<LabField> | null {
  if (values.items.length === 0) {
    return { field: "items", message: "検査項目を 1 つ以上選択してください。" };
  }
  if (unorderable.length > 0) {
    const names = unorderable.map((line) => line.name || line.code).join("・");
    return { field: "items", message: `有効期間外の検査項目があります: ${names}` };
  }
  // セットの内容としての入力では検査日を持たない(適用時に入れる)。
  if (!setMode && !values.startDate) {
    return { field: "startDate", message: "検査日を入力してください。" };
  }
  return null;
}

interface LabOrderFormProps {
  patientId: string;
  initialValues?: LabOrderFormValues;
  onSubmit: (values: LabOrderFormValues) => void;
  submitting: boolean;
  submitError?: unknown;
  submitLabel?: string;
  /**
   * オーダーセットの適用日。外から開始日をまとめて入れるときに渡す(値が変わった
   * ときだけ反映し、他の入力は保つ)。
   */
  bulkStartDate?: string;
  /**
   * オーダーセットの内容として入力する(既定は患者に出すオーダー)。患者と日付に
   * 依存する入力を出さず、その検証も外す。値そのものは既定値のまま残り、保存時に
   * サニタイザが落とす(fhir/orderSetHelpers.ts)。
   */
  setMode?: boolean;
  /** 送信ボタンを出さない(積んだフォームを外から一括 submit する画面で使う)。 */
  hideSubmit?: boolean;
}

type ActiveTab = { kind: "layout"; id: number } | { kind: "search" };

export function LabOrderForm({
  patientId,
  initialValues,
  onSubmit,
  submitting,
  submitError,
  submitLabel = "登録",
  bulkStartDate,
  setMode = false,
  hideSubmit = false,
}: LabOrderFormProps) {
  const [values, setValues] = useState<LabOrderFormValues>(initialValues ?? emptyLabOrderForm);
  const [validationError, setValidationError, validationErrorRef, invalidField] =
    useValidationError<LabField>();
  const [active, setActive] = useState<ActiveTab | null>(null);
  const [searchCodes, setSearchCodes] = useState<string[]>([]);
  // 構成項目を入れ終えたパネル。
  const expandedPanels = useRef<Set<string>>(settledPanelCodes(initialValues?.items ?? []));

  const problemOptions = useProblemOptions(patientId);
  const layouts = labOrderItemLayoutHooks.useLayouts();

  const layoutTabs = useMemo(
    () => (layouts.data?.items ?? []).filter((layout) => layout.active),
    [layouts.data],
  );

  // 初期表示は先頭のレイアウト。レイアウトが 1 つも無ければ検索タブ。
  useEffect(() => {
    if (active === null && layouts.data) {
      setActive(
        layoutTabs.length > 0 ? { kind: "layout", id: layoutTabs[0].id } : { kind: "search" },
      );
    }
  }, [active, layouts.data, layoutTabs]);

  // 選べる項目のマスタを先に揃えておく。チェックを入れた瞬間にオーダーへ写す値
  // (検体・採取管・パネルの構成)が要るため、伝票・検索結果・選択済みをまとめて引く。
  const layout = labOrderItemLayoutHooks.useLayout(active?.kind === "layout" ? active.id : undefined);
  const layoutCodes = useMemo(
    () =>
      (layout.data?.cells ?? [])
        .filter((cell) => cell.cell_type === "item" && cell.order_item_code)
        .map((cell) => cell.order_item_code as string),
    [layout.data],
  );
  const itemCodes = useMemo(() => values.items.map((item) => item.code), [values.items]);
  // 構成項目は単独で選んだパネルからたどれるので、パネルの構成は単独の項目だけで引く
  // (展開のたびに引き直さない)。
  const panelRoots = useMemo(
    () => values.items.filter((item) => !item.parentCode).map((item) => item.code),
    [values.items],
  );

  const panelMembers = useLabPanelMembers([...layoutCodes, ...searchCodes, ...panelRoots]);
  const members = panelMembers.data ?? NO_PANELS;
  // 構成項目もオーダーに写すので、マスタ行は構成項目のぶんまで引く。
  const memberCodes = useMemo(
    () => Array.from(members.values()).flatMap((list) => list.map((member) => member.code)),
    [members],
  );
  const catalog = useLabOrderItemsByCodes([
    ...layoutCodes,
    ...searchCodes,
    ...itemCodes,
    ...memberCodes,
  ]);

  const specimens = useLabSpecimenOptions();
  const containers = useLabContainers();
  const facility = useFacilitySettings();
  const clinicalLabs = useClinicalLabOptions();

  // 明細に写す値(検体・採取管・外注先)を決めるマスタ。全部届くまでは項目を選べない。
  const master = useMemo<LabLineMaster | null>(() => {
    if (!specimens.data || !containers.data || !facility.data || !clinicalLabs.data) return null;
    return {
      items: new Map((catalog.data?.items ?? []).map((item) => [item.order_item_code, item])),
      specimens: specimens.data.items,
      containers: containers.data.items,
      settings: facility.data.lab_outsource ?? DEFAULT_LAB_OUTSOURCE,
      labNames: new Map(
        clinicalLabs.organizations.map((organization) => [organization.id ?? "", organization.name ?? ""]),
      ),
    };
    // organizations は描画のたびに別の配列になるので、元の data で見張る。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog.data, specimens.data, containers.data, facility.data, clinicalLabs.data]);
  const ready = Boolean(master && panelMembers.data && catalog.data) && !catalog.isFetching;
  const day = today();

  // 登録する明細。これから登録するものは、セット・DO から来たものも今のマスタの内容にそろえる。
  const orderLines = useMemo(
    () => (master ? dropCoveredPanels(resolveLabLines(values.items, master), members) : values.items),
    [values.items, master, members],
  );
  const unorderable = useMemo(
    () => (ready && master ? unorderableLabLines(values.items, master.items, day) : []),
    [ready, values.items, master, day],
  );
  const optionalItems = useMemo(
    () => (ready && master ? optionalLabItems(values.items, members, master.items, day) : []),
    [ready, values.items, members, master, day],
  );

  const selectedCodes = useMemo(() => new Set(itemCodes), [itemCodes]);

  // パネルを選んだら構成項目も入れる。マスタが届くのを待つので効果で処理する。
  // 一度入れたパネルは、外すまで二度と自動で足さない(外した構成項目が復活しないように)。
  useEffect(() => {
    if (!ready || !master) return;
    const settled = expandedPanels.current;
    for (const code of settled) if (!selectedCodes.has(code)) settled.delete(code);

    const { lines, expanded } = expandLabPanels(values.items, members, settled, master, day);
    if (expanded.length === 0) return;
    for (const code of expanded) settled.add(code);
    setValues((current) => ({ ...current, items: lines }));
  }, [ready, master, members, values.items, selectedCodes, day]);

  const update = makeFieldUpdater(setValues);

  // セット適用で検査日をまとめて入れる。
  useBulkStartDate(bulkStartDate, (date) => update("startDate", date));

  // チェックの ON/OFF。パネルを外すと構成項目も一緒に外れ、構成項目だけを外すと
  // そのパネルからその項目を除いたオーダーになる。
  function toggle(item: LabOrderItem) {
    if (!master) return;
    const code = item.order_item_code;
    setValues((current) => ({
      ...current,
      items: current.items.some((line) => line.code === code)
        ? removeLabItem(current.items, members, code)
        : [...current.items, labLineOf(item, labPanelFor(current.items, members, code), master)],
    }));
  }

  function remove(code: string) {
    setValues((current) => ({ ...current, items: removeLabItem(current.items, members, code) }));
  }

  // 弾いた項目が直されたら(同じ規則が通るようになったら)、バナーと印を消す。
  const liveFailure = useMemo(
    () => findValidationFailure(values, setMode, unorderable),
    [values, setMode, unorderable],
  );
  const shownError = shownValidationError(validationError, invalidField, liveFailure);
  const fieldAlert = useFieldAlert<LabField>(invalidField, shownError);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const failure = findValidationFailure(values, setMode, unorderable);
    if (failure) {
      setValidationError(failure.message, failure.field);
      return;
    }
    // 展開していないパネルが残っているあいだも、まだ登録できる内容になっていない。
    if (!ready || values.items.some((line) => members.has(line.code) && !expandedPanels.current.has(line.code))) {
      setValidationError("検査項目のマスタを読み込み中です。");
      return;
    }
    setValidationError(null);
    onSubmit({
      ...values,
      items: orderLines,
      problem: refreshProblemDisplay(values.problem, problemOptions),
    });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    // input 上での Enter による暗黙の form submit を抑止する(処方・注射と同じ)。
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
    }
  }

  return (
    <form className="prescription-form" onSubmit={handleSubmit} onKeyDown={handleKeyDown}>
      {shownError && (
        <div className="error-banner" role="alert" ref={validationErrorRef}>
          <p className="error-banner__line error-banner__line--error">{shownError}</p>
        </div>
      )}
      <ErrorBanner error={submitError} reveal />
      <ErrorBanner
        error={
          layouts.error ??
          panelMembers.error ??
          catalog.error ??
          specimens.error ??
          containers.error ??
          facility.error ??
          clinicalLabs.error
        }
      />

      <fieldset>
        <legend>検査共通</legend>
        {!setMode && (
          <label>
            対象プロブレム
            <ProblemSelect
              value={values.problem}
              options={problemOptions}
              onChange={(problem) => update("problem", problem)}
            />
          </label>
        )}
        <label>
          入外区分
          <select
            value={values.setting}
            onChange={(e) => update("setting", e.target.value as PrescriptionSetting)}
          >
            <option value="">選択してください</option>
            {SETTING_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        <label>
          至急区分
          <select
            value={values.priority}
            onChange={(e) => update("priority", e.target.value as LabOrderPriority)}
          >
            {PRIORITY_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        {!setMode && (
          <label className={fieldAlert.className("startDate")}>
            {fieldAlert.label("startDate", "検査日")}
            <input
              type="date"
              value={values.startDate}
              onChange={(e) => update("startDate", e.target.value)}
            />
          </label>
        )}
        <OrderCommonComment
          section="検査共通"
          label="検査コメント"
          value={values.comment}
          onChange={(comment) => update("comment", comment)}
        />
      </fieldset>

      {/* 検査伝票(レイアウト)と検査項目検索の切替。伝票が複数あればその数だけタブが並ぶ。 */}
      <div className="order-select__tabs" role="tablist">
        {layoutTabs.map((tab) => {
          const selected = active?.kind === "layout" && active.id === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={selected ? "order-select__tab is-active" : "order-select__tab"}
              onClick={() => setActive({ kind: "layout", id: tab.id })}
            >
              {tab.name}
            </button>
          );
        })}
        <button
          type="button"
          role="tab"
          aria-selected={active?.kind === "search"}
          className={
            active?.kind === "search" ? "order-select__tab is-active" : "order-select__tab"
          }
          onClick={() => setActive({ kind: "search" })}
        >
          検査項目検索
        </button>
      </div>

      {active?.kind === "layout" && (
        <LayoutSelectGrid
          layout={layout.data}
          error={layout.error}
          catalog={ready ? master?.items : undefined}
          day={day}
          selectedCodes={selectedCodes}
          onToggle={toggle}
        />
      )}
      {active?.kind === "search" && (
        <ItemSearchTab
          ready={ready}
          selectedCodes={selectedCodes}
          onToggle={toggle}
          onResults={setSearchCodes}
        />
      )}

      <SelectionPreview
        items={orderLines}
        optionalItems={optionalItems}
        ready={ready}
        onAdd={toggle}
        onRemove={remove}
        alert={fieldAlert.icon("items")}
      />

      {!hideSubmit && (
        <div className="prescription-form__submit">
          <button type="submit" disabled={submitting}>
            {submitting ? "送信中..." : submitLabel}
          </button>
        </div>
      )}
    </form>
  );
}

interface SelectProps {
  selectedCodes: ReadonlySet<string>;
  onToggle: (item: LabOrderItem) => void;
}

// 検査伝票のグリッド。マス割りはレイアウトマスタの定義そのままで、
// 検査項目のマスにチェックボックスを重ねる。
function LayoutSelectGrid({
  layout,
  error,
  catalog,
  day,
  selectedCodes,
  onToggle,
}: SelectProps & {
  layout: ReturnType<typeof labOrderItemLayoutHooks.useLayout>["data"];
  error: unknown;
  /** 検査項目マスタ。揃うまでは無い(検体が空のまま入らないよう、押せないようにする)。 */
  catalog: ReadonlyMap<string, LabOrderItem> | undefined;
  day: string;
}) {
  if (!layout) {
    return <ErrorBanner error={error} />;
  }

  const cellsByPosition = new Map(
    layout.cells.map((cell) => [`${cell.grid_row}-${cell.grid_column}`, cell]),
  );
  const rows = Array.from({ length: layout.row_count }, (_, i) => i + 1);
  const columns = Array.from({ length: layout.column_count }, (_, i) => i + 1);

  return (
    <div className="order-select__grid-wrap">
      <ErrorBanner error={error} />
      {/* 列は幅いっぱいに均等割りするが、狭すぎるマスにならないよう最小幅は確保する。 */}
      <table className="order-select__grid" style={{ minWidth: columns.length * 104 }}>
        <tbody>
          {rows.map((row) => (
            <tr key={row}>
              {columns.map((column) => {
                const cell = cellsByPosition.get(`${row}-${column}`);
                if (!cell) {
                  return <td key={column} className="order-select__cell" />;
                }
                if (cell.cell_type === "label") {
                  return (
                    <td key={column} className="order-select__cell order-select__cell--label">
                      {cell.display_name}
                    </td>
                  );
                }
                const code = cell.order_item_code ?? "";
                const item = catalog?.get(code);
                const checked = selectedCodes.has(code);
                return (
                  <td key={column} className="order-select__cell">
                    <label>
                      <input
                        type="checkbox"
                        checked={checked}
                        // 有効期間外の項目は選べない(選んであるものは外せる)。
                        disabled={!item || (!checked && !isOrderableLabItem(item, day))}
                        onChange={() => item && onToggle(item)}
                      />
                      {cell.display_name ?? cell.item_name ?? code}
                    </label>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// 伝票に載っていない項目を個別に探して選ぶ。
function ItemSearchTab({
  ready,
  selectedCodes,
  onToggle,
  onResults,
}: SelectProps & { ready: boolean; onResults: (codes: string[]) => void }) {
  const [name, setName] = useState("");
  const [page, setPage] = useState(1);
  // 期限切れの項目を出しても選べないだけなので、有効期間内に絞る。
  const result = useLabOrderItemSearch({ name, active: true }, page, name.trim().length > 0);

  const data = result.data;
  const hasNext = data ? page * data.per < data.total : false;

  // 検索でしか出てこない項目のパネル構成もフォーム側で先に引いておく。
  useEffect(() => {
    onResults((data?.items ?? []).map((item) => item.order_item_code));
  }, [data, onResults]);

  return (
    <div className="order-select__search">
      <input
        type="text"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setPage(1);
        }}
        placeholder="名称・略称・カナで検索"
      />
      <ErrorBanner error={result.error} />
      {name.trim().length > 0 && (
        <>
          <ul className="order-select__search-list">
            {data?.items.map((item) => (
              <li key={item.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={selectedCodes.has(item.order_item_code)}
                    disabled={!ready}
                    onChange={() => onToggle(item)}
                  />
                  {item.name}
                  {item.short_name && (
                    <span className="order-select__muted">{item.short_name}</span>
                  )}
                  {item.kind === "panel" && <span className="dose-conversion__badge">パネル</span>}
                </label>
              </li>
            ))}
            {data && data.items.length === 0 && (
              <li className="order-select__muted">該当する検査項目がありません</li>
            )}
          </ul>
          <div className="master-search__pager">
            <button
              type="button"
              onClick={() => setPage((p) => p - 1)}
              disabled={page <= 1 || result.isFetching}
            >
              前へ
            </button>
            <span>
              {page} ページ目 (全 {data?.total ?? 0} 件)
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => p + 1)}
              disabled={!hasNext || result.isFetching}
            >
              次へ
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// 選択中の項目を検体ごとにまとめたプレビュー。採血の現場が「何をどの容器で採るか」を
// 確かめる形に合わせる。パネルの構成項目は親の下にぶら下げ、個別に外せるようにする。
function SelectionPreview({
  items,
  optionalItems,
  ready,
  onAdd,
  onRemove,
  alert,
}: {
  items: LabOrderItemLine[];
  /** 選択中のパネルの、まだ選んでいない任意の項目。 */
  optionalItems: ReturnType<typeof optionalLabItems>;
  /** マスタが揃っているか(揃うまでは増減できない)。 */
  ready: boolean;
  onAdd: (item: LabOrderItem) => void;
  onRemove: (code: string) => void;
  /** 検査項目が無いまま登録しようとしたときの印。見出しの横に出す。 */
  alert: ReactNode;
}) {
  const groups = groupBySpecimen(items);

  return (
    <section className="order-select__preview">
      <h3>
        選択中({items.length}){alert}
      </h3>
      {items.length === 0 && <p className="order-select__muted">検査項目を選択してください</p>}
      {groups.map((group, index) => (
        <div key={group.key} className="order-select__group">
          <h4>
            GP{index + 1} {specimenGroupLabel(group)}
          </h4>
          <ul>
            {group.entries.map((entry) => (
              <li key={entry.item.code}>
                {entry.item.name}
                <LabOutsourceBadge organizations={entryOutsourceOrganizations(entry)} />
                <button
                  type="button"
                  className="order-select__remove"
                  disabled={!ready}
                  onClick={() => onRemove(entry.item.code)}
                  aria-label={`${entry.item.name} を外す`}
                >
                  ×
                </button>
                {entry.members.length > 0 && (
                  <ul className="order-select__members">
                    {entry.members.map((member) => (
                      <li key={member.code}>
                        {member.name}
                        <button
                          type="button"
                          className="order-select__remove"
                          disabled={!ready}
                          onClick={() => onRemove(member.code)}
                          aria-label={`${member.name} をこのパネルから外す`}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {optionalItems.length > 0 && (
        <div className="order-select__group">
          <h4>任意の項目</h4>
          {optionalItems.map(({ panel, options }) => (
            <div key={panel.code} className="order-select__options">
              <span>{panel.shortName || panel.name}</span>
              {options.map((item) => (
                <label key={item.order_item_code}>
                  <input type="checkbox" checked={false} onChange={() => onAdd(item)} />
                  {item.name}
                </label>
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
