import { useEffect, useRef, useSyncExternalStore } from "react";

// 入力途中のフォームから離れる操作の確認(docs/features/karte.md「入力途中の内容の保護」)。
//
// フォームは useUnsavedGuard で「書きかけがある」ことを届け出る。フォームを閉じる・別のものに替える操作は
// guardUnsaved を通し、書きかけがあれば UnsavedGuardDialog で確かめてから進む。画面の移動(リンク・戻る)は
// UnsavedGuardDialog がルーターの blocker で、タブを閉じる・読み込み直しは beforeunload で止める。

export interface UnsavedForm {
  /** 控えに残す。残せないフォームは省く。 */
  keep?: () => Promise<void>;
  /** 書きかけを捨てる(控えがあれば消す)。 */
  discard?: () => void;
}

interface Pending {
  proceed: () => void;
  cancel?: () => void;
}

const forms = new Map<symbol, () => UnsavedForm>();
// 確認で「進む」を選んでから、書きかけがまた変わるまでの間は止めない(確認の後に続く画面の移動で二度聞かない)。
let approved = false;
let pending: Pending | null = null;
const listeners = new Set<() => void>();

function setPending(next: Pending | null) {
  pending = next;
  for (const listener of listeners) listener();
}

export function hasUnsaved(): boolean {
  return forms.size > 0 && !approved;
}

/** 書きかけがあれば確かめてから proceed を呼ぶ。無ければすぐ呼ぶ。 */
export function guardUnsaved(proceed: () => void, cancel?: () => void) {
  if (!hasUnsaved()) {
    proceed();
    return;
  }
  setPending({ proceed, cancel });
}

/** 確認中の操作(UnsavedGuardDialog だけが使う)。 */
export function usePendingLeave() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending,
  );
  const unsaved = () => Array.from(forms.values(), (form) => form());
  const leave = () => {
    approved = true;
    setPending(null);
    current?.proceed();
  };
  return {
    open: current !== null,
    canKeep: current !== null && unsaved().every((form) => form.keep),
    keep: async () => {
      await Promise.all(unsaved().map((form) => form.keep?.()));
      leave();
    },
    discard: () => {
      for (const form of unsaved()) form.discard?.();
      leave();
    },
    cancel: () => {
      setPending(null);
      current?.cancel?.();
    },
  };
}

/** フォームに書きかけがある間(content が null でない間)届け出る。content は内容が変わるたびに別の値にする。 */
export function useUnsavedGuard(content: unknown, form: UnsavedForm = {}) {
  const formRef = useRef(form);
  useEffect(() => {
    formRef.current = form;
  });
  const dirty = content !== null;

  useEffect(() => {
    if (!dirty) return;
    const key = Symbol("unsaved-form");
    forms.set(key, () => formRef.current);
    approved = false;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (hasUnsaved()) event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      forms.delete(key);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [dirty]);

  useEffect(() => {
    approved = false;
  }, [content]);
}
