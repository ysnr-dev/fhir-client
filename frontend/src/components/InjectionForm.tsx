import { makeFieldUpdater } from "../lib/form";
import { diffDays, today } from "../lib/dates";
import { Fragment, useId, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { lookupMedicineAttributes, searchMedicineDoseConversions, type Medicine } from "../api/masterClient";
import { advisoryOrderItemsOf } from "../fhir/advisoryRuleHelpers";
import { refreshProblemDisplay } from "../fhir/conditionHelpers";
import {
  CATEGORY_OPTIONS,
  DRIP_DEFAULT_ROUTE,
  INFUSION_HOURS_OPTIONS,
  LINE_OPTIONS,
  DAILY_SCHEDULE,
  DAY_OF_WEEK_OPTIONS,
  MAX_INJECTION_ORDERS,
  MAX_INJECTION_SPAN_DAYS,
  NO_INJECTION_DATE_MESSAGE,
  injectionDates,
  scheduleLabel,
  METHOD_OPTIONS,
  ROUTE_OPTIONS,
  SITE_OPTIONS,
  USAGE_TYPE_OPTIONS,
  defaultCategory,
  emptyInjectionForm,
  emptyInjectionRp,
  infusionDurationHours,
  infusionEndTime,
  infusionRate,
  injectionInfusion,
  injectionLineDose,
  methodForRoute,
  rpDoseTotal,
  type InjectionFormValues,
  type InjectionRpValues,
  type InjectionSchedule,
  type InjectionUsageType,
  type RpDoseTotal,
} from "../fhir/injectionHelpers";
import {
  SETTING_OPTIONS,
  emptyMedicineLine,
  type MedicineLineValues,
  type PrescriptionSetting,
} from "../fhir/prescriptionHelpers";
import { presetInjectionUsageType } from "../fhir/usageMapping";
import {
  INSULIN_UNIT,
  emptyInsulinScale,
  hasInsulinYakkoCode,
  isInsulinMedicine,
  validateInsulinScale,
  withInsulinUnit,
} from "../fhir/insulinScaleHelpers";
import { useInsulinScaleSets, useMedicineDoseFactors, useMedicineDoseUnits } from "../api/masterQueries";
import { substitutedFromLabel } from "../fhir/medicineSubstitutionHelpers";
import { useSubstituteOnOpen } from "../hooks/useSubstituteOnOpen";
import { switchDoseUnit } from "../fhir/doseConversionHelpers";
import { useBulkStartDate } from "../hooks/useBulkStartDate";
import { focusField, useFocusAfterRender } from "../hooks/useFocusAfterRender";
import { useProblemOptions } from "../hooks/useProblemOptions";
import { useValidationError } from "../hooks/useValidationError";
import type { ValidationFailure } from "../lib/validation";
import { ErrorBanner } from "./ErrorBanner";
import { OrderCommonComment } from "./OrderCommonComment";
import { shownValidationError, useFieldAlert } from "./FieldAlert";
import { DoseUnitSelect } from "./DoseUnitSelect";
import { InsulinScaleEditor } from "./InsulinScaleEditor";
import { FormularyMark, MedicineCautionMarks, useMedicationAdvisories } from "./MedicineWarnings";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryInlineMarks, AdvisoryNotice } from "./AdvisoryNotice";
import { advisoriesOfScope, unscopedAdvisories } from "../fhir/advisoryHelpers";
import { useAdvisoryRuleAdvisories } from "../hooks/useAdvisoryRuleAdvisories";
import { useAdvisorySession } from "../hooks/useAdvisorySession";
import { useInjectionDuplicateAdvisories } from "../hooks/useInjectionDuplicateAdvisories";
import { useOrderContext } from "../hooks/useOrderContext";
import { usePregnancyAdvisory } from "../hooks/usePatientStateAdvisories";
import { MedicineSearchModal } from "./MedicineSearchModal";
import { ProblemSelect } from "./ProblemSelect";
import { RowMenu } from "./RowMenu";
import { PillIcon } from "./icons/PillIcon";
import { TrashIcon } from "./icons/TrashIcon";

// 注射オーダーの入力フォーム。構成は処方(PrescriptionForm)に合わせ、用法だけ
// 注射固有の構造化項目(用法種別・投与経路・部位・手技・ライン・速度・開始時刻)にする。

interface InjectionFormProps {
  patientId: string;
  initialValues?: InjectionFormValues;
  onSubmit: (values: InjectionFormValues) => void;
  submitting: boolean;
  submitError?: unknown;
  submitLabel?: string;
  /** 編集(1 日分を直す)では投与日数を出さない。 */
  mode?: "create" | "edit";
  /**
   * オーダーセットの適用日。外から開始日をまとめて入れるときに渡す(値が変わった
   * ときだけ反映し、他の入力は保つ)。
   */
  bulkStartDate?: string;
  /**
   * オーダーセットの内容として入力する(既定は患者に出すオーダー)。患者と日付に
   * 依存する入力を出さず、その検証も外す。値そのものは既定値のまま残り、保存時に
   * サニタイザが落とす(fhir/orderSetHelpers.ts)。
   */
  setMode?: boolean;
  /** 送信ボタンを出さない(積んだフォームを外から一括 submit する画面で使う)。 */
  hideSubmit?: boolean;
  /** 編集中のオーダー(ServiceRequest.id)。重複投与の警告から自分自身を外すのに使う。 */
  orderId?: string;
  /** 編集中のオーダーの束ね(ServiceRequest.requisition の値)。同じ束ねの他の日を照合の相手から外す。 */
  seriesId?: string;
  /**
   * 開いたときに、注射日に使えない薬(採用中止日を迎えた薬・廃止日を過ぎた薬)を薬剤付加情報の代替薬に
   * 置き換える。DO とセットの展開で渡す。
   */
  substituteUnavailable?: boolean;
}

// added は「医薬品追加」で足した行を選んでいるとき。
type ModalState = { kind: "medicine"; rpIndex: number; medIndex: number; added?: boolean } | null;

// 期間とパターンから展開されるオーダー数。injectionDates は上限で打ち切るので、
// 「上限を超えている」と伝えるために打ち切らずに数え直す(上限 + 1 で止める)。
function countDates(start: string, end: string, schedule: InjectionSchedule): number {
  if (!start || !end || end < start) return 1;
  const span = Math.min(diffDays(start, end), MAX_INJECTION_SPAN_DAYS);
  let count = 0;
  for (let i = 0; i <= span; i++) {
    if (schedule.kind === "interval") {
      if (i % Math.max(Math.trunc(schedule.intervalDays) || 1, 1) !== 0) continue;
    } else if (schedule.kind === "weekly") {
      const [y, m, d] = start.split("-").map(Number);
      const date = new Date(y, m - 1, d + i);
      if (!schedule.days.includes(DAY_OF_WEEK_OPTIONS[(date.getDay() + 6) % 7].code)) continue;
    }
    count++;
    if (count > MAX_INJECTION_ORDERS) break;
  }
  return count;
}

