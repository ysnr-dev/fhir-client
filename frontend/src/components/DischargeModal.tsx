import { useMemo, useState } from "react";
import {
  useBroughtMedTasks,
  usePatientBroughtMedications,
  usePatientRehabOrders,
  usePatientDialysisOrders,
  usePatientNutritionGuidanceOrders,
  usePatientMedicationGuidanceOrders,
  usePatientInjectionsFrom,
  usePatientNursingOrders,
  useDischargePathways,
  useDischargePatient,
  useDischargeSummaryFor,
  useDocumentDueTasks,
  useFacilitySettings,
  usePathwayObservations,
} from "../api/queries";
import { DEFAULT_DOCUMENT_REMINDER, dischargeSummaryDueEntry } from "../fhir/documentDueHelpers";
import {
  buildBroughtMedicationCloseEntries,
  summarizeBroughtMedication,
} from "../fhir/broughtMedicationHelpers";
import {
  broughtMedReviewEntry,
  buildBroughtMedReviewUpdate,
  isOpenBroughtMedReview,
} from "../fhir/broughtMedTaskHelpers";
import {
  DISCHARGE_DISPOSITION_OPTIONS,
  buildDischargedEncounter,
  encounterAdmissionDate,
  encounterDischargeDisposition,
  encounterPatientId,
  validateDischargeDate,
  withDischargeDisposition,
} from "../fhir/encounterHelpers";
import { buildDischargeSyncEntries, dischargeStopPoint } from "../fhir/mealEncounterSync";
import { mealPointDisplay } from "../fhir/mealOrderHelpers";
import { displayName } from "../fhir/patientHelpers";
import { rehabOrderNeedsStop, summarizeRehabOrder } from "../fhir/rehabOrderHelpers";
import { dialysisOrderNeedsStop, summarizeDialysisOrder } from "../fhir/dialysisOrderHelpers";
import {
  nutritionGuidanceOrderNeedsStop,
  summarizeNutritionGuidanceOrder,
} from "../fhir/nutritionGuidanceOrderHelpers";
import {
  medicationGuidanceOrderNeedsStop,
  summarizeMedicationGuidanceOrder,
} from "../fhir/medicationGuidanceOrderHelpers";
import { dischargeInjectionLines, injectionsAfterDischarge } from "../fhir/injectionDischargeHelpers";
import { nursingOrderNeedsStop, summarizeNursingOrder } from "../fhir/nursingOrderHelpers";
import {
  buildPathwayCloseBundle,
  CLOSING_TYPE_OPTIONS,
  emptyPathwayCloseValues,
  lacksStopReason,
  pendingPathwayOutcomes,
  type PathwayCloseValues,
  type PathwayClosingType,
} from "../fhir/pathwayCloseHelpers";
import { buildEvaluationState } from "../fhir/pathwayEvaluationHelpers";
import { pathwayStopsAtDischarge } from "../fhir/pathwayOrderStopHelpers";
import { useMealSyncContext } from "../hooks/useMealSyncContext";
import { nowDateTimeInput } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { MealSyncSummary } from "./MealSyncSummary";
import { Modal } from "./Modal";
import { PathwayOrderStopList } from "./PathwayOrderStopList";
import { PathwayVarianceReasonSelect } from "./PathwayVarianceReasonSelect";

// 退院。入院取消(誤登録)と違って退院日時を残すので、日時だけ聞く小さなモーダルにする。
//
// 食事オーダーは終了を書くまで続くので、退院で一緒に止める。どの食事まで出すかは
// 退院時刻と施設の食事提供時刻から決める(手で選ばせない)。退院予定で既に止めて
// いれば理由を「退院」に上書きする。退院取消で戻せるよう理由を残す。
//
// リハビリ・栄養指導・服薬指導のオーダーも同じ期間継続型なので一緒に止める。こちらは食事のような
// 時間帯を持たないので退院日をそのまま終了日にする。外来リハ・外来栄養指導に切り替えて
// 続けることもあるので、食事と別のチェックにして外せるようにしてある。
//
// 注射は 1 日 1 オーダーなので、退院の後に残る日を中止にする。化学療法の投与日は外来で続ける
// ことが多いので分けて出し、初めはチェックを入れない。
//
// 進行中のクリニカルパスは退院日で終了(または中止)にし、上の種別に入らないパスのオーダー(検査・処方など)も
// 退院の後に残るぶんを中止にする(docs/clinical-pathway-design.md §7.17)。

