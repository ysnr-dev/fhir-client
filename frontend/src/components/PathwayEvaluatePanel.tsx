import { useEffect, useMemo, useState } from "react";
import { useNursingObservationsByManageNos } from "../api/masterQueries";
import {
  useNursingPerformsOf,
  usePathwayApplicationTree,
  usePathwayObservations,
  useRecordPathwayEvaluation,
  useVitalFlowsheet,
} from "../api/queries";
import { useCurrentPractitioner } from "../api/authQueries";
import {
  ACHIEVEMENT_OPTIONS,
  SOAP_ITEMS,
  achievementLabel,
  assessmentCandidate,
  assessmentInputSpec,
  buildEvaluationState,
  buildPathwayEvaluationBundle,
  evaluationValuesOf,
  judgeAssessment,
  proposeAchievement,
  type Achievement,
  type EvaluationField,
  type EvaluationMode,
  type PathwayEvaluationValues,
} from "../fhir/pathwayEvaluationHelpers";
import {
  questionnaireResponsePlainText,
  type TemplateDraft,
} from "../fhir/questionnaireResponseHelpers";
import { eventDayStepLabel, taskCategoryLabel } from "../fhir/pathwayHelpers";
import {
  isOrderDrivenTask,
  nursingPerformDates,
  pathwayTaskPerformedOn,
} from "../fhir/pathwaySheetHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { useValidationError } from "../hooks/useValidationError";
import { dateTimeLabel, recordDateTimeOn, toDateTimeInputValue, toFhirDateTime } from "../lib/dates";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { usePathwayVarianceNotice } from "../hooks/usePathwayVarianceNotice";
import { useOrderContext } from "../hooks/useOrderContext";
import { ErrorBanner } from "./ErrorBanner";
import { ObservationInput } from "./NursingPerformModal";
import { PathwayVarianceReasonSelect } from "./PathwayVarianceReasonSelect";
import { TemplateEntryModal } from "./TemplateEntryModal";
import { TemplateTextField } from "./TemplateTextField";

// 「クリニカルパス(評価)」。パスシートのアウトカムのセルからモーダルで開き、その病日 × OAT ユニットの
// 観察項目の実績値・タスクの実施・アウトカムの達成状態(バリアンス)と記載を 1 回で記録する。
// 記載は SOAP と自由記載を選べ、欄ごとにテンプレートを結べる。
// 設計は docs/clinical-pathway-design.md §7.4。

interface PathwayEvaluatePanelProps {
  patientId: string;
  applyId: string;
  unitId: string;
  onSaved: () => void;
}

