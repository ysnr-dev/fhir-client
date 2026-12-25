import { useCallback, useEffect, useRef } from "react";

/** id の入力欄・ボタンにフォーカスを移す(その id の要素が無ければ何もしない)。 */
export function focusField(id: string) {
  const element = document.getElementById(id);
  element?.focus();
  // 入力済みの値は、打てばそのまま置き換わるようにしておく。
  if (element instanceof HTMLInputElement) element.select();
}

/**
 * 次の描画で出る入力欄にフォーカスを移す。モーダルで選んだ薬の用量欄のように、選んだ結果が
 * 描画されてから触る欄に使う。返す関数に入力欄の id を渡す。
 */
export function useFocusAfterRender() {
  const targetId = useRef<string | null>(null);
  useEffect(() => {
    if (!targetId.current) return;
    const id = targetId.current;
    targetId.current = null;
    focusField(id);
  });
  return useCallback((id: string) => {
    targetId.current = id;
  }, []);
}
