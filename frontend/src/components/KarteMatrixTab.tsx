import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useKarteConditions,
  useKarteDayIndex,
  useKarteMatrixTimeline,
  usePatientEncounterEvents,
} from "../api/queries";
import { useHolidays } from "../api/masterQueries";
import { splitConditions } from "../fhir/conditionHelpers";
import {
  DEFAULT_MATRIX_DAYS,
  MATRIX_DAY_CHOICES,
  bandsOn,
  buildKarteMatrix,
  defaultMatrixStart,
  isCancelledItem,
  matrixCellItems,
  matrixColumns,
  matrixMonthScale,
} from "../fhir/karteMatrix";
import {
  KARTE_KIND_LABELS,
  KARTE_UNSCHEDULED_DAY,
  compareKarteDaysDesc,
  karteDayHeadingLabel,
  type KarteDayGroup,
  type KarteItemKind,
  type KarteTimelineItem,
} from "../fhir/karteTimeline";
import { useEscapeClose } from "../hooks/useEscapeClose";
import { useKarteFullscreenTop } from "../hooks/useKarteFullscreenTop";
import { useStoredToggle } from "../hooks/useStoredToggle";
import { formatMatrixView, parseMatrixView, type KarteDetailTarget, type MatrixView } from "../karteUrl";
import { addDays, today, WEEKDAY_LABELS, weekdayOf } from "../lib/dates";
import { DateInput } from "./DateInput";
import { ErrorBanner } from "./ErrorBanner";
import { KarteKindIcon } from "./icons/karteKindIcons";
import { KINDS_BY_SECTION, SECTION_LABELS, type KindSection } from "./karteKindSections";
import { KarteMatrixPopover } from "./KarteMatrixPopover";
import { karteCreateStateOf } from "./karteMenu";
import type { KartePanelActions } from "./KarteTabPanel";
import { LoadingSpinner } from "./LoadingSpinner";
import { TruncatedNotice } from "./TruncatedNotice";

// カルテのマトリックスビュー。記録とオーダーを「種別 × 診療日」の表にして、いつ・何があったかを見渡す。
// セルのアイコンを押すとそのカードを吹き出しで読み、セルを選んで「新規」を押すと、その種別・その日の
// 登録を右ペイン(全画面のときはモーダル)で開く。上の月次スケールは診療日のある月の濃淡で、押すとその月へ送る。

interface Props {
  patientId: string;
  /** 表示の既定を決める日(診療ダッシュボードの基準日)。無ければ今日。 */
  baseDate?: string;
  view: string;
  onViewChange: (view: string | null) => void;
  actions: KartePanelActions;
}

const FILLED_ROWS_KEY = "karte-matrix-filled-rows";
/** URL から来る日数の上限(手打ちの大きな値で読み込みを膨らませない)。 */
const MAX_DAYS = 120;

// テンプレートは種別が 1 つなので、区分を立てずに「記録」の行に並べる。
const ROW_SECTIONS: ReadonlyArray<{ section: KindSection; kinds: KarteItemKind[] }> = KINDS_BY_SECTION.map(
  ({ section, kinds }) => ({ section, kinds: section === "record" ? [...kinds, "qr"] : kinds }),
);

interface CellRef {
  kind: KarteItemKind;
  day: string;
}

function sameCell(a: CellRef | null, kind: KarteItemKind, day: string): boolean {
  return a?.kind === kind && a.day === day;
}

/** 列見出しの上段(年月の変わり目だけ)。 */
function monthHeading(day: string, index: number): string {
  const [year, month, date] = day.split("-").map(Number);
  if (index !== 0 && date !== 1) return "";
  return index === 0 || month === 1 ? `${year}/${month}` : `${month}月`;
}

