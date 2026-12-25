import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

interface PickTableKeysOptions<T> {
  data: { items: T[]; total: number; per: number } | undefined;
  /** 一覧が今の入力の結果になっているか。検索を待つ間は前の結果が残っているので、キーボードで選ばせない。 */
  settled: boolean;
  page: number;
  setPage: (page: number) => void;
  onSelect: (item: T) => void;
}

/**
 * マスタを選ぶモーダルのキーボード操作。開くと検索欄にカーソルを置き、置いたまま ↑↓ で行を選んで
 * Enter で決める。端の行からは前後のページへ続ける。
 */
export function usePickTableKeys<T>({ data, settled, page, setPage, onSelect }: PickTableKeysOptions<T>) {
  // ↑↓ で選んでいる行(-1 は無し)。
  const [activeIndex, setActiveIndex] = useState(-1);
  const tableId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRowRef = useRef<HTMLTableRowElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const hasNext = data ? page * data.per < data.total : false;
  const isActive = (index: number) => settled && index === activeIndex;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  // scrollIntoView は Promise を返すブラウザがあるので、effect の戻り値(後始末)にしない。
  useEffect(() => {
    if (activeIndex >= 0) void activeRowRef.current?.scrollIntoView({ block: "nearest" });
    // ページや条件が変わったら一覧の先頭から見せる。
    else if (tableWrapRef.current) tableWrapRef.current.scrollTop = 0;
  }, [activeIndex, data]);

  function movePage(next: number, active = -1) {
    setPage(next);
    setActiveIndex(active);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
    // Enter で外側のフォームを送信させない。
    e.preventDefault();
    if (!settled || !data) return;
    if (e.key === "Enter") {
      const item = data.items[activeIndex];
      if (item) onSelect(item);
    } else if (e.key === "ArrowDown") {
      if (activeIndex < data.items.length - 1) setActiveIndex(activeIndex + 1);
      else if (hasNext) movePage(page + 1, 0);
    } else if (activeIndex > 0) {
      setActiveIndex(activeIndex - 1);
    } else if (page > 1) {
      movePage(page - 1, data.per - 1);
    }
  }

  return {
    hasNext,
    movePage,
    tableId,
    tableWrapRef,
    inputProps: {
      ref: inputRef,
      onKeyDown: handleKeyDown,
      autoComplete: "off",
      "aria-controls": tableId,
      "aria-activedescendant": settled && data?.items[activeIndex] ? `${tableId}-${activeIndex}` : undefined,
    },
    rowProps: (index: number) => ({
      id: `${tableId}-${index}`,
      ref: isActive(index) ? activeRowRef : undefined,
      className: `master-search__row${isActive(index) ? " master-search__row--active" : ""}`,
      "aria-selected": isActive(index),
    }),
  };
}
