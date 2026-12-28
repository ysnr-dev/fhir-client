import { useMemo, useState } from "react";
import { useCurrentPractitioner } from "../api/authQueries";
import { useNursingObservationsByManageNos } from "../api/masterQueries";
import {
  useClosePathway,
  useEncounter,
  usePathwayApplicationTree,
  usePathwayApplyGoal,
  usePathwayObservations,
} from "../api/queries";
import { DISCHARGED_STATUS } from "../fhir/encounterHelpers";
import { mealPointDisplay } from "../fhir/mealOrderHelpers";
import {
  CLOSING_TYPE_OPTIONS,
  buildPathwayCloseBundle,
  buildPathwayReopenBundle,
  closingTypeLabel,
  lacksStopReason,
  pathwayCloseValuesOf,
  pendingPathwayOutcomes,
  type PathwayClosingType,
} from "../fhir/pathwayCloseHelpers";
import {
  ACHIEVEMENT_OPTIONS,
  assessmentInputSpec,
  buildEvaluationState,
  buildPathwayEvaluationBundle,
  evaluationValuesOf,
  type Achievement,
} from "../fhir/pathwayEvaluationHelpers";
import {
  planPathwayContinuations,
  planPathwayOrderStops,
  type PathwayContinuation,
} from "../fhir/pathwayOrderStopHelpers";
import { pathwayStatusLabel } from "../fhir/pathwaySheetHelpers";
import type { PathwayVarianceReasonRef } from "../fhir/pathwayVarianceReasonHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { useOrderContext } from "../hooks/useOrderContext";
import { usePathwayVarianceNotice } from "../hooks/usePathwayVarianceNotice";
import { useValidationError } from "../hooks/useValidationError";
import { localDay, recordDateTimeOn } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { ORDER_SET_TYPE_LABELS } from "./orderSetRegistry";
import { PathwayVarianceReasonSelect } from "./PathwayVarianceReasonSelect";

// パスの終了・中止。パスシートの見出しから開き、適用の CarePlan と Goal、残ったオーダーの中止・終了、
// 未評価だったアウトカムの評価を 1 回で書く。終わったパスを開くと記録した内容が出て、「終了取消」で取り消せる。
// 設計は docs/clinical-pathway-design.md §7.5・§7.17。

/** 達成・未達成だけを選ばせる(どちらも選ばなければ未評価のまま)。 */
const CLOSING_ACHIEVEMENTS = ACHIEVEMENT_OPTIONS.filter((option) => option.code !== "3");

function continuationEndLabel(end: PathwayContinuation["end"]): string {
  if (!end) return "終了なし";
  return typeof end === "string" ? `〜${end}` : `〜${mealPointDisplay(end)}`;
}

interface PathwayClosePanelProps {
  patientId: string;
  applyId: string;
  onSaved: () => void;
}

