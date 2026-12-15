import { createPortal } from "react-dom";
import { dismissAdmissionSyncNotice, useAdmissionSyncNotices } from "../api/admissionReceiptSync";

/**
 * 入院の書き込みのあとの医事送信で、送れなかった理由を画面の隅に出す。操作したモーダルは書き込みの
 * 成功で閉じるので、どの画面からの操作でも残るよう全体に 1 つ置く。閉じるまで消さない。
 */
export function AdmissionSyncToasts() {
  const notices = useAdmissionSyncNotices();
  if (notices.length === 0) return null;

  return createPortal(
    <div className="notification-toasts notification-toasts--bottom" aria-label="医事送信の結果">
      {notices.map((notice) => (
        <div key={notice.id} className="notification-toast notification-toast--caution" role="status">
          <div className="notification-toast__head">
            <span className="notification-toast__kind">医事送信</span>
            <button
              type="button"
              className="notification-toast__close"
              onClick={() => dismissAdmissionSyncNotice(notice.id)}
              aria-label="閉じる"
              title="閉じる"
            >
              ×
            </button>
          </div>
          {notice.patient && <div className="notification-toast__patient">{notice.patient}</div>}
          {notice.messages.map((message) => (
            <div key={message} className="notification-toast__body">
              {message}
            </div>
          ))}
        </div>
      ))}
    </div>,
    document.body,
  );
}
