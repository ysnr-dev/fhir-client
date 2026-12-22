import { useEffect, useMemo, useState } from "react";
import type { Regimen, RegimenDetail } from "../api/masterClient";
import {
  useAllergyDrugGroups,
  useApplicableRegimens,
  useDrugDoseRules,
  useIngredientIndex,
  useRuleDrugGroups,
  useMedicineDoseFactors,
  useRegimen,
} from "../api/masterQueries";
import {
  useActiveAllergies,
  useBodyMeasures,
  useCreatePrescription,
  usePatient,
  useRecentLabResults,
  useTreatmentAdverseEvents,
  usePatientTumorResponses,
  useRegimenApplications,
  useRegimenDayOrders,
} from "../api/queries";
import { adverseEventsOf, type AdverseEventRecord } from "../fhir/adverseEventHelpers";
import { latestResponseOfTreatment, type TreatmentResponse } from "../fhir/tumorResponseHelpers";
import { type Advisory, advisoriesOfScope, advisoryKey, severityOf, unscopedAdvisories } from "../fhir/advisoryHelpers";
import { medicationAllergyWarnings } from "../fhir/allergyClassHelpers";
import { summarizeBodyMeasures, summarizeRenal, uncorrectedGfr } from "../fhir/bodyMeasureHelpers";
import type { ProblemRef } from "../fhir/conditionHelpers";
import { calculateAge } from "../fhir/patientHelpers";
import {
  checkLabCriteria,
  compareWeight,
  regimenLabAdvisory,
  regimenWeightAdvisory,
  summarizeLabChecks,
} from "../fhir/regimenCheckHelpers";
import { checkCumulativeDoses, regimenCumulativeAdvisories } from "../fhir/regimenCumulativeHelpers";
import { CATEGORY_OPTIONS as INJECTION_CATEGORY_OPTIONS } from "../fhir/injectionHelpers";
import { withOrderWard } from "../fhir/orderHeader";
import {
  CATEGORY_OPTIONS as PRESCRIPTION_CATEGORY_OPTIONS,
  type PrescriptionSetting,
} from "../fhir/prescriptionHelpers";
import {
  REGIMEN_DRUG_ROLE_OPTIONS,
  REGIMEN_PURPOSE_OPTIONS,
  REGIMEN_STEP_USAGE_TYPE_OPTIONS,
  doseBasisLabel,
} from "../fhir/regimenHelpers";
import {
  MAX_REGIMEN_CYCLES_AT_ONCE,
  applicationConflictAdvisories,
  bsaOf,
  buildRegimenApplicationBundle,
  buildRegimenCycleBundle,
  GFR_SOURCE_OPTIONS,
  canReduceDose,
  gfrOf,
  hasReducedDose,
  planDrugDose,
  planPacks,
  planSteps,
  regimenHasAuc,
  regimenHasInjection,
  regimenHasOral,
  startDateAdvisories,
  validateRegimenApply,
  type GfrSource,
  type PreviousCycle,
  type RegimenApplication,
  type RegimenApplyValues,
  type RegimenDrugPlan,
} from "../fhir/regimenOrderHelpers";
import { displayOf, SETTING_OPTIONS } from "../fhir/shared";
import { useAdvisoryRuleAdvisories } from "../hooks/useAdvisoryRuleAdvisories";
import { useAdvisorySession } from "../hooks/useAdvisorySession";
import { useDefaultOrderSetting } from "../hooks/useDefaultOrderSetting";
import { useOrderContext } from "../hooks/useOrderContext";
import { usePregnancyAdvisory } from "../hooks/usePatientStateAdvisories";
import { useProblemOptions } from "../hooks/useProblemOptions";
import { useValidationError } from "../hooks/useValidationError";
import { toDateInput, today } from "../lib/dates";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryInlineMarks, AdvisoryNotice } from "./AdvisoryNotice";
import { ErrorBanner } from "./ErrorBanner";
import { ProblemSelect } from "./ProblemSelect";
import {
  RegimenBodyChange,
  RegimenCumulativeCheck,
  RegimenInfoView,
  RegimenLabCheck,
  RegimenLatestResponse,
  RegimenPreviousAdverseEvents,
} from "./RegimenPreCheck";

// カルテ右ペインの「化学療法」。レジメンを選び、開始日(Day 1)と体格から投与量を
// 出して、クール単位で注射・処方オーダーに展開して登録する。クールの追加登録も
// 同じフォーム(ヘッダは既存のものを指す)。設計は docs/chemo-regimen-design.md §7。

interface RegimenApplyPanelProps {
  patientId: string;
  /** 未選択ならレジメン選択の一覧を出す。 */
  regimenId?: number;
  defaultProblem?: ProblemRef;
  onSelectRegimen: (regimenId: number) => void;
  onBack: () => void;
  onSaved: () => void;
}

export function RegimenApplyPanel({
  patientId,
  regimenId,
  defaultProblem,
  onSelectRegimen,
  onBack,
  onSaved,
}: RegimenApplyPanelProps) {
  if (!regimenId) return <RegimenPicker onSelect={onSelectRegimen} />;
  return (
    <RegimenApplyLoader
      patientId={patientId}
      regimenId={regimenId}
      defaultProblem={defaultProblem}
      onBack={onBack}
      onSaved={onSaved}
    />
  );
}

