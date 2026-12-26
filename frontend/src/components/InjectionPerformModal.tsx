import { useMemo, useState, type FormEvent } from "react";
import type { Medicine } from "../api/masterClient";
import { useCurrentPractitioner } from "../api/authQueries";
import {
  useInjectionVerificationSettings,
  useInsulinScaleInputs,
  useOrderInquiryTasks,
  usePatient,
  useRegisterInjectionPerform,
} from "../api/queries";
import { useLotRequiredCodes } from "../api/masterQueries";
import {
  groupInjectionByRp,
  injectionDayOf,
  injectionRoutesByRp,
  injectionUsageSummary,
} from "../fhir/injectionHelpers";
import {
  OUTCOME_OPTIONS,
  buildInjectionPerformBundle,
  buildInjectionPerformCorrectionBundle,
  emptyInjectionPerformForm,
  injectionPerformFormOf,
  ownGlucoseObservation,
  performTimeWarnings,
  withMedicineGiven,
  withSlotChoices,
  type InjectionPerformDisplay,
  type InjectionPerformFormValues,
  type InjectionPerformMedicineLine,
  type InjectionPerformOutcome,
  type InsulinMeasurement,
  type InsulinPerformContext,
  latestScaleMeasurement,
  recordedScaleMeasurement,
} from "../fhir/injectionPerformHelpers";
import {
  infusedMilliliters,
  infusionProblem,
  infusionSteps,
  millilitersLabel,
} from "../fhir/injectionInfusionHelpers";
import {
  assignInjectionSlots,
  defaultSlotChoice,
  defaultSlotChoices,
  isSlotFilled,
  isSlotRunning,
  type InjectionSlotChoice,
} from "../fhir/injectionSlotHelpers";
import {
  filledInsulinScaleRows,
  guideInsulinDose,
  guideInsulinDoseByRow,
  insulinScaleRowLabel,
  insulinScaleSummary,
  isMeasuredInsulinScaleKind,
  type MeasuredInsulinScaleKind,
} from "../fhir/insulinScaleHelpers";
import { isNursingOrderRunningOn } from "../fhir/nursingOrderHelpers";
import { clockTime, nowDateTimeInput, nowFhirDateTime } from "../lib/dates";
import { referenceIdOfType } from "../fhir/shared";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { duplicateLotIndexes } from "../fhir/lotNumberHelpers";
import { EMPTY_SCAN_STATE, skipReasonDisplay, type InjectionScanState } from "../fhir/injectionVerificationHelpers";
import { injectionDispenseComments, injectionTasksByOrderId } from "../fhir/injectionTaskHelpers";
import { InjectionDispenseNote } from "./InjectionDispenseNote";
import { InjectionConfirmerSelect } from "./InjectionConfirmerSelect";
import { InjectionVerifyStep } from "./InjectionVerifyStep";
import { unscopedAdvisories } from "../fhir/advisoryHelpers";
import { useInfusionRateAdvisories, type InfusionRateRp } from "../hooks/useInfusionRateAdvisories";
import { useInjectionDoubleCheck } from "../hooks/useInjectionDoubleCheck";
import { useInjectionMedicineSession } from "../hooks/useInjectionMedicineSession";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryInlineMarks, AdvisoryNotice } from "./AdvisoryNotice";
import { ErrorBanner } from "./ErrorBanner";
import { LotColumnHeading, LotNumberCell } from "./LotNumberCell";
import { MedicineSearchModal } from "./MedicineSearchModal";
import { Modal } from "./Modal";
import { RemoveRowButton } from "./RemoveRowButton";

// 注射の実施入力(施用の記録)。輸血(TransfusionPerformModal)と同じく、実施記録一式と
// Task の実施済を 1 つの transaction で登録する。
//
// 施用するのは病棟なので、カルテのカードから開く(注射ワークリストは別タスク)。
// 1 回の実施は RP ごとに「どの予定の枠の分か」を持つ(injectionSlotHelpers)。開いたときは
// 開始時刻にいちばん近い枠の RP だけを施用にし、枠を選び直すまでは開始時刻の変更に合わせて動く。
//
// オーダーと実施記録は開いた時点のものを持ち続け、登録の直前に読み直した内容と比べる
// (useRegisterInjectionPerform)。
//
// 初期表示はオーダーの薬剤をそのまま行にしたもの。実際に入れた量が違えば直し、
// 混注のうち一部を入れなかったなら「施用」を外す。オーダーに無い薬剤は RP ごとの
// 「医薬品追加」から足せる(注射は依頼時と実施時で内容が変わることが多い)。
// オーダーの行は消せない(施用しなかった記録として「施用」を外す)が、足した行は消せる。
//
// 足した薬剤は、オーダーの画面と同じ条件(アレルギーなど)で照合する(useInjectionMedicineSession)。
//
// target を渡すと、その実施記録の訂正になる。記録の内容から始め、照合は出さず、施用した人は変えない。
//
// 点滴は「投与中」で登録でき、終わったら finishing で開いて、終了時刻と入った量を記録する
// (そのあいだの速度変更・中断・再開は InjectionInfusionModal)。
//
// 施設設定でダブルチェックの対象にした薬を施用するときは、実施者とは別の確認者を必須にする。
//
// 施設設定で3点認証を有効にしていれば、入力の前に照合(InjectionVerifyStep)を出す。読めた RP だけを
// 施用にして入力へ進み、照合の結果は実施記録のハブに残す。注射バーコード実施の画面から開くときは
// そこで読んだ結果(initialScan)を持って照合から始め、施設設定に関わらず照合を記録する。

