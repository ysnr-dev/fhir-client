import { useMemo, useState } from "react";
import {
  useCreatePrescription,
  useInjectionDayOrders,
  useInjectionSeriesLater,
  useOrderInquiryTasks,
  useUpdateInjection,
} from "../api/queries";
import { ErrorBanner } from "./ErrorBanner";
import { InjectionForm } from "./InjectionForm";
import { InjectionPharmacyNote } from "./InjectionPharmacyNote";
import type { ProblemRef } from "../fhir/conditionHelpers";
import {
  buildDoInjectionForm,
  buildInjectionBundle,
  buildInjectionSeriesUpdateBundle,
  buildInjectionUpdateBundle,
  injectionDayOf,
  injectionSeriesLabel,
  type InjectionDayTarget,
  emptyInjectionForm,
  type InjectionFormValues,
} from "../fhir/injectionHelpers";
import { injectionTasksByOrderId } from "../fhir/injectionTaskHelpers";
import { INJECTION_EDIT_LOCKED_MESSAGE, isInjectionProcedure } from "../fhir/injectionPerformHelpers";
import { orderRequester, withOrderWard } from "../fhir/orderHeader";
import { preserveRegimenStamp } from "../fhir/regimenOrderHelpers";
import { progressBuilderOf, progressOf, rxOrderChangeReleaseEntries } from "../fhir/rxInquiryHelpers";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { useOrderContext } from "../hooks/useOrderContext";
import { useInjectionInitialValues } from "../hooks/useInjectionInitialValues";
import { useDefaultOrderSetting } from "../hooks/useDefaultOrderSetting";

// 注射オーダーの登録・編集 UI。カルテ画面の右ペインから使う。
// 登録は処方と同じ transaction Bundle の POST なので mutation(useCreatePrescription)を共用する
// (無効化キーも ServiceRequest 検索で共通)。実施記録のある日は編集させない(削除と同じ)。

interface InjectionCreatePanelProps {
  patientId: string;
  /** DO(内容を流用して新規登録)する元の ServiceRequest id。 */
  sourceSrId?: string;
  defaultProblem?: ProblemRef;
  /** 期間の初期値(注射カレンダーで選んだ日)。無ければ今日。 */
  startDate?: string;
  endDate?: string;
  onSaved: () => void;
}

export function InjectionCreatePanel({
  patientId,
  sourceSrId,
  defaultProblem,
  startDate,
  endDate,
  onSaved,
}: InjectionCreatePanelProps) {
  const createInjection = useCreatePrescription();
  const source = useInjectionInitialValues(sourceSrId, patientId);
  // 入外区分の初期値は入院中なら「入院」。DO でも DO 元ではなくいまの状態に合わせる。
  const defaultSetting = useDefaultOrderSetting(patientId);
  // DO 元と入院かどうかの読み込み完了を待ってからフォームを描画する
  // (初期値は初回描画時のみ反映される)。
  const waiting = (sourceSrId && !source.ready) || !defaultSetting.ready;
  // DO も新しいオーダーなので、依頼元は DO 元ではなくヘッダーで選択中のものを使う。
  const requester = useOrderContext();

  const initialValues = useMemo(() => {
    const values = source.initialValues
      ? buildDoInjectionForm(source.initialValues, defaultSetting.setting)
      : emptyInjectionForm(defaultProblem ?? null, defaultSetting.setting);
    if (!startDate) return values;
    return { ...values, startDate, endDate: endDate && endDate > startDate ? endDate : startDate };
  }, [source.initialValues, defaultProblem, defaultSetting.setting, startDate, endDate]);

  function handleSubmit(values: InjectionFormValues) {
    // 新規オーダーには登録時点の入院病棟も焼き付ける(部門の一覧が入院を引き直さずに済む)。
    const attribution = withOrderWard(requester, values.setting, defaultSetting);
    createInjection.mutate(buildInjectionBundle(values, patientId, attribution), {
      onSuccess: onSaved,
    });
  }

  return (
    <>
      <ErrorBanner error={source.error} />

      {waiting ? (
        <p>読み込み中...</p>
      ) : (
        <InjectionForm
          patientId={patientId}
          initialValues={initialValues}
          substituteUnavailable={Boolean(source.initialValues)}
          onSubmit={handleSubmit}
          submitting={createInjection.isPending}
          submitError={createInjection.error}
        />
      )}
    </>
  );
}

interface InjectionEditPanelProps {
  patientId: string;
  srId: string;
  onSaved: () => void;
}

