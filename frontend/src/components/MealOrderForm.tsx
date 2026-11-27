import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { MealDiet, MealPattern } from "../api/masterClient";
import { useActiveAllergies } from "../api/queries";
import { mealAllergyMismatch, mealAllergyRefsOf } from "../fhir/mealAllergyHelpers";
import {
  useMealCategoryOptions,
  useMealDietOptions,
  useMealItemOptions,
  useMealPatterns,
} from "../api/masterQueries";
import { refreshProblemDisplay } from "../fhir/conditionHelpers";
import {
  mealPatternStepsOf,
  planMealPattern,
  validateMealPatternSteps,
  type MealPatternStepField,
  type MealPatternSubmission,
} from "../fhir/mealPatternHelpers";
import {
  MEAL_FASTING_REASON_OPTIONS,
  MEAL_SKIPPED,
  MEAL_TIMING_OPTIONS,
  emptyMealStaples,
  mealOrderHasFasting,
  mealOrderResumable,
  mealStapleText,
  mealTimingDisplay,
  nextMealPoint,
  parseSaltLimit,
  previousMealPoint,
  summarizeMealOrder,
  type MealFastingReason,
  type MealOrderFormValues,
  type MealStapleChoice,
  type MealTiming,
} from "../fhir/mealOrderHelpers";
import { compareToMealTarget, mealTargetRangeOf } from "../fhir/mealNutritionTarget";
import { useBulkStartDate } from "../hooks/useBulkStartDate";
import { useMealNutritionTarget } from "../hooks/useMealNutritionTarget";
import { useProblemOptions } from "../hooks/useProblemOptions";
import { useValidationError } from "../hooks/useValidationError";
import type { ValidationFailure } from "../lib/validation";
import { type Advisory, advisoryKey, severityOf } from "../fhir/advisoryHelpers";
import { summarizeAllergy } from "../fhir/allergyHelpers";
import { useAdvisoryRuleAdvisories } from "../hooks/useAdvisoryRuleAdvisories";
import { useAdvisorySession } from "../hooks/useAdvisorySession";
import { AdvisoryNotice } from "./AdvisoryNotice";
import { ErrorBanner } from "./ErrorBanner";
import { shownValidationError, useFieldAlert } from "./FieldAlert";
import { MealAllergyList } from "./MealAllergyList";
import { MealDietPickerModal, type MealPickerTab } from "./MealDietPickerModal";
import { MealTargetBadge } from "./MealNutritionTargetLine";
import { MealPatternStepsTable } from "./MealPatternStepsTable";
import {
  DEFAULT_MEAL_NUTRITION_FORM,
  MEAL_NUTRIENT_COLUMNS,
  formatMealNutrient,
  mealDietHasNutrients,
} from "./mealItemOptions";
import { ProblemSelect } from "./ProblemSelect";

// 食事オーダーの入力フォーム。他の部門オーダーと違い伝票レイアウトも明細も無く、
// 食種 1 つ(+主食 1 つ)を選ぶだけなので 1 枚のフォームで完結する。
// 食種だけは件数が多く主成分量を比べて選ぶものなので、セレクトではなく
// 食種選択の表(MealDietPickerModal)で選ぶ(docs/meal-order-design.md §3.3)。
//
// 入外区分の選択欄は無い。食事は入院患者にだけ出すオーダーなので、パネル側で
// 入院中かどうかを確かめてからこのフォームを描いている。

interface MealOrderFormProps {
  patientId: string;
  initialValues: MealOrderFormValues;
  /** 継続中の食事オーダー。食事変更で終了させる候補として出す。 */
  activeOrders?: fhir4.ServiceRequest[];
  /**
   * 送信。closingIds は同時に終了させる継続中オーダーの id、resumeIds はこの
   * オーダーの終了後に元の食事へ戻す(再開オーダーを作る)オーダーの id。
   * pattern はパターン食を選んで登録するときの段階(values の開始・コメント・プロブレムと
   * 組み合わせて段階ごとのオーダーに展開する。allowPattern のときだけ)。
   */
  onSubmit: (
    values: MealOrderFormValues,
    closingIds: string[],
    resumeIds: string[],
    pattern?: MealPatternSubmission,
  ) => void;
  submitting: boolean;
  submitError?: unknown;
  submitLabel?: string;
  /** オーダーセットの適用日。外から開始日をまとめて入れるときに渡す。 */
  bulkStartDate?: string;
  /** セットの内容として入力する(患者と日付に依存する入力を出さず、その検証も外す)。 */
  setMode?: boolean;
  /** 送信ボタンを出さない(積んだフォームを外から一括 submit する画面で使う)。 */
  hideSubmit?: boolean;
  /** 期間(開始・終了)を出さない(パターン食の段階の編集。期間は段階に持たせない)。 */
  hidePeriod?: boolean;
  /** パターン食を選べるようにする(カルテからの新規登録だけ。セット・パスの雛形では出さない)。 */
  allowPattern?: boolean;
  /** 保存済みオーダーの編集。食物アレルギーの一覧に、開いたオーダーとの食い違い(未反映・解消済み)を出す。 */
  editing?: boolean;
}