// 総投与量。端数が出るのは濃度からの換算だけなので小数第 1 位まで出す。
/** 必須チェックで弾いた項目の鍵。ラベルの印(FieldAlert)の宛先になる。RP・医薬品ごとの項目は添字付き。 */
type InjectionField =
  | "startDate"
  | "endDate"
  | "intervalDays"
  | "weekdays"
  | "setting"
  | "category"
  | "rps"
  | `usageType:${number}`
  | `route:${number}`
  | `rate:${number}`
  | `times:${number}`
  | `medicines:${number}`
  | `medicine:${number}:${number}`
  | `dose:${number}:${number}`
  | `insulinScale:${number}:${number}`;

/**
 * 登録前の入力検証。落ちた項目を順に返す(先頭が登録時に出す文言)。
 * 共通項目はそれぞれ、RP は 1 つにつき最初の失敗だけを集める。登録時に弾くのと、
 * 弾いた項目が直されたかを表示側で見るのとで同じ規則を使う。
 */
function validationFailures(
  values: InjectionFormValues,
  context: {
    setMode: boolean;
    creating: boolean;
    /** 投与時間を選んでいる間は総投与量から計算した速度(換算マスタに依る)。 */
    effectiveRate: (rp: InjectionRpValues) => string;
  },
): ValidationFailure<InjectionField>[] {
  const failures: ValidationFailure<InjectionField>[] = [];
  const push = (field: InjectionField, message: string) => failures.push({ field, message });
  // セットの内容としての入力では日付・期間を持たない(適用時に入れる)。
  if (!context.setMode && !values.startDate) push("startDate", "注射日は必須です。");
  if (context.creating && !context.setMode) {
    if (!values.endDate) push("endDate", "終了日は必須です。");
    else if (values.endDate < values.startDate) push("endDate", "終了日は注射日以降にしてください。");
    else if (diffDays(values.startDate, values.endDate) > MAX_INJECTION_SPAN_DAYS) {
      push("endDate", `期間は${MAX_INJECTION_SPAN_DAYS}日までです。`);
    }
    if (values.schedule.kind === "interval") {
      const n = values.schedule.intervalDays;
      if (!Number.isInteger(n) || n < 2) push("intervalDays", "間隔は2以上の整数で入力してください。");
    }
    if (values.schedule.kind === "weekly" && values.schedule.days.length === 0) {
      push("weekdays", "曜日を1つ以上選択してください。");
    }
    // 展開数の上限を超えるときは、黙って打ち切らず期間を縮めてもらう。
    if (failures.length === 0) {
      const span = diffDays(values.startDate, values.endDate);
      const wanted = countDates(values.startDate, values.endDate, values.schedule);
      if (wanted === 0) push("weekdays", NO_INJECTION_DATE_MESSAGE);
      if (wanted > MAX_INJECTION_ORDERS) {
        push(
          "endDate",
          `一度に登録できるのは${MAX_INJECTION_ORDERS}件までです(いまの指定は${wanted}件${
            span > MAX_INJECTION_SPAN_DAYS ? "以上" : ""
          })。期間を短くしてください。`,
        );
      }
    }
  }
  if (!values.setting) push("setting", "入外区分は必須です。");
  if (!values.category) push("category", "注射区分は必須です。");
  if (values.rps.length === 0) push("rps", "RPを1件以上登録してください。");

  for (let i = 0; i < values.rps.length; i++) {
    const failure = rpValidationFailure(values.rps[i], i, context.effectiveRate);
    if (failure) failures.push(failure);
  }
  return failures;
}

function rpValidationFailure(
  rp: InjectionRpValues,
  i: number,
  effectiveRate: (rp: InjectionRpValues) => string,
): ValidationFailure<InjectionField> | null {
  const rpLabel = `RP${i + 1}`;
  if (!rp.usageType) return { field: `usageType:${i}`, message: `${rpLabel}: 用法種別を選択してください。` };
  if (!rp.routeCode) return { field: `route:${i}`, message: `${rpLabel}: 投与経路を選択してください。` };
  const rate = effectiveRate(rp);
  if (rp.usageType === "drip" && rate && Number(rate) <= 0) {
    return { field: `rate:${i}`, message: `${rpLabel}: 投与速度は正の数値で入力してください。` };
  }
  if (rp.usageType === "drip" && rp.infusionHours && !rate) {
    return {
      field: `rate:${i}`,
      message: `${rpLabel}: 総投与量を mL 換算できないため投与速度を計算できません。投与時間の選択を外して直接入力してください。`,
    };
  }
  if (rp.times.some((t) => !t.start)) {
    return {
      field: `times:${i}`,
      message: `${rpLabel}: 開始時刻が未入力の行があります。入力するか削除してください。`,
    };
  }
  if (rp.medicines.length === 0) {
    return { field: `medicines:${i}`, message: `${rpLabel}: 医薬品を1件以上登録してください。` };
  }
  for (let j = 0; j < rp.medicines.length; j++) {
    const med = rp.medicines[j];
    if (!med.medicine) {
      return { field: `medicine:${i}:${j}`, message: `${rpLabel}: 医薬品を選択してください。` };
    }
    if (med.insulinScale) {
      // スケールのみの指示は基本量を持たない(施行量はスケールで決まる)。
      if (med.dose && Number(med.dose) < 0) {
        return { field: `dose:${i}:${j}`, message: `${rpLabel}: 投与量は 0 以上で入力してください。` };
      }
      const scaleErrors = validateInsulinScale(med.insulinScale);
      if (scaleErrors.length) {
        return { field: `insulinScale:${i}:${j}`, message: `${rpLabel}: ${scaleErrors[0]}` };
      }
      continue;
    }
    if (!med.dose || Number(med.dose) <= 0) {
      return { field: `dose:${i}:${j}`, message: `${rpLabel}: 投与量を入力してください。` };
    }
  }
  return null;
}

/** 医薬品追加の前の検証。未選択の行があるうちは行を増やさない。 */
function findUnselectedMedicine(
  rp: InjectionRpValues,
  rpIndex: number,
): ValidationFailure<InjectionField> | null {
  const j = rp.medicines.findIndex((m) => !m.medicine);
  if (j < 0) return null;
  return {
    field: `medicine:${rpIndex}:${j}`,
    message: "医薬品が未選択のレコードがあります。選択してから追加してください。",
  };
}