export function InjectionEditPanel({ patientId, srId, onSaved }: InjectionEditPanelProps) {
  const updateInjection = useUpdateInjection();
  // 反映範囲。連日オーダーで後続日があるときだけ「この日以降」を選べる。
  const [scope, setScope] = useState<"one" | "following">("one");

  const {
    serviceRequest: sr,
    medicationRequests: mrs,
    initialValues,
    ready,
    patientMismatch,
    error,
  } = useInjectionInitialValues(srId, patientId);
  // 後続日も、開いた時点の版に固定する(読み直した版で上書きしないため)。
  const later = useEditSnapshot(useInjectionSeriesLater(patientMismatch ? undefined : sr), sr?.id);
  const own = useEditSnapshot(useInjectionDayOrders([srId]), srId);
  const performed = (own.data?.procedures ?? []).some(
    (p) => isInjectionProcedure(p) && p.status !== "entered-in-error",
  );
  // 疑義照会に「処方を変更する」と回答したオーダーは、編集の保存で処方変更待ちを解く。
  const orderTasks = useOrderInquiryTasks(srId);
  const laterTargets = (later.data ?? []).filter((target) => !target.performed);
  const performedLaterCount = (later.data ?? []).length - laterTargets.length;

  function handleSubmit(values: InjectionFormValues) {
    // 別患者の注射を更新すると subject が URL の患者に書き換わってしまうので防ぐ。
    if (!sr || patientMismatch) return;
    // 依頼科・依頼医師は登録時のものを引き継ぐ(処方の編集と同じ考え方)。
    const requester = orderRequester(sr);
    const targets: InjectionDayTarget[] = [
      { serviceRequest: sr, medicationRequests: mrs },
      ...(scope === "following" ? laterTargets : []),
    ];
    const bundle =
      targets.length > 1
        ? buildInjectionSeriesUpdateBundle(values, patientId, targets, requester)
        : buildInjectionUpdateBundle(
            values,
            patientId,
            sr,
            mrs.map((mr) => mr.id).filter((id): id is string => Boolean(id)),
            requester,
          );
    // レジメンの日オーダーなら、フォームが持たないレジメンの印(拡張・requisition・投与量)を
    // 元のオーダーから写す。写さないと編集しただけで化学療法の暦から消える。
    updateInjection.mutate(
      {
        bundle: {
          ...bundle,
          entry: [
            ...preserveRegimenStamp(bundle.entry ?? [], sr, mrs),
            ...rxOrderChangeReleaseEntries(
              sr,
              progressOf("injection", orderTasks.tasks),
              progressBuilderOf("injection"),
            ),
          ],
        },
        srIds: targets.map((target) => target.serviceRequest.id).filter((id): id is string => Boolean(id)),
      },
      { onSuccess: onSaved },
    );
  }

  const seriesLabel = sr ? injectionSeriesLabel(sr) : "";

  return (
    <>
      <ErrorBanner error={error ?? later.error ?? own.error} />

      {!ready || later.isLoading || own.isLoading ? (
        <p>読み込み中...</p>
      ) : performed ? (
        <p className="patient-table__empty">{INJECTION_EDIT_LOCKED_MESSAGE}</p>
      ) : (
        sr &&
        initialValues && (
          <>
            {laterTargets.length > 0 && (
              <fieldset className="injection-scope">
                <legend>反映範囲</legend>
                <p className="injection-scope__note">
                  {seriesLabel || "連日オーダー"}
                  {`。この後に ${laterTargets.length} 日分(〜${
                    injectionDayOf(laterTargets[laterTargets.length - 1].serviceRequest)
                  })があります。`}
                  {performedLaterCount > 0 && `実施記録のある ${performedLaterCount} 日分は対象外です。`}
                </p>
                <label className="injection-scope__option">
                  <input
                    type="radio"
                    name="injection-scope"
                    checked={scope === "one"}
                    onChange={() => setScope("one")}
                  />
                  この日のみ
                </label>
                <label className="injection-scope__option">
                  <input
                    type="radio"
                    name="injection-scope"
                    checked={scope === "following"}
                    onChange={() => setScope("following")}
                  />
                  {`この日以降の ${laterTargets.length + 1} 日分すべて(注射日以外を同じ内容に書き換え)`}
                </label>
              </fieldset>
            )}
            <InjectionPharmacyNote
              tasks={[
                injectionTasksByOrderId(own.data?.tasks ?? []).get(srId),
                ...(scope === "following" ? laterTargets.map((target) => target.task) : []),
              ]}
            />
            <InjectionForm
              patientId={patientId}
              initialValues={initialValues}
              onSubmit={handleSubmit}
              submitting={updateInjection.isPending}
              submitError={updateInjection.error}
              submitLabel="更新"
              mode="edit"
              orderId={srId}
              seriesId={sr.requisition?.value}
            />
          </>
        )
      )}
    </>
  );
}