/**
 * 食止めの食種を選んだときに落とす「食事の中身」。1 日を通して食事が出ないので、
 * 主食・欠食も副食形態も塩分制限も指示する先が無い。
 */
function clearedMealContent() {
  return { staples: emptyMealStaples(), sideDishForm: null, saltLimit: "" } as const;
}

/**
 * 給与形態(種別マスタの `nutrition_form`、参考仕様 §1 の分類)に合わない入力を落とす。
 * 経管・経口食と調乳食は濃厚流動食・調製乳なので**主食も副食形態も持たない**。
 * 食種を切り替えたときに、それまでに入れた主食がそのまま残らないようにする。
 *
 * 欠食(その食事を出さない)はどの給与形態でも指示しうるので残す。塩分制限は
 * 参考仕様が経管・経口食(§3)にも挙げているので残し、調乳食(§4)でだけ落とす。
 *
 * 変わらないときは同じ参照を返す(effect から呼ぶので、毎回新しい値を返すと回り続ける)。
 */
function normalizeForNutritionForm(
  values: MealOrderFormValues,
  nutritionForm: string,
): MealOrderFormValues {
  if (nutritionForm === DEFAULT_MEAL_NUTRITION_FORM) return values;

  const staples = emptyMealStaples();
  for (const timing of MEAL_TIMING_OPTIONS) {
    if (values.staples[timing.code] === MEAL_SKIPPED) staples[timing.code] = MEAL_SKIPPED;
  }
  const saltLimit = nutritionForm === "infant_formula" ? "" : values.saltLimit;
  const changed =
    MEAL_TIMING_OPTIONS.some((t) => staples[t.code] !== values.staples[t.code]) ||
    values.sideDishForm !== null ||
    saltLimit !== values.saltLimit;

  return changed ? { ...values, staples, sideDishForm: null, saltLimit } : values;
}

/** 検証で弾いた項目の鍵。フォームのラベルの印(FieldAlert)の宛先。 */
type MealOrderField =
  | "diet"
  | "staples"
  | "saltLimit"
  | "startDate"
  | "endDate"
  | MealPatternStepField;

/**
 * 単発の食事の検証。startDate は「そのオーダーが始まる日」で、食事変更として登録する
 * ときだけ暦で押した日に差し替わる(終了との前後もその日で見る)。
 */
function validateMealOrder(
  values: MealOrderFormValues,
  startDate: string,
  { setMode, hidePeriod }: { setMode: boolean; hidePeriod: boolean },
): ValidationFailure<MealOrderField> | null {
  const fail = (field: MealOrderField, message: string) => ({ field, message });
  if (!values.diet) return fail("diet", "食種を選んでください。");
  // 1 日を通して食事が出ないなら、それは欠食ではなく食止めの食種。
  if (
    !values.dietIsFasting &&
    MEAL_TIMING_OPTIONS.every((t) => values.staples[t.code] === MEAL_SKIPPED)
  ) {
    return fail("staples", "すべての食事が欠食のときは、食種で「食止め」を選んでください。");
  }
  // 数値でない・負の入力は保存で黙って落ちてしまうので、ここで止める。
  if (values.saltLimit.trim() && parseSaltLimit(values.saltLimit) === undefined) {
    return fail("saltLimit", "塩分制限は 0 以上の数値で入れてください。");
  }
  if (!setMode && !startDate) return fail("startDate", "開始日を入れてください。");
  if (!hidePeriod && startDate && values.endDate) {
    const beforeStart =
      values.endDate < startDate ||
      (values.endDate === startDate &&
        timingIndex(values.endTiming) < timingIndex(values.startTiming));
    if (beforeStart) return fail("endDate", "終了は開始と同じか、それより後にしてください。");
  }
  return null;
}