/** 承認済で有効期間内のレジメンから選ぶ。 */
function RegimenPicker({ onSelect }: { onSelect: (regimenId: number) => void }) {
  const [name, setName] = useState("");
  const list = useApplicableRegimens(name);
  const items = list.data?.items ?? [];

  return (
    <div className="regimen-picker">
      <label className="regimen-picker__search">
        レジメン名
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="部分一致で検索(かな・全半角の違いは無視)"
        />
      </label>
      <ErrorBanner error={list.error} />
      <ul className="regimen-picker__list">
        {items.map((regimen: Regimen) => (
          <li key={regimen.id}>
            <button type="button" className="regimen-picker__item" onClick={() => onSelect(regimen.id)}>
              <span className="regimen-picker__name">
                {regimen.name}
                {regimen.short_name && <span className="lab-order-item__code">（{regimen.short_name}）</span>}
              </span>
              <span className="regimen-picker__meta">
                {[
                  regimen.department_name,
                  displayOf(REGIMEN_PURPOSE_OPTIONS, regimen.purpose),
                  regimen.cycle_days > 0 ? `${regimen.cycle_days} 日/クール` : "",
                  regimen.planned_cycles !== null ? `${regimen.planned_cycles} クール` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
          </li>
        ))}
        {list.data && items.length === 0 && (
          <li className="regimen-picker__empty">承認済のレジメンがありません</li>
        )}
      </ul>
    </div>
  );
}

function RegimenApplyLoader({
  patientId,
  regimenId,
  defaultProblem,
  onBack,
  onSaved,
}: {
  patientId: string;
  regimenId: number;
  defaultProblem?: ProblemRef;
  onBack: () => void;
  onSaved: () => void;
}) {
  const detail = useRegimen(regimenId);
  const applications = useRegimenApplications(patientId);
  const create = useCreatePrescription();
  const requester = useOrderContext();
  const defaultSetting = useDefaultOrderSetting(patientId);

  if (detail.isPending) return <p>読み込み中...</p>;
  if (!detail.data) return <ErrorBanner error={detail.error} />;
  const regimen = detail.data;

  return (
    <>
      <div className="order-set-apply__head">
        <span className="regimen-apply__title">{regimen.name}</span>
        <button type="button" className="order-set-apply__back" onClick={onBack}>
          ← レジメン選択
        </button>
      </div>
      <RegimenApplyForm
        patientId={patientId}
        regimen={regimen}
        mode="apply"
        firstCycle={1}
        defaultStartDate={today()}
        defaultProblem={defaultProblem}
        conflicts={applicationConflictAdvisories(regimen.regimen_code, applications.data?.applications ?? [])}
        submitting={create.isPending}
        submitError={create.error}
        onSubmit={(values) => {
          const attribution = withOrderWard(requester, values.setting, defaultSetting);
          create.mutate(buildRegimenApplicationBundle(values, regimen, patientId, attribution), {
            onSuccess: onSaved,
          });
        }}
      />
    </>
  );
}

/** 前クールの区分を引き継ぐ。いまの入外区分の選択肢に無ければ引き継がない。 */
function pickCategory(code: string | undefined, options: { code: string }[]): string {
  return code && options.some((o) => o.code === code) ? code : "";
}

/**
 * 適用の候補から外れたレジメン(下書きに戻された・廃止・有効期間外)の注意文。
 * ［決定］**次クールの登録は止めない**。治療中の患者は続ける必要があり、マスタの都合で
 * 塞ぐ方が危ない。読める形にするだけにする(投与前チェックと同じ考え方。§7.6 の N-15)。
 */
function regimenAvailabilityNotice(regimen: RegimenDetail): string {
  const day = today();
  if (regimen.status === "draft") return "このレジメンは下書きに戻されています。";
  if (regimen.status === "retired") return "このレジメンは廃止されています。";
  if (regimen.valid_from && regimen.valid_from > day) return `このレジメンの有効期間は ${regimen.valid_from} からです。`;
  if (regimen.valid_to && regimen.valid_to < day) return `このレジメンは ${regimen.valid_to} で有効期間が終わっています。`;
  return "";
}

/**
 * レジメンマスタが適用の後に変わっていれば、その日(YYYY-MM-DD)。マスタの `updated_at` は UTC の
 * ISO 文字列、適用の `authoredOn` は JST つきの文字列なので、文字列比較ではなく時刻で比べる。
 */
function masterChangedOn(updatedAt: string, authoredOn: string): string {
  const updated = Date.parse(updatedAt);
  const authored = Date.parse(authoredOn);
  if (!Number.isFinite(updated) || !Number.isFinite(authored) || updated <= authored) return "";
  return toDateInput(new Date(updated));
}

interface RegimenCyclePanelProps {
  patientId: string;
  application: RegimenApplication;
  /** 適用のヘッダ。登録と一緒に体格・入外区分をこのクールの値に更新する(§7.6 B-8)。 */
  header: fhir4.ServiceRequest;
  cycle: number;
  startDate: string;
  /** 前クールの投与量(既定でこれを引き継ぐ)。 */
  previousCycle: PreviousCycle | null;
  /** 登録済みの最後の投与日。開始日が重なっていないかを見る(§7.6 A-7)。 */
  lastAdministered: string;
  onSaved: () => void;
}

/**
 * 適用済みのレジメンに次のクールを登録する。投与量は**前クールと同じ量**が既定で、
 * 「いまの体格で出し直す」を選べる(§7.6 B-2)。
 */
export function RegimenCyclePanel({
  patientId,
  application,
  header,
  cycle,
  startDate,
  previousCycle,
  lastAdministered,
  onSaved,
}: RegimenCyclePanelProps) {
  const detail = useRegimen(application.code || null);
  const adverseEvents = useTreatmentAdverseEvents(application.id);
  const previousAdverse = previousCycle
    ? adverseEventsOf(adverseEvents.data ?? [], application.id, previousCycle.cycle)
    : [];
  const tumorResponses = usePatientTumorResponses(patientId);
  const latestResponse = latestResponseOfTreatment(tumorResponses.data ?? [], application.id);
  const create = useCreatePrescription();
  const requester = useOrderContext();
  const defaultSetting = useDefaultOrderSetting(patientId);

  if (detail.isPending) return <p>読み込み中...</p>;
  if (!detail.data) return <ErrorBanner error={detail.error} />;
  const regimen = detail.data;

  return (
    <>
      <div className="order-set-apply__head">
        <span className="regimen-apply__title">
          {application.name} 第 {cycle} クール
        </span>
      </div>
      <RegimenApplyForm
        patientId={patientId}
        regimen={regimen}
        mode="cycle"
        availabilityNotice={regimenAvailabilityNotice(regimen)}
        firstCycle={cycle}
        defaultStartDate={startDate}
        defaultProblem={application.problem ?? undefined}
        defaultSettingOverride={application.setting || undefined}
        previousBody={{ height: application.height, weight: application.weight, bsa: application.bsa }}
        previousCycle={previousCycle}
        previousAdverse={previousAdverse}
        latestResponse={latestResponse}
        masterChangedOn={masterChangedOn(regimen.updated_at, application.authoredOn)}
        lastAdministered={lastAdministered}
        submitting={create.isPending}
        submitError={create.error}
        onSubmit={(values) => {
          const attribution = withOrderWard(requester, values.setting, defaultSetting);
          create.mutate(buildRegimenCycleBundle(values, regimen, header, patientId, attribution), {
            onSuccess: onSaved,
          });
        }}
      />
    </>
  );
}

const NO_CONFLICTS: Advisory[] = [];

interface RegimenApplyFormProps {
  patientId: string;
  regimen: RegimenDetail;
  mode: "apply" | "cycle";
  firstCycle: number;
  defaultStartDate: string;
  defaultProblem?: ProblemRef;
  /** クール追加では直近のクールの入外区分を既定にする。 */
  defaultSettingOverride?: PrescriptionSetting;
  /** クール追加では直近のクールの投与量を出した体格。体重の変化を出して見直しを促す。 */
  previousBody?: { height: number | null; weight: number | null; bsa: number | null };
  /** クール追加では前クールの投与量。既定でこれを引き継ぐ(§7.6 B-2)。 */
  previousCycle?: PreviousCycle | null;
  /** 前クールの有害事象(減量・継続の判断材料)。 */
  previousAdverse?: AdverseEventRecord[];
  /** その適用の最新の治療効果(継続の判断材料)。 */
  latestResponse?: TreatmentResponse | null;
  /**
   * 適用した後にレジメンマスタが変更された日(YYYY-MM-DD)。空なら変更なし。
   * マスタを編集すると薬剤 id が振り直されて前クールの引き当てが医薬品コード頼みになるので、
   * 投与内容を見直すよう促す(§8.13 N-2)。
   */
  masterChangedOn?: string;
  /** 適用の候補から外れたレジメン(下書き・廃止・有効期間外)の注意文。空なら該当なし。 */
  availabilityNotice?: string;
  /** 新規適用のときの注意(二重適用・併用)。 */
  conflicts?: Advisory[];
  /** 登録済みの最後の投与日(次クールの登録で重なりを見る)。 */
  lastAdministered?: string;
  submitting: boolean;
  submitError: unknown;
  onSubmit: (values: RegimenApplyValues) => void;
}

function RegimenApplyForm({
  patientId,
  regimen,
  mode,
  firstCycle,
  defaultStartDate,
  defaultProblem,
  defaultSettingOverride,
  previousBody,
  previousCycle,
  previousAdverse = [],
  latestResponse = null,
  availabilityNotice = "",
  masterChangedOn = "",
  conflicts = NO_CONFLICTS,
  lastAdministered = "",
  submitting,
  submitError,
  onSubmit,
}: RegimenApplyFormProps) {
  const defaultSetting = useDefaultOrderSetting(patientId);
  const body = useBodyMeasures(patientId);
  const codes = useMemo(() => regimen.steps.flatMap((s) => s.drugs.map((d) => d.medicine_code)), [regimen]);
  const factors = useMedicineDoseFactors(codes);
  const problems = useProblemOptions(patientId);
  // 投与前チェック(§7.6 A-1)。CCr は年齢・性別と、この画面で直した体重から出す。
  const labResults = useRecentLabResults(patientId);
  const patient = usePatient(patientId).data?.data;
  // アレルギー照合(§7.6 A-4)。薬剤の YJ コードで銘柄・成分・系統を見る。
  const allergies = useActiveAllergies(patientId);
  const allergyDrugGroups = useAllergyDrugGroups(allergies.allergies);
  // 妊娠・授乳(§7.6 A-6)。レジメンは処方・注射を自前で組むので、各フォームの注意をここで出す。
  const pregnancy = usePregnancyAdvisory(patientId);
  // 累積投与量(§7.6 A-5)。上限は用量規則に成分で持ち、患者の全適用の日オーダーから積算する。
  const doseRules = useDrugDoseRules();
  const ingredients = useIngredientIndex();
  const doseRuleCodes = useMemo(() => (doseRules.data ?? []).map((rule) => rule.code), [doseRules.data]);
  const drugGroups = useRuleDrugGroups(doseRuleCodes);
  const applications = useRegimenApplications(patientId);
  const applicationList = applications.data?.applications;
  const instanceIds = useMemo(() => (applicationList ?? []).map((a) => a.instanceId), [applicationList]);
  const dayOrders = useRegimenDayOrders(patientId, instanceIds);
  const historyPending =
    doseRules.isPending || applications.isPending || (instanceIds.length > 0 && dayOrders.isPending);
  // 薬剤ごとの警告は投与内容の行に出す。scope はステップと薬剤の位置、drugScope で薬剤 id から引く。
  const { allergyAdvisories, drugScope } = useMemo(() => {
    const result: Advisory[] = [];
    const scopes = new Map<number, { rp: number; line: number }>();
    regimen.steps.forEach((step, rp) => {
      step.drugs.forEach((drug, line) => {
        scopes.set(drug.id, { rp, line });
        for (const warning of medicationAllergyWarnings(drug.yj_code, allergies.allergies, ingredients, allergyDrugGroups)) {
          result.push({
            key: advisoryKey(warning.kind, drug.yj_code, warning.text),
            kind: warning.kind,
            severity: severityOf(warning.kind, warning.high),
            message: warning.text,
            detail: warning.detail,
            scope: { rp, line },
          });
        }
      });
    });
    return { allergyAdvisories: result, drugScope: scopes };
  }, [regimen, allergies.allergies, ingredients, allergyDrugGroups]);
  const [validationError, setValidationError, validationErrorRef] = useValidationError();

  const measures = useMemo(() => summarizeBodyMeasures(body.observations), [body.observations]);
  const setting: PrescriptionSetting = defaultSettingOverride ?? defaultSetting.setting;

  const [values, setValues] = useState<RegimenApplyValues | null>(null);
  function update<K extends keyof RegimenApplyValues>(key: K, value: RegimenApplyValues[K]) {
    setValues((v) => (v ? { ...v, [key]: value } : v));
  }

  // 体格と換算係数が読めてから初期値を作る(投与量は最初から埋まっている状態で出す)。
  useEffect(() => {
    // 累積投与量は登録済みの日オーダーが読めるまで出せないので、読めるまでフォームを出さない
    // (読み込み中に登録すると上限超過を見落とす)。
    if (values || body.isPending || labResults.isPending || historyPending || !defaultSetting.ready) return;
    if (codes.length > 0 && factors.isPending) return;
    const height = measures.height ? String(measures.height.value) : "";
    const weight = measures.weight ? String(measures.weight.value) : "";
    const bsa = bsaOf({ height, weight });
    // Calvert 式の GFR。CCr(非補正)を既定にし、無ければ eGFR を非補正に換算して使う。
    const initialRenal = summarizeRenal(labResults.observations, {
      age: patient?.birthDate ? calculateAge(patient.birthDate) : undefined,
      gender: patient?.gender,
      weight: Number(weight) || null,
    });
    const initialGfr = initialRenal.ccr ?? uncorrectedGfr(initialRenal.egfr, bsa);
    const gfrSource: GfrSource = initialRenal.ccr !== null ? "ccr" : "egfr";
    const injectionOptions = setting ? INJECTION_CATEGORY_OPTIONS[setting] : [];
    const prescriptionOptions = setting ? PRESCRIPTION_CATEGORY_OPTIONS[setting] : [];
    // 注射区分・処方区分は前クールのものを引き継ぐ(§7.6 B-4)。入外区分が変わって
    // 選択肢から外れていれば引き継がない(入院の「定時」は外来には無い)。
    const carriedInjection = pickCategory(previousCycle?.injectionCategory, injectionOptions);
    const carriedPrescription = pickCategory(previousCycle?.prescriptionCategory, prescriptionOptions);
    // ［決定］前クールがあれば**既定で引き継ぐ**。2 クール目以降で体格から出し直すと、
    // 手で入れた減量が黙って標準量に戻る(いちばん危ない側に倒れる)ため。
    const carryOver = Boolean(previousCycle);
    setValues({
      startDate: defaultStartDate,
      firstCycle,
      cycleCount: "1",
      plannedCycles: regimen.planned_cycles !== null ? String(regimen.planned_cycles) : "",
      setting,
      injectionCategory: carriedInjection || (injectionOptions.length === 1 ? injectionOptions[0].code : ""),
      prescriptionCategory:
        carriedPrescription || (prescriptionOptions.length === 1 ? prescriptionOptions[0].code : ""),
      problem: defaultProblem ?? null,
      height,
      weight,
      gfr: initialGfr !== null ? String(initialGfr) : "",
      gfrSource,
      comment: "",
      reductionReason: previousCycle?.reduction ?? "",
      carryOver,
      steps: planSteps(
        regimen,
        { bsa, weight: Number(weight) || null, gfr: initialGfr },
        factors.data?.factors ?? new Map(),
        carryOver ? previousCycle : undefined,
      ),
    });
  }, [
    values,
    body.isPending,
    defaultSetting.ready,
    factors.isPending,
    factors.data,
    codes.length,
    measures,
    setting,
    defaultStartDate,
    firstCycle,
    regimen,
    defaultProblem,
    previousCycle,
    // 検査結果は「読めたか」だけを見る(observations は毎回新しい配列で、依存に入れると
    // 毎レンダリングで効果が走る)。値そのものは values を作る 1 回だけ使う。
    labResults.isPending,
    historyPending,
  ]);

  // 投与前チェックと警告は hook なので、値が揃う前(読み込み中の早期 return)より上で組む。
  const weightValue = values ? Number(values.weight) || null : null;
  const renal = summarizeRenal(labResults.observations, {
    age: patient?.birthDate ? calculateAge(patient.birthDate) : undefined,
    gender: patient?.gender,
    weight: weightValue,
  });
  const checks = checkLabCriteria(
    regimen.lab_criteria,
    labResults.observations,
    {
      ccr: renal.ccr,
      egfr: renal.egfr,
      date: renal.creatinine?.date ?? "",
      unavailable: renal.ccrUnavailable || renal.egfrUnavailable || "クレアチニンの結果がありません",
    },
    values?.startDate ?? "",
  );
  const checkSummary = summarizeLabChecks(checks);
  const weightChange = previousBody ? compareWeight(previousBody.weight, weightValue) : null;
  const cumulativeChecks = useMemo(
    () =>
      values
        ? checkCumulativeDoses({
            regimen,
            steps: values.steps,
            cycleCount: Number(values.cycleCount) || 1,
            bsa: bsaOf(values),
            orders: dayOrders.data ?? [],
            applications: applicationList ?? [],
            doseRules: doseRules.data ?? [],
            patient: {
              age: patient?.birthDate ? (calculateAge(patient.birthDate) ?? null) : null,
              weight: null,
              egfr: renal.egfr ?? null,
              ccr: renal.ccr,
            },
            ingredients,
            drugGroups,
          })
        : [],
    [
      values,
      regimen,
      dayOrders.data,
      applicationList,
      doseRules.data,
      patient?.birthDate,
      renal.egfr,
      renal.ccr,
      ingredients,
      drugGroups,
    ],
  );
  const advisoryInput = useMemo<Advisory[]>(() => {
    const lab = regimenLabAdvisory(checkSummary);
    const weight = regimenWeightAdvisory(weightChange);
    const cumulative = regimenCumulativeAdvisories(cumulativeChecks);
    const availability: Advisory[] = [
      ...(availabilityNotice
        ? [
            {
              key: advisoryKey("regimen-availability", "unavailable"),
              kind: "regimen-availability" as const,
              severity: severityOf("regimen-availability", true),
              message: `${availabilityNotice}投与内容を確かめてください。`,
            },
          ]
        : []),
      ...(masterChangedOn
        ? [
            {
              key: advisoryKey("regimen-availability", "changed"),
              kind: "regimen-availability" as const,
              severity: severityOf("regimen-availability", true),
              message: `このレジメンは適用後(${masterChangedOn})に変更されています。投与内容を確かめてください。`,
            },
          ]
        : []),
    ];
    return [
      ...(lab ? [lab] : []),
      ...(weight ? [weight] : []),
      ...cumulative,
      ...conflicts,
      ...startDateAdvisories(values?.startDate ?? "", lastAdministered),
      ...availability,
      ...allergyAdvisories,
      ...pregnancy,
    ];
  }, [
    checkSummary,
    weightChange,
    cumulativeChecks,
    conflicts,
    values?.startDate,
    lastAdministered,
    availabilityNotice,
    masterChangedOn,
    allergyAdvisories,
    pregnancy,
  ]);
  const ruleAdvisories = useAdvisoryRuleAdvisories(patientId, mode === "apply" ? "regimen-apply" : "regimen-cycle");
  const sessionInput = useMemo(() => [...advisoryInput, ...ruleAdvisories], [advisoryInput, ruleAdvisories]);
  const session = useAdvisorySession(sessionInput, mode === "apply" ? "regimen-apply" : "regimen-cycle");
  const [confirming, setConfirming] = useState(false);

  if (!values) {
    return (
      <>
        <ErrorBanner error={body.error ?? factors.error ?? doseRules.error ?? dayOrders.error} />
        <p>読み込み中...</p>
      </>
    );
  }

  const bsa = bsaOf(values);
  const reduced = hasReducedDose(values);
  const hasAuc = regimenHasAuc(regimen);
  const hasInjection = regimenHasInjection(regimen);
  const hasOral = regimenHasOral(regimen);
  const injectionOptions = values.setting ? INJECTION_CATEGORY_OPTIONS[values.setting] : [];
  const prescriptionOptions = values.setting ? PRESCRIPTION_CATEGORY_OPTIONS[values.setting] : [];
  const cycleDays = (regimen.treatment_days ?? 0) + (regimen.rest_days ?? 0);

  /**
   * 身長・体重を変えたら投与量を出し直す(手で直した投与量も上書きされる)。
   * 前クールを引き継いでいる間は量を動かさない(体格は体表面積と CCr の表示に効く)。
   */
  function recalc(next: Pick<RegimenApplyValues, "height" | "weight">) {
    setValues((v) => {
      if (!v) return v;
      const bsa = bsaOf(next);
      const weight = Number(next.weight) || null;
      // CCr は体重で、eGFR の非補正換算は体表面積で変わる。手入力の GFR は動かさない。
      const nextRenal = summarizeRenal(labResults.observations, {
        age: patient?.birthDate ? calculateAge(patient.birthDate) : undefined,
        gender: patient?.gender,
        weight,
      });
      const derived =
        v.gfrSource === "ccr"
          ? nextRenal.ccr
          : v.gfrSource === "egfr"
            ? uncorrectedGfr(nextRenal.egfr, bsa)
            : null;
      const gfr = v.gfrSource === "manual" ? v.gfr : derived !== null ? String(derived) : "";
      return {
        ...v,
        ...next,
        gfr,
        steps: planSteps(
          regimen,
          { bsa, weight, gfr: Number(gfr) || null },
          factors.data?.factors ?? new Map(),
          v.carryOver ? previousCycle : undefined,
        ),
      };
    });
  }

  /** GFR の出どころを変える(値を入れ直して投与量を出し直す)。 */
  function changeGfrSource(source: GfrSource) {
    setValues((v) => {
      if (!v) return v;
      const bsa = bsaOf(v);
      const derived = source === "ccr" ? renal.ccr : source === "egfr" ? uncorrectedGfr(renal.egfr, bsa) : null;
      const gfr = source === "manual" ? v.gfr : derived !== null ? String(derived) : "";
      return {
        ...v,
        gfrSource: source,
        gfr,
        steps: planSteps(
          regimen,
          { bsa, weight: Number(v.weight) || null, gfr: Number(gfr) || null },
          factors.data?.factors ?? new Map(),
          v.carryOver ? previousCycle : undefined,
        ),
      };
    });
  }

  /** GFR を手で直す(出どころは手入力になる)。 */
  function changeGfr(gfr: string) {
    setValues((v) =>
      v
        ? {
            ...v,
            gfr,
            gfrSource: "manual",
            steps: planSteps(
              regimen,
              { bsa: bsaOf(v), weight: Number(v.weight) || null, gfr: Number(gfr) || null },
              factors.data?.factors ?? new Map(),
              v.carryOver ? previousCycle : undefined,
            ),
          }
        : v,
    );
  }

  /** 前クールと同じ量にする / いまの体格で出し直す(§7.6 B-2)。 */
  function changeCarryOver(carryOver: boolean) {
    setValues((v) =>
      v
        ? {
            ...v,
            carryOver,
            steps: planSteps(
              regimen,
              { bsa: bsaOf(v), weight: Number(v.weight) || null, gfr: gfrOf(v) },
              factors.data?.factors ?? new Map(),
              carryOver ? previousCycle : undefined,
            ),
          }
        : v,
    );
  }

  /** 投与率を変えたら、その薬剤だけ基準 × 体格 × 率 で出し直す。 */
  function changeRatio(stepIndex: number, drugIndex: number, ratio: string) {
    setValues((v) => {
      if (!v) return v;
      const body = { bsa: bsaOf(v), weight: Number(v.weight) || null, gfr: gfrOf(v) };
      return {
        ...v,
        carryOver: false,
        steps: v.steps.map((plan, si) =>
          si === stepIndex
            ? {
                ...plan,
                drugs: plan.drugs.map((d, di) =>
                  di === drugIndex
                    ? // 入力途中の文字列(空欄・「8」)はそのまま持つ。量は 100% として出す。
                      { ...planDrugDose(d.drug, body, factors.data?.factors ?? new Map(), Number(ratio) || 100), ratio }
                    : d,
                ),
              }
            : plan,
        ),
      };
    });
  }

  function changeSetting(next: PrescriptionSetting) {
    const inj = next ? INJECTION_CATEGORY_OPTIONS[next] : [];
    const rx = next ? PRESCRIPTION_CATEGORY_OPTIONS[next] : [];
    setValues((v) =>
      v
        ? {
            ...v,
            setting: next,
            injectionCategory: inj.length === 1 ? inj[0].code : "",
            prescriptionCategory: rx.length === 1 ? rx[0].code : "",
          }
        : v,
    );
  }

  function updateDrug(stepIndex: number, drugIndex: number, patch: Partial<RegimenDrugPlan>) {
    setValues((v) =>
      v
        ? {
            ...v,
            steps: v.steps.map((plan, si) =>
              si === stepIndex
                ? { ...plan, drugs: plan.drugs.map((d, di) => (di === drugIndex ? { ...d, ...patch } : d)) }
                : plan,
            ),
          }
        : v,
    );
  }

  function handleSubmit() {
    if (!values) return;
    const message =
      validateRegimenApply(values, regimen) ??
      (session.blocked.length > 0 ? session.blocked.map((advisory) => advisory.message).join(" / ") : null);
    setValidationError(message);
    if (message) return;
    // 確認を要する警告があれば理由を選んでから登録する。
    if (session.pending.length > 0) {
      setConfirming(true);
      return;
    }
    session.confirm([]);
    onSubmit(values);
  }

  const count = Number(values.cycleCount) || 1;
  const lastCycle = values.firstCycle + count - 1;

  return (
    <div className="regimen-apply">
      {validationError && (
        <div className="error-banner" role="alert" ref={validationErrorRef}>
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}
      <ErrorBanner error={submitError ?? labResults.error} reveal />

      <AdvisoryNotice advisories={unscopedAdvisories(session.advisories)} />
      <RegimenLabCheck checks={checks} summary={checkSummary} />
      <RegimenCumulativeCheck checks={cumulativeChecks} />
      {previousCycle && <RegimenPreviousAdverseEvents cycle={previousCycle.cycle} records={previousAdverse} />}
      <RegimenLatestResponse response={latestResponse} />

      <fieldset className="regimen-apply__fields">
        <legend>スケジュール</legend>
        <div className="lab-order-item__fields">
          <label>
            開始日(第 {values.firstCycle} クール Day 1)
            <input type="date" value={values.startDate} onChange={(e) => update("startDate", e.target.value)} />
          </label>
          <label>
            登録するクール数
            <select value={values.cycleCount} onChange={(e) => update("cycleCount", e.target.value)}>
              {Array.from({ length: MAX_REGIMEN_CYCLES_AT_ONCE }, (_, i) => String(i + 1)).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {mode === "apply" && (
            <label>
              予定クール数
              <input
                type="number"
                min="1"
                value={values.plannedCycles}
                onChange={(e) => update("plannedCycles", e.target.value)}
                placeholder="空欄なら継続"
              />
            </label>
          )}
          <div className="regimen-editor__derived">
            1 クール
            <strong>{cycleDays > 0 ? `${cycleDays} 日` : "—"}</strong>
          </div>
          {count > 1 && (
            <div className="regimen-editor__derived">
              登録範囲
              <strong>
                第 {values.firstCycle}〜{lastCycle} クール
              </strong>
            </div>
          )}
        </div>
      </fieldset>

      <fieldset className="regimen-apply__fields">
        <legend>オーダー</legend>
        <div className="lab-order-item__fields">
          <label>
            入外区分
            <select value={values.setting} onChange={(e) => changeSetting(e.target.value as PrescriptionSetting)}>
              <option value="">選択</option>
              {SETTING_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
            </select>
          </label>
          {hasInjection && (
            <label>
              注射区分
              <select value={values.injectionCategory} onChange={(e) => update("injectionCategory", e.target.value)}>
                <option value="">選択</option>
                {injectionOptions.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
          )}
          {hasOral && (
            <label>
              処方区分
              <select
                value={values.prescriptionCategory}
                onChange={(e) => update("prescriptionCategory", e.target.value)}
              >
                <option value="">選択</option>
                {prescriptionOptions.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            対象プロブレム
            <ProblemSelect value={values.problem} options={problems} onChange={(p) => update("problem", p)} />
          </label>
          <label>
            コメント
            <input type="text" value={values.comment} onChange={(e) => update("comment", e.target.value)} />
          </label>
        </div>
      </fieldset>

      <fieldset className="regimen-apply__fields">
        <legend>体格</legend>
        <div className="lab-order-item__fields">
          <label>
            身長(cm)
            <input
              type="number"
              step="0.1"
              min="0"
              value={values.height}
              onChange={(e) => recalc({ height: e.target.value, weight: values.weight })}
            />
          </label>
          <label>
            体重(kg)
            <input
              type="number"
              step="0.1"
              min="0"
              value={values.weight}
              onChange={(e) => recalc({ height: values.height, weight: e.target.value })}
            />
          </label>
          <div className="regimen-editor__derived">
            体表面積
            <strong>{bsa !== null ? `${bsa} m²` : "—"}</strong>
          </div>
          {hasAuc && (
            <>
              <label>
                GFR(mL/分)
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={values.gfr}
                  onChange={(e) => changeGfr(e.target.value)}
                />
              </label>
              <label>
                GFR の出どころ
                <select value={values.gfrSource} onChange={(e) => changeGfrSource(e.target.value as GfrSource)}>
                  {GFR_SOURCE_OPTIONS.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.display}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {previousBody && <RegimenBodyChange previous={previousBody} change={weightChange} />}
          {(measures.height || measures.weight) && (
            <div className="regimen-editor__derived">
              直近の測定
              <strong>
                {[
                  measures.height ? `${measures.height.value} ${measures.height.unit}(${measures.height.date})` : "",
                  measures.weight ? `${measures.weight.value} ${measures.weight.unit}(${measures.weight.date})` : "",
                ]
                  .filter(Boolean)
                  .join(" / ")}
              </strong>
            </div>
          )}
        </div>
      </fieldset>

      <RegimenInfoView regimen={regimen} />

      <fieldset className="regimen-apply__fields">
        <legend>投与内容</legend>
        {previousCycle && (
          <div className="regimen-apply__carry">
            <label>
              <input
                type="radio"
                name="regimen-carry-over"
                checked={values.carryOver}
                onChange={() => changeCarryOver(true)}
              />
              第 {previousCycle.cycle} クールと同じ量
              {previousCycle.reduced && <span className="regimen-check__verdict--out">減量中</span>}
            </label>
            <label>
              <input
                type="radio"
                name="regimen-carry-over"
                checked={!values.carryOver}
                onChange={() => changeCarryOver(false)}
              />
              いまの体格で出し直す
            </label>
          </div>
        )}
        {/* ステップは別の表にせず、1 つの表の中のグループ行で区切る(見出し行を繰り返さない)。 */}
        <table className="master-search__table regimen-apply__drugs">
          <thead>
            <tr>
              <th>種類</th>
              <th>医薬品</th>
              <th>基準</th>
              <th>投与率・投与量</th>
            </tr>
          </thead>
          {values.steps.map((plan, stepIndex) => (
            <tbody key={plan.step.id}>
              <tr className="regimen-apply__step-row">
                <td colSpan={4}>
                  <div className="regimen-apply__step-head">
                    <span className="regimen-apply__step-index">{stepIndex + 1}</span>
                    <span className="regimen-apply__step-name">{plan.step.name || "(見出しなし)"}</span>
                    <span className="regimen-apply__step-meta">
                      {[
                        `Day ${plan.step.days.join(", ")}`,
                        displayOf(REGIMEN_STEP_USAGE_TYPE_OPTIONS, plan.step.usage_type),
                        plan.step.usage_type === "drip" && plan.step.infusion_minutes
                          ? `${plan.step.infusion_minutes} 分`
                          : "",
                        plan.step.usage_type === "oral" && plan.step.usage ? plan.step.usage.usage_name : "",
                        plan.step.usage_type === "oral" && plan.step.dose_days ? `${plan.step.dose_days} 日分` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  {/* マスタの投与時注意。同時に開始する組(混注ではない)もここに書いてある。 */}
                  {plan.step.note && <p className="regimen-apply__step-note">{plan.step.note}</p>}
                </td>
              </tr>
              {plan.drugs.map((d, drugIndex) => (
                <tr key={d.drug.id}>
                  <td>
                    <span
                      className={`regimen-apply__role${d.drug.drug_role === "anticancer" ? " regimen-apply__role--anticancer" : ""}`}
                    >
                      {displayOf(REGIMEN_DRUG_ROLE_OPTIONS, d.drug.drug_role)}
                    </span>
                  </td>
                  <td>{d.drug.resolved_name ?? d.drug.medicine_code}</td>
                  <td>
                    {d.drug.dose_value !== null
                      ? doseBasisLabel(d.drug.dose_basis, Number(d.drug.dose_value), d.drug.dose_unit ?? "")
                      : ""}
                    {d.drug.dose_max !== null && (
                      <span className="lab-order-item__code">（上限 {Number(d.drug.dose_max)}）</span>
                    )}
                  </td>
                  {/* 抗がん剤の指示は力価(mg)なので入力欄は力価にし、オーダーに載る
                      製剤数(瓶・錠)は換算して下に添える。製剤単位が基準の補液などは
                      製剤数をそのまま入れる。 */}
                  <td>
                    {canReduceDose(d.drug) && (
                      <span className="regimen-apply__ratio">
                        <input
                          type="number"
                          step="1"
                          min="1"
                          max="100"
                          className="regimen-editor__num-input"
                          value={d.ratio}
                          onChange={(e) => changeRatio(stepIndex, drugIndex, e.target.value)}
                        />
                        %
                      </span>
                    )}
                    {d.input === "amount" ? (
                      <>
                        <span className="regimen-apply__dose">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            className="regimen-editor__num-input"
                            value={d.amount}
                            onChange={(e) => updateDrug(stepIndex, drugIndex, { amount: e.target.value })}
                          />
                          {d.unit}
                        </span>
                        <span className="regimen-apply__packs-hint" title={`1 ${d.packUnit} = ${d.factor} ${d.unit}`}>
                          ≒ {planPacks(d) || "—"} {d.packUnit}
                        </span>
                        {d.capped && <span className="regimen-apply__packs-hint">上限で止めています</span>}
                      </>
                    ) : (
                      <>
                        <span className="regimen-apply__dose">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            className="regimen-editor__num-input"
                            value={d.packs}
                            onChange={(e) => updateDrug(stepIndex, drugIndex, { packs: e.target.value })}
                          />
                          {d.packUnit}
                        </span>
                        {d.amount && (
                          <span className="regimen-apply__packs-hint">
                            {d.amount} {d.unit} 相当
                          </span>
                        )}
                      </>
                    )}
                    {d.manualReason && <span className="regimen-apply__manual">{d.manualReason}</span>}
                    {(() => {
                      const scope = drugScope.get(d.drug.id);
                      return scope ? (
                        <AdvisoryInlineMarks advisories={advisoriesOfScope(session.advisories, scope.rp, scope.line)} />
                      ) : null;
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </fieldset>

      {reduced && (
        <fieldset className="regimen-apply__fields">
          <legend>減量</legend>
          <div className="lab-order-item__fields">
            <label className="regimen-apply__reason">
              減量理由
              <input
                type="text"
                value={values.reductionReason}
                onChange={(e) => update("reductionReason", e.target.value)}
              />
            </label>
          </div>
        </fieldset>
      )}

      <div className="lab-order-item__actions">
        <button type="button" onClick={handleSubmit} disabled={submitting}>
          {mode === "apply" ? "レジメン適用" : "クール登録"}
        </button>
      </div>
      {confirming && (
        <AdvisoryConfirmModal
          advisories={session.pending}
          submitting={submitting}
          onConfirm={(overrides) => {
            session.confirm(overrides);
            setConfirming(false);
            onSubmit(values);
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