export function PathwayClosePanel({ patientId, applyId, onSaved }: PathwayClosePanelProps) {
  const tree = usePathwayApplicationTree(applyId);
  const apply = tree.data?.carePlans.get(applyId);
  const applyIdentifier = tree.data?.application?.applyId ?? "";
  const goal = usePathwayApplyGoal(applyIdentifier || undefined);
  const observations = usePathwayObservations(patientId);
  const encounterId = tree.data?.application?.encounterId || undefined;
  const encounter = useEncounter(encounterId);
  const discharged = encounter.data?.status === DISCHARGED_STATUS;
  const variance = usePathwayVarianceNotice(patientId, tree.data?.application);
  const { practitionerId, practitioner } = useCurrentPractitioner();
  const orderContext = useOrderContext();
  const close = useClosePathway();
  const [validationError, setValidationError, validationErrorRef] = useValidationError();
  const [values, setValues] = useState(() => pathwayCloseValuesOf(undefined, undefined));
  // 保存済みの値は読み終えてから 1 度だけ入れる(入力中の値を後から上書きしない)。
  const [loaded, setLoaded] = useState(false);
  if (!loaded && apply && !goal.isPending && !encounter.isLoading) {
    const saved = pathwayCloseValuesOf(apply, goal.data ?? undefined);
    const dischargeDate = encounter.data?.period?.end;
    // 退院した後に締めるときは、退院日で終える。
    setValues(
      apply.status === "active" && discharged && dischargeDate ? { ...saved, endDate: localDay(dischargeDate) } : saved,
    );
    setLoaded(true);
  }
  // 残ったオーダーのチェック(オーダーの id → 止めるか)と、未評価のアウトカムに選んだ達成状態。触ったものだけ持つ。
  const [stopChecks, setStopChecks] = useState<Map<string, boolean>>(new Map());
  const [achievements, setAchievements] = useState<Map<string, Achievement>>(new Map());
  // 未達成にしたアウトカムの理由。
  const [varianceReasons, setVarianceReasons] = useState<Map<string, PathwayVarianceReasonRef | null>>(new Map());

  const evaluation = useMemo(
    () =>
      tree.data && observations.data
        ? buildEvaluationState(observations.data, tree.data.goals, [...tree.data.carePlans.values()])
        : null,
    [tree.data, observations.data],
  );
  const stops = useMemo(
    () =>
      tree.data?.application
        ? planPathwayOrderStops({ ...tree.data, application: tree.data.application }, values.endDate, { discharged })
        : [],
    [tree.data, values.endDate, discharged],
  );
  const selectedStops = stops.filter((stop) => !stop.blocked && (stopChecks.get(stop.order.id ?? "") ?? stop.checked));
  // 退院した患者の食事・安静度は続けない。
  const continuations =
    tree.data?.application && !discharged
      ? planPathwayContinuations({ ...tree.data, application: tree.data.application }, selectedStops, values.endDate)
      : [];
  const pending =
    tree.data?.application && evaluation ? pendingPathwayOutcomes(tree.data.application, evaluation, values.endDate) : [];
  const manageNos = useMemo(
    () =>
      (tree.data?.application?.events ?? []).flatMap((event) =>
        event.units.flatMap((unit) => unit.assessments.map((a) => a.nursingObservationManageNo).filter(Boolean)),
      ),
    [tree.data],
  );
  const masters = useNursingObservationsByManageNos(manageNos);

  if (tree.isPending || observations.isPending || encounter.isLoading) return <p>読み込み中...</p>;
  if (tree.error || !apply || !tree.data?.application || !observations.data) {
    return <ErrorBanner error={tree.error ?? observations.error} />;
  }
  const { application, carePlans, procedures, goals } = tree.data;
  const closed = apply.status === "completed" || apply.status === "revoked";

  /** 達成状態を選んだアウトカムの評価。記録日時は病日に合わせる(評価モーダルと同じ)。 */
  function evaluationEntries(): fhir4.BundleEntry[] {
    const performer =
      practitionerId && practitioner ? { practitionerId, display: practitionerDisplayName(practitioner) } : null;
    return pending.flatMap(({ event, unit }) => {
      const achievement = achievements.get(unit.id);
      const unitCarePlan = carePlans.get(unit.id);
      if (!achievement || !unitCarePlan) return [];
      const specs = new Map(
        unit.assessments.map((a) => [a.id, assessmentInputSpec(a.nursingObservationManageNo, masters.data)]),
      );
      return (
        buildPathwayEvaluationBundle(
          {
            patientId,
            unit,
            unitCarePlan,
            specs,
            procedures,
            goals,
            existing: evaluation,
            performer,
            department: orderContext,
            variance: variance.noticeFor(event),
          },
          {
            ...evaluationValuesOf(unit, evaluation, recordDateTimeOn(event.date)),
            achievement,
            varianceReason: varianceReasons.get(unit.id) ?? null,
          },
        ).entry ?? []
      );
    });
  }

  function handleSave() {
    if (!apply) return;
    if (!values.endDate) {
      setValidationError("終了日を入力してください");
      return;
    }
    if (lacksStopReason(values)) {
      setValidationError("中止の理由を入力してください");
      return;
    }
    setValidationError(null);
    const bundle = buildPathwayCloseBundle(
      { patientId, apply, applyId: applyIdentifier, goal: goal.data ?? undefined },
      values,
    );
    close.mutate(
      { bundle, evaluationEntries: evaluationEntries(), stops: selectedStops, continuations, endDate: values.endDate },
      { onSuccess: onSaved },
    );
  }

  function handleReopen() {
    if (!apply) return;
    setValidationError(null);
    const bundle = buildPathwayReopenBundle({
      patientId,
      apply,
      applyId: applyIdentifier,
      goal: goal.data ?? undefined,
    });
    close.mutate({ bundle }, { onSuccess: onSaved });
  }

  return (
    <div className="pathway-evaluate">
      {validationError && (
        <div className="error-banner" role="alert" ref={validationErrorRef}>
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}
      <ErrorBanner error={close.error ?? goal.error ?? encounter.error ?? masters.error ?? variance.error} />

      <div className="chemo-calendar__summary pathway-evaluate__head">
        <span className="pathway-sheet__name">{application.title}</span>
        <span>入院 {application.periodStart}</span>
        <span className={`regimen-status regimen-status--${apply.status === "active" ? "approved" : "retired"}`}>
          {pathwayStatusLabel(apply.status)}
        </span>
      </div>

      <fieldset className="regimen-apply__fields">
        <legend>区分</legend>
        <div className="pathway-evaluate__achievement" role="radiogroup" aria-label="終了区分">
          {CLOSING_TYPE_OPTIONS.map((option) => (
            <label key={option.code} className="pathway-apply__check">
              <input
                type="radio"
                name="pathway-closing"
                value={option.code}
                checked={values.closing === option.code}
                onChange={() => setValues((v) => ({ ...v, closing: option.code as PathwayClosingType }))}
              />
              {option.display}
              <span className="order-select__muted">{option.note}</span>
            </label>
          ))}
        </div>
        <div className="lab-order-item__fields">
          <label>
            終了日
            <input
              type="date"
              value={values.endDate}
              onChange={(e) => setValues((v) => ({ ...v, endDate: e.target.value }))}
            />
          </label>
        </div>
      </fieldset>

      {values.closing === "2" && (
        <fieldset className="regimen-apply__fields">
          <legend>中止理由</legend>
          <div className="lab-order-item__fields">
            <label>
              理由
              <PathwayVarianceReasonSelect
                value={values.varianceReason}
                onChange={(varianceReason) => setValues((v) => ({ ...v, varianceReason }))}
              />
            </label>
          </div>
          <textarea
            rows={2}
            aria-label="中止理由"
            value={values.reason}
            onChange={(e) => setValues((v) => ({ ...v, reason: e.target.value }))}
          />
        </fieldset>
      )}

      <fieldset className="regimen-apply__fields">
        <legend>総合評価</legend>
        <textarea
          rows={3}
          value={values.comment}
          onChange={(e) => setValues((v) => ({ ...v, comment: e.target.value }))}
        />
      </fieldset>

      {stops.length > 0 && (
        <fieldset className="regimen-apply__fields">
          <legend>残ったオーダー</legend>
          <div className="pathway-close__scroll">
            <table className="master-search__table pathway-close__table">
              <tbody>
                {stops.map((stop) => {
                  const id = stop.order.id ?? "";
                  return (
                    <tr key={id}>
                      <td>
                        <label className="pathway-close__check">
                          <input
                            type="checkbox"
                            disabled={stop.blocked}
                            checked={!stop.blocked && (stopChecks.get(id) ?? stop.checked)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setStopChecks((prev) => new Map(prev).set(id, checked));
                            }}
                          />
                          {stop.blocked ? "部門で中止" : stop.action === "end" ? "終了" : "中止"}
                        </label>
                      </td>
                      <td className="pathway-close__date">{stop.date || "日付未定"}</td>
                      <td>
                        <span className="pathway-task__template-label">{ORDER_SET_TYPE_LABELS[stop.kind]}</span>
                      </td>
                      <td className="pathway-close__name">{stop.taskName}</td>
                      <td className="pathway-close__status">{stop.progressLabel}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {continuations.length > 0 && (
            <ul className="pathway-apply__conditions pathway-schedule__list" aria-label="継続する食事・安静度">
              {continuations.map(({ order, kind, taskName, end }) => (
                <li key={order.id}>
                  <span className="pathway-task__template-label">継続</span> {ORDER_SET_TYPE_LABELS[kind]} {taskName}{" "}
                  {continuationEndLabel(end)}
                </li>
              ))}
            </ul>
          )}
        </fieldset>
      )}

      {pending.length > 0 && (
        <fieldset className="regimen-apply__fields">
          <legend>{`未評価のアウトカム ${pending.length}`}</legend>
          <div className="pathway-close__tools">
            <button
              type="button"
              className="rp-card__compact-button"
              onClick={() => setAchievements(new Map(pending.map(({ unit }) => [unit.id, "1"])))}
            >
              すべて達成
            </button>
            <button
              type="button"
              className="rp-card__compact-button"
              onClick={() => {
                setAchievements(new Map());
                setVarianceReasons(new Map());
              }}
              disabled={achievements.size === 0}
            >
              クリア
            </button>
          </div>
          <div className="pathway-close__scroll">
            <table className="master-search__table pathway-close__table">
              <tbody>
                {pending.map(({ event, unit }) => (
                  <tr key={unit.id}>
                    <td className="pathway-close__date">{`病日 ${event.elapsedDays}`}</td>
                    <td className="pathway-close__name">
                      {unit.critical && (
                        <span className="pathway-sheet__critical" title="重要アウトカム">
                          ★
                        </span>
                      )}
                      {unit.name}
                    </td>
                    <td>
                      <span className="pathway-close__choices" role="radiogroup" aria-label={`${unit.name} の達成状態`}>
                        {CLOSING_ACHIEVEMENTS.map((option) => (
                          <label key={option.code} className="pathway-close__check">
                            <input
                              type="radio"
                              name={`pathway-close-${unit.id}`}
                              checked={achievements.get(unit.id) === option.code}
                              onChange={() =>
                                setAchievements((prev) => new Map(prev).set(unit.id, option.code as Achievement))
                              }
                            />
                            {option.display}
                          </label>
                        ))}
                      </span>
                    </td>
                    <td>
                      {achievements.get(unit.id) === "2" && (
                        <PathwayVarianceReasonSelect
                          aria-label={`${unit.name} の理由`}
                          emptyLabel="理由"
                          value={varianceReasons.get(unit.id) ?? null}
                          onChange={(reason) => setVarianceReasons((prev) => new Map(prev).set(unit.id, reason))}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </fieldset>
      )}

      <div className="lab-order-item__actions">
        <button
          type="button"
          onClick={handleSave}
          disabled={close.isPending || goal.isPending || masters.isLoading || !variance.ready}
        >
          {close.isPending ? "保存中..." : closed ? "記録し直す" : closingTypeLabel(values.closing)}
        </button>
        {closed && (
          <button type="button" onClick={handleReopen} disabled={close.isPending}>
            終了取消
          </button>
        )}
      </div>
    </div>
  );
}
