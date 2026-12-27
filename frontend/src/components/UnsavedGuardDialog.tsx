import { useEffect, useState } from "react";
import { useBlocker } from "react-router-dom";
import { guardUnsaved, hasUnsaved, usePendingLeave } from "../unsavedGuard";
import { ErrorBanner } from "./ErrorBanner";
import { WarningIcon } from "./icons/WarningIcon";
import { Modal } from "./Modal";

/**
 * 入力途中のフォームから離れる前の確認(unsavedGuard)。アプリに 1 つだけ置く。
 * 画面の移動もここで止める。同じ画面の中の移動(タブの切り替えなど URL の引数だけが変わるもの)では
 * フォームが残るので止めない。
 */
export function UnsavedGuardDialog() {
  const leave = usePendingLeave();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname && hasUnsaved(),
  );
  useEffect(() => {
    if (blocker.state === "blocked") guardUnsaved(blocker.proceed, blocker.reset);
  }, [blocker]);

  if (!leave.open) return null;

  async function keep() {
    setError(null);
    setSaving(true);
    try {
      await leave.keep();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="入力途中の内容があります"
      titleIcon={<WarningIcon />}
      onClose={() => {
        setError(null);
        leave.cancel();
      }}
      className="modal--unsaved-guard"
    >
      <ErrorBanner error={error} />
      <div className="unsaved-guard__actions">
        {leave.canKeep && (
          <button type="button" disabled={saving} onClick={() => void keep()}>
            一時保存
          </button>
        )}
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            setError(null);
            leave.discard();
          }}
        >
          破棄
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            setError(null);
            leave.cancel();
          }}
        >
          戻る
        </button>
      </div>
    </Modal>
  );
}
