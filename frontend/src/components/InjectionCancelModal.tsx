import {
  useInjectionSeriesLater,
  useUpdateInjectionTaskStatus,
} from "../api/queries";
import { injectionDayOf, injectionSeriesLabel } from "../fhir/injectionHelpers";
import { regimenOrderOf } from "../fhir/regimenOrderHelpers";
import {
  canCancelInjection,
  canRestoreInjection,
  injectionTaskStatus,
  type InjectionTaskStatus,
} from "../fhir/injectionTaskHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { InjectionPharmacyNote } from "./InjectionPharmacyNote";
import { Modal } from "./Modal";

// 注射の中止・中止取消。連日オーダーは後続日があるので、削除と同じく
// 「この日のみ / この日以降すべて」を選ばせる(「明日からやめる」が指示の形)。
// 実施済の注射は中止できない(判定は canCancelInjection。開いた日は呼ぶ側で出し分け、
// 後続日はここで除く)。中止取消の後続日は中止した日だけを戻す。

interface InjectionCancelModalProps {
  serviceRequest: fhir4.ServiceRequest;
  /** その日の薬剤。中止でオーダーと一緒に status を変える。 */
  medicationRequests: fhir4.MedicationRequest[];
  /** その日の進捗 Task。まだ無ければ undefined(依頼済)。 */
  task: fhir4.Task | undefined;
  /** 中止するのか、中止を取り消して依頼済に戻すのか。 */
  mode: "cancel" | "restore";
  onClose: () => void;
  onDone: () => void;
}

export function InjectionCancelModal({
  serviceRequest,
  medicationRequests,
  task,
  mode,
  onClose,
  onDone,
}: InjectionCancelModalProps) {
  const later = useInjectionSeriesLater(serviceRequest);
  const update = useUpdateInjectionTaskStatus();
  const canChange = mode === "cancel" ? canCancelInjection : canRestoreInjection;
  const laterTargets = (later.data ?? []).filter((target) => canChange(injectionTaskStatus(target.task)));
  const date = injectionDayOf(serviceRequest);
  const last = laterTargets[laterTargets.length - 1]?.serviceRequest;
  const lastDate = last ? injectionDayOf(last) : "";
  const seriesLabel = injectionSeriesLabel(serviceRequest);

  const status: InjectionTaskStatus = mode === "cancel" ? "cancelled" : "requested";
  // 「中止取消」をそのまま動詞に埋めると「注射を中止取消します」になるので、
  // 見出し・本文・ボタンの言い回しをモードごとに持つ。
  const words =
    mode === "cancel"
      ? {
          title: "注射の中止",
          body: (d: string) => `${d} の注射を中止します。`,
          one: "この日のみ中止",
          all: (n: number) => `この日以降 ${n} 日分中止`,
          only: "中止",
        }
      : {
          title: "注射の中止取消",
          body: (d: string) =>
            `${d} の注射の中止を取り消します(${regimenOrderOf(serviceRequest) ? "中止前の状態" : "依頼済"}に戻します)。`,
          one: "この日のみ取消",
          all: (n: number) => `この日以降 ${n} 日分取消`,
          only: "取消",
        };

  function run(withLater: boolean) {
    const targets = [{ serviceRequest, medicationRequests, task }, ...(withLater ? laterTargets : [])];
    update.mutate({ targets, status }, { onSuccess: onDone });
  }

  return (
    <Modal title={words.title} onClose={onClose}>
      <ErrorBanner error={later.error ?? update.error} />
      {later.isLoading ? (
        <p>読み込み中...</p>
      ) : (
        <>
          <p>
            {words.body(date)}
            {seriesLabel && <span className="injection-series-label">{seriesLabel}</span>}
          </p>
          {laterTargets.length > 0 && (
            <p className="injection-scope__note">
              {`この後に ${laterTargets.length} 日分(〜${lastDate})の同じオーダーがあります。`}
            </p>
          )}
          <InjectionPharmacyNote tasks={[task, ...laterTargets.map((target) => target.task)]} />
          <div className="plain-text-modal__actions">
            <button type="button" onClick={onClose} disabled={update.isPending}>
              キャンセル
            </button>
            <button type="button" onClick={() => run(false)} disabled={update.isPending}>
              {laterTargets.length > 0 ? words.one : words.only}
            </button>
            {laterTargets.length > 0 && (
              <button type="button" onClick={() => run(true)} disabled={update.isPending}>
                {words.all(laterTargets.length + 1)}
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
