import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useEscapeClose } from "../hooks/useEscapeClose";
import {
  searchCategorizedOptions,
  type CategorizedOption,
  type CategorizedSelectCategory,
} from "./categorizedOptions";
import { StarIcon } from "./icons/StarIcon";

// 左にカテゴリ、右に選んだカテゴリの選択肢を並べるプルダウン(テンプレート選択・文書作成)。
// テンプレート一覧と同じ並べ方で、件数の多い選択肢をカテゴリから辿る。上の検索欄に打つと、
// カテゴリをまたいで当たる選択肢だけを 1 列に並べる。
//
// 開くと検索欄にフォーカスし、下キーで一覧へ移る。一覧の中は menu ロールの慣習(上下で列内の移動・
// 左右で列の移動・Esc で閉じる)に合わせ、左の列はフォーカスしたカテゴリをそのまま右に開く。
//
// パネルは body 直下のポータルに fixed で出す。モーダル(.modal は
// overflow-y: auto)の中で使うと、通常の absolute 配置ではモーダルの枠で
// 見切れてしまうため。

const PANEL_MIN_WIDTH = 520;
const PANEL_MAX_HEIGHT = 360;

interface CategorizedSelectProps {
  categories: CategorizedSelectCategory[];
  /** 選択中の選択肢の id(未選択は空文字)。 */
  value: string;
  onChange: (id: string) => void;
  label: string;
  emptyLabel?: string;
  /** 渡すと、選択肢ごとに頻用の印を付け外しできる。 */
  favorites?: { ids: ReadonlySet<string>; onToggle: (id: string, favorite: boolean) => void };
}

type MenuColumn = "category" | "template" | "favorite";

/** 選択中の選択肢(無ければ開いているカテゴリ)。検索欄から一覧へ移るときの行き先。 */
function currentItem(panel: HTMLElement | null): HTMLButtonElement | null {
  return (
    panel?.querySelector<HTMLButtonElement>('[data-menu-column="template"][aria-checked="true"]') ??
    panel?.querySelector<HTMLButtonElement>('[data-menu-column="category"].is-active') ??
    null
  );
}