export function PathwayEvaluatePanel({ patientId, applyId, unitId, onSaved }: PathwayEvaluatePanelProps) {
  // 開いた時点の内容に固定する(窓に戻ったときの読み直しで書きかけを消さない)。
  const tree = useEditSnapshot(usePathwayApplicationTree(applyId), unitId);
  const observations = useEditSnapshot(usePathwayObservations(patientId), unitId);
  const nursingPerforms = useNursingPerformsOf(patientId);
  const performDates = useMemo(() => nursingPerformDates(nursingPerforms.data), [nursingPerforms.data]);
  const { practitionerId, practitioner } = useCurrentPractitioner();
  const orderContext = useOrderContext();
  const record = useRecordPathwayEvaluation();
  const variance = usePathwayVarianceNotice(patientId, tree.data?.application);
  const [validationError, setValidationError, validationErrorRef] = useValidationError();
  // テンプレート記入を開いている欄(S/O/A/P か自由記載)。
  const [templateTarget, setTemplateTarget] = useState<EvaluationField | null>(null);
  // 達成状態を人が選んだか。選ぶまでは実績値を基準に当てた提案を入れる(記録済みの達成状態は提案で変えない)。
  const [achievementTouched, setAchievementTouched] = useState(false);

  const found = useMemo(() => {
    const application = tree.data?.application;
    if (!application) return null;
    for (const event of application.events) {
      const unit = event.units.find((u) => u.id === unitId);
      if (unit) return { event, unit };
    }
    return null;
  }, [tree.data, unitId]);

  const evaluation =
    tree.data && observations.data
      ? buildEvaluationState(observations.data, tree.data.goals, [...tree.data.carePlans.values()])
      : null;

  const manageNos = useMemo(
    () => (found?.unit.assessments ?? []).map((a) => a.nursingObservationManageNo).filter(Boolean),
    [found],
  );
  const masters = useNursingObservationsByManageNos(manageNos);
  // 看護観察に結んだ観察項目の候補(その日の経過表の値)。
  const vitals = useVitalFlowsheet(patientId, found?.event.date ?? "", found?.event.date ?? "");
  const specs = useMemo(() => {
    const map = new Map<string, ReturnType<typeof assessmentInputSpec>>();
    for (const assessment of found?.unit.assessments ?? []) {
      map.set(assessment.id, assessmentInputSpec(assessment.nursingObservationManageNo, masters.data));
    }
    return map;
  }, [found, masters.data]);

  // 保存済みの評価が読めたら、その値をフォームに入れる(セルを切り替えたときも作り直す)。
  const [values, setValues] = useState<PathwayEvaluationValues | null>(null);
  const [loadedFor, setLoadedFor] = useState("");
  useEffect(() => {
    if (!found || !evaluation) return;
    if (loadedFor === unitId) return;
    const loaded = evaluationValuesOf(found.unit, evaluation, recordDateTimeOn(found.event.date));
    setValues(loaded);
    setAchievementTouched(Boolean(loaded.achievement));
    setLoadedFor(unitId);
  }, [found, evaluation, unitId, loadedFor]);

  if (tree.isLoading || observations.isLoading) return <p>読み込み中...</p>;
  if (!tree.data?.application || !observations.data) return <ErrorBanner error={tree.error ?? observations.error} />;
  if (!found || !values) return <p>この OAT ユニットは見つかりません。</p>;
  const { event, unit } = found;
  const unitCarePlan = tree.data.carePlans.get(unit.id);

  function update<K extends keyof PathwayEvaluationValues>(key: K, value: PathwayEvaluationValues[K]) {
    setValues((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  /** 実績値を直す。達成状態を選んでいなければ、基準に当てた提案を達成状態に入れる。 */
  function updateResults(results: Map<string, [string, string]>) {
    setValues((prev) => {
      if (!prev) return prev;
      const achievement = achievementTouched ? prev.achievement : proposeAchievement(unit, specs, results);
      return { ...prev, results, achievement };
    });
  }

  /** テンプレートの紐付けを外す(書いた文言は残して直接入力に戻す)。 */
  function clearTemplate(field: EvaluationField) {
    setValues((prev) => (prev ? { ...prev, templates: { ...prev.templates, [field]: null } } : prev));
  }

  /** テンプレート記入の反映。平文を欄に入れ、以後その欄はテンプレートからのみ直す。 */
  function applyTemplate(field: EvaluationField, draft: TemplateDraft) {
    const text = questionnaireResponsePlainText(draft.questionnaire, draft.response);
    setValues((prev) => {
      if (!prev) return prev;
      const binding = { responseId: prev.templates[field]?.responseId ?? null, draft };
      const templates = { ...prev.templates, [field]: binding };
      return field === "free"
        ? { ...prev, freeText: text, templates }
        : { ...prev, soap: { ...prev.soap, [field]: text }, templates };
    });
    setTemplateTarget(null);
  }

  function handleSave() {
    if (!values || !unitCarePlan || !variance.ready) return;
    if (!values.recordedAt) {
      setValidationError("記録日時を入力してください");
      return;
    }
    setValidationError(null);
    const bundle = buildPathwayEvaluationBundle(
      {
        patientId,
        unit,
        unitCarePlan,
        specs,
        procedures: tree.data?.procedures ?? new Map(),
        goals: tree.data?.goals,
        existing: evaluation,
        performer:
          practitionerId && practitioner
            ? { practitionerId, display: practitionerDisplayName(practitioner) }
            : null,
        department: orderContext,
        variance: variance.noticeFor(event),
      },
      values,
    );
    if ((bundle.entry ?? []).length === 0) {
      setValidationError("記録する内容がありません");
      return;
    }
    record.mutate(bundle, { onSuccess: onSaved });
  }

  const tasks = unit.assessments.flatMap((a) => a.tasks);
  const hasProperValue = unit.assessments.some((a) => a.name && a.properValue);
  // これまでの記録(新しい順)。同じ日の再評価を全部残す(設計 §7.16)。
  const history = [...(evaluation?.units.get(unit.id)?.history ?? [])].reverse();
  // 未達成(バリアンス)なのに記載が無い。止めはしないが、記録の前に気づけるように出す。
  const varianceUnwritten =
    values.achievement === "2" &&
    !(values.mode === "free" ? values.freeText.trim() : SOAP_ITEMS.some((i) => values.soap[i.code].trim()));

  return (
    <div className="pathway-evaluate">
      {validationError && (
        <div className="error-banner" role="alert" ref={validationErrorRef}>
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}
      <ErrorBanner error={record.error ?? masters.error ?? variance.error} />

      <div className="chemo-calendar__summary pathway-evaluate__head">
        <span className="pathway-sheet__name">{tree.data.application.title}</span>
        <span>
          病日 {event.elapsedDays} {eventDayStepLabel(event.elapsedDays, event.title, event.pathStep, event.pathStepName)} {event.date}
        </span>
      </div>
      <h4 className="pathway-evaluate__unit">
        {unit.critical && (
          <span className="pathway-sheet__critical" title="重要アウトカム">
            ★
          </span>
        )}
        {unit.name}
      </h4>

      {unit.assessments.some((a) => a.name) && (
        <fieldset className="regimen-apply__fields">
          <legend>観察項目</legend>
          <table className="master-search__table pathway-evaluate__rows">
            <tbody>
              {unit.assessments
                .filter((a) => a.name)
                .map((assessment) => (
                  <tr key={assessment.id}>
                    <th scope="row">{assessment.name}</th>
                    {hasProperValue && <td className="pathway-evaluate__proper">{assessment.properValue}</td>}
                    <td>
                      <ObservationInput
                        spec={specs.get(assessment.id) ?? { kind: "text" }}
                        values={values.results.get(assessment.id) ?? ["", ""]}
                        onChange={(index, value) => {
                          const next = new Map(values.results);
                          const current: [string, string] = [...(next.get(assessment.id) ?? ["", ""])] as [string, string];
                          current[index] = value;
                          next.set(assessment.id, current);
                          updateResults(next);
                        }}
                      />
                      <AssessmentJudgeMark
                        status={judgeAssessment(
                          assessment,
                          specs.get(assessment.id) ?? { kind: "text" },
                          values.results.get(assessment.id),
                        )}
                      />
                    </td>
                    <td className="pathway-day__candidate-cell">
                      {(() => {
                        const candidate = assessmentCandidate(
                          assessment.nursingObservationManageNo,
                          event.date,
                          vitals.data ?? [],
                        );
                        return candidate ? (
                          <button
                            type="button"
                            className="pathway-evaluate__candidate"
                            onClick={() => {
                              const next = new Map(values.results);
                              next.set(assessment.id, candidate.values);
                              updateResults(next);
                            }}
                          >
                            {candidate.label}
                          </button>
                        ) : null;
                      })()}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </fieldset>
      )}

      {tasks.length > 0 && (
        <fieldset className="regimen-apply__fields">
          <legend>タスク</legend>
          <ul className="pathway-apply__conditions">
            {tasks.map((task) => {
              const order = task.orderIds.map((id) => tree.data?.orders.get(id)).find(Boolean);
              // 看護指示を結んだ・オーダーが実施済みのタスクは、実施がオーダーの側で決まるのでここでは変えない。
              const orderDriven = isOrderDrivenTask(task, event.date, tree.data?.orders, tree.data?.orderProgress);
              const checked = orderDriven
                ? pathwayTaskPerformedOn(task, event.date, tree.data?.orders, performDates, tree.data?.orderProgress)
                : (values.tasksDone.get(task.id) ?? task.done);
              return (
                <li key={task.id}>
                  <label className="pathway-apply__check">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={orderDriven}
                      onChange={(e) => {
                        const next = new Map(values.tasksDone);
                        next.set(task.id, e.target.checked);
                        update("tasksDone", next);
                      }}
                    />
                    <span className="pathway-task__template-label">{taskCategoryLabel(task.categoryLv1, task.categoryLv2)}</span>
                    {task.name}
                    {order?.id && tree.data?.orderProgress.get(order.id) && (
                      <span className="lab-order-item__code">{tree.data.orderProgress.get(order.id)?.label}</span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}

      <fieldset className="regimen-apply__fields">
        <legend>アウトカム評価</legend>
        <div className="pathway-evaluate__achievement" role="radiogroup" aria-label="達成状態">
          {ACHIEVEMENT_OPTIONS.map((option) => (
            <label key={option.code} className="pathway-apply__check">
              <input
                type="radio"
                name="pathway-achievement"
                value={option.code}
                checked={values.achievement === option.code}
                onChange={() => {
                  setAchievementTouched(true);
                  update("achievement", option.code as Achievement);
                }}
              />
              {option.display}
            </label>
          ))}
          {!achievementTouched && values.achievement && <span className="pathway-evaluate__proposed">提案</span>}
        </div>
        {values.achievement === "2" && (
          <div className="lab-order-item__fields">
            <label>
              理由
              <PathwayVarianceReasonSelect
                value={values.varianceReason}
                onChange={(reason) => update("varianceReason", reason)}
              />
            </label>
          </div>
        )}
        <div className="pathway-evaluate__mode" role="radiogroup" aria-label="記載形式">
          <label className="pathway-apply__check">
            <input
              type="radio"
              name="pathway-evaluate-mode"
              checked={values.mode === "soap"}
              onChange={() => update("mode", "soap" as EvaluationMode)}
            />
            SOAP
          </label>
          <label className="pathway-apply__check">
            <input
              type="radio"
              name="pathway-evaluate-mode"
              checked={values.mode === "free"}
              onChange={() => update("mode", "free" as EvaluationMode)}
            />
            自由記載
          </label>
        </div>
        <div className="regimen-editor__texts">
          {values.mode === "soap" ? (
            SOAP_ITEMS.map((item) => (
              <TemplateTextField
                key={item.code}
                label={item.label}
                value={values.soap[item.code]}
                template={values.templates[item.code]}
                onChange={(text) => update("soap", { ...values.soap, [item.code]: text })}
                onOpenTemplate={() => setTemplateTarget(item.code)}
                onClearTemplate={() => clearTemplate(item.code)}
              />
            ))
          ) : (
            <TemplateTextField
              label="記載"
              value={values.freeText}
              template={values.templates.free}
              onChange={(text) => update("freeText", text)}
              onOpenTemplate={() => setTemplateTarget("free")}
              onClearTemplate={() => clearTemplate("free")}
            />
          )}
          <label>
            コメント
            <textarea rows={2} value={values.comment} onChange={(e) => update("comment", e.target.value)} />
          </label>
        </div>
        <div className="lab-order-item__fields">
          <label>
            記録日時
            <input
              type="datetime-local"
              value={toDateTimeInputValue(values.recordedAt)}
              onChange={(e) => update("recordedAt", e.target.value ? toFhirDateTime(e.target.value) : "")}
            />
          </label>
        </div>
        {history.length > 0 && (
          <table className="pathway-evaluate__history" aria-label="履歴">
            <tbody>
              {history.map((record) => {
                const writing =
                  record.mode === "free"
                    ? record.freeText
                    : SOAP_ITEMS.map((i) => record.soap[i.code])
                        .filter(Boolean)
                        .join(" / ");
                return (
                  <tr key={record.observation?.id ?? record.recordNo}>
                    <td>{record.recordNo} 回目</td>
                    <td>{dateTimeLabel(record.recordedAt)}</td>
                    <td>{achievementLabel(record.achievement)}</td>
                    <td>{record.varianceReason?.name}</td>
                    <td>{record.performerName}</td>
                    <td className="pathway-evaluate__history-text" title={writing || record.comment}>
                      {writing || record.comment}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </fieldset>

      <div className="lab-order-item__actions">
        {varianceUnwritten && (
          <span className="pathway-evaluate__notice" role="status">
            バリアンスの記載がありません
          </span>
        )}
        <button type="button" onClick={handleSave} disabled={record.isPending || !variance.ready}>
          {record.isPending ? "送信中..." : "記録"}
        </button>
      </div>

      {/* テンプレート記入。回答は評価と同じ transaction で保存する(評価を保存しなければ回答も残らない)。 */}
      {templateTarget && (
        <TemplateEntryModal
          patientId={patientId}
          draft={values.templates[templateTarget]?.draft ?? null}
          responseId={values.templates[templateTarget]?.responseId ?? null}
          onSubmit={(draft) => applyTemplate(templateTarget, draft)}
          onClose={() => setTemplateTarget(null)}
        />
      )}
    </div>
  );
}

/** 実績値を適正値の基準に当てた結果(○ 達成 / ✕ 未達成)。判定していなければ出さない。 */
export function AssessmentJudgeMark({ status }: { status: Achievement | null }) {
  if (status !== "1" && status !== "2") return null;
  return (
    <span
      className={`pathway-evaluate__judge pathway-evaluate__judge--${status}`}
      title={status === "1" ? "適正値の範囲内" : "適正値の範囲外"}
      aria-label={status === "1" ? "適正値の範囲内" : "適正値の範囲外"}
    >
      {status === "1" ? "○" : "✕"}
    </span>
  );
}
