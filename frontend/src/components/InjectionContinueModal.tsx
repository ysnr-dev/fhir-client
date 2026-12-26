import { useMemo, useState } from "react";
import { useCreatePrescription, useInjectionSeriesLater } from "../api/queries";
import {
  buildInjectionSeriesExtendBundle,
  injectionDayOf,
  injectionExtensionDates,
  injectionSeriesOf,
  parseInjectionForm,
} from "../fhir/injectionHelpers";
import { withOrderWard } from "../fhir/orderHeader";
import { referenceId } from "../fhir/shared";
import { addDays } from "../lib/dates";
import { useAdvisorySession } from "../hooks/useAdvisorySession";
import { useDefaultOrderSetting } from "../hooks/useDefaultOrderSetting";
import { useInjectionDuplicateAdvisories } from "../hooks/useInjectionDuplicateAdvisories";
import { useOrderContext } from "../hooks/useOrderContext";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryNotice } from "./AdvisoryNotice";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

// 注射カレンダーの行の「継続」。行の最後の注射が属する束ねを、終了日まで延ばす
// (docs/injection-order-design.md §9.3)。足す日の内容は束ねの最終日と同じで、
// 束ね(requisition・開始日・パターン)もそのまま引き継ぐ。
//
// 表示中の最後の日が束ねの最終日とは限らない(期間の外に続きがある)ので、後続日を
// 読んでから最終日を決める。
//
// 足す日に同じ注射が既にあれば、登録の前に確認を求める(別の端末で先に継続した場合も拾えるよう、
// 同じ束ねの注射も相手にする)。

interface InjectionContinueModalProps {
  patientId: string;
  /** 行の中で最後の日のオーダー。 */
  order: fhir4.ServiceRequest;
  medicationRequests: fhir4.MedicationRequest[];
  onClose: () => void;
}

export function InjectionContinueModal({
  patientId,
  order,
  medicationRequests,
  onClose,
}: InjectionContinueModalProps) {
  const later = useInjectionSeriesLater(order);
  const create = useCreatePrescription();
  const requester = useOrderContext();
  const defaultSetting = useDefaultOrderSetting(patientId);

  const series = useMemo(() => injectionSeriesOf(order), [order]);
  const last = useMemo(
    () => later.data?.at(-1) ?? { serviceRequest: order, medicationRequests },
    [later.data, order, medicationRequests],
  );
  const lastDay = injectionDayOf(last.serviceRequest);
  // 既定は束ねの最終日から 1 週間。最終日は後続日を読むまで決まらないので、触るまでは都度計算する。
  const [pickedEnd, setPickedEnd] = useState<string | null>(null);
  const endDate = pickedEnd ?? addDays(lastDay, 7);
  const dates = useMemo(
    () => (series && later.data ? injectionExtensionDates(series, lastDay, endDate) : []),
    [series, later.data, lastDay, endDate],
  );
  const values = useMemo(() => parseInjectionForm(last.serviceRequest, last.medicationRequests), [last]);
  const duplicate = useInjectionDuplicateAdvisories({
    patientId,
    from: dates[0] ?? "",
    to: dates[dates.length - 1] ?? "",
    rps: values.rps,
    dates,
  });
  const session = useAdvisorySession(duplicate.advisories, "injection");
  const [confirming, setConfirming] = useState(false);
  const unavailable = !series || dates.length === 0 || duplicate.isLoading || create.isPending;

  function handleContinue() {
    if (session.pending.length > 0) {
      setConfirming(true);
      return;
    }
    session.confirm([]);
    save();
  }

  function save() {
    if (!series || dates.length === 0) return;
    if (referenceId(last.serviceRequest.subject?.reference) !== patientId) return;
    const attribution = withOrderWard(requester, values.setting, defaultSetting);
    create.mutate(
      buildInjectionSeriesExtendBundle(values, patientId, attribution, series, dates),
      { onSuccess: onClose },
    );
  }

  const waiting = later.isLoading || !defaultSetting.ready;

  return (
    <Modal title="注射の継続" onClose={onClose}>
      <ErrorBanner error={later.error ?? duplicate.error ?? create.error} />
      {waiting ? (
        <p>読み込み中...</p>
      ) : (
        <>
          <div className="injection-continue">
            <label>
              終了日
              <input
                type="date"
                value={endDate}
                min={addDays(lastDay, 1)}
                onChange={(e) => setPickedEnd(e.target.value)}
              />
            </label>
            <span className="injection-continue__count">
              {dates.length > 0 ? `${dates[0]}〜${dates[dates.length - 1]} ${dates.length} 日分` : "追加なし"}
            </span>
          </div>
          <AdvisoryNotice advisories={session.advisories} />
          <div className="plain-text-modal__actions">
            <button type="button" onClick={onClose} disabled={create.isPending}>
              キャンセル
            </button>
            <button
              type="button"
              onClick={handleContinue}
              disabled={unavailable}
            >
              継続
            </button>
          </div>
        </>
      )}
      {confirming && (
        <AdvisoryConfirmModal
          advisories={session.pending}
          submitting={create.isPending}
          onConfirm={(overrides) => {
            session.confirm(overrides);
            setConfirming(false);
            save();
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </Modal>
  );
}
