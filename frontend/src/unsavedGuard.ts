import { useEffect, useRef, useSyncExternalStore } from "react";

// 入力途中のフォームから離れる操作の確認(docs/features/karte.md「入力途中の内容の保護」)。
//
// フォームは useUnsavedGuard で「書きかけがある」ことを届け出る。フォームを閉じる・別のものに替える操作は
// guardUnsaved を通し、書きかけがあれば UnsavedGuardDialog で確かめてから進む。画面の移動(リンク・戻る)は
// UnsavedGuardDialog がルーターの blocker で、タブを閉じる・読み込み直しは beforeunload で止める。
//
// 右ペインやモーダルのフォームは、同じ画面の中の移動(カルテのタブの切り替えなど URL の引数だけが変わるもの)では
// 残る。タブの中のフォームは外れるので、どの移動で外れるか(leavesOn)を添えて届け出る。

export interface UnsavedForm {
  /** 控えに残す。残せないフォームは省く。 */
  keep?: () => Promise<void>;
  /** 書きかけを捨てる(控えがあれば消す)。 */
  discard?: () => void;
  /** 同じ画面の中の移動で外れるフォームか(タブの中のフォームだけが持つ)。search は移動先の URL の引数。 */
  leavesOn?: (search: string) => boolean;
}

/** 離れる操作で失われるフォームの選び方。 */
export type UnsavedTarget = (form: UnsavedForm) => boolean;

/** 右ペイン・モーダルを閉じる操作の対象。タブの中のフォームは残るので含めない。 */
const paneForms: UnsavedTarget = (form) => !form.leavesOn;

interface LocationLike {
  pathname: string;
  search: string;
}

/** 画面の移動で失われるフォーム。別の画面なら全部、同じ画面の中なら leavesOn が真のもの。 */
export function formsLeftBy(from: LocationLike, to: LocationLike): UnsavedTarget {
  return (form) => from.pathname !== to.pathname || Boolean(form.leavesOn?.(to.search));
}

interface Pending {
  proceed: () => void;
  cancel?: () => void;
  target: UnsavedTarget;
}

interface Entry {
  form: () => UnsavedForm;
  // 確認で「進む」を選んでから、書きかけがまた変わるまでの間は止めない(確認の後に続く画面の移動で二度聞かない)。
  approved: boolean;
}

const forms = new Map<symbol, Entry>();
let pending: Pending | null = null;
const listeners = new Set<() => void>();

function setPending(next: Pending | null) {
  pending = next;
  for (const listener of listeners) listener();
}

export function hasUnsaved(target: UnsavedTarget = paneForms): boolean {
  return [...forms.values()].some((entry) => !entry.approved && target(entry.form()));
}

/** 書きかけがあれば確かめてから proceed を呼ぶ。無ければすぐ呼ぶ。 */
export function guardUnsaved(proceed: () => void, cancel?: () => void, target: UnsavedTarget = paneForms) {
  if (!hasUnsaved(target)) {
    proceed();
    return;
  }
  setPending({ proceed, cancel, target });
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
  const entries = () => [...forms.values()].filter((entry) => current?.target(entry.form()));
  const unsaved = () => entries().map((entry) => entry.form());
  const leave = () => {
    for (const entry of entries()) entry.approved = true;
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
  const entryRef = useRef<Entry | null>(null);
  const dirty = content !== null;

  useEffect(() => {
    if (!dirty) return;
    const key = Symbol("unsaved-form");
    const entry: Entry = { form: () => formRef.current, approved: false };
    forms.set(key, entry);
    entryRef.current = entry;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!entry.approved) event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      forms.delete(key);
      entryRef.current = null;
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [dirty]);

  useEffect(() => {
    if (entryRef.current) entryRef.current.approved = false;
  }, [content]);
}
