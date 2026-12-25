import { useCallback, useEffect, useRef } from "react";

/**
 * 次の描画で出る入力欄にフォーカスを移す。モーダルで選んだ薬の用量欄のように、選んだ結果が
 * 描画されてから触る欄に使う。返す関数に入力欄の id を渡す(その id の欄が無ければ何もしない)。
 */
export function useFocusAfterRender() {
  const targetId = useRef<string | null>(null);
  useEffect(() => {
    if (!targetId.current) return;
    const element = document.getElementById(targetId.current);
    targetId.current = null;
    element?.focus();
    // 入力済みの値は、打てばそのまま置き換わるようにしておく。
    if (element instanceof HTMLInputElement) element.select();
  });
  return useCallback((id: string) => {
    targetId.current = id;
  }, []);
}