export function CategorizedSelect({
  categories: navItems,
  value,
  onChange,
  label,
  emptyLabel = "テンプレートがありません",
  favorites,
}: CategorizedSelectProps) {
  const [open, setOpen] = useState(false);
  // 右に開いているカテゴリ(navItems の key)。
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // ポータルへ出すパネルの位置(トリガーの画面上の位置から毎回計算する)。
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const labelId = useId();

  const selected = navItems.flatMap((item) => item.options).find((option) => option.id === value);
  const activeItem = navItems.find((item) => item.key === activeKey) ?? navItems[0] ?? null;
  const searching = query.trim() !== "";
  const options = searching ? searchCategorizedOptions(navItems, query) : (activeItem?.options ?? []);

  function columnItems(column: MenuColumn): HTMLButtonElement[] {
    return Array.from(
      panelRef.current?.querySelectorAll<HTMLButtonElement>(`[data-menu-column="${column}"]`) ?? [],
    );
  }

  function close(focusTrigger = true) {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  }

  function toggle() {
    if (open) {
      close();
      return;
    }
    // 選択済みならそのテンプレートが属するカテゴリを開いた状態で出す。
    const item = navItems.find((nav) => nav.options.some((option) => option.id === value));
    setActiveKey((item ?? navItems[0])?.key ?? null);
    setQuery("");
    setOpen(true);
  }

  useEscapeClose(() => close(), open);

  // パネルはトリガーの直下(下に入りきらなければ直上)へ置く。2 列が読めるよう
  // トリガーより狭くはせず、画面の右端からはみ出す分は左へずらす。
  useLayoutEffect(() => {
    if (!open) return;

    function reposition() {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const gap = 4;
      const margin = 8;
      const below = window.innerHeight - rect.bottom - gap - margin;
      const above = rect.top - gap - margin;
      const openUp = below < 200 && above > below;
      const width = Math.min(Math.max(rect.width, PANEL_MIN_WIDTH), window.innerWidth - margin * 2);
      const left = Math.max(margin, Math.min(rect.left, window.innerWidth - margin - width));
      setPanelStyle({
        left,
        width,
        height: Math.min(PANEL_MAX_HEIGHT, Math.max(160, openUp ? above : below)),
        ...(openUp
          ? { bottom: window.innerHeight - rect.top + gap }
          : { top: rect.bottom + gap }),
      });
    }

    reposition();
    window.addEventListener("resize", reposition);
    // モーダル本体のスクロールも拾うので capture で購読する。
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open]);

  // 外側クリックで閉じる(フォーカスはボタンへ戻さない)。パネルはポータルで
  // 別 DOM に出ているので、root だけでなくパネル内も「内側」として扱う。
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    currentItem(panelRef.current)?.scrollIntoView({ block: "nearest" });
  }, [open]);

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    // かな漢字変換の確定や候補の移動には反応しない。
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      (searching ? columnItems("template")[0] : currentItem(panelRef.current))?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!searching) return;
      // 1 件に絞れていれば選び、複数あれば一覧へ移って選んでもらう。
      if (options.length === 1) select(options[0]);
      else columnItems("template")[0]?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  function handleMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const focused = document.activeElement as HTMLButtonElement | null;
    const column = focused?.dataset.menuColumn as MenuColumn | undefined;
    if (!focused || !column) return;
    const index = columnItems(column).indexOf(focused);

    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (event.key === "ArrowUp" && index === 0) {
          searchRef.current?.focus();
          break;
        }
        const items = columnItems(column);
        const next = items[(index + (event.key === "ArrowDown" ? 1 : -1)) % items.length];
        next?.focus();
        if (column === "category" && next?.dataset.categoryKey) {
          setActiveKey(next.dataset.categoryKey);
        }
        break;
      }
      case "ArrowRight":
        event.preventDefault();
        if (column === "category") columnItems("template")[0]?.focus();
        else if (column === "template") columnItems("favorite")[index]?.focus();
        break;
      case "ArrowLeft":
        event.preventDefault();
        if (column === "favorite") {
          columnItems("template")[index]?.focus();
        } else if (column === "template") {
          panelRef.current
            ?.querySelector<HTMLButtonElement>('[data-menu-column="category"].is-active')
            ?.focus();
        }
        break;
      case "Tab":
        // フォーカスはブラウザの既定移動に任せ、メニューだけ畳む。
        setOpen(false);
        break;
      default:
        break;
    }
  }

  function select(option: CategorizedOption) {
    onChange(option.id);
    close();
  }

  function toggleFavorite(option: CategorizedOption) {
    if (!favorites) return;
    // 印を外すと「頻用」の一覧から行ごと消えるので、フォーカスを残る場所へ移しておく。
    if (activeItem?.shortcut && !searching) searchRef.current?.focus();
    favorites.onToggle(option.id, !favorites.ids.has(option.id));
  }

  return (
    <div className="qp-field template-select" ref={rootRef}>
      <span className="qp-field__label" id={labelId}>
        {label}
      </span>
      <button
        type="button"
        ref={triggerRef}
        className="template-select__trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={labelId}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            toggle();
          }
        }}
      >
        <span
          className={
            selected ? "template-select__value" : "template-select__value template-select__value--empty"
          }
        >
          {selected ? selected.label : "選択してください"}
        </span>
        <span aria-hidden="true">▾</span>
      </button>

      {open &&
        createPortal(
          <div
            className="template-select__panel"
            style={panelStyle}
            role="dialog"
            aria-labelledby={labelId}
            ref={panelRef}
          >
            {activeItem ? (
              <>
                <input
                  type="search"
                  ref={searchRef}
                  className="template-select__search"
                  aria-label="検索"
                  placeholder="検索"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                />
                <div className="template-select__body" onKeyDown={handleMenuKeyDown}>
                  {!searching && (
                    <div className="template-select__categories" role="menu" aria-label="カテゴリ">
                      {navItems.map((item, index) => (
                        <Fragment key={item.key}>
                          {item.section && item.section !== navItems[index - 1]?.section && (
                            <div className="template-select__section">{item.section}</div>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            data-menu-column="category"
                            data-category-key={item.key}
                            className={
                              item === activeItem
                                ? "template-select__category is-active"
                                : "template-select__category"
                            }
                            onClick={() => setActiveKey(item.key)}
                          >
                            <span className="template-select__category-name">{item.label}</span>
                            <span className="template-select__count">{item.options.length}</span>
                          </button>
                        </Fragment>
                      ))}
                    </div>
                  )}
                  <div className="template-select__templates" role="menu" aria-labelledby={labelId}>
                    {searching && options.length === 0 && <div className="template-select__empty">該当なし</div>}
                    {options.map((option, index) => (
                      <Fragment key={option.id}>
                        {option.section && option.section !== options[index - 1]?.section && (
                          <div className="template-select__section">{option.section}</div>
                        )}
                        <div className="template-select__option" role="none">
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={option.id === value}
                            data-menu-column="template"
                            className={
                              option.id === value
                                ? "template-select__item template-select__item--selected"
                                : "template-select__item"
                            }
                            onClick={() => select(option)}
                          >
                            {option.label}
                          </button>
                          {favorites && (
                            <button
                              type="button"
                              role="menuitemcheckbox"
                              aria-checked={favorites.ids.has(option.id)}
                              aria-label={`${option.label}を頻用`}
                              title="頻用"
                              data-menu-column="favorite"
                              className={
                                favorites.ids.has(option.id)
                                  ? "template-select__favorite is-on"
                                  : "template-select__favorite"
                              }
                              onClick={() => toggleFavorite(option)}
                            >
                              <StarIcon filled={favorites.ids.has(option.id)} />
                            </button>
                          )}
                        </div>
                      </Fragment>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="template-select__empty">{emptyLabel}</div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
