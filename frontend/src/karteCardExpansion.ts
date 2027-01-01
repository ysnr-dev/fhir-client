import { useCallback, useSyncExternalStore } from "react";
import { readCardsExpanded, storeCardsExpanded } from "./karteLayout";

// カルテのカードの開閉。タイムライン・本日のカルテなど、同じカードを出すどの場所でも同じ状態にし、
// タブや絞り込みを切り替えてカードが作り直されても開閉を保つ。
// 全体の設定(すべて開くか)は端末に覚え、カードごとの開閉は画面を読み込み直すまで覚える。

let allExpanded = readCardsExpanded();
const overrides = new Map<string, boolean>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify() {
  for (const listener of listeners) listener();
}

export function useAllCardsExpanded(): [boolean, (expanded: boolean) => void] {
  return [useSyncExternalStore(subscribe, () => allExpanded), setAllCardsExpanded];
}

// 全体を切り替えたら、カードごとの開閉も全体に合わせ直す。
function setAllCardsExpanded(expanded: boolean) {
  allExpanded = expanded;
  overrides.clear();
  storeCardsExpanded(expanded);
  notify();
}

export function useCardExpanded(cardKey: string): [boolean, (expanded: boolean) => void] {
  const expanded = useSyncExternalStore(subscribe, () => overrides.get(cardKey) ?? allExpanded);
  const setExpanded = useCallback(
    (next: boolean) => {
      overrides.set(cardKey, next);
      notify();
    },
    [cardKey],
  );
  return [expanded, setExpanded];
}
