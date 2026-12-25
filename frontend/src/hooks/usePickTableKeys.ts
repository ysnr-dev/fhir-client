import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";

interface PickTableKeysOptions<T> {
  /** 一覧の行。読み込む前は undefined。描画をまたいで同じ配列を渡す(変わると一覧の先頭に戻る)。 */
  items: T[] | undefined;
  /** 一覧が今の入力の結果になっているか。検索を待つ間は前の結果が残っているので、キーボードで選ばせない。 */
  settled: boolean;
  onSelect: (item: T) => void;
  /** ページ送りのある一覧だけが渡す。 */
  paging?: { page: number; setPage: (page: number) => void; per: number; total: number };
}

/**
 * マスタを選ぶモーダルの行の選び方。行のクリックで決めるほか、開くと検索欄にカーソルを置き、置いたまま ↑↓ で
 * 行を選んで Enter で決める。端の行からは前後のページへ続ける。
 */
export function usePickTableKeys<T>({ items, settled, onSelect, paging }: PickTableKeysOptions<T>) {
  // ↑↓ で選んでいる行(-1 は無し)。
  const [activeIndex, setActiveIndex] = useState(-1);
  const tableId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRowRef = useRef<HTMLTableRowElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const hasNext = paging ? paging.page * paging.per < paging.total : false;
  const isActive = (index: number) => settled && index === activeIndex;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  // scrollIntoView は Promise を返すブラウザがあるので、effect の戻り値(後始末)にしない。
  useEffect(() => {
    if (activeIndex >= 0) void activeRowRef.current?.scrollIntoView({ block: "nearest" });
    // ページや条件が変わったら一覧の先頭から見せる。
    else if (tableWrapRef.current) tableWrapRef.current.scrollTop = 0;
  }, [activeIndex, items]);

  function movePage(next: number, active = -1) {
    paging?.setPage(next);
    setActiveIndex(active);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
    // Enter で外側のフォームを送信させない。
    e.preventDefault();
    if (!settled || !items) return;
    if (e.key === "Enter") {
      const item = items[activeIndex];
      if (item) onSelect(item);
    } else if (e.key === "ArrowDown") {
      if (activeIndex < items.length - 1) setActiveIndex(activeIndex + 1);
      else if (paging && hasNext) movePage(paging.page + 1, 0);
    } else if (activeIndex > 0) {
      setActiveIndex(activeIndex - 1);
    } else if (paging && paging.page > 1) {
      movePage(paging.page - 1, paging.per - 1);
    }
  }

  return {
    hasNext,
    movePage,
    /** ↑↓ で選んでいる行を外す(絞り込みを変えたとき)。 */
    clearActive: () => setActiveIndex(-1),
    tableId,
    tableWrapProps: {
      ref: tableWrapRef,
      // モーダルを開いたボタンのダブルクリックの 2 回目で、検索欄からフォーカスを外さない。
      onMouseDown: (e: MouseEvent) => {
        if (e.detail > 1) e.preventDefault();
      },
    },
    inputProps: {
      ref: inputRef,
      onKeyDown: handleKeyDown,
      autoComplete: "off",
      "aria-controls": tableId,
      "aria-activedescendant": settled && items?.[activeIndex] ? `${tableId}-${activeIndex}` : undefined,
    },
    rowProps: (index: number) => ({
      id: `${tableId}-${index}`,
      ref: isActive(index) ? activeRowRef : undefined,
      className: `master-search__row${isActive(index) ? " master-search__row--active" : ""}`,
      "aria-selected": isActive(index),
      // モーダルを開いたボタンのダブルクリックは、2 回目が一覧の行に当たるので選択にしない。
      onClick: (e: MouseEvent) => {
        if (e.detail <= 1 && items) onSelect(items[index]);
      },
    }),
  };
}
