import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCurrentPractitioner } from "../api/authQueries";
import { deleteFormDraft, fetchFormDraft, saveFormDraft, type FormDraftKey } from "../api/masterClient";
import { DraftSaver, type DraftSaverState } from "../lib/draftSaver";

// 入力途中のフォームの控え(docs/features/karte.md「入力途中の内容の保護」)。
//
// 控えは backend に利用者 × フォーム × 患者 × 対象ごとに 1 つ持つ(共用端末に患者の情報を残さないよう、
// ブラウザの保存領域には置かない)。フォームを開いたときに前回の控えがあれば、復元か破棄を選んでから始める。

export interface FoundDraft<T> {
  value: T;
  /** 編集を始めたときの版(ETag)。新規は空。 */
  targetVersion: string;
  updatedAt: string;
}

interface StoredDraft {
  payload: string;
  targetVersion: string;
  updatedAt: string;
}

export interface FormDraftHandle<T> {
  /** choice の間は found を見せて、復元か破棄を選ばせる。 */
  phase: "loading" | "choice" | "ready";
  found: FoundDraft<T> | null;
  restore: () => void;
  discard: () => void;
  /** 復元した控え。復元していなければ null。 */
  restored: FoundDraft<T> | null;
  /** 控えを使えるか(医療従事者に紐付かないログインと、控えを読めなかったときは使えない)。 */
  available: boolean;
  /** 書きかけの内容が変わった。元に戻ったら null。 */
  change: (value: T | null) => void;
  /** 待たずに書き出す。書けなければ reject。 */
  flush: () => Promise<void>;
  /** 控えを消す(本体を保存した・破棄した)。 */
  clear: () => void;
  state: DraftSaverState;
}

// ログインの期限切れなどで書き出せないままフォームが消えたときの内容。このタブのメモリにだけ置き、
// 同じ利用者が同じ対象を開いたときに控えとして出す。
const unsentDrafts = new Map<string, StoredDraft>();

interface Options<T> {
  form: string;
  patientId: string;
  /** 編集対象の id。新規は空。 */
  targetId?: string;
  /** 編集対象の版(ETag)。 */
  targetVersion?: string;
  /** 控えの JSON を読む。形が合わなければ null。 */
  parse: (payload: string) => T | null;
}

export function useFormDraft<T>({
  form,
  patientId,
  targetId = "",
  targetVersion = "",
  parse,
}: Options<T>): FormDraftHandle<T> {
  const { practitionerId, sessionLoading } = useCurrentPractitioner();
  const key = useMemo<FormDraftKey>(
    () => ({ practitionerId: practitionerId ?? "", form, patientId, targetId }),
    [practitionerId, form, patientId, targetId],
  );
  const keyText = JSON.stringify(key);

  // 開いたときに 1 度だけ読む。以後の書き込みはこのフォームが行うので読み直さない。
  const query = useQuery({
    queryKey: ["master", "form_draft", keyText],
    queryFn: async (): Promise<StoredDraft | null> => {
      const unsent = unsentDrafts.get(keyText);
      if (unsent) return unsent;
      const draft = await fetchFormDraft(key);
      return draft
        ? { payload: draft.payload, targetVersion: draft.target_version, updatedAt: draft.updated_at }
        : null;
    },
    enabled: Boolean(practitionerId),
    gcTime: 0,
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  // 読み終えた結果を持ち続ける。後から読み直されても、書いている途中のフォームを読み込み中に戻さない。
  const [loaded, setLoaded] = useState<{ draft: StoredDraft | null; failed: boolean } | null>(null);
  if (!loaded && !sessionLoading) {
    if (!practitionerId) setLoaded({ draft: null, failed: false });
    else if (query.isError) setLoaded({ draft: null, failed: true });
    else if (query.data !== undefined && !query.isFetching) setLoaded({ draft: query.data, failed: false });
  }
  const stored = loaded?.draft ?? null;

  const [choice, setChoice] = useState<"restore" | "discard" | null>(null);
  const [state, setState] = useState<DraftSaverState>({ savedAt: null, failed: false });
  const found = useMemo<FoundDraft<T> | null>(() => {
    if (!stored) return null;
    const value = parse(stored.payload);
    return value ? { value, targetVersion: stored.targetVersion, updatedAt: stored.updatedAt } : null;
  }, [stored, parse]);
  const restored = choice === "restore" ? found : null;
  // 控えを読めなかったときは書かない(置いてある控えを、見せないまま上書きしない)。
  const available = Boolean(practitionerId) && !loaded?.failed;

  // 復元した控えは、編集を始めたときの版のまま持ち続ける(その間のほかの人の更新に気づけるように)。
  const version = restored ? restored.targetVersion : targetVersion;
  const target = useRef({ key, version });
  useEffect(() => {
    target.current = { key, version };
  });

  const [saver] = useState(
    () =>
      new DraftSaver<T>(
        {
          save: async (value) => {
            await saveFormDraft(target.current.key, JSON.stringify(value), target.current.version);
            unsentDrafts.delete(JSON.stringify(target.current.key));
          },
          remove: () => deleteFormDraft(target.current.key),
        },
        setState,
      ),
  );
  useEffect(() => {
    if (stored) saver.markStored();
  }, [stored, saver]);

  // 別のタブ・アプリに移るときは待たずに書き出す。フォームが消えるときも、書き出せるまでメモリに残す。
  useEffect(() => {
    const flushHidden = () => {
      if (document.visibilityState === "hidden") saver.flush().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", flushHidden);
    return () => {
      document.removeEventListener("visibilitychange", flushHidden);
      const value = saver.unsent;
      if (value === null) {
        saver.flush().catch(() => undefined);
        return;
      }
      unsentDrafts.set(keyText, {
        payload: JSON.stringify(value),
        targetVersion: target.current.version,
        updatedAt: new Date().toISOString(),
      });
      saver.flush().catch(() => undefined);
    };
  }, [saver, keyText]);

  const change = useCallback(
    (value: T | null) => {
      if (available) saver.change(value);
    },
    [available, saver],
  );
  const clear = useCallback(() => {
    unsentDrafts.delete(keyText);
    void saver.clear();
  }, [saver, keyText]);

  return {
    phase: !loaded ? "loading" : found && !choice ? "choice" : "ready",
    found,
    restore: () => setChoice("restore"),
    discard: () => {
      setChoice("discard");
      clear();
    },
    restored,
    available,
    change,
    flush: () => saver.flush(),
    clear,
    state,
  };
}