/** カードの載る診療日ごとにまとめる(新しい日から)。 */
function groupByDay(items: KarteTimelineItem[]): KarteDayGroup[] {
  const byDay = new Map<string, KarteTimelineItem[]>();
  for (const item of items) {
    const list = byDay.get(item.day);
    if (list) list.push(item);
    else byDay.set(item.day, [item]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => compareKarteDaysDesc(a, b))
    .map(([day, dayItems]) => ({ day, items: dayItems }));
}

export function KarteMatrixTab({ patientId, baseDate: defaultBaseDate, view, onViewChange, actions }: Props) {
  const parsed = parseMatrixView(view);
  const updateView = (next: MatrixView) => onViewChange(formatMatrixView(next));
  // 全画面の切り替えで表の位置が変わるので、セルに重ねた吹き出しは閉じる。
  const setFullscreen = (on: boolean) => {
    setPopover(null);
    updateView({ ...parsed, fullscreen: on });
  };

  const todayDate = today();
  const days = Math.min(Math.max(parsed.days ?? DEFAULT_MATRIX_DAYS, 1), MAX_DAYS);
  const startDate = parsed.startDate ?? defaultMatrixStart(defaultBaseDate ?? todayDate, days);
  const columns = useMemo(() => matrixColumns(startDate, days), [startDate, days]);
  const endDate = columns[columns.length - 1];

  const timeline = useKarteMatrixTimeline(patientId, startDate, endDate);
  const matrix = useMemo(
    () => buildKarteMatrix(timeline.groups, startDate, endDate),
    [timeline.groups, startDate, endDate],
  );
  const dayIndex = useKarteDayIndex(patientId, null, null);
  const months = useMemo(
    () => matrixMonthScale(dayIndex.days, [todayDate, startDate, endDate]),
    [dayIndex.days, todayDate, startDate, endDate],
  );
  const { holidays } = useHolidays(startDate, endDate);
  const encounters = usePatientEncounterEvents(patientId, startDate, endDate);
  const stays = encounters.data?.stays;
  const inpatientDays = useMemo(() => {
    const result = new Set<string>();
    for (const day of columns) {
      if ((stays ?? []).some((stay) => stay.start <= day && (stay.end ?? todayDate) >= day)) result.add(day);
    }
    return result;
  }, [columns, stays, todayDate]);

  const { conditions } = useKarteConditions(patientId);
  const problemsById = useMemo(
    () => new Map(splitConditions(conditions).problems.map((problem) => [problem.id ?? "", problem])),
    [conditions],
  );

  const [filledOnly, setFilledOnly] = useStoredToggle(FILLED_ROWS_KEY);
  const [selected, setSelected] = useState<CellRef | null>(null);
  const [popover, setPopover] = useState<(CellRef & { anchor: HTMLElement }) | null>(null);

  // マウスの乗っている列に色を敷く。行は :hover で塗り、列はセルを描き直さずに済むよう、
  // 列の位置を指す規則 1 本を書き換える(0 は「列なし」)。
  const hoverScope = useId();
  const hoverStyleRef = useRef<HTMLStyleElement>(null);
  const hoverColumnRef = useRef(0);
  function setHoverColumn(index: number) {
    if (hoverColumnRef.current === index) return;
    hoverColumnRef.current = index;
    if (!hoverStyleRef.current) return;
    hoverStyleRef.current.textContent =
      index > 0
        ? `[data-hover-scope="${hoverScope}"] tr:not(.karte-matrix__section) > :nth-child(${index}) { --karte-matrix-col: var(--karte-matrix-tint); }`
        : "";
  }

  // 全画面はビューポート全体ではなく「患者情報の下」から始める(経過表・投薬歴と同じ)。
  const fullscreen = Boolean(parsed.fullscreen);
  const panelRef = useRef<HTMLDivElement>(null);
  const fullscreenTop = useKarteFullscreenTop(panelRef, fullscreen);
  // 全画面は Escape でも抜けられる。上に開いたモーダル・吹き出しが先に閉じる(useEscapeClose)。
  useEscapeClose(() => setFullscreen(false), fullscreen);
  // 全画面は右ペインを覆うので、その間に開くフォームはモーダルに出してもらう。
  const { setFormInModal } = actions;
  useEffect(() => {
    if (!fullscreen) return;
    setFormInModal(true);
    return () => setFormInModal(false);
  }, [fullscreen, setFormInModal]);

  // 月次スケールは、表示中の期間の月が見える位置へ送る。
  const scaleRef = useRef<HTMLDivElement>(null);
  const currentMonth = endDate.slice(0, 7);
  useLayoutEffect(() => {
    const scale = scaleRef.current;
    const current = scale?.querySelector<HTMLElement>(`[data-month="${currentMonth}"]`);
    if (!scale || !current) return;
    scale.scrollLeft = current.offsetLeft - scale.clientWidth / 2;
  }, [currentMonth, months.length]);

  function changeRange(next: MatrixView) {
    setPopover(null);
    setSelected(null);
    updateView(next);
  }

  function itemsOf(kind: KarteItemKind, day: string): KarteTimelineItem[] {
    const cell = matrix.cells.get(kind)?.get(day);
    if (day === KARTE_UNSCHEDULED_DAY) return cell ?? [];
    return matrixCellItems(cell, bandsOn(matrix.bands.get(kind), day));
  }

  const selectedState =
    selected && selected.day !== KARTE_UNSCHEDULED_DAY
      ? karteCreateStateOf(selected.kind, selected.day, actions.selectedProblem)
      : null;

  function openCreate(kind: KarteItemKind, day: string) {
    const state = karteCreateStateOf(kind, day, actions.selectedProblem);
    if (!state) return;
    setPopover(null);
    actions.openForm(state);
  }

  // 吹き出しのカードから右ペイン・詳細モーダルを開くときは、重ならないよう吹き出しを閉じる。
  function closing<A extends unknown[]>(handler: (...args: A) => void) {
    return (...args: A) => {
      setPopover(null);
      handler(...args);
    };
  }

  const sections = ROW_SECTIONS.map(({ section, kinds }) => ({
    section,
    kinds: filledOnly ? kinds.filter((kind) => matrix.cells.has(kind) || matrix.bands.has(kind)) : kinds,
  })).filter((entry) => entry.kinds.length > 0);

  const popoverGroups = popover ? groupByDay(itemsOf(popover.kind, popover.day)) : [];
  const closePopover = useCallback(() => setPopover(null), []);

  const columnCount = columns.length + (matrix.hasUnscheduled ? 1 : 0);

  function renderCell(kind: KarteItemKind, day: string) {
    const items = matrix.cells.get(kind)?.get(day);
    const unscheduled = day === KARTE_UNSCHEDULED_DAY;
    const dayBands = unscheduled ? [] : bandsOn(matrix.bands.get(kind), day);
    // 表示期間より前から続いているオーダーは、何の帯かを読めるよう、左端の列にもアイコンを薄く置く。
    const continued = day === columns[0] ? dayBands.filter((band) => band.start < day).map((band) => band.item) : [];
    const marked = items ?? (continued.length > 0 ? continued : undefined);
    const classes = [
      "karte-matrix__cell",
      unscheduled ? "karte-matrix__cell--unscheduled" : "",
      sameCell(selected, kind, day) ? "is-selected" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const open = (anchor: HTMLElement | null) => {
      if (!unscheduled) setSelected({ kind, day });
      if (anchor) setPopover(sameCell(popover, kind, day) ? null : { kind, day, anchor });
    };
    return (
      <td
        key={day}
        className={classes}
        onClick={unscheduled ? undefined : () => setSelected({ kind, day })}
        onDoubleClick={unscheduled ? undefined : () => openCreate(kind, day)}
      >
        {marked && (
          <button
            type="button"
            className={`karte-matrix__mark${
              !items ? " is-continued" : items.every(isCancelledItem) ? " is-cancelled" : ""
            }`}
            title={marked.map((item) => item.label).join("\n")}
            aria-label={`${KARTE_KIND_LABELS[kind]} ${karteDayHeadingLabel(day)} ${
              items ? `${items.length}件` : "継続中"
            }`}
            aria-haspopup="dialog"
            onClick={(event) => {
              event.stopPropagation();
              open(event.currentTarget.closest("td"));
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <KarteKindIcon kind={kind} />
            {marked.length > 1 && <span className="karte-matrix__count">{marked.length}</span>}
          </button>
        )}
        {dayBands.length > 0 && (
          <button
            type="button"
            className={[
              "karte-matrix__band",
              dayBands.some((band) => band.start === day) ? "karte-matrix__band--start" : "",
              dayBands.some((band) => band.end === day) ? "karte-matrix__band--end" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            title={dayBands.map((band) => band.item.label).join("\n")}
            aria-label={`${KARTE_KIND_LABELS[kind]} ${karteDayHeadingLabel(day)} 継続中`}
            aria-haspopup="dialog"
            onClick={(event) => {
              event.stopPropagation();
              open(event.currentTarget.closest("td"));
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          />
        )}
      </td>
    );
  }

  return (
    <div
      ref={panelRef}
      className={`karte-tabpanel karte-matrix${fullscreen ? " karte-matrix--fullscreen" : ""}`}
      style={fullscreen ? { top: fullscreenTop } : undefined}
    >
      <style ref={hoverStyleRef} />
      <div className="patient-chart__toolbar">
        <h3 className="patient-chart__title">マトリックスビュー</h3>
        <div className="patient-chart__nav">
          <button
            type="button"
            className="patient-chart__step"
            onClick={() => changeRange({ ...parsed, startDate: addDays(startDate, -days) })}
            title="前へ"
            aria-label="前へ"
          >
            ◀
          </button>
          <DateInput
            type="date"
            value={startDate}
            aria-label="開始日"
            onChange={(e) => changeRange({ ...parsed, startDate: e.target.value || undefined })}
          />
          <button
            type="button"
            className="patient-chart__step"
            onClick={() => changeRange({ ...parsed, startDate: addDays(startDate, days) })}
            title="次へ"
            aria-label="次へ"
          >
            ▶
          </button>
          <button type="button" onClick={() => changeRange({ ...parsed, startDate: undefined })}>
            今日
          </button>
        </div>
        <div className="patient-chart__unit">
          <select
            value={days}
            aria-label="表示する日数"
            onChange={(e) => {
              const next = Number(e.target.value);
              changeRange({ ...parsed, days: next === DEFAULT_MATRIX_DAYS ? undefined : next });
            }}
          >
            {((MATRIX_DAY_CHOICES as readonly number[]).includes(days)
              ? [...MATRIX_DAY_CHOICES]
              : [...MATRIX_DAY_CHOICES, days].sort((a, b) => a - b)
            ).map((choice) => (
              <option key={choice} value={choice}>
                {choice}日
              </option>
            ))}
          </select>
        </div>
        <label className="karte-matrix__toggle">
          <input type="checkbox" checked={filledOnly} onChange={(e) => setFilledOnly(e.target.checked)} />
          記録のある行のみ
        </label>
        <button
          type="button"
          disabled={!selectedState}
          title={
            selected && selected.day !== KARTE_UNSCHEDULED_DAY
              ? `${KARTE_KIND_LABELS[selected.kind]} ${karteDayHeadingLabel(selected.day)}`
              : undefined
          }
          onClick={() => selected && openCreate(selected.kind, selected.day)}
        >
          新規
        </button>
        <button type="button" onClick={() => setFullscreen(!fullscreen)}>
          {fullscreen ? "全画面終了" : "全画面"}
        </button>
      </div>

      {months.length > 0 && (
        <div ref={scaleRef} className="karte-matrix__scale" role="group" aria-label="月ごとの診療日">
          {months.map((month, index) => {
            const first = `${month.month}-01`;
            const inView = month.month >= startDate.slice(0, 7) && month.month <= endDate.slice(0, 7);
            return (
              <button
                key={month.month}
                type="button"
                data-month={month.month}
                className={[
                  `karte-matrix__month karte-matrix__month--level${month.level}`,
                  inView ? "is-current" : "",
                  index > 0 && month.monthNumber === 1 ? "is-year-start" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={`${month.year}年${month.monthNumber}月 診療日 ${month.days}日`}
                aria-pressed={inView}
                onClick={() => changeRange({ ...parsed, startDate: first })}
              >
                <span className="karte-matrix__month-year">
                  {index === 0 || month.monthNumber === 1 ? month.year : ""}
                </span>
                <span className="karte-matrix__month-bar" aria-hidden="true" />
                <span className="karte-matrix__month-label">{month.monthNumber}</span>
              </button>
            );
          })}
        </div>
      )}

      {Boolean(timeline.error) && <ErrorBanner error={timeline.error} />}
      {Boolean(dayIndex.error) && <ErrorBanner error={dayIndex.error} />}
      <TruncatedNotice show={timeline.truncated}>
        件数が多いため、この期間の一部を表示できていません。日数を短くしてください。
      </TruncatedNotice>

      {timeline.isPending ? (
        <LoadingSpinner />
      ) : (
        <div className={`karte-matrix__wrap${timeline.isRefreshing ? " is-refreshing" : ""}`}>
          <table
            className="karte-matrix__table"
            data-hover-scope={hoverScope}
            onMouseOver={(event) => {
              const cell = (event.target as Element).closest<HTMLTableCellElement>("th, td");
              const inSection = cell?.parentElement?.classList.contains("karte-matrix__section");
              setHoverColumn(cell && !inSection && cell.cellIndex > 0 ? cell.cellIndex + 1 : 0);
            }}
            onMouseLeave={() => setHoverColumn(0)}
          >
            <thead>
              <tr>
                <th className="karte-matrix__kind-col">種別</th>
                {columns.map((day, index) => {
                  const weekday = weekdayOf(day) ?? 0;
                  const classes = [
                    "karte-matrix__date-col",
                    day === todayDate ? "is-today" : "",
                    inpatientDays.has(day) ? "is-inpatient" : "",
                    weekday === 0 || holidays.has(day) ? "is-sunday" : weekday === 6 ? "is-saturday" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <th key={day} className={classes}>
                      <button
                        type="button"
                        className="karte-matrix__date"
                        title={`${karteDayHeadingLabel(day)}${inpatientDays.has(day) ? " 入院中" : ""}`}
                        onClick={() => actions.openDay(day)}
                      >
                        <span className="karte-matrix__date-upper">{monthHeading(day, index)}</span>
                        <span className="karte-matrix__date-lower">
                          {Number(day.slice(8))}
                          <small>{WEEKDAY_LABELS[weekday]}</small>
                        </span>
                      </button>
                    </th>
                  );
                })}
                {matrix.hasUnscheduled && (
                  <th className="karte-matrix__date-col karte-matrix__date-col--unscheduled" title="日付未定">
                    未定
                  </th>
                )}
              </tr>
            </thead>
            {sections.map(({ section, kinds }) => (
              <tbody key={section}>
                <tr className="karte-matrix__section">
                  <th className="karte-matrix__kind-col" scope="rowgroup">
                    {SECTION_LABELS[section]}
                  </th>
                  <td colSpan={columnCount} />
                </tr>
                {kinds.map((kind) => (
                  <tr key={kind}>
                    <th className="karte-matrix__kind-col" scope="row" title={KARTE_KIND_LABELS[kind]}>
                      <span className="karte-matrix__kind">
                        <KarteKindIcon kind={kind} />
                        <span className="karte-matrix__kind-name">{KARTE_KIND_LABELS[kind]}</span>
                      </span>
                    </th>
                    {columns.map((day) => renderCell(kind, day))}
                    {matrix.hasUnscheduled && renderCell(kind, KARTE_UNSCHEDULED_DAY)}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          {sections.length === 0 && <p className="karte-matrix__empty">この期間の記録はありません。</p>}
        </div>
      )}

      {popover && popoverGroups.length > 0 && (
        <KarteMatrixPopover
          anchor={popover.anchor}
          groups={popoverGroups}
          problemsById={problemsById}
          onEdit={closing(actions.timeline.onEdit)}
          onDo={closing(actions.timeline.onDo)}
          onOpenDetail={closing((target: KarteDetailTarget) => actions.openDetail(target))}
          onOpenRadiotherapyRecord={closing(actions.timeline.onOpenRadiotherapyRecord)}
          // 最後の 1 枚を消したら、空の吹き出しを残さず閉じる。
          onDeleted={(item) => {
            if (popoverGroups.every((group) => group.items.every((other) => other === item))) setPopover(null);
            actions.timeline.onDeleted(item);
          }}
          onClose={closePopover}
        />
      )}
    </div>
  );
}