/** パスごとの終了・中止の区分と中止理由の入力。 */
type PathwayClosingDraft = Pick<PathwayCloseValues, "closing" | "varianceReason" | "reason">;

const DEFAULT_PATHWAY_CLOSING: PathwayClosingDraft = { closing: "1", varianceReason: null, reason: "" };

interface DischargeModalProps {
  encounter: fhir4.Encounter;
  patient?: fhir4.Patient;
  bedLabel: string;
  onClose: () => void;
}

export function DischargeModal({ encounter, patient, bedLabel, onClose }: DischargeModalProps) {
  const [dischargeAt, setDischargeAt] = useState(nowDateTimeInput);
  // 転帰(退院先)。任意。退院時サマリーの転帰欄と同じ場所(Encounter.hospitalization)に残る。
  const [disposition, setDisposition] = useState(() => encounterDischargeDisposition(encounter));
  const [validationError, setValidationError] = useState<string | null>(null);
  const [stopMeals, setStopMeals] = useState(true);
  const [stopRehab, setStopRehab] = useState(true);
  const discharge = useDischargePatient();

  const patientId = encounterPatientId(encounter);
  const meal = useMealSyncContext(encounter);
  const dischargeDate = dischargeAt.slice(0, 10);
  const mealEntries = useMemo(
    () => (dischargeAt ? buildDischargeSyncEntries(meal.ctx, dischargeAt, "discharge") : []),
    [meal.ctx, dischargeAt],
  );
  const stopPoint = dischargeAt ? dischargeStopPoint(meal.ctx, dischargeAt) : null;

  const rehabOrders = usePatientRehabOrders(patientId);
  const stoppingRehab = (rehabOrders.data ?? []).filter((sr) =>
    rehabOrderNeedsStop(sr, dischargeDate),
  );

  // 透析は入院のオーダーだけを打ち切る(外来の維持透析は退院後も続く)。
  const [stopDialysis, setStopDialysis] = useState(true);
  const dialysisOrders = usePatientDialysisOrders(patientId);
  const stoppingDialysis = (dialysisOrders.data ?? []).filter((sr) => dialysisOrderNeedsStop(sr, dischargeDate));

  const [stopNutritionGuidance, setStopNutritionGuidance] = useState(true);
  const nutritionGuidanceOrders = usePatientNutritionGuidanceOrders(patientId);
  const stoppingNutritionGuidance = (nutritionGuidanceOrders.data ?? []).filter((sr) =>
    nutritionGuidanceOrderNeedsStop(sr, dischargeDate),
  );

  const [stopMedicationGuidance, setStopMedicationGuidance] = useState(true);
  const medicationGuidanceOrders = usePatientMedicationGuidanceOrders(patientId);
  const stoppingMedicationGuidance = (medicationGuidanceOrders.data ?? []).filter((sr) =>
    medicationGuidanceOrderNeedsStop(sr, dischargeDate),
  );

  const [stopNursing, setStopNursing] = useState(true);
  const nursingOrders = usePatientNursingOrders(patientId);
  const stoppingNursing = (nursingOrders.data?.orders ?? []).filter((sr) =>
    nursingOrderNeedsStop(sr, dischargeDate),
  );

  const [stopInjections, setStopInjections] = useState(true);
  const [stopRegimenDays, setStopRegimenDays] = useState(false);
  const injectionOrders = usePatientInjectionsFrom(patientId, dischargeDate);
  const { injections: stoppingInjections, regimenDays: stoppingRegimenDays } = useMemo(
    () =>
      injectionOrders.data
        ? injectionsAfterDischarge(injectionOrders.data, dischargeAt)
        : { injections: [], regimenDays: [] },
    [injectionOrders.data, dischargeAt],
  );

  // 持参薬。継続中・休止中のものを退院で終了にし、閉じていない鑑別依頼は取り下げる。
  const [closeBrought, setCloseBrought] = useState(true);
  const broughtMedications = usePatientBroughtMedications(
    encounter.id ? patientId : undefined,
    encounter.id,
  );
  const { tasks: broughtTasks } = useBroughtMedTasks(encounter.id);
  const closingBrought = broughtMedications.statements.filter(
    (s) => s.status === "active" || s.status === "on-hold",
  );

  // 進行中のクリニカルパス。
  const [closePathways, setClosePathways] = useState(true);
  const [stopPathwayOrders, setStopPathwayOrders] = useState(true);
  const [pathwayClosings, setPathwayClosings] = useState<Map<string, PathwayClosingDraft>>(new Map());
  const pathways = useDischargePathways(patientId, encounter.id);
  const pathwayObservations = usePathwayObservations(pathways.trees.length > 0 ? patientId : undefined);
  const closingPathways = pathways.trees.flatMap((tree) => {
    const application = tree.application;
    const apply = application ? tree.carePlans.get(application.id) : undefined;
    if (!application || !apply) return [];
    const evaluation = pathwayObservations.data
      ? buildEvaluationState(pathwayObservations.data, tree.goals, [...tree.carePlans.values()])
      : null;
    return [
      {
        application,
        apply,
        pending: evaluation ? pendingPathwayOutcomes(application, evaluation, dischargeDate).length : 0,
        stops: pathwayStopsAtDischarge({ ...tree, application }, dischargeDate),
        draft: pathwayClosings.get(application.id) ?? DEFAULT_PATHWAY_CLOSING,
      },
    ];
  });
  const pathwayStops = closingPathways.flatMap((p) => p.stops);

  function setPathwayClosing(id: string, value: PathwayClosingDraft) {
    setPathwayClosings((prev) => new Map(prev).set(id, value));
  }

  // 退院時サマリーの督促。確定済みのサマリーが既にある入院と、未対応の督促がある入院には作らない。
  const facility = useFacilitySettings();
  const existingSummary = useDischargeSummaryFor(encounter.id);
  const dueTasks = useDocumentDueTasks(encounter.id);
  const summaryDone = Boolean(existingSummary.data && existingSummary.data.status !== "preliminary");
  const dueExists = (dueTasks.data ?? []).length > 0;

  function handleSubmit() {
    const error = validateDischargeDate(encounter, dischargeAt);
    if (error) {
      setValidationError(error);
      return;
    }
    if (closePathways && closingPathways.some((p) => lacksStopReason(p.draft))) {
      setValidationError("パスの中止の理由を入力してください");
      return;
    }
    setValidationError(null);
    const target = withDischargeDisposition(encounter, disposition);
    const dueEntry =
      summaryDone || dueExists || !patientId
        ? null
        : dischargeSummaryDueEntry(
            buildDischargedEncounter(target, dischargeAt),
            patientId,
            facility.data?.document_reminder ?? DEFAULT_DOCUMENT_REMINDER,
          );
    discharge.mutate(
      {
        encounter: target,
        dischargeAt,
        extraEntries: [
          ...(dueEntry ? [dueEntry] : []),
          ...(closePathways && patientId
            ? closingPathways.flatMap(
                ({ application, apply, draft }) =>
                  buildPathwayCloseBundle(
                    { patientId, apply, applyId: application.applyId, goal: undefined },
                    { ...emptyPathwayCloseValues(), ...draft, endDate: dischargeDate },
                  ).entry ?? [],
              )
            : []),
          ...(closeBrought
            ? [
                ...buildBroughtMedicationCloseEntries(closingBrought),
                ...broughtTasks
                  .filter(isOpenBroughtMedReview)
                  .map((task) => broughtMedReviewEntry(buildBroughtMedReviewUpdate(task, "cancelled"))),
              ]
            : []),
        ],
        mealEntries: stopMeals ? mealEntries : [],
        rehabOrders: stopRehab ? stoppingRehab : [],
        dialysisOrders: stopDialysis ? stoppingDialysis : [],
        nutritionGuidanceOrders: stopNutritionGuidance ? stoppingNutritionGuidance : [],
        medicationGuidanceOrders: stopMedicationGuidance ? stoppingMedicationGuidance : [],
        nursingOrders: stopNursing ? stoppingNursing : [],
        injections: stopInjections ? stoppingInjections : [],
        regimenDays: stopRegimenDays ? stoppingRegimenDays : [],
        pathwayStops: stopPathwayOrders ? pathwayStops : [],
      },
      { onSuccess: onClose },
    );
  }

  return (
    <Modal title="退院" onClose={onClose}>
      <ErrorBanner error={discharge.error} />
      <ErrorBanner error={meal.error} />
      <ErrorBanner error={rehabOrders.error} />
      <ErrorBanner error={dialysisOrders.error} />
      <ErrorBanner error={nutritionGuidanceOrders.error} />
      <ErrorBanner error={medicationGuidanceOrders.error} />
      <ErrorBanner error={nursingOrders.error} />
      <ErrorBanner error={injectionOrders.error} />
      <ErrorBanner error={pathways.error ?? pathwayObservations.error} />
      {validationError && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}

      <div className="walk-in">
        <div className="walk-in__patient">
          <span>{patient ? displayName(patient) : "(患者不明)"}</span>
          <span>{bedLabel}</span>
        </div>

        <div className="walk-in__fields">
          <label>
            入院日
            <input type="text" value={encounterAdmissionDate(encounter)} readOnly />
          </label>
          <label>
            退院日時(必須)
            <input
              type="datetime-local"
              value={dischargeAt}
              onChange={(e) => setDischargeAt(e.target.value)}
            />
          </label>
          <label>
            転帰
            <select value={disposition} onChange={(e) => setDisposition(e.target.value)}>
              <option value="">（未設定）</option>
              {DISCHARGE_DISPOSITION_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
            </select>
          </label>
        </div>

        <MealSyncSummary
          title={`食事オーダーを ${stopPoint ? mealPointDisplay(stopPoint) : ""}食までで終了する`}
          entries={mealEntries}
          orders={meal.ctx.orders}
          enabled={stopMeals}
          onToggle={setStopMeals}
        />

        {stoppingRehab.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={stopRehab}
                onChange={(e) => setStopRehab(e.target.checked)}
              />
              リハビリオーダーを退院日で終了する
            </label>
            <ul className="discharge__meal-list">
              {stoppingRehab.map((sr) => {
                const summary = summarizeRehabOrder(sr);
                return (
                  <li key={sr.id}>
                    {summary.diseaseCategoryShort} {summary.therapyTypesLabel}{" "}
                    {summary.periodLabel}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {stoppingDialysis.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={stopDialysis}
                onChange={(e) => setStopDialysis(e.target.checked)}
              />
              入院の透析オーダーを退院日で終了する
            </label>
            <ul className="discharge__meal-list">
              {stoppingDialysis.map((sr) => {
                const summary = summarizeDialysisOrder(sr);
                return (
                  <li key={sr.id}>
                    {[summary.modalityShort, summary.settingDisplay, summary.scheduleLabel, summary.periodLabel]
                      .filter(Boolean)
                      .join(" ")}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {stoppingNutritionGuidance.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={stopNutritionGuidance}
                onChange={(e) => setStopNutritionGuidance(e.target.checked)}
              />
              栄養指導オーダーを退院日で終了する
            </label>
            <ul className="discharge__meal-list">
              {stoppingNutritionGuidance.map((sr) => {
                const summary = summarizeNutritionGuidanceOrder(sr);
                return (
                  <li key={sr.id}>
                    {summary.formatShort} {summary.targetDisease} {summary.periodLabel}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {stoppingMedicationGuidance.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={stopMedicationGuidance}
                onChange={(e) => setStopMedicationGuidance(e.target.checked)}
              />
              服薬指導オーダーを退院日で終了する
            </label>
            <ul className="discharge__meal-list">
              {stoppingMedicationGuidance.map((sr) => {
                const summary = summarizeMedicationGuidanceOrder(sr);
                return (
                  <li key={sr.id}>
                    {summary.kindShort} {summary.conditionsLabel} {summary.periodLabel}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {stoppingNursing.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={stopNursing}
                onChange={(e) => setStopNursing(e.target.checked)}
              />
              看護指示を退院日で終了する
            </label>
            <ul className="discharge__meal-list">
              {stoppingNursing.map((sr) => {
                const summary = summarizeNursingOrder(sr);
                return (
                  <li key={sr.id}>
                    {summary.text}
                    {summary.frequency ? ` (${summary.frequency})` : ""}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {stoppingInjections.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={stopInjections}
                onChange={(e) => setStopInjections(e.target.checked)}
              />
              退院後の注射オーダーを中止する
            </label>
            <ul className="discharge__meal-list">
              {dischargeInjectionLines(stoppingInjections).map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        {stoppingRegimenDays.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={stopRegimenDays}
                onChange={(e) => setStopRegimenDays(e.target.checked)}
              />
              退院後の化学療法の投与日を中止する
            </label>
            <ul className="discharge__meal-list">
              {dischargeInjectionLines(stoppingRegimenDays).map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        {closingPathways.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={closePathways}
                onChange={(e) => setClosePathways(e.target.checked)}
              />
              クリニカルパスを退院日で終了する
            </label>
            <ul className="discharge__meal-list">
              {closingPathways.map(({ application, pending, draft }) => (
                <li key={application.id}>
                  <span className="discharge__pathway">
                    {application.title}
                    {pending > 0 && <span className="discharge__pathway-pending">{`未評価 ${pending}`}</span>}
                    <select
                      aria-label={`${application.title} の区分`}
                      value={draft.closing}
                      disabled={!closePathways}
                      onChange={(e) =>
                        setPathwayClosing(application.id, { ...draft, closing: e.target.value as PathwayClosingType })
                      }
                    >
                      {CLOSING_TYPE_OPTIONS.map((option) => (
                        <option key={option.code} value={option.code}>
                          {option.display}
                        </option>
                      ))}
                    </select>
                    {draft.closing === "2" && (
                      <>
                        <PathwayVarianceReasonSelect
                          aria-label={`${application.title} の中止理由`}
                          emptyLabel="理由"
                          value={draft.varianceReason}
                          disabled={!closePathways}
                          onChange={(varianceReason) => setPathwayClosing(application.id, { ...draft, varianceReason })}
                        />
                        <input
                          type="text"
                          aria-label="中止理由"
                          placeholder="中止理由"
                          value={draft.reason}
                          disabled={!closePathways}
                          onChange={(e) => setPathwayClosing(application.id, { ...draft, reason: e.target.value })}
                        />
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {pathwayStops.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={stopPathwayOrders}
                onChange={(e) => setStopPathwayOrders(e.target.checked)}
              />
              退院後に残るパスのオーダーを中止する
            </label>
            <PathwayOrderStopList stops={pathwayStops} />
          </div>
        )}

        {closingBrought.length > 0 && (
          <div className="discharge__meal">
            <label className="discharge__meal-toggle">
              <input
                type="checkbox"
                checked={closeBrought}
                onChange={(e) => setCloseBrought(e.target.checked)}
              />
              持参薬を退院で終了する
            </label>
            <ul className="discharge__meal-list">
              {closingBrought.map((statement) => (
                <li key={statement.id}>{summarizeBroughtMedication(statement).name}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="walk-in__actions">
          <button
            type="button"
            onClick={handleSubmit}
            disabled={
              discharge.isPending ||
              !meal.ready ||
              existingSummary.isLoading ||
              dueTasks.isLoading ||
              broughtMedications.isLoading ||
              // 打ち切る指示を読み切れていないまま退院させない(読めなかったぶんが有効なまま残る)。
              !rehabOrders.isSuccess ||
              !dialysisOrders.isSuccess ||
              !nutritionGuidanceOrders.isSuccess ||
              !medicationGuidanceOrders.isSuccess ||
              !nursingOrders.isSuccess ||
              !pathways.ready ||
              (dischargeDate !== "" && !injectionOrders.isSuccess)
            }
          >
            {discharge.isPending ? "退院処理中..." : "退院"}
          </button>
          <button type="button" onClick={onClose} disabled={discharge.isPending}>
            キャンセル
          </button>
        </div>
      </div>
    </Modal>
  );
}