function formatMl(ml: number): string {
  return (Math.round(ml * 10) / 10).toLocaleString();
}

/** インスリンの既定の投与経路(皮下)。 */
const INSULIN_ROUTE = "SC";

/**
 * 選んだ注射薬がインスリンか。薬効分類で当たりを付け、量を「単位」で出せる(換算行がある)ものだけ。
 * フォームの換算マップは選ぶ前の薬剤ぶんしか引いていないので、この薬剤の換算行を引き直す。
 */
async function isInsulinSelection(medicine: Medicine): Promise<boolean> {
  if (!hasInsulinYakkoCode(medicine)) return false;
  try {
    const result = await searchMedicineDoseConversions({ medicine_code: medicine.medicine_code, per: 100 });
    const factors = new Map(result.items.map((row) => [row.from_unit, Number(row.factor)]));
    return isInsulinMedicine(medicine, { factors: new Map([[medicine.medicine_code, factors]]), packUnits: new Map() });
  } catch {
    return false;
  }
}

/** 曜日指定に切り替えたときの初期選択(注射日の曜日)。 */
function defaultWeekday(date: string): string {
  if (!date) return DAY_OF_WEEK_OPTIONS[0].code;
  const [y, m, d] = date.split("-").map(Number);
  return DAY_OF_WEEK_OPTIONS[(new Date(y, m - 1, d).getDay() + 6) % 7].code;
}