/** パターン食のときの検証。段階の規則はマスタの編集と同じ。 */
function validateMealPatternOrder(
  pattern: MealPatternSubmission,
  startDate: string,
): ValidationFailure<MealOrderField> | null {
  const failure = validateMealPatternSteps(pattern.steps);
  if (failure) return failure;
  if (!startDate) return { field: "startDate", message: "開始日を入れてください。" };
  return null;
}

/** 開始・終了の前後比較に使う並び順の番号。 */
function timingIndex(timing: MealTiming): number {
  return MEAL_TIMING_OPTIONS.findIndex((t) => t.code === timing);
}

export function MealOrderForm({
  patientId,
  initialValues,
  activeOrders = [],
  onSubmit,
  submitting,
  submitError,
  submitLabel = "登録",
  bulkStartDate,
  setMode = false,
  hideSubmit = false,
  hidePeriod = false,
  allowPattern = false,
  editing = false,
}: MealOrderFormProps) {
  const [values, setValues] = useState<MealOrderFormValues>(initialValues);
  const [validationError, setValidationError, validationErrorRef, invalidField] =
    useValidationError<MealOrderField>();
  // 選んだパターン食と、この患者向けに直した段階。選ぶと食種・主食の欄が段階の表に変わる。
  const [pattern, setPattern] = useState<MealPatternSubmission | null>(null);
  const patterns = useMealPatterns(allowPattern);
  // 食事変更で終了させるオーダー。既定は全て終了(食事は同時に 1 本が原則)。
  const [closingIds, setClosingIds] = useState<string[]>([]);
  // このオーダーの終了後に元の食事へ戻すオーダー。既定は戻す(外泊中の食止めのように
  // 期限付きの食事を挟んだあとは、元の食事に戻るのがふつう)。
  const [resumeIds, setResumeIds] = useState<string[]>([]);

  const problemOptions = useProblemOptions(patientId);
  // 患者の有効なアレルギー。食物のものをオーダーに写す(雛形では患者が無いので引かない)。
  const patientAllergies = useActiveAllergies(setMode ? undefined : patientId || undefined);
  // 新規登録は保存で必ず全件を写すので、食い違いを出すのは編集のときだけ。
  const allergyMismatch = useMemo(
    () =>
      editing
        ? mealAllergyMismatch(values.allergies, patientAllergies.allergies)
        : { missing: [], stale: [] },
    [editing, values.allergies, patientAllergies.allergies],
  );
  // 食い違いは保存で写し直して解消するので表示のみ。発火だけ台帳に残す。
  const advisoryInput = useMemo<Advisory[]>(() => {
    const names = [
      ...allergyMismatch.missing.map((allergy) => `${summarizeAllergy(allergy).name}(未反映)`),
      ...allergyMismatch.stale.map((ref) => `${ref.name || ref.id}(解消済み)`),
    ];
    if (names.length === 0) return [];
    return [
      {
        key: advisoryKey("meal-allergy", ...names),
        kind: "meal-allergy",
        severity: severityOf("meal-allergy", true),
        message: `食物アレルギーの写しが患者の記録と食い違っています: ${names.join("、")}`,
      },
    ];
  }, [allergyMismatch]);
  const ruleAdvisories = useAdvisoryRuleAdvisories(setMode ? "" : patientId, "meal-order");
  const sessionInput = useMemo(() => [...advisoryInput, ...ruleAdvisories], [advisoryInput, ruleAdvisories]);
  const session = useAdvisorySession(sessionInput, "meal-order", !setMode && Boolean(patientId));
  // 身長・体重と栄養量の目安。食種選択の表に出し、選んだ食種の成分帯の印にも使う(雛形では患者が無いので引かない)。
  const nutrition = useMealNutritionTarget(setMode ? undefined : patientId || undefined);
  useBulkStartDate(bulkStartDate, (date) => setValues((v) => ({ ...v, startDate: date })));
  const diets = useMealDietOptions();
  const staples = useMealItemOptions("staple");
  // 副食形態(きざみ・ミキサー など)。主食と違い朝昼夕の軸が無いのでセレクト 1 つ。
  const sideDishForms = useMealItemOptions("side_dish_form");
  // 食種選択の表を開いているか(開いたときに出すタブ。null は閉じている)。
  const [pickingTab, setPickingTab] = useState<MealPickerTab | null>(null);

  const dietItems = useMemo(() => diets.data?.items ?? [], [diets.data]);
  // 食種の種別(一般食・特別食 など)。食種選択の表の見出しと給与形態の判定に使う。
  const mealCategories = useMealCategoryOptions();
  // 選んだ食種のマスタ行。成分帯の表示に使う(マスタから消えた食種では undefined)。
  const selectedDiet = dietItems.find((item) => item.item_code === values.diet?.code);
  const stapleItems = staples.data?.items ?? [];
  const sideDishFormItems = sideDishForms.data?.items ?? [];

  // 選んだ食種の給与形態(種別マスタの nutrition_form)。未分類の食種・マスタが届く前は
  // 既定の「普通食・治療食」として扱う。
  const nutritionForm = useMemo(() => {
    const diet = dietItems.find((item) => item.item_code === values.diet?.code);
    if (!diet?.category_code) return DEFAULT_MEAL_NUTRITION_FORM;
    const category = (mealCategories.data?.items ?? []).find(
      (c) => c.category_code === diet.category_code,
    );
    return category?.nutrition_form || DEFAULT_MEAL_NUTRITION_FORM;
  }, [dietItems, mealCategories.data, values.diet]);
  // 主食・副食形態を指示するのは普通食・治療食だけ(参考仕様 §2)。
  const isOralDiet = nutritionForm === DEFAULT_MEAL_NUTRITION_FORM;

  // 継続中のオーダーは既定で全部終了させる。読み込みが後から届くので id を見て入れ直す。
  const activeIds = activeOrders.map((sr) => sr.id ?? "").join(",");
  useEffect(() => {
    const ids = activeOrders.map((sr) => sr.id ?? "").filter(Boolean);
    setClosingIds(ids);
    setResumeIds(ids);
    // activeOrders は毎回新しい配列で届くので、id の並びが変わったときだけ入れ直す。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIds]);

  // 食止めかどうかはマスタ側の属性で、オーダーには写していない。編集で開いた
  // ときはマスタが届いてから主食欄の可否を決め直す。
  useEffect(() => {
    if (!values.diet || dietItems.length === 0) return;
    const master = dietItems.find((item) => item.item_code === values.diet?.code);
    if (!master || master.is_fasting === values.dietIsFasting) return;
    setValues((prev) => ({
      ...prev,
      dietIsFasting: master.is_fasting,
      ...(master.is_fasting ? clearedMealContent() : null),
    }));
  }, [dietItems, values.diet, values.dietIsFasting]);

  // 給与形態に合わない入力は、食種を選び直した時点(と、編集でマスタが届いた時点)で落とす。
  useEffect(() => {
    setValues((prev) => normalizeForNutritionForm(prev, nutritionForm));
  }, [nutritionForm]);

  function update<K extends keyof MealOrderFormValues>(key: K, value: MealOrderFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  function handleDietSelect(diet: MealDiet) {
    // パターン食を選んでいたところで食種を選び直したら、単発の登録に戻る。
    setPattern(null);
    setValues((prev) => ({
      ...prev,
      diet: { code: diet.item_code, name: diet.name },
      dietIsFasting: diet.is_fasting,
      // 食止めは 1 日を通して食事が出ないので、食事の中身の指定も持たない。
      ...(diet.is_fasting ? clearedMealContent() : null),
    }));
    setPickingTab(null);
  }

  function handleSideDishFormChange(code: string) {
    const item = sideDishFormItems.find((i) => i.item_code === code);
    setValues((prev) => ({
      ...prev,
      // マスタから消えた副食形態は選択肢に残してあるので、選び直せるようにする。
      sideDishForm: item
        ? { code: item.item_code, name: item.name }
        : prev.sideDishForm?.code === code
          ? prev.sideDishForm
          : null,
    }));
  }

  function handleStapleChange(timing: MealTiming, value: string) {
    setValues((prev) => {
      const current = prev.staples[timing];
      let choice: MealStapleChoice = null;
      if (value === MEAL_SKIPPED) {
        choice = MEAL_SKIPPED;
      } else if (value) {
        const item = stapleItems.find((i) => i.item_code === value);
        // マスタから消えた主食は選択肢に残してあるので、選び直せるようにする。
        choice = item
          ? { code: item.item_code, name: item.name }
          : current && current !== MEAL_SKIPPED && current.code === value
            ? current
            : null;
      }
      return { ...prev, staples: { ...prev.staples, [timing]: choice } };
    });
  }

  /** セレクトに出す値。null は「指定なし」の空文字。 */
  function stapleValue(choice: MealStapleChoice): string {
    if (choice === MEAL_SKIPPED) return MEAL_SKIPPED;
    return choice?.code ?? "";
  }

  // 弾いた項目が直されたら(同じ規則が通るようになったら)、バナーと印を消す。
  const liveFailure = useMemo(
    () =>
      pattern
        ? validateMealPatternOrder(pattern, values.startDate)
        : validateMealOrder(values, values.startDate, { setMode, hidePeriod }),
    [pattern, values, setMode, hidePeriod],
  );
  const shownError = shownValidationError(validationError, invalidField, liveFailure);
  const fieldAlert = useFieldAlert<MealOrderField>(invalidField, shownError);

  function submitValues(): MealOrderFormValues {
    return {
      ...values,
      // 食事が出るだけのオーダーに欠食理由は付かない(食種を食止めから戻したときに
      // 理由だけ残らないよう落とす)。ただし食種マスタが届く前は食止めかどうかを
      // 判定できないので、そのときは元の値をそのまま保つ。
      fastingReason:
        dietItems.length === 0 || mealOrderHasFasting(values) ? values.fastingReason : "",
      // 食止めでは食事が出ないので、副食形態・塩分制限は持たせない(欄も無効にして
      // あるが、食種を食止めに変える前に入れた値がここに残っているため)。
      ...(values.dietIsFasting ? clearedMealContent() : null),
      problem: refreshProblemDisplay(values.problem, problemOptions),
      // 写す食物アレルギーは保存時点の有効なもの(編集で開いたときの写しは引き継がない)。
      // 雛形(セット・パターンの段階)は患者を持たないので値のまま。
      allergies:
        !setMode && patientId ? mealAllergyRefsOf(patientAllergies.allergies) : values.allergies,
    };
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const failure = liveFailure;
    if (failure) {
      setValidationError(failure.message, failure.field);
      return;
    }
    setValidationError(null);

    session.confirm([]);
    // 終了させないオーダーは戻す対象にもならない(チェックも出ていない)。
    onSubmit(
      submitValues(),
      closingIds,
      resumeIds.filter((id) => closingIds.includes(id)),
      pattern ?? undefined,
    );
  }

  function handlePatternSelect(selected: MealPattern) {
    setPattern({
      code: selected.pattern_code,
      name: selected.name,
      steps: mealPatternStepsOf(selected),
    });
    setPickingTab(null);
  }

  // 欠食理由を出すか。食止めの食種か、1 食でも欠食があるときだけ(食事が出るだけの
  // オーダーには付かない項目なので、欄ごと出さない)。
  const needsFastingReason = mealOrderHasFasting(values);

  // パターン食の段階ごとの期間。開始日から食数で刻む。
  const spans = pattern ? planMealPattern(pattern.steps, values.startDate, values.startTiming) : null;
  const lastSpan = spans?.[spans.length - 1];
  // このオーダー(パターンなら最後の段階)の終了。継続なら null。
  const endPoint: { date: string; timing: MealTiming } | null = pattern
    ? lastSpan?.endDate
      ? { date: lastSpan.endDate, timing: lastSpan.endTiming }
      : null
    : values.endDate
      ? { date: values.endDate, timing: values.endTiming }
      : null;

  // 前の食事をいつまでにするか。チェックの説明にそのまま出す。
  const closePoint = previousMealPoint(values.startDate, values.startTiming);
  const closeLabel = `${closePoint.date} ${mealTimingDisplay(closePoint.timing)}まで`;
  // このオーダーが終わったあと、元の食事に戻す点(終了の次の食事)。終了を決めて
  // いなければ戻す先が無いので、チェックごと出さない。
  const resumePoint = endPoint ? nextMealPoint(endPoint.date, endPoint.timing) : null;
  const resumeLabel = resumePoint
    ? `${resumePoint.date} ${mealTimingDisplay(resumePoint.timing)}から`
    : "";

  return (
    <form className="prescription-form" onSubmit={handleSubmit} noValidate={hideSubmit}>
      {shownError && (
        <div className="error-banner" role="alert" ref={validationErrorRef}>
          <p className="error-banner__line error-banner__line--error">{shownError}</p>
        </div>
      )}
      <ErrorBanner error={submitError} reveal />
      <AdvisoryNotice advisories={session.advisories} />
      <ErrorBanner
        error={diets.error ?? staples.error ?? sideDishForms.error ?? mealCategories.error}
      />
      <ErrorBanner error={patientAllergies.error} />

      {/* パターン食を選んだら、食種・主食の欄の代わりに段階の表を出す(段階ごとの食事内容は
          マスタで決めてあり、ここでは食数と段階の削除だけ直せる)。 */}
      {pattern && spans && (
        <fieldset>
          <legend>{fieldAlert.label("steps", "パターン食")}</legend>
          <div className="meal-pattern-steps__wrap">
            <div className="meal-diet-field__name">
              {/* 単発の食種と同じ並び。選び直しはパターン食のタブで開く(食種のタブに移れば単発に戻る)。 */}
              <button type="button" onClick={() => setPickingTab("pattern")}>
                食種選択
              </button>
              <strong>{pattern.name}</strong>
            </div>
            <MealPatternStepsTable
              steps={pattern.steps}
              spans={spans}
              onChange={(steps) => setPattern({ ...pattern, steps })}
              rowAlert={(index) => fieldAlert.icon(`step:${index}`)}
            />
          </div>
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
        </fieldset>
      )}

      {!pattern && (
        <>
          <fieldset>
            <legend>食事内容</legend>
            {/* 食種。表で選び、選んだ食種をボタンの右に名称 + 主成分量 + 適応で見せる。 */}
            <div className="meal-diet-field">
              <div className="meal-diet-field__body">
                <div className="meal-diet-field__name">
                  <button type="button" onClick={() => setPickingTab("diet")}>
                    食種選択
                  </button>
                  {fieldAlert.icon("diet")}
                  {values.diet && (
                    <>
                      <strong>{values.diet.name}</strong>
                      {/* マスタから消えた食種でも、保存済みの選択を失わせない。 */}
                      {dietItems.length > 0 && !selectedDiet && (
                        <span className="dose-conversion__badge">無効</span>
                      )}
                    </>
                  )}
                </div>
                {/* 主成分量(1 日あたりの標準値)と適応。食種の性質なのでマスタから引く
                    (オーダーには写さない)。値の無い食種では帯ごと出さない。 */}
                {selectedDiet && mealDietHasNutrients(selectedDiet) && (
                  <div className="meal-diet-field__nutrients">
                    <span>
                      {MEAL_NUTRIENT_COLUMNS.map((c) => {
                        const range = mealTargetRangeOf(c.key, nutrition.target);
                        return (
                          <span key={c.key} className="meal-diet-field__nutrient">
                            {c.label} {formatMealNutrient(selectedDiet[c.key]) || "—"}
                            {formatMealNutrient(selectedDiet[c.key]) && c.unit}
                            {range && (
                              <MealTargetBadge
                                comparison={compareToMealTarget(selectedDiet[c.key], range)}
                              />
                            )}
                          </span>
                        );
                      })}
                    </span>
                    {selectedDiet.indication && (
                      <span className="meal-diet-field__indication">
                        適応: {selectedDiet.indication}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
            {/* 副食形態(きざみ・ミキサー など)。主食と違い朝昼夕で変えることが無いので
                セレクト 1 つで全食に効く。食止めでは食事が出ないので無効にする。
                経管・経口食と調乳食は副食を持たないので欄ごと出さない(参考仕様 §1 の分類)。 */}
            {isOralDiet && (
              <label>
                副食形態
                <select
                  value={values.sideDishForm?.code ?? ""}
                  onChange={(e) => handleSideDishFormChange(e.target.value)}
                  disabled={values.dietIsFasting}
                >
                  <option value="">(指定なし)</option>
                  {sideDishFormItems.map((item) => (
                    <option key={item.item_code} value={item.item_code}>
                      {item.name}
                    </option>
                  ))}
                  {/* マスタから消えた副食形態でも、保存済みの選択を失わせない。 */}
                  {values.sideDishForm &&
                    !sideDishFormItems.some((i) => i.item_code === values.sideDishForm?.code) && (
                      <option value={values.sideDishForm.code}>
                        {values.sideDishForm.name} (無効)
                      </option>
                    )}
                </select>
              </label>
            )}
            {/* 塩分制限(g/日)。食種名に含意されないことがあるので独立した欄で持つ。
                参考仕様は経管・経口食(§3)にも挙げているので出し、調乳食(§4)では出さない。 */}
            {nutritionForm !== "infant_formula" && (
              <label className={fieldAlert.className("saltLimit")}>
                {fieldAlert.label("saltLimit", "塩分制限(g/日)")}
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={values.saltLimit}
                  onChange={(e) => update("saltLimit", e.target.value)}
                  disabled={values.dietIsFasting}
                  placeholder="制限なしなら空欄"
                />
              </label>
            )}
            {/* 欠食理由。給食部門のはい膳表に出す前提の項目で、なぜ食事を出さないかを
                食種・主食とは別に持つ(参考仕様の欠食理由)。外出泊による食止めは
                入退院側の連動が「外泊」を自動で入れるので、ここで選ぶのは手で出す
                食止め・欠食のとき。 */}
            {needsFastingReason && (
              <label>
                欠食理由
                <select
                  value={values.fastingReason}
                  onChange={(e) => update("fastingReason", e.target.value as MealFastingReason)}
                >
                  <option value="">(入力せず)</option>
                  {MEAL_FASTING_REASON_OPTIONS.map((reason) => (
                    <option key={reason.code} value={reason.code}>
                      {reason.display}
                    </option>
                  ))}
                </select>
              </label>
            )}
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
          </fieldset>

          {/* 主食は朝・昼・夕で変わることがある(米飯 → 全粥、昼だけ検査で欠食 など)ので
              常に 3 食ぶん並べる。SS-MIX2 の ODS-2(サービス時間帯)ごとの指定にあたる。
              食止めの食種は 1 日を通して食事が出ないため、まとめて無効にする。

              経管・経口食と調乳食は主食を持たない(参考仕様 §1 の分類)。欄は残して
              「欠食」だけ選べるようにする —— その食事を出さない指示はどの給与形態でもあるため。 */}
          <fieldset>
            <legend>{fieldAlert.label("staples", isOralDiet ? "主食" : "食事")}</legend>
            {MEAL_TIMING_OPTIONS.map((timing) => {
              const choice = values.staples[timing.code];
              const missing =
                choice && choice !== MEAL_SKIPPED && !stapleItems.some((i) => i.item_code === choice.code)
                  ? choice
                  : null;
              return (
                <label key={timing.code}>
                  {timing.display}
                  <select
                    value={stapleValue(choice)}
                    onChange={(e) => handleStapleChange(timing.code, e.target.value)}
                    disabled={values.dietIsFasting}
                  >
                    <option value="">(指定なし)</option>
                    {isOralDiet &&
                      stapleItems.map((item) => (
                        <option key={item.item_code} value={item.item_code}>
                          {item.name}
                        </option>
                      ))}
                    {/* マスタから消えた主食でも、保存済みの選択を失わせない。 */}
                    {missing && (
                      <option value={missing.code}>{missing.name} (無効)</option>
                    )}
                    {/* 欠食は主食ではなく「その食事は出さない」指示。並びを分けたいので末尾。 */}
                    <option value={MEAL_SKIPPED}>欠食</option>
                  </select>
                </label>
              );
            })}
          </fieldset>
        </>
      )}

      {/* 食事は「何日の何食から」始まって「何日の何食まで」続く。終了を入れなければ
          継続で、次の食事オーダーを出したときに終わる。パターン食では終了は段階の食数で
          決まるので、開始だけ入れる。 */}
      {!hidePeriod && (
        <fieldset>
          <legend>期間</legend>
          <label className={fieldAlert.className("startDate")}>
            {fieldAlert.label("startDate", "開始日")}
            <input
              type="date"
              value={values.startDate}
              onChange={(e) => update("startDate", e.target.value)}
              required
            />
          </label>
          <label>
            開始
            <select
              value={values.startTiming}
              onChange={(e) => update("startTiming", e.target.value as MealTiming)}
            >
              {MEAL_TIMING_OPTIONS.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.display}食から
                </option>
              ))}
            </select>
          </label>
          {!pattern && (
            <>
              <label className={fieldAlert.className("endDate")}>
                {fieldAlert.label("endDate", "終了日")}
                <input
                  type="date"
                  value={values.endDate}
                  onChange={(e) => update("endDate", e.target.value)}
                  placeholder="空欄なら継続"
                />
              </label>
              <label>
                終了
                <select
                  value={values.endTiming}
                  onChange={(e) => update("endTiming", e.target.value as MealTiming)}
                  disabled={!values.endDate}
                >
                  {MEAL_TIMING_OPTIONS.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.display}食まで
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </fieldset>
      )}

      {/* 食事変更。新しい食事を出すと同時に、いま出ている食事を直前の食事で
          終える(2 本が並んで出続けるのを防ぐ)。 */}
      {activeOrders.length > 0 && (
        <fieldset>
          <legend>いま出ている食事</legend>
          {activeOrders.map((sr) => {
            const summary = summarizeMealOrder(sr);
            const id = sr.id ?? "";
            const closing = closingIds.includes(id);
            // 終了を決めたオーダー(外泊中の食止め など)は、終わったあとに元の食事へ
            // 戻さないと食事が無い日が続いてしまう。戻す余地があるときだけ出す。
            const canResume =
              closing && endPoint !== null && mealOrderResumable(sr, endPoint.date, endPoint.timing);
            return (
              <div key={id} className="meal-active-order-group">
                <label className="meal-active-order">
                  <input
                    type="checkbox"
                    checked={closing}
                    onChange={(e) =>
                      setClosingIds((prev) =>
                        e.target.checked ? [...prev, id] : prev.filter((x) => x !== id),
                      )
                    }
                  />
                  {summary.dietName}
                  {mealStapleText(summary) && `(${mealStapleText(summary)})`} {summary.startLabel}〜
                  を {closeLabel} で終了する
                </label>
                {canResume && (
                  <label className="meal-active-order meal-active-order--resume">
                    <input
                      type="checkbox"
                      checked={resumeIds.includes(id)}
                      onChange={(e) =>
                        setResumeIds((prev) =>
                          e.target.checked ? [...prev, id] : prev.filter((x) => x !== id),
                        )
                      }
                    />
                    このオーダーの終了後、{resumeLabel} この食事に戻す
                  </label>
                )}
              </div>
            );
          })}
        </fieldset>
      )}

      {/* 食物アレルギー。オーダーに写して給食部門へ伝える(SS-MIX2 の AL1 相当)。 */}
      {!setMode && patientId && (
        <fieldset>
          <legend>食物アレルギー</legend>
          <MealAllergyList allergies={patientAllergies.allergies} mismatch={allergyMismatch} />
        </fieldset>
      )}

      <fieldset>
        <legend>コメント</legend>
        {/* fieldset が flex なので、明示しないと入力欄が内容幅で止まる(surgery-comment と同じ)。 */}
        <label className="meal-comment">
          給食部門への指示
          <textarea
            value={values.comment}
            onChange={(e) => update("comment", e.target.value)}
            rows={2}
            placeholder="アレルギー対応・配膳先 など"
          />
        </label>
      </fieldset>

      {!hideSubmit && (
        <div className="prescription-form__actions">
          <button type="submit" disabled={submitting}>
            {submitting ? "保存中..." : submitLabel}
          </button>
        </div>
      )}

      {pickingTab && (
        <MealDietPickerModal
          diets={dietItems}
          categories={mealCategories.data?.items ?? []}
          error={diets.error}
          selectedCode={values.diet?.code}
          nutrition={nutrition.enabled ? nutrition : undefined}
          onSelect={handleDietSelect}
          onClose={() => setPickingTab(null)}
          initialTab={pickingTab}
          // パターン食のタブはカルテからの新規登録だけ(セット・パスの雛形と編集では出さない)。
          patterns={
            allowPattern
              ? {
                  items: patterns.data?.items ?? [],
                  error: patterns.error,
                  onSelect: handlePatternSelect,
                }
              : undefined
          }
        />
      )}
    </form>
  );
}
