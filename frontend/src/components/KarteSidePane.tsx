import { KarteCategoryList, type KarteCategoryTemplates } from "./KarteCategoryList";
import { KarteDayList } from "./KarteDayList";
import { RowMenu } from "./RowMenu";
import type { KarteCardFilter, KarteDayEntry, KarteScopeFilter } from "../fhir/karteTimeline";
import type { KarteImportantDay } from "../api/masterClient";
import type { KarteSidePaneMode } from "../karteLayout";
import { useAllCardsExpanded } from "../karteCardExpansion";

// カルテ左端のペイン。「診療日」(日付から探す)と「カテゴリ」(情報の種別で絞り込む)を
// 切り替えて使う。折りたたみはペイン全体に効く(中身がどちらでも意味が変わらないため)。

interface KarteSidePaneProps {
  /** 全診療日。タイムラインが未読の日も含む(KarteDayList 参照)。 */
  entries: KarteDayEntry[];
  onSelect: (targetKey: string) => void;
  /** まだ読み込んでいない日が展開されたとき、その日までの読み込みを進めてもらう。 */
  onLoadDay: (dayKey: string) => void;
  /** 読み込みを進めている対象の日。 */
  loadingKey: string | null;
  /** タイムラインの先頭に見えている日(KarteDayList 参照)。 */
  currentKey: string | null;
  /** 重要日(KarteDayList 参照)。 */
  importantDays?: ReadonlyMap<string, KarteImportantDay>;
  mode: KarteSidePaneMode;
  onModeChange: (mode: KarteSidePaneMode) => void;
  filter: KarteCardFilter | null;
  onFilterChange: (filter: KarteCardFilter | null) => void;
  /** 種別に並べるテンプレート(この患者に回答があるもの)。 */
  templates: KarteCategoryTemplates;
  /** 診療科・記録者での絞り込み。診療日・種別のどちらを出していても効く。 */
  scope: KarteScopeFilter;
  onScopeChange: (scope: KarteScopeFilter) => void;
  visible: boolean;
  onToggleVisible: () => void;
}

// ペインは 160px しかなく、スクロールバーが出ると表示切替アイコンの場所が足りなく
// なるため、ラベルは短く保つ。
const MODES: { key: KarteSidePaneMode; label: string }[] = [
  { key: "days", label: "診療日" },
  { key: "categories", label: "種別" },
];

const SCOPES: { key: KarteScopeFilter; label: string }[] = [
  { key: "all", label: "全て" },
  { key: "department", label: "自科" },
  { key: "self", label: "個人" },
];

export function KarteSidePane({
  entries,
  onSelect,
  onLoadDay,
  loadingKey,
  currentKey,
  importantDays,
  mode,
  onModeChange,
  filter,
  onFilterChange,
  templates,
  scope,
  onScopeChange,
  visible,
  onToggleVisible,
}: KarteSidePaneProps) {
  const [allCardsExpanded, setAllCardsExpanded] = useAllCardsExpanded();
  const visibilityButton = <VisibilityButton visible={visible} onToggle={onToggleVisible} />;

  // 非表示のときも切替ボタンだけは残さないと表示に戻せないので、細い帯にして残す。
  if (!visible) {
    return <div className="karte-daylist karte-daylist--collapsed">{visibilityButton}</div>;
  }

  return (
    <nav className="karte-daylist">
      <div className="karte-daylist__header">
        <div className="karte-sidepane__modes" role="tablist" aria-label="左ペインの表示">
          {MODES.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={mode === item.key}
              className={`karte-sidepane__mode${mode === item.key ? " karte-sidepane__mode--active" : ""}`}
              onClick={() => onModeChange(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className={`karte-sidepane__scope${scope === "all" ? "" : " karte-sidepane__scope--active"}`}>
          {/* ペインは overflow: hidden なので、メニューはペインの外へはみ出させる。 */}
          <RowMenu label="タイムラインの表示設定" escapesClipping>
            {SCOPES.map((item) => (
              <button
                key={item.key}
                type="button"
                className="row-menu__item"
                role="menuitemradio"
                aria-checked={scope === item.key}
                onClick={() => onScopeChange(item.key)}
              >
                {scope === item.key ? "✓ " : "　"}
                {item.label}
              </button>
            ))}
            <button
              type="button"
              className="row-menu__item karte-sidepane__expand"
              role="menuitemcheckbox"
              aria-checked={allCardsExpanded}
              onClick={() => setAllCardsExpanded(!allCardsExpanded)}
            >
              {allCardsExpanded ? "✓ " : "　"}
              全文表示
            </button>
          </RowMenu>
        </div>
        {visibilityButton}
      </div>
      {mode === "days" ? (
        <KarteDayList
          entries={entries}
          onSelect={onSelect}
          onLoadDay={onLoadDay}
          loadingKey={loadingKey}
          currentKey={currentKey}
          importantDays={importantDays}
        />
      ) : (
        <KarteCategoryList filter={filter} onSelect={onFilterChange} templates={templates} />
      )}
    </nav>
  );
}

// ペインの表示・非表示を切り替えるアイコンボタン。
function VisibilityButton({ visible, onToggle }: { visible: boolean; onToggle: () => void }) {
  const label = visible ? "左ペインを隠す" : "左ペインを表示する";
  return (
    <button
      type="button"
      className={`karte-daylist__visibility${visible ? " karte-daylist__visibility--active" : ""}`}
      aria-pressed={visible}
      title={label}
      aria-label={label}
      onClick={onToggle}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        <rect
          x="1.5"
          y="2.5"
          width="13"
          height="11"
          rx="1.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        {/* 表示中は左カラムが出ているアイコン、非表示のときは 1 枚のアイコン。 */}
        {visible && <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.2" />}
      </svg>
    </button>
  );
}