export function InjectionForm({
  patientId,
  initialValues,
  onSubmit,
  submitting,
  submitError,
  submitLabel = "登録",
  mode = "create",
  bulkStartDate,
  setMode = false,
  hideSubmit = false,
  orderId,
  seriesId,
  substituteUnavailable = false,
}: InjectionFormProps) {
  const [values, setValues] = useState<InjectionFormValues>(initialValues ?? emptyInjectionForm);
  // 使えない薬の代替薬への置き換え。注射は院内で調剤するので採用中止日も見る。
  const substitution = useSubstituteOnOpen({
    enabled: substituteUnavailable,
    values,
    setValues,
    startDate: values.startDate,
    internal: true,
  });
  const [validationError, setValidationError, validationErrorRef, invalidField] =
    useValidationError<InjectionField>();
  const [modal, setModal] = useState<ModalState>(null);
  // キーボードだけで続けて入力できるよう、モーダルを閉じたら次に触る欄へ移す。
  const formId = useId();
  const doseInputId = (rpIndex: number, medIndex: number) => `${formId}-dose-${rpIndex}-${medIndex}`;
  const medicineButtonId = (rpIndex: number, medIndex: number) => `${formId}-medicine-${rpIndex}-${medIndex}`;
  const usageTypeSelectId = (rpIndex: number) => `${formId}-usage-type-${rpIndex}`;
  const focusAfterRender = useFocusAfterRender();
  const [usageCommentOpen, setUsageCommentOpen] = useState<boolean[]>(() =>
    (initialValues ?? emptyInjectionForm()).rps.map((rp) => Boolean(rp.usageComment)),
  );
  // 用法種別を手で選んだ RP。以降は医薬品を変えても自動で書き換えない
  // (保存済みの注射を開いた場合も、登録時の選択を勝手に変えないよう選択済み扱いにする)。
  const [usageTypeTouched, setUsageTypeTouched] = useState<boolean[]>(() =>
    (initialValues ?? emptyInjectionForm()).rps.map((rp) => Boolean(rp.usageType)),
  );

  const problemOptions = useProblemOptions(patientId);

  // 薬剤の安全性チェック(アレルギー・重複投与)。オーダーセットの内容入力では患者が
  // 決まらないので出さない。
  const checkedRps = useMemo(
    () =>
      values.rps.map((rp) => ({
        medicines: rp.medicines.map((m) => ({ medicine: m.medicine, dose: injectionLineDose(rp, m) })),
        infusion: injectionInfusion(rp),
      })),
    [values.rps],
  );
  const orderContext = useOrderContext();
  // 選んだ薬の警告と、医薬品を選ぶモーダルの候補の印は同じ条件で照合する。
  const medicationCheck = {
    patientId: setMode ? "" : patientId,
    startDate: values.startDate,
    // 編集は 1 日分(後続日は同じ束ねとして外す)。
    endDate: mode === "edit" ? values.startDate : values.endDate,
    orderKind: "injection" as const,
    excludeOrderId: orderId,
    excludeSeriesId: seriesId,
    dispensing: "internal" as const,
    departmentId: orderContext.departmentId,
  };
  const medicationAdvisories = useMedicationAdvisories({ ...medicationCheck, rps: checkedRps });
  const { startDate, endDate, schedule } = values;
  const orderDates = useMemo(
    () => (mode === "edit" ? [startDate] : injectionDates({ startDate, endDate, schedule })),
    [mode, startDate, endDate, schedule],
  );
  const { advisories: duplicateAdvisories } = useInjectionDuplicateAdvisories({
    patientId: medicationCheck.patientId,
    from: startDate,
    to: medicationCheck.endDate >= startDate ? medicationCheck.endDate : startDate,
    rps: values.rps,
    dates: orderDates,
    excludeOrderId: orderId,
  });
  const pregnancy = usePregnancyAdvisory(setMode ? "" : patientId);
  const orderItems = useMemo(() => advisoryOrderItemsOf(checkedRps), [checkedRps]);
  const ruleAdvisories = useAdvisoryRuleAdvisories(setMode ? "" : patientId, "injection", orderItems);
  const advisoryInput = useMemo(
    () => [...duplicateAdvisories, ...medicationAdvisories, ...pregnancy, ...ruleAdvisories],
    [duplicateAdvisories, medicationAdvisories, pregnancy, ruleAdvisories],
  );
  const session = useAdvisorySession(advisoryInput, "injection", !setMode);
  const [confirming, setConfirming] = useState(false);

  // 総投与量の計算に使う換算(製剤数・力価 → mL)と、単位の選択肢(力価・容量)。
  // フォーム上の全医薬品分をまとめて引く。
  const medicineCodes = values.rps.flatMap((rp) =>
    rp.medicines.map((m) => m.medicine?.medicine_code).filter((c): c is string => Boolean(c)),
  );
  const { data: conversions } = useMedicineDoseFactors(medicineCodes);
  const { data: doseUnits } = useMedicineDoseUnits(medicineCodes);

  // スケールの入力で選ぶ施設のスケールセット。インスリンの行があるときだけ引く。
  const hasInsulin = values.rps.some((rp) => rp.medicines.some((m) => isInsulinMedicine(m.medicine, conversions)));
  const scaleSets = useInsulinScaleSets(hasInsulin);

  function doseTotalOf(rp: InjectionRpValues): RpDoseTotal {
    return rpDoseTotal(rp.medicines, conversions);
  }

  // 投与時間を選んでいる間は投与速度を自動計算で埋める(直接入力は投与時間が空のときだけ)。
  function effectiveRate(rp: InjectionRpValues): string {
    return rp.infusionHours ? infusionRate(doseTotalOf(rp).ml, rp.infusionHours) : rp.rate;
  }

  /** その RP の 1 回ぶんの投与時間(h)。終了時刻の初期値に使う。 */
  function durationOf(rp: InjectionRpValues): number | undefined {
    if (rp.usageType !== "drip") return undefined;
    return infusionDurationHours(rp.infusionHours, doseTotalOf(rp).ml, effectiveRate(rp));
  }

  /** 開始時刻から自動で決まる終了時刻。決められなければ空。 */
  function autoEndOf(rp: InjectionRpValues, startTime: string): string {
    const hours = durationOf(rp);
    return hours === undefined ? "" : infusionEndTime(startTime, hours);
  }

  /**
   * 投与時間・投与速度・投与量を変えたときに、終了時刻を新しい値へ追従させる。
   * 自動で入れた値(変更前の条件での計算結果)のままの行だけを差し替え、
   * 手で直した終了時刻は残す。
   */
  function withRecalculatedEnds(before: InjectionRpValues, after: InjectionRpValues): InjectionRpValues {
    return {
      ...after,
      times: after.times.map((time, index) => {
        const previousAuto = autoEndOf(before, before.times[index]?.start ?? time.start);
        if (time.end && time.end !== previousAuto) return time;
        return { ...time, end: autoEndOf(after, time.start) };
      }),
    };
  }

  const update = makeFieldUpdater(setValues);

  // セット適用で注射日をまとめて入れる(終了日も handleStartDate の規則で追従する)。
  useBulkStartDate(bulkStartDate, (date) => handleStartDate(date));

  const weekdays = values.schedule.kind === "weekly" ? values.schedule.days : [];

  // 注射日を後ろにずらしたら終了日も連れて動かす(期間が逆転したままにしない)。
  function handleStartDate(date: string) {
    setValues((v) => ({
      ...v,
      startDate: date,
      endDate: !v.endDate || v.endDate < date ? date : v.endDate,
    }));
  }

  // パターンを変えたときは、そのパターンの既定値で入れ直す(隔日・曜日は未選択だと
  // 展開できないので、隔日は 2 日ごと、曜日は注射日の曜日を初期選択にする)。
  function handleScheduleKind(kind: InjectionSchedule["kind"]) {
    if (kind === "interval") update("schedule", { kind, intervalDays: 2 });
    else if (kind === "weekly") update("schedule", { kind, days: [defaultWeekday(values.startDate)] });
    else update("schedule", DAILY_SCHEDULE);
  }

  function toggleWeekday(code: string) {
    const next = weekdays.includes(code)
      ? weekdays.filter((c) => c !== code)
      : DAY_OF_WEEK_OPTIONS.filter((o) => o.code === code || weekdays.includes(o.code)).map(
          (o) => o.code,
        );
    update("schedule", { kind: "weekly", days: next });
  }

  const expansionNote = (() => {
    if (!values.startDate) return "";
    const dates = injectionDates(values);
    const count = countDates(values.startDate, values.endDate, values.schedule);
    if (count > MAX_INJECTION_ORDERS) {
      return `${scheduleLabel(values.schedule)}: ${MAX_INJECTION_ORDERS}件を超えます。期間を短くしてください。`;
    }
    if (count === 0 && weekdays.length > 0) return NO_INJECTION_DATE_MESSAGE;
    // 1 件だけ(単日)のときは注射日を見れば分かるので何も出さない。
    if (dates.length <= 1) return "";
    return `${scheduleLabel(values.schedule)}: ${dates[dates.length - 1]} まで ${dates.length} 件のオーダーを登録します(${dates
      .slice(0, 5)
      .map((d) => d.slice(5).replace("-", "/"))
      .join("、")}${dates.length > 5 ? "…" : ""})`;
  })();

  // 注射区分の選択肢は入外区分で変わるので選び直させる。外来のように選択肢が
  // 1 つしかないときは既定値を入れておく。
  function handleSettingChange(setting: PrescriptionSetting) {
    setValues((v) => ({ ...v, setting, category: defaultCategory(setting) }));
  }

  /** 投与時間の元になる項目。これらが変わったら終了時刻を計算し直す。 */
  const DURATION_KEYS = ["usageType", "rate", "infusionHours"] as const;

  function updateRp(rpIndex: number, patch: Partial<InjectionRpValues>) {
    const touchesDuration = DURATION_KEYS.some((key) => key in patch);
    setValues((v) => ({
      ...v,
      rps: v.rps.map((rp, i) => {
        if (i !== rpIndex) return rp;
        const next = { ...rp, ...patch };
        return touchesDuration ? withRecalculatedEnds(rp, next) : next;
      }),
    }));
  }

  function updateMedicine(rpIndex: number, medIndex: number, patch: Partial<MedicineLineValues>) {
    setValues((v) => ({
      ...v,
      rps: v.rps.map((rp, i) => {
        if (i !== rpIndex) return rp;
        // 投与量が変われば総投与量が変わり、投与時間(= 終了時刻)も動く。
        const next = {
          ...rp,
          medicines: rp.medicines.map((m, j) => (j === medIndex ? { ...m, ...patch } : m)),
        };
        return withRecalculatedEnds(rp, next);
      }),
    }));
  }

  // 用法種別の変更に伴う付随項目。ワンショットに投与速度は無いので値を落とし、点滴なら
  // 投与経路の既定(静脈内)を入れる。投与経路は選択済みなら上書きしないので、
  // 手で選んだ経路が医薬品の入れ替えで戻ることはない。
  function usageTypePatch(
    rp: InjectionRpValues,
    usageType: InjectionUsageType | "",
  ): Partial<InjectionRpValues> {
    // ワンショットは一瞬で終わるので、終了時刻も落とす。
    if (usageType !== "drip") {
      return {
        usageType,
        rate: "",
        infusionHours: "",
        times: rp.times.map((time) => ({ ...time, end: "" })),
      };
    }
    return { usageType, ...(rp.routeCode ? {} : { routeCode: DRIP_DEFAULT_ROUTE }) };
  }

  // 医薬品の増減・入れ替え。用法種別を手で選んでいない RP は、医薬品の包装から推定した
  // 既定値に追従させる(輸液を足せば点滴、外せばワンショットに戻る)。
  function updateRpMedicines(
    rpIndex: number,
    updater: (medicines: MedicineLineValues[]) => MedicineLineValues[],
  ) {
    const touched = usageTypeTouched[rpIndex];
    setValues((v) => ({
      ...v,
      rps: v.rps.map((rp, i) => {
        if (i !== rpIndex) return rp;
        const medicines = updater(rp.medicines);
        if (touched) return { ...rp, medicines };
        const preset = presetInjectionUsageType(medicines.map((m) => m.medicine));
        return withRecalculatedEnds(rp, { ...rp, medicines, ...usageTypePatch(rp, preset) });
      }),
    }));
  }

  function addRp() {
    setValues((v) => ({
      ...v,
      rps: [...v.rps, { ...emptyInjectionRp, startTimes: [], medicines: [{ ...emptyMedicineLine }] }],
    }));
    setUsageCommentOpen((open) => [...open, false]);
    setUsageTypeTouched((touched) => [...touched, false]);
    setModal({ kind: "medicine", rpIndex: values.rps.length, medIndex: 0 });
  }

  function removeRp(rpIndex: number) {
    setValues((v) => ({ ...v, rps: v.rps.filter((_, i) => i !== rpIndex) }));
    setUsageCommentOpen((open) => open.filter((_, i) => i !== rpIndex));
    setUsageTypeTouched((touched) => touched.filter((_, i) => i !== rpIndex));
  }

  function toggleUsageComment(rpIndex: number, open: boolean) {
    setUsageCommentOpen((prev) => prev.map((v, i) => (i === rpIndex ? open : v)));
    if (!open) updateRp(rpIndex, { usageComment: "" });
  }

  function addMedicine(rpIndex: number) {
    const rp = values.rps[rpIndex];
    const unselected = findUnselectedMedicine(rp, rpIndex);
    if (unselected) {
      setValidationError(unselected.message, unselected.field);
      return;
    }
    setValidationError(null);
    const newMedIndex = rp.medicines.length;
    setValues((v) => ({
      ...v,
      rps: v.rps.map((r, i) =>
        i === rpIndex ? { ...r, medicines: [...r.medicines, { ...emptyMedicineLine }] } : r,
      ),
    }));
    setModal({ kind: "medicine", rpIndex, medIndex: newMedIndex, added: true });
  }

  // 投与量欄の Enter で、次の医薬品の投与量欄へ移る。最後の医薬品なら医薬品を追加する。投与量が空のときと、
  // 医薬品を選んだ Enter の押しっぱなしでは進まない。
  function handleDoseKeyDown(e: KeyboardEvent<HTMLInputElement>, rpIndex: number, medIndex: number) {
    if (e.key !== "Enter" || e.repeat || e.nativeEvent.isComposing || !e.currentTarget.value) return;
    const { medicines } = values.rps[rpIndex];
    if (!medicines[medIndex].medicine) return;
    const next = medIndex + 1;
    if (next < medicines.length) focusField(doseInputId(rpIndex, next));
    else addMedicine(rpIndex);
  }

  // 薬を選ばずに閉じたら、選ぶために足した行を残さず、続きの用法種別へ移る。
  function closeMedicineModal() {
    if (modal?.kind !== "medicine") return;
    if (modal.added) {
      removeMedicine(modal.rpIndex, modal.medIndex);
      focusAfterRender(usageTypeSelectId(modal.rpIndex));
    } else {
      focusAfterRender(medicineButtonId(modal.rpIndex, modal.medIndex));
    }
    setModal(null);
  }

  function removeMedicine(rpIndex: number, medIndex: number) {
    updateRpMedicines(rpIndex, (medicines) => medicines.filter((_, j) => j !== medIndex));
  }

  async function handleMedicineSelect(selected: Medicine) {
    if (modal?.kind !== "medicine") return;
    const { rpIndex, medIndex } = modal;
    focusAfterRender(doseInputId(rpIndex, medIndex));
    setModal(null);
    const medicine = (await isInsulinSelection(selected)) ? withInsulinUnit(selected) : selected;
    const insulin = medicine.unit_name === INSULIN_UNIT;
    updateRpMedicines(rpIndex, (medicines) =>
      medicines.map((m, j) =>
        j === medIndex
          ? { ...m, medicine, potency: false, substitutedFrom: undefined, ...(insulin ? {} : { insulinScale: null }) }
          : m,
      ),
    );
    // インスリンは皮下注。経路を選んでいなければ既定にする(手で選んだ経路は変えない)。
    if (insulin && !values.rps[rpIndex]?.routeCode) {
      updateRp(rpIndex, { routeCode: INSULIN_ROUTE, methodCode: methodForRoute(INSULIN_ROUTE, "") });
    }
    // 用量の初期値(薬剤付加情報。薬価算定単位での 1 回量)を空の用量欄に入れる。インスリンは単位が違うので入れない。
    // 読んでいる間に行が変わっていたら何もしない。
    if (insulin) return;
    // 初期値は入力の補助なので、読めなければ入れないだけにする。
    const defaultDose = await lookupMedicineAttributes([medicine.medicine_code])
      .then((flags) => flags.get(medicine.medicine_code)?.default_dose)
      .catch(() => null);
    if (!defaultDose) return;
    updateRpMedicines(rpIndex, (medicines) =>
      medicines.map((m, j) =>
        j === medIndex && m.medicine?.medicine_code === medicine.medicine_code && !m.dose && !m.potency
          ? { ...m, dose: String(defaultDose) }
          : m,
      ),
    );
  }

  function addTime(rpIndex: number) {
    updateRp(rpIndex, { times: [...values.rps[rpIndex].times, { start: "", end: "" }] });
  }

  /** 開始時刻。自動で入れた終了時刻はいっしょに動かし、手で直したものは残す。 */
  function updateStartTime(rpIndex: number, timeIndex: number, value: string) {
    const rp = values.rps[rpIndex];
    updateRp(rpIndex, {
      times: rp.times.map((time, i) => {
        if (i !== timeIndex) return time;
        const wasAuto = !time.end || time.end === autoEndOf(rp, time.start);
        return { start: value, end: wasAuto ? autoEndOf(rp, value) : time.end };
      }),
    });
  }

  function updateEndTime(rpIndex: number, timeIndex: number, value: string) {
    updateRp(rpIndex, {
      times: values.rps[rpIndex].times.map((time, i) =>
        i === timeIndex ? { ...time, end: value } : time,
      ),
    });
  }

  function removeTime(rpIndex: number, timeIndex: number) {
    updateRp(rpIndex, {
      times: values.rps[rpIndex].times.filter((_, i) => i !== timeIndex),
    });
  }

  // 今の入力で落ちる項目。登録時は先頭で弾き、弾いた項目が直されたら(同じ項目が
  // 落ちなくなったら)バナーと印を消す。投与速度は換算マスタに依るので関数で渡す
  // (描画ごとに作り直す関数なので memo はしない。規則は RP を一巡するだけで軽い)。
  const failures = validationFailures(values, {
    setMode,
    creating: mode === "create",
    effectiveRate,
  });
  const liveFailure = failures.find((f) => f.field === invalidField) ?? failures[0] ?? null;
  const shownError = shownValidationError(validationError, invalidField, liveFailure);
  const fieldAlert = useFieldAlert<InjectionField>(invalidField, shownError);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const failure = failures[0];
    if (failure) {
      setValidationError(failure.message, failure.field);
      return;
    }
    if (session.blocked.length > 0) {
      setValidationError(session.blocked.map((advisory) => advisory.message).join(" / "));
      return;
    }
    // 代替薬を引いている間は登録しない(置き換える前の薬で登録させない)。
    if (substitution.checking) {
      setValidationError("代替薬を確認しています。少し待ってから登録してください");
      return;
    }
    setValidationError(null);
    // 確認を要する警告があれば理由を選んでから登録する。
    if (session.pending.length > 0) {
      setConfirming(true);
      return;
    }
    session.confirm([]);
    save();
  }

  function save() {
    // 投与時間から計算した投与速度を確定値として保存する(投与時間そのものは保存しない)。
    onSubmit({
      ...values,
      problem: refreshProblemDisplay(values.problem, problemOptions),
      rps: values.rps.map((rp) => ({ ...rp, rate: effectiveRate(rp) })),
    });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    // input 上での Enter による暗黙の form submit を抑止する(処方フォームと同じ)。
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
    }
  }

  return (
    <form className="prescription-form" onSubmit={handleSubmit} onKeyDown={handleKeyDown}>
      {shownError && (
        <div className="error-banner" role="alert" ref={validationErrorRef}>
          <p className="error-banner__line error-banner__line--error">{shownError}</p>
        </div>
      )}
      <ErrorBanner error={submitError} reveal />
      <ErrorBanner error={substitution.error} />
      <AdvisoryNotice advisories={unscopedAdvisories(session.advisories)} />

      <fieldset>
        <legend>注射共通</legend>
        {!setMode && (
          <label>
            対象プロブレム
            <ProblemSelect
              value={values.problem}
              options={problemOptions}
              onChange={(problem) => update("problem", problem)}
            />
          </label>
        )}
        <label className={fieldAlert.className("setting")}>
          {fieldAlert.label("setting", "入外区分")}
          <select
            className="select--placeholder"
            value={values.setting}
            onChange={(e) => handleSettingChange(e.target.value as PrescriptionSetting)}
          >
            <option value="" disabled hidden>
              選択
            </option>
            {SETTING_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        <label className={fieldAlert.className("category")}>
          {fieldAlert.label("category", "注射区分")}
          <select
            className="select--placeholder"
            value={values.category}
            onChange={(e) => update("category", e.target.value)}
          >
            <option value="" disabled hidden>
              選択
            </option>
            {values.setting &&
              CATEGORY_OPTIONS[values.setting].map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
          </select>
        </label>
        {!setMode && (
          <label className={fieldAlert.className("startDate")}>
            {fieldAlert.label("startDate", "注射日")}
            <input
              type="date"
              value={values.startDate}
              onChange={(e) => handleStartDate(e.target.value)}
            />
          </label>
        )}
        {mode === "create" && !setMode && (
          <>
            <label className={fieldAlert.className("endDate")}>
              {fieldAlert.label("endDate", "終了日")}
              <input
                type="date"
                value={values.endDate}
                min={values.startDate}
                onChange={(e) => update("endDate", e.target.value)}
              />
            </label>
            <label>
              実施パターン
              <select
                value={values.schedule.kind}
                onChange={(e) => handleScheduleKind(e.target.value as InjectionSchedule["kind"])}
              >
                <option value="daily">毎日</option>
                <option value="interval">N日ごと</option>
                <option value="weekly">曜日指定</option>
              </select>
            </label>
            {values.schedule.kind === "interval" && (
              <label className={fieldAlert.className("intervalDays")}>
                {fieldAlert.label("intervalDays", "間隔")}
                <span className="injection-days">
                  <input
                    type="number"
                    min={2}
                    step={1}
                    value={values.schedule.intervalDays}
                    onChange={(e) =>
                      update("schedule", { kind: "interval", intervalDays: Number(e.target.value) })
                    }
                  />
                  <span className="injection-days__unit">日ごと</span>
                </span>
              </label>
            )}
            {values.schedule.kind === "weekly" && (
              <fieldset className="injection-weekdays">
                <legend>{fieldAlert.label("weekdays", "曜日")}</legend>
                {DAY_OF_WEEK_OPTIONS.map((o) => (
                  <label key={o.code} className="injection-weekdays__option">
                    <input
                      type="checkbox"
                      checked={weekdays.includes(o.code)}
                      onChange={() => toggleWeekday(o.code)}
                    />
                    {o.label}
                  </label>
                ))}
              </fieldset>
            )}
            {/* 複数日に展開されるときだけ、何日にいくつ立つのかを登録前に見せる。 */}
            {expansionNote && <p className="injection-days__note">{expansionNote}</p>}
          </>
        )}
        <OrderCommonComment
          section="注射共通"
          label="注射コメント"
          value={values.comment}
          onChange={(comment) => update("comment", comment)}
        />
      </fieldset>

      {values.rps.map((rp, rpIndex) => {
        const doseTotal = doseTotalOf(rp);
        return (
        <fieldset className="rp-card" key={rpIndex}>
          <legend>{`RP${rpIndex + 1}`}</legend>

          <table className="rp-card__medicines rp-card__medicines--form">
            <colgroup>
              <col />
              <col style={{ width: "88px" }} />
              <col style={{ width: "96px" }} />
              <col style={{ width: "72px" }} />
            </colgroup>
            <thead>
              <tr>
                <th>医薬品</th>
                <th>投与量</th>
                <th>単位</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rp.medicines.map((med, medIndex) => {
                // コメントは値があれば出す(オーダーセット・レジメンから来た値はフラグを持たない)。
                const showComment = Boolean(med.showComment || med.comment);
                return (
                <Fragment key={medIndex}>
                  <tr className={med.insulinScale ? "insulin-scale-owner" : undefined}>
                    <td>
                      <div className="rp-card__medicine-cell">
                        <button
                          type="button"
                          className="rp-card__icon-button"
                          title={med.medicine ? "医薬品を変更" : "医薬品を選択"}
                          aria-label={med.medicine ? "医薬品を変更" : "医薬品を選択"}
                          id={medicineButtonId(rpIndex, medIndex)}
                          onClick={() => setModal({ kind: "medicine", rpIndex, medIndex })}
                        >
                          <PillIcon />
                        </button>
                        {med.medicine ? (
                          <span className="rp-card__medicine-name">
                            {med.medicine.name}
                            <MedicineCautionMarks medicine={med.medicine} />
                            <FormularyMark medicine={med.medicine} />
                          </span>
                        ) : (
                          <span className="rp-card__usage-value--empty">未選択</span>
                        )}
                        {fieldAlert.icon(`medicine:${rpIndex}:${medIndex}`)}
                        {fieldAlert.icon(`dose:${rpIndex}:${medIndex}`)}
                        {fieldAlert.icon(`insulinScale:${rpIndex}:${medIndex}`)}
                      </div>
                      {med.substitutedFrom && (
                        <span className="medicine-warning" role="note">
                          {substitutedFromLabel(med.substitutedFrom)}
                        </span>
                      )}
                      <AdvisoryInlineMarks advisories={advisoriesOfScope(session.advisories, rpIndex, medIndex)} />
                      {!med.insulinScale && isInsulinMedicine(med.medicine, conversions) && (
                          <div className="rp-card__actions insulin-scale-toggle">
                            <button
                              type="button"
                              className="rp-card__compact-button"
                              onClick={() =>
                                updateMedicine(rpIndex, medIndex, { insulinScale: emptyInsulinScale() })
                              }
                            >
                              + スケール
                            </button>
                          </div>
                      )}
                      {showComment && (
                        <div className="rp-card__comment-field rp-card__comment-field--inline">
                          <label>
                            薬剤コメント
                            <input
                              type="text"
                              value={med.comment}
                              onChange={(e) => updateMedicine(rpIndex, medIndex, { comment: e.target.value })}
                            />
                          </label>
                          <button
                            type="button"
                            className="rp-card__icon-button"
                            title="薬剤コメントを削除"
                            aria-label="薬剤コメントを削除"
                            onClick={() => updateMedicine(rpIndex, medIndex, { comment: "", showComment: false })}
                          >
                            <TrashIcon />
                          </button>
                        </div>
                      )}
                    </td>
                    <td className={fieldAlert.className(`dose:${rpIndex}:${medIndex}`)}>
                      <input
                        id={doseInputId(rpIndex, medIndex)}
                        type="number"
                        step="any"
                        min="0"
                        className="rp-card__dose-input"
                        value={med.dose}
                        onChange={(e) => updateMedicine(rpIndex, medIndex, { dose: e.target.value })}
                        onKeyDown={(e) => handleDoseKeyDown(e, rpIndex, medIndex)}
                      />
                    </td>
                    <td className="rp-card__medicine-unit">
                      {/* インスリンは量を「単位」に固定する(スケールの量と揃える)。 */}
                      {med.medicine?.unit_name === INSULIN_UNIT ? (
                        med.medicine.unit_name
                      ) : (
                        <DoseUnitSelect
                          medicine={med.medicine}
                          doseUnits={doseUnits}
                          volume
                          onChange={(unit, units) => updateMedicine(rpIndex, medIndex, switchDoseUnit(med, unit, units))}
                        />
                      )}
                    </td>
                    <td>
                      <div className="rp-card__row-actions">
                        {!showComment && (
                          <RowMenu label="この医薬品の操作" escapesClipping>
                            <button
                              type="button"
                              className="row-menu__item"
                              onClick={() => updateMedicine(rpIndex, medIndex, { showComment: true })}
                            >
                              薬剤コメント
                            </button>
                          </RowMenu>
                        )}
                        {rp.medicines.length > 1 && (
                          <button
                            type="button"
                            className="rp-card__icon-button"
                            title="この医薬品を削除"
                            aria-label="この医薬品を削除"
                            onClick={() => removeMedicine(rpIndex, medIndex)}
                          >
                            <TrashIcon />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {/* スケールは幅が要るので、薬剤の行の下に表の幅いっぱいで置く。 */}
                  {med.insulinScale && (
                    <tr className="insulin-scale-row">
                      <td colSpan={4}>
                        <InsulinScaleEditor
                          scale={med.insulinScale}
                          sets={scaleSets.data?.items}
                          onChange={(insulinScale) => updateMedicine(rpIndex, medIndex, { insulinScale })}
                          onRemove={() => updateMedicine(rpIndex, medIndex, { insulinScale: null })}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
                );
              })}
            </tbody>
          </table>

          <div className="rp-card__actions rp-card__actions--between">
            {rp.medicines.some((m) => m.medicine) && (
              <button
                type="button"
                className="rp-card__compact-button"
                onClick={() => addMedicine(rpIndex)}
              >
                + 医薬品追加
              </button>
            )}
            {fieldAlert.icon(`medicines:${rpIndex}`)}
            {/* 総投与量は投与速度を使わない場合(ワンショット等)でも常に出す。 */}
            <span className="injection-total">
              <span className="injection-total__label">総投与量</span>
              <span className="injection-total__value">
                {doseTotal.ml ? `${formatMl(doseTotal.ml)} mL` : "-"}
              </span>
              {doseTotal.unconvertible > 0 && (
                <span className="injection-total__note">
                  {`(${doseTotal.unconvertible}件はmL換算できないため含みません)`}
                </span>
              )}
            </span>
          </div>

          <div className="injection-usage">
            <label className={fieldAlert.className(`usageType:${rpIndex}`)}>
              {fieldAlert.label(`usageType:${rpIndex}`, "用法種別")}
              <select
                id={usageTypeSelectId(rpIndex)}
                value={rp.usageType}
                onChange={(e) => {
                  setUsageTypeTouched((prev) => prev.map((t, i) => (i === rpIndex ? true : t)));
                  updateRp(rpIndex, usageTypePatch(rp, e.target.value as InjectionUsageType | ""));
                }}
              >
                <option value="">選択してください</option>
                {USAGE_TYPE_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
            <label className={fieldAlert.className(`route:${rpIndex}`)}>
              {fieldAlert.label(`route:${rpIndex}`, "投与経路")}
              <select
                value={rp.routeCode}
                onChange={(e) => {
                  // 手技が経路から一意に決まるものは一緒に選ぶ(methodForRoute 参照)。
                  const routeCode = e.target.value;
                  updateRp(rpIndex, {
                    routeCode,
                    methodCode: methodForRoute(routeCode, rp.methodCode),
                  });
                }}
              >
                <option value="">選択してください</option>
                {ROUTE_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
            <label>
              投与部位
              <select
                value={rp.siteCode}
                onChange={(e) => updateRp(rpIndex, { siteCode: e.target.value })}
              >
                <option value="">指定なし</option>
                {SITE_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
            <label>
              手技
              <select
                value={rp.methodCode}
                onChange={(e) => updateRp(rpIndex, { methodCode: e.target.value })}
              >
                <option value="">指定なし</option>
                {METHOD_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
            <label>
              ライン
              <select
                value={rp.lineCode}
                onChange={(e) => updateRp(rpIndex, { lineCode: e.target.value })}
              >
                <option value="">指定なし</option>
                {LINE_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
            {rp.usageType === "drip" && (
              <>
                <label>
                  投与時間
                  <select
                    value={rp.infusionHours}
                    onChange={(e) =>
                      // 投与時間をやめたら、それまでの計算値を直接入力の初期値として残す。
                      updateRp(rpIndex, {
                        infusionHours: e.target.value,
                        ...(e.target.value ? {} : { rate: effectiveRate(rp) }),
                      })
                    }
                  >
                    <option value="">指定なし(速度を直接入力)</option>
                    {INFUSION_HOURS_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.display}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={fieldAlert.className(`rate:${rpIndex}`)}>
                  {fieldAlert.label(`rate:${rpIndex}`, "投与速度")}
                  <span className="injection-usage__rate">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      // 投与時間を選んでいる間は総投与量からの自動計算値を出す。
                      value={effectiveRate(rp)}
                      readOnly={Boolean(rp.infusionHours)}
                      title={
                        rp.infusionHours ? "総投与量と投与時間から自動計算しています" : undefined
                      }
                      onChange={(e) => updateRp(rpIndex, { rate: e.target.value })}
                    />
                    <span className="injection-usage__rate-unit">mL/h</span>
                  </span>
                </label>
              </>
            )}
          </div>

          <div className="injection-start-times">
            <span className="rp-card__usage-label">
              開始・終了時刻
              {fieldAlert.icon(`times:${rpIndex}`)}
            </span>
            {rp.times.map((time, timeIndex) => (
              <div
                className={
                  time.start
                    ? "injection-start-times__row"
                    : fieldAlert.className(`times:${rpIndex}`, "injection-start-times__row")
                }
                key={timeIndex}
              >
                {/* 日付は注射日を使うので時刻だけを入力する。 */}
                <input
                  type="time"
                  value={time.start}
                  aria-label={`${timeIndex + 1} 回目の開始時刻`}
                  onChange={(e) => updateStartTime(rpIndex, timeIndex, e.target.value)}
                />
                <span className="injection-start-times__separator">〜</span>
                {/* 終了は任意。投与時間・投与速度が入っていれば初期値を自動で入れる。
                    開始以下の時刻は翌日として扱う(夜からの持続点滴)。 */}
                <input
                  type="time"
                  value={time.end}
                  aria-label={`${timeIndex + 1} 回目の終了時刻`}
                  disabled={rp.usageType !== "drip"}
                  onChange={(e) => updateEndTime(rpIndex, timeIndex, e.target.value)}
                />
                {time.end !== "" && time.start !== "" && time.end <= time.start && (
                  <span className="injection-start-times__nextday">翌日</span>
                )}
                <button
                  type="button"
                  className="rp-card__icon-button"
                  title="この時刻を削除"
                  aria-label="この時刻を削除"
                  onClick={() => removeTime(rpIndex, timeIndex)}
                >
                  <TrashIcon />
                </button>
              </div>
            ))}
            <div className="rp-card__actions">
              <button
                type="button"
                className="rp-card__compact-button"
                onClick={() => addTime(rpIndex)}
              >
                + 開始時刻追加
              </button>
            </div>
          </div>

          {usageCommentOpen[rpIndex] ? (
            <div className="rp-card__comment-field">
              <label>
                用法コメント
                <input
                  type="text"
                  value={rp.usageComment}
                  onChange={(e) => updateRp(rpIndex, { usageComment: e.target.value })}
                />
              </label>
              <button
                type="button"
                className="rp-card__icon-button"
                title="用法コメントを削除"
                aria-label="用法コメントを削除"
                onClick={() => toggleUsageComment(rpIndex, false)}
              >
                <TrashIcon />
              </button>
            </div>
          ) : (
            <div className="rp-card__actions">
              <button
                type="button"
                className="comment-add-button"
                onClick={() => toggleUsageComment(rpIndex, true)}
              >
                ＋用法コメント
              </button>
            </div>
          )}

          {values.rps.length > 1 && (
            <div className="rp-card__actions rp-card__actions--end">
              <button
                type="button"
                className="rp-card__icon-button"
                title={`RP${rpIndex + 1}を削除`}
                aria-label={`RP${rpIndex + 1}を削除`}
                onClick={() => removeRp(rpIndex)}
              >
                <TrashIcon />
              </button>
            </div>
          )}
        </fieldset>
        );
      })}

      <div className="prescription-form__actions">
        <button type="button" onClick={addRp}>
          + RP追加
        </button>
        {fieldAlert.icon("rps")}
      </div>

      {!hideSubmit && (
        <div className="prescription-form__submit">
          <button type="submit" disabled={submitting}>
            {submitting ? "送信中..." : submitLabel}
          </button>
        </div>
      )}

      {confirming && (
        <AdvisoryConfirmModal
          advisories={session.pending}
          submitting={submitting}
          onConfirm={(overrides) => {
            session.confirm(overrides);
            setConfirming(false);
            save();
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
      {modal?.kind === "medicine" && (
        <MedicineSearchModal
          // 注射オーダーなので注射薬(剤形区分4)を初期絞り込みにする。
          dosageForm="4"
          onSelect={handleMedicineSelect}
          onClose={closeMedicineModal}
          formularyPick={{ dosageForm: "4" }}
          adoptedPick
          availableOn={values.startDate || today()}
          candidateCheck={medicationCheck}
          currentMedicine={values.rps[modal.rpIndex]?.medicines[modal.medIndex]?.medicine}
        />
      )}
    </form>
  );
}