interface Props {
  order: fhir4.ServiceRequest;
  medicationRequests: fhir4.MedicationRequest[];
  /** 既にあるこのオーダーの実施記録。空いている枠の判定に使う。 */
  performs: InjectionPerformDisplay[];
  /** 一覧で押した行の開始時刻(時刻の無い行は空)。渡すとその枠を選んで開く。 */
  plannedTime?: string;
  /** 開く前に読んだ患者番号・RP バーコードの照合。渡すと照合を必須にする。 */
  initialScan?: InjectionScanState;
  /** 訂正する実施記録(performs のうちの 1 件)。 */
  target?: InjectionPerformDisplay;
  /** 投与中の target を終わらせる。結果を実施、終了時刻をいまにして開く。 */
  finishing?: boolean;
  onClose: () => void;
}

export function InjectionPerformModal({
  order: currentOrder,
  medicationRequests: currentMedicationRequests,
  performs: currentPerforms,
  plannedTime,
  initialScan,
  target: currentTarget,
  finishing = false,
  onClose,
}: Props) {
  const [{ order, medicationRequests, performs, target }] = useState({
    order: currentOrder,
    medicationRequests: currentMedicationRequests,
    performs: currentPerforms,
    target: currentTarget,
  });
  const register = useRegisterInjectionPerform();
  const { practitionerId, practitioner } = useCurrentPractitioner();
  const rps = groupInjectionByRp(medicationRequests);

  const [values, setValues] = useState<InjectionPerformFormValues>(() =>
    target
      ? {
          ...injectionPerformFormOf(target, medicationRequests, performs),
          ...(finishing ? { outcome: "completed" as const, endedAt: nowDateTimeInput() } : {}),
        }
      : emptyInjectionPerformForm(order, medicationRequests, performs, { plannedTime }),
  );
  const routes = useMemo(() => injectionRoutesByRp(medicationRequests), [medicationRequests]);
  const isDrip = (rpNumber: number) => routes.get(rpNumber)?.oneShot === false;
  // 開いたときの速度。変えた RP だけを投与速度の上限と比べる。
  const [openedRates] = useState(values.rates);
  // 終了では、つないでいる RP だけを出す。
  const [shownRps] = useState(() => (finishing ? rps.filter((rp) => values.slots[rp.rpNumber] !== "none") : rps));
  // 枠や薬剤の施用を選び直したか。選び直していなければ、枠は開始時刻に合わせて動かす。
  const [slotsTouched, setSlotsTouched] = useState(plannedTime !== undefined || target !== undefined);
  const [validationError, setValidationError] = useState<string | null>(null);
  // 医薬品検索を開いている RP。追加した行はその RP に属する。
  const [addingRp, setAddingRp] = useState<number | null>(null);

  const verificationSettings = useInjectionVerificationSettings();
  const verificationEnabled = !target && ((verificationSettings?.enabled ?? false) || initialScan !== undefined);
  // 照合と入力のどちらを出しているか。null のあいだは設定に従う(有効なら照合から)。
  const [stepChoice, setStepChoice] = useState<"verify" | "input" | null>(null);
  const step = stepChoice ?? (verificationEnabled ? "verify" : "input");
  const [scan, setScan] = useState<InjectionScanState>(initialScan ?? EMPTY_SCAN_STATE);

  // ロット番号を記録する薬(薬剤付加情報)。対象の薬が 1 つでもあればロットの列を出す。
  const lotCodes = useLotRequiredCodes(values.medicines.map((m) => m.code));
  const showLot = values.medicines.some((m) => lotCodes.has(m.code) || m.lotNumber);
  const duplicateLots = duplicateLotIndexes(values.medicines.map((m) => (m.skipped ? { code: "" } : m)));

  // 払出コメントは進捗の Task にある。開く画面によっては Task を読んでいないので、ここで引く。
  const { tasks } = useOrderInquiryTasks(order.id);
  const dispenseComments = injectionDispenseComments(injectionTasksByOrderId(tasks).get(order.id ?? ""));

  const orderDay = injectionDayOf(order);
  const assignment = assignInjectionSlots(
    medicationRequests,
    performs.filter((perform) => perform.id !== target?.id),
  );

  // スケールのインスリン。施用時刻の前後の血糖値・主食の摂取量から実施量を案内する
  // (フリースケールは行を選んでもらう)。
  const patientId = referenceIdOfType(order.subject?.reference, "Patient");
  const patient = usePatient(verificationEnabled ? patientId : undefined).data?.data;
  const day = values.startedAt.slice(0, 10);
  const scaleKinds = new Set(
    values.medicines
      .filter((m) => !m.skipped)
      .map((m) => m.insulinScale?.kind)
      .filter((kind) => kind !== undefined)
      .filter(isMeasuredInsulinScaleKind),
  );
  const insulinInputs = useInsulinScaleInputs(patientId, day, scaleKinds.size > 0);
  const scaleObservations = insulinInputs.data?.observations ?? [];
  // 訂正では、記録したときに使った測定値を使う。
  const recordOf = (kind: MeasuredInsulinScaleKind) =>
    (target && recordedScaleMeasurement(target, scaleObservations, kind)) ??
    latestScaleMeasurement(scaleObservations, kind, values.startedAt);
  const records = { glucose: recordOf("glucose"), meal: recordOf("meal") };
  const ownGlucose = target && ownGlucoseObservation(target, scaleObservations);

  /** 手で入れた値があればそれ、無ければ直近の記録。 */
  function measurementOf(kind: MeasuredInsulinScaleKind): InsulinMeasurement | null {
    const manual = kind === "glucose" ? values.glucose : values.mealPercent;
    if (manual !== null) {
      return manual.trim() !== "" && Number.isFinite(Number(manual)) ? { value: Number(manual) } : null;
    }
    const record = records[kind];
    return record ? { value: record.value, observationId: record.observationId } : null;
  }

  /** 実施記録に残す血糖値。訂正では、この実施入力で書いた値を書き換える。 */
  function glucoseOfPerform(): InsulinMeasurement | null {
    const measurement = measurementOf("glucose");
    return measurement && ownGlucose ? { ...measurement, own: ownGlucose } : measurement;
  }

  function guideOf(m: InjectionPerformMedicineLine) {
    const scale = m.insulinScale;
    if (!scale) return null;
    const base = m.orderedDose ?? null;
    if (!isMeasuredInsulinScaleKind(scale.kind)) return guideInsulinDoseByRow(scale, base, m.scaleRowIndex ?? null);
    return guideInsulinDose(scale, base, measurementOf(scale.kind)?.value ?? null);
  }

  /** 実施量。スケールの行は手で直していなければ案内量。 */
  function doseOf(m: InjectionPerformMedicineLine): string {
    if (!m.insulinScale || m.doseTouched) return m.dose;
    const guide = guideOf(m)?.dose;
    return guide == null ? "" : String(guide);
  }

  function differsFromGuide(m: InjectionPerformMedicineLine): boolean {
    const guide = guideOf(m)?.dose;
    return Boolean(m.insulinScale && m.doseTouched && guide != null && Number(m.dose) !== guide);
  }

  function measurementInputValue(kind: MeasuredInsulinScaleKind): string {
    const manual = kind === "glucose" ? values.glucose : values.mealPercent;
    if (manual !== null) return manual;
    const record = records[kind];
    return record ? String(record.value) : "";
  }

  // オーダーに無い薬の照合。訂正では、記録済みの薬は登録時に確認が済んでいる。
  const checkLines = useMemo(
    () =>
      values.medicines.map((m) => {
        const dose = Number(m.dose);
        return {
          rpNumber: m.rpNumber,
          medicine:
            m.medicine ??
            ({ medicine_code: m.code, yj_code: m.yjCode ?? null, name: m.name, unit_name: m.unit } as Medicine),
          dose: dose > 0 ? { daily: dose, single: dose, unit: m.unit } : null,
          changed: m.added && !m.administrationId && !m.skipped && values.outcome !== "not-done",
        };
      }),
    [values.medicines, values.outcome],
  );
  // ダブルチェックの対象の薬。訂正で求めるのは、訂正で施用に加えた薬だけ
  // (記録済みの施用に、あとから確認者を足させない)。
  const doubleCheck = useInjectionDoubleCheck(values.medicines);
  const needsConfirmer = (m: InjectionPerformMedicineLine, index: number) =>
    values.outcome !== "not-done" && !m.skipped && !m.administrationId && doubleCheck.matches[index];
  const confirmerRequired = values.medicines.some(needsConfirmer);
  const recordedConfirmer = target?.confirmerName ?? "";

  const changedRateRps = useMemo(
    () =>
      values.outcome === "not-done"
        ? []
        : [...routes].flatMap(([rpNumber, route]): InfusionRateRp[] => {
            const rate = Number(values.rates[rpNumber]);
            const given = values.medicines.flatMap((m, index) =>
              m.rpNumber === rpNumber && !m.skipped && Number(m.dose) > 0
                ? [{ medicine: checkLines[index].medicine, dose: Number(m.dose) }]
                : [],
            );
            const changed = !route.oneShot && rate > 0 && values.rates[rpNumber] !== openedRates[rpNumber];
            return changed && given.length > 0 ? [{ route, rate, medicines: given }] : [];
          }),
    [routes, values.outcome, values.rates, values.medicines, checkLines, openedRates],
  );
  const rateAdvisories = useInfusionRateAdvisories(patientId ?? "", changedRateRps);
  const { session, advisoriesOf, candidateCheck } = useInjectionMedicineSession(
    order,
    medicationRequests,
    checkLines,
    rateAdvisories,
  );
  const [confirming, setConfirming] = useState(false);

  function update<K extends keyof InjectionPerformFormValues>(
    key: K,
    value: InjectionPerformFormValues[K],
  ) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  function updateMedicine(index: number, patch: Partial<InjectionPerformMedicineLine>) {
    setValues((prev) => ({
      ...prev,
      medicines: prev.medicines.map((m, i) => (i === index ? { ...m, ...patch } : m)),
    }));
  }

  function updateStartedAt(startedAt: string) {
    setValues((prev) => {
      const next = { ...prev, startedAt };
      return slotsTouched || !startedAt
        ? next
        : withSlotChoices(next, defaultSlotChoices(assignment, orderDay, startedAt));
    });
  }

  function chooseSlot(rpNumber: number, choice: InjectionSlotChoice) {
    setSlotsTouched(true);
    setValues((prev) => withSlotChoices(prev, { [rpNumber]: choice }));
  }

  function toggleMedicine(index: number, given: boolean) {
    setSlotsTouched(true);
    setValues((prev) =>
      withMedicineGiven(
        prev,
        index,
        given,
        defaultSlotChoice(assignment, prev.medicines[index].rpNumber, orderDay, prev.startedAt),
      ),
    );
  }

  function addMedicine(rpNumber: number, medicine: Medicine) {
    setSlotsTouched(true);
    setValues((prev) => {
      // 同じ RP の行の後ろに足す(RP ごとに並べて出すため)。
      const lastIndex = prev.medicines.map((m) => m.rpNumber).lastIndexOf(rpNumber);
      const line: InjectionPerformMedicineLine = {
        medicationRequestId: "",
        rpNumber,
        orderInRp: prev.medicines.filter((m) => m.rpNumber === rpNumber).length + 1,
        code: medicine.medicine_code,
        yjCode: medicine.yj_code ?? undefined,
        name: medicine.name,
        medicine,
        dose: "",
        unit: medicine.unit_name ?? "",
        orderedDose: undefined,
        skipped: false,
        added: true,
      };
      const medicines = [...prev.medicines];
      medicines.splice(lastIndex + 1, 0, line);
      const choice =
        prev.slots[rpNumber] === "none"
          ? defaultSlotChoice(assignment, rpNumber, orderDay, prev.startedAt)
          : prev.slots[rpNumber];
      return { ...prev, medicines, slots: { ...prev.slots, [rpNumber]: choice } };
    });
    setAddingRp(null);
  }

  function removeMedicine(index: number) {
    setValues((prev) => {
      // 足した薬剤だけを施用にしていた RP は、消すと施用が無くなる。
      const next = withMedicineGiven(prev, index, false, "none");
      return { ...next, medicines: next.medicines.filter((_, i) => i !== index) };
    });
  }

  /**
   * 照合を終えて入力へ。読めなかった RP は施用しない にし、読めた RP は空いている枠を選ぶ
   * (前回の照合でも読めていた RP は、そのあとの選び直しを残す)。
   */
  function completeVerification() {
    const previous = values.verification?.rpNumbers ?? [];
    setSlotsTouched(true);
    setValues((prev) => {
      const choices = rps.flatMap(({ rpNumber }): [number, InjectionSlotChoice][] => {
        if (!scan.rpNumbers.includes(rpNumber)) return [[rpNumber, "none"]];
        if (previous.includes(rpNumber) || prev.slots[rpNumber] !== "none") return [];
        return [[rpNumber, defaultSlotChoice(assignment, rpNumber, orderDay, prev.startedAt)]];
      });
      return {
        ...withSlotChoices(prev, Object.fromEntries(choices)),
        verification: {
          status: "verified",
          patientMatched: true,
          performerFromLogin: true,
          rpNumbers: scan.rpNumbers,
          at: nowFhirDateTime(),
        },
      };
    });
    setStepChoice("input");
  }

  function skipVerification(reasonCode: string, reasonText: string) {
    setValues((prev) => ({
      ...prev,
      verification: {
        status: "skipped",
        patientMatched: scan.patient === "matched",
        performerFromLogin: practitionerId !== null,
        rpNumbers: scan.rpNumbers,
        reasonCode,
        reasonText,
        at: nowFhirDateTime(),
      },
    }));
    setStepChoice("input");
  }

  /** 投与経過のある記録の、終了までに入った量(mL)。実施量を決める目安に出す。 */
  function infusedOf(rpNumber: number): number | null {
    if (!target || !values.endedAt || values.outcome === "in-progress" || !isDrip(rpNumber)) return null;
    if (values.slots[rpNumber] === "none" || (!target.running && target.infusionEvents.length === 0)) return null;
    const period = {
      startedAt: values.startedAt,
      endedAt: values.endedAt,
      startRate: Number(values.rates[rpNumber]) || null,
      events: target.infusionEvents,
    };
    return infusedMilliliters(infusionSteps(period, values.endedAt));
  }

  const reasonRequired = values.outcome === "stopped" || values.outcome === "not-done";

  function validate(): string | null {
    if (verificationEnabled) {
      if (!values.verification) return "照合してください。";
      if (values.verification.status === "verified" && values.outcome !== "not-done") {
        const verified = values.verification.rpNumbers;
        const unverified = [
          ...new Set(values.medicines.filter((m) => !m.skipped && !verified.includes(m.rpNumber)).map((m) => m.rpNumber)),
        ];
        if (unverified.length > 0) {
          return `${unverified.map((rp) => `RP${rp}`).join("・")} は照合していません。照合に戻って読むか、スキップしてください。`;
        }
      }
    }
    if (!values.startedAt) return "開始時刻を入れてください。";
    const running = values.outcome === "in-progress";
    if (!running && values.endedAt && values.endedAt < values.startedAt) {
      return "終了時刻は開始時刻より後にしてください。";
    }
    if (target && target.infusionEvents.length > 0) {
      if (values.outcome === "not-done") return "速度変更などの記録があるため、実施せず にできません。";
      const problem = infusionProblem({
        startedAt: values.startedAt,
        endedAt: running ? "" : values.endedAt,
        events: target.infusionEvents,
      });
      if (problem) return problem;
    }
    if (Object.values(values.slots).every((choice) => choice === "none")) {
      return "どの予定の施用かを選んでください。";
    }
    if (running || target?.infusionEvents.length) {
      const rpNumbers = rps.map((rp) => rp.rpNumber).filter((rpNumber) => values.slots[rpNumber] !== "none");
      const oneShot = rpNumbers.filter((rpNumber) => !isDrip(rpNumber));
      if (oneShot.length > 0) {
        return `${oneShot.map((rp) => `RP${rp}`).join("・")} は点滴ではないため、投与中にできません。`;
      }
      if (target && rpNumbers.length > 1) return "投与経過のある記録は、RP を 1 つだけ選んでください。";
      if (scaleKinds.size > 0) return "スケールのインスリンは、投与中にできません。";
    }
    if (values.outcome !== "not-done") {
      const given = values.medicines.filter((m) => !m.skipped);
      if (scaleKinds.has("glucose") && !measurementOf("glucose")) return "血糖値を入れてください。";
      if (scaleKinds.has("meal") && !measurementOf("meal")) return "主食の摂取量を入れてください。";
      for (const m of given) {
        const dose = doseOf(m);
        if (m.insulinScale) {
          if (m.insulinScale.kind === "free" && m.scaleRowIndex == null) return `${m.name}: スケールを選んでください。`;
          if (dose === "" || Number(dose) < 0) return `${m.name}: 実施量を入れてください。`;
          if (differsFromGuide(m) && !m.doseReason?.trim()) return `${m.name}: 変更理由を入れてください。`;
          continue;
        }
        if (!dose || Number(dose) <= 0) return `${m.name}: 実施量を入れてください。`;
      }
      if (doubleCheck.isLoading) return "読み込み中です。もう一度押してください。";
      if (confirmerRequired && !values.confirmerId) return "確認者を選んでください。";
      if (duplicateLots.size > 0) return "同じ薬に同じロット番号が重なっています。";
    }
    if (reasonRequired && !values.reason.trim()) {
      return "途中で中止・実施せず の理由を入れてください。";
    }
    return null;
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const error = validate();
    setValidationError(error);
    if (error) return;
    const warnings = performTimeWarnings(orderDay, values, nowDateTimeInput());
    if (warnings.length > 0 && !window.confirm(`${warnings.join("\n")}\nこのまま登録しますか?`)) return;
    if (session.pending.length > 0) {
      setConfirming(true);
      return;
    }
    session.confirm([]);
    save();
  }

  function save() {
    const submitted: InjectionPerformFormValues = {
      ...values,
      ...(target
        ? {}
        : {
            performerId: practitionerId ?? "",
            performerName: practitioner ? practitionerDisplayName(practitioner) : "",
          }),
      // 確認者を選んだあとに対象の薬を外したときは残さない(記録済みの確認者は残す)。
      ...(confirmerRequired || recordedConfirmer ? {} : { confirmerId: "", confirmerName: "" }),
      medicines: values.medicines.map((m) => ({ ...m, dose: doseOf(m) })),
    };
    const insulin: InsulinPerformContext | undefined =
      scaleKinds.size > 0
        ? {
            glucose: scaleKinds.has("glucose") ? glucoseOfPerform() : null,
            meal: scaleKinds.has("meal") ? measurementOf("meal") : null,
            glucoseOrder: insulinInputs.data?.glucoseOrders.find((sr) => isNursingOrderRunningOn(sr, day)),
          }
        : undefined;
    register.mutate(
      {
        order,
        performs,
        target,
        buildBundle: (task) =>
          target
            ? buildInjectionPerformCorrectionBundle(
                submitted,
                order,
                medicationRequests,
                task,
                performs,
                target,
                insulin,
              )
            : buildInjectionPerformBundle(submitted, order, medicationRequests, task, performs, insulin),
      },
      { onSuccess: onClose },
    );
  }

  const title = finishing ? "注射の終了" : target ? "注射の実施訂正" : "注射の実施入力";

  if (verificationSettings === undefined && initialScan === undefined && !target) {
    return (
      <Modal title={title} onClose={onClose} className="modal--wide">
        <p className="order-select__muted">読み込み中...</p>
      </Modal>
    );
  }

  if (step === "verify") {
    return (
      <Modal title={title} onClose={onClose} className="modal--wide">
        <InjectionVerifyStep
          order={order}
          rps={rps}
          patient={patient}
          practitionerName={practitioner ? practitionerDisplayName(practitioner) : null}
          scan={scan}
          onScanChange={setScan}
          onComplete={completeVerification}
          onSkip={skipVerification}
        />
      </Modal>
    );
  }

  const verification = values.verification;

  return (
    <Modal title={title} onClose={onClose} className="modal--wide">
      <form className="transfusion-perform" onSubmit={handleSubmit}>
        {validationError && (
          <div className="error-banner" role="alert">
            <p className="error-banner__line error-banner__line--error">{validationError}</p>
          </div>
        )}
        <ErrorBanner error={register.error} />
        <AdvisoryNotice advisories={unscopedAdvisories(session.advisories)} />

        {verificationEnabled && (
          <p
            className={`injection-verify__summary${
              verification?.status === "skipped" ? " injection-verify__summary--skipped" : ""
            }`}
          >
            {!verification
              ? "照合: 未"
              : verification.status === "verified"
                ? `照合: 済(患者・${verification.rpNumbers.map((rp) => `RP${rp}`).join("・")})`
                : `照合: スキップ(${[skipReasonDisplay(verification.reasonCode ?? ""), verification.reasonText?.trim()]
                    .filter(Boolean)
                    .join(" ")})`}
            <button type="button" className="rp-card__compact-button" onClick={() => setStepChoice("verify")}>
              照合へ戻る
            </button>
          </p>
        )}

        <div className="lab-order-item__fields">
          <label>
            開始時刻 *
            <input
              type="datetime-local"
              value={values.startedAt}
              onChange={(e) => updateStartedAt(e.target.value)}
              required
            />
          </label>
          {values.outcome !== "in-progress" && (
            <label>
              終了時刻
              <input
                type="datetime-local"
                value={values.endedAt}
                onChange={(e) => update("endedAt", e.target.value)}
              />
            </label>
          )}
          <label>
            実施者
            <input
              type="text"
              value={(target ? values.performerName : practitioner && practitionerDisplayName(practitioner)) || "(未設定)"}
              readOnly
              disabled
            />
          </label>
          {recordedConfirmer ? (
            <label>
              確認者
              <input type="text" value={recordedConfirmer} readOnly disabled />
            </label>
          ) : (
            confirmerRequired && (
              <InjectionConfirmerSelect
                value={values.confirmerId}
                performerId={target ? values.performerId : (practitionerId ?? "")}
                onChange={(confirmerId, confirmerName) =>
                  setValues((prev) => ({ ...prev, confirmerId, confirmerName }))
                }
              />
            )
          )}
        </div>

        {/* どの予定の分の施用か。済んだ枠は選べない。 */}
        <section className="lab-order-item__section">
          <div className="lab-order-item__section-head">
            <h3>予定 *</h3>
          </div>
          <div className="lab-order-item__fields">
            {shownRps.map((rp) => (
              <label key={rp.rpNumber}>
                {`RP${rp.rpNumber}`}
                <select
                  value={values.slots[rp.rpNumber]}
                  onChange={(e) => chooseSlot(rp.rpNumber, e.target.value as InjectionSlotChoice)}
                >
                  {assignment.slots
                    .filter((slot) => slot.rpNumber === rp.rpNumber)
                    .map((slot, index) => (
                      <option key={index} value={`at:${slot.time}`} disabled={isSlotFilled(slot)}>
                        {`${slot.time || "時刻なし"}${isSlotRunning(slot) ? "(投与中)" : isSlotFilled(slot) ? "(済)" : ""}`}
                      </option>
                    ))}
                  <option value="extra">予定外</option>
                  <option value="none">施用しない</option>
                </select>
              </label>
            ))}
          </div>
        </section>

        <section className="lab-order-item__section">
          <div className="lab-order-item__section-head">
            <h3>結果 *</h3>
          </div>
          <div className="transfusion-order__chips" role="group" aria-label="実施の結果">
            {OUTCOME_OPTIONS.filter(
              ({ code }) => code !== "in-progress" || rps.some((rp) => isDrip(rp.rpNumber)),
            ).map((option) => {
              const selected = values.outcome === option.code;
              return (
                <button
                  key={option.code}
                  type="button"
                  aria-pressed={selected}
                  className={`transfusion-chip${selected ? " transfusion-chip--selected" : ""}`}
                  onClick={() => update("outcome", option.code as InjectionPerformOutcome)}
                >
                  {option.display}
                </button>
              );
            })}
          </div>
          {reasonRequired && (
            <label className="transfusion-perform__reaction-note">
              理由 *
              <input
                type="text"
                value={values.reason}
                onChange={(e) => update("reason", e.target.value)}
                placeholder="血管外漏出・患者拒否 など"
              />
            </label>
          )}
        </section>

        {values.outcome !== "not-done" && scaleKinds.size > 0 && (
          <div className="lab-order-item__fields insulin-perform__fields">
            {(["glucose", "meal"] as const)
              .filter((kind) => scaleKinds.has(kind))
              .map((kind) => {
                const manual = kind === "glucose" ? values.glucose : values.mealPercent;
                const record = records[kind];
                return (
                  <label key={kind}>
                    {kind === "glucose" ? "血糖値(mg/dL) *" : "主食の摂取量(%) *"}
                    <span className="insulin-perform__measure">
                      <input
                        type="number"
                        min={0}
                        step={kind === "glucose" ? 1 : 10}
                        value={measurementInputValue(kind)}
                        onChange={(e) => update(kind === "glucose" ? "glucose" : "mealPercent", e.target.value)}
                      />
                      {manual === null && record && (
                        <span className="order-select__muted">{`${clockTime(record.at)} 記録`}</span>
                      )}
                    </span>
                  </label>
                );
              })}
          </div>
        )}

        {values.outcome !== "not-done" &&
          shownRps.map((rp) => (
            <section className="lab-order-item__section" key={rp.rpNumber}>
              <div className="lab-order-item__section-head">
                <h3>{`RP${rp.rpNumber}`}</h3>
                <span className="order-select__muted">{injectionUsageSummary(rp)}</span>
                {isDrip(rp.rpNumber) && (
                  <label className="injection-perform__rate">
                    開始速度(mL/h)
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={values.rates[rp.rpNumber] ?? ""}
                      disabled={values.slots[rp.rpNumber] === "none"}
                      onChange={(e) => update("rates", { ...values.rates, [rp.rpNumber]: e.target.value })}
                    />
                  </label>
                )}
                {infusedOf(rp.rpNumber) !== null && (
                  <span className="order-select__muted">{`積算 ${millilitersLabel(infusedOf(rp.rpNumber)!)}`}</span>
                )}
                <button type="button" onClick={() => setAddingRp(rp.rpNumber)}>
                  医薬品追加
                </button>
              </div>
              <InjectionDispenseNote comment={dispenseComments.get(rp.rpNumber)} />
              <table className="rp-card__medicines rp-card__medicines--detail">
                <thead>
                  <tr>
                    <th>医薬品</th>
                    <th>オーダー量</th>
                    <th>実施量</th>
                    <th>単位</th>
                    {showLot && (
                      <th className="lot-number-column">
                        <LotColumnHeading
                          missing={values.medicines.some(
                            (m) =>
                              m.rpNumber === rp.rpNumber && !m.skipped && lotCodes.has(m.code) && !m.lotNumber?.trim(),
                          )}
                        />
                      </th>
                    )}
                    <th>施用</th>
                    <th className="rp-card__medicine-di"></th>
                  </tr>
                </thead>
                <tbody>
                  {values.medicines.map((m, index) =>
                    m.rpNumber !== rp.rpNumber ? null : (
                      <tr key={index} className={m.skipped ? "karte-card--dimmed" : undefined}>
                        <td>
                          {m.name}
                          {m.added && <span className="injection-perform__added">追加</span>}
                          {needsConfirmer(m, index) && (
                            <span className="medicine-caution medicine-caution--notice">ダブルチェック</span>
                          )}
                          <AdvisoryInlineMarks advisories={advisoriesOf(index)} />
                          {m.insulinScale && (
                            <span className="insulin-scale-summary">
                              {insulinScaleSummary(m.insulinScale, m.orderedDose)}
                            </span>
                          )}
                          {m.insulinScale?.kind === "free" && (
                            <label className="insulin-perform__reason">
                              スケール *
                              <select
                                className="insulin-perform__choice"
                                value={m.scaleRowIndex ?? ""}
                                disabled={m.skipped}
                                onChange={(e) =>
                                  updateMedicine(index, {
                                    scaleRowIndex: e.target.value === "" ? null : Number(e.target.value),
                                  })
                                }
                              >
                                <option value="">選択してください</option>
                                {filledInsulinScaleRows(m.insulinScale).map((row, rowIndex) => (
                                  <option key={rowIndex} value={rowIndex}>
                                    {`${insulinScaleRowLabel(row)} → ${
                                      guideInsulinDoseByRow(m.insulinScale!, m.orderedDose ?? null, rowIndex).dose ?? "-"
                                    }`}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          {differsFromGuide(m) && (
                            <label className="insulin-perform__reason">
                              変更理由 *
                              <input
                                type="text"
                                value={m.doseReason ?? ""}
                                onChange={(e) => updateMedicine(index, { doseReason: e.target.value })}
                              />
                            </label>
                          )}
                        </td>
                        <td>
                          {/* フリースケールは条件をスケールの選択に出しているので、ここは量だけ。 */}
                          {m.insulinScale?.kind === "free" ? (
                            (guideOf(m)?.dose ?? "-")
                          ) : m.insulinScale ? (
                            <InsulinGuide guide={guideOf(m)} />
                          ) : (
                            (m.orderedDose ?? "-")
                          )}
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={doseOf(m)}
                            disabled={m.skipped}
                            onChange={(e) => updateMedicine(index, { dose: e.target.value, doseTouched: true })}
                            className="injection-perform__dose"
                          />
                        </td>
                        <td>{m.unit || "-"}</td>
                        {showLot && (
                          <td className="lot-number-column">
                            <LotNumberCell
                              required={lotCodes.has(m.code) && !m.skipped}
                              value={m.lotNumber ?? ""}
                              medicineName={m.name}
                              disabled={m.skipped}
                              duplicate={duplicateLots.has(index)}
                              onChange={(lotNumber) => updateMedicine(index, { lotNumber })}
                            />
                          </td>
                        )}
                        <td className="injection-perform__given">
                          {/* 混注のうち入れなかった薬剤。外すと投与記録を作らない。
                              列見出しが「施用」なので、セルはチェックボックスだけ。 */}
                          <input
                            type="checkbox"
                            checked={!m.skipped}
                            aria-label={`${m.name} を施用した`}
                            onChange={(e) => toggleMedicine(index, e.target.checked)}
                          />
                        </td>
                        <td className="rp-card__medicine-di">
                          {/* 足した行だけ消せる。オーダーの行は「施用」を外して残す。 */}
                          {m.added && (
                            <RemoveRowButton title={`${m.name}を削除`} onClick={() => removeMedicine(index)} />
                          )}
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </section>
          ))}

        <div className="lab-order-item__fields">
          <label className="transfusion-perform__comment">
            実施コメント
            <textarea
              value={values.comment}
              onChange={(e) => update("comment", e.target.value)}
              rows={2}
            />
          </label>
        </div>

        <div className="lab-order-item__actions">
          <button type="submit" disabled={register.isPending}>
            {register.isPending ? "保存中..." : finishing ? "終了" : target ? "訂正" : "実施登録"}
          </button>
        </div>
      </form>
      {confirming && (
        <AdvisoryConfirmModal
          advisories={session.pending}
          submitting={register.isPending}
          onConfirm={(overrides) => {
            session.confirm(overrides);
            setConfirming(false);
            save();
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
      {addingRp != null && (
        <MedicineSearchModal
          // 注射薬(剤形区分4)を初期絞り込みにする(オーダー画面と同じ)。
          dosageForm="4"
          title={`RP${addingRp} に医薬品を追加`}
          candidateCheck={candidateCheck}
          onSelect={(medicine) => addMedicine(addingRp, medicine)}
          onClose={() => setAddingRp(null)}
        />
      )}
    </Modal>
  );
}

/** スケールの案内量(「151〜200 → 2」)。測定値が無い・どの幅にも入らなければ「-」。 */
function InsulinGuide({ guide }: { guide: ReturnType<typeof guideInsulinDose> | null }) {
  if (!guide?.row) return <>-</>;
  const note = guide.row.note.trim();
  return (
    <span className="insulin-perform__guide">
      {`${insulinScaleRowLabel(guide.row)} → ${guide.dose ?? "-"}`}
      {note && <span className="insulin-perform__guide-note">{note}</span>}
    </span>
  );
}
