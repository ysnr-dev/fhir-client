import { makeFieldUpdater } from "../lib/form";
import { today } from "../lib/dates";
import { Fragment, useId, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  lookupMedicineAttributes,
  searchMedicineUsages,
  type Medicine,
  type MedicineUsage,
  type PromisedPrescription,
} from "../api/masterClient";
import { nextPromisedGroup, promisedLinesOf, promisedSpan, rescalePromised } from "../fhir/promisedPrescriptionHelpers";
import { advisoryOrderItemsOf } from "../fhir/advisoryRuleHelpers";
import { refreshProblemDisplay } from "../fhir/conditionHelpers";
import {
  acceptsBulkDoseDays,
  defaultDoseField,
  BROUGHT_CATEGORY,
  canBlockSubstitution,
  CATEGORY_OPTIONS,
  convertDoseField,
  convertPromisedLine,
  defaultPrescriptionCategory,
  DISPENSE_INSTRUCTION_OPTIONS,
  DOSE_BASIS_OPTIONS,
  doseFieldKind,
  lineDoseAmounts,
  rpDoseFieldLabel,
  emptyMedicineLine,
  emptyPrescriptionForm,
  emptyRp,
  hasDoseCount,
  hasDoseDays,
  buildPrescriptionDraftOrders,
  SETTING_OPTIONS,
  SUBSTITUTION_BLOCK_OPTIONS,
  type DoseBasis,
  type MedicineLineValues,
  type PrescriptionFormValues,
  type DispenseInstruction,
  type PrescriptionSetting,
  type RpValues,
  type SubstitutionBlock,
} from "../fhir/prescriptionHelpers";
import { isAsNeededUsage, timesPerDay, usageCommentSubject } from "../fhir/medicationScheduleHelpers";
import {
  emptySupplement,
  isValidUnevenDose,
  supplementError,
  unevenDailyDose,
  unevenTimingLabels,
} from "../fhir/supplementaryUsage";
import { presetUsageFilters } from "../fhir/usageMapping";
import { usePrescriptionCategoryDefaults } from "../api/queries";
import { useBulkStartDate } from "../hooks/useBulkStartDate";
import { focusField, useFocusAfterRender } from "../hooks/useFocusAfterRender";
import { useProblemOptions } from "../hooks/useProblemOptions";
import { useValidationError } from "../hooks/useValidationError";
import type { ValidationFailure } from "../lib/validation";
import { ErrorBanner } from "./ErrorBanner";
import { shownValidationError, useFieldAlert } from "./FieldAlert";
import { checkEndDate, FormularyMark, MedicineCautionMarks, useMedicationAdvisories } from "./MedicineWarnings";
import {
  prescriptionCategoryOption,
  prescriptionCheckRpOf,
  prescriptionDispensing,
} from "../fhir/prescriptionCheckHelpers";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryInlineMarks, AdvisoryNotice } from "./AdvisoryNotice";
import { CdsCardLinks } from "./CdsCardList";
import { feedbackParams, PrescriptionOrderSelectCards } from "./PrescriptionCdsCards";
import { fetchCdsOrderHook, type CdsCard } from "../api/cdsClient";
import { useSendCdsFeedback } from "../api/cdsQueries";
import { fetchMedicineDoseUnits, useAdvisoryOverrideReasons, useMedicineDoseUnits } from "../api/masterQueries";
import { substitutedFromLabel } from "../fhir/medicineSubstitutionHelpers";
import { useSubstituteOnOpen } from "../hooks/useSubstituteOnOpen";
import { fromPackUnit, switchDoseUnit, withPackageUnit } from "../fhir/doseConversionHelpers";
import { type Advisory, advisoriesOfScope, unscopedAdvisories } from "../fhir/advisoryHelpers";
import { cdsCardAdvisories, cdsCardOfAdvisory, overrideReasonsOf } from "../fhir/cdsCardHelpers";
import { useAdvisoryRuleAdvisories } from "../hooks/useAdvisoryRuleAdvisories";
import { useAdvisorySession } from "../hooks/useAdvisorySession";
import { usePregnancyAdvisory } from "../hooks/usePatientStateAdvisories";
import { useOrderContext } from "../hooks/useOrderContext";
import { DoseDaysBulkModal } from "./DoseDaysBulkModal";
import { MedicineSearchModal } from "./MedicineSearchModal";
import { ProblemSelect } from "./ProblemSelect";
import { DoseUnitSelect } from "./DoseUnitSelect";
import { RowMenu } from "./RowMenu";
import { SupplementaryUsageEditor, UnevenDoseEditor } from "./SupplementaryUsageEditor";
import { UsageSearchModal } from "./UsageSearchModal";
import { ClockIcon } from "./icons/ClockIcon";
import { PillIcon } from "./icons/PillIcon";
import { SlidersIcon } from "./icons/SlidersIcon";
import { TrashIcon } from "./icons/TrashIcon";

interface PrescriptionFormProps {
  // 対象プロブレムの候補(この患者のプロブレムリスト)を引くのに使う。
  patientId: string;
  initialValues?: PrescriptionFormValues;
  onSubmit: (values: PrescriptionFormValues) => void;
  submitting: boolean;
  submitError?: unknown;
  submitLabel?: string;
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
  /**
   * 開いたときに、投与開始日に使えない薬(採用中止日を迎えた薬・廃止日を過ぎた薬)を薬剤付加情報の代替薬に
   * 置き換える。DO とセットの展開で渡す。
   */
  substituteUnavailable?: boolean;
}

type ModalState =
  | { kind: "usage"; rpIndex: number }
  // added は「医薬品追加」で足した行を選んでいるとき。
  | { kind: "medicine"; rpIndex: number; medIndex: number; added?: boolean }
  | { kind: "doseDays" }
  | null;

/**
 * RP の用量欄が入力区分に従うか(見出しで区分を切り替えられるか)。用法が未選択か、日数を持ち回数の分かる用法で
 * 不均等でない行があるとき。頓用・外用・回数の分からない用法の RP は見出しを文字で出す。
 */
function followsDoseBasis(rp: RpValues): boolean {
  if (!rp.usage) return true;
  if (!hasDoseDays(rp.usage.usage_code, rp.usage.basic_usage_category)) return false;
  return timesPerDay(rp.usage.usage_code) !== null && rp.medicines.some((med) => !med.unevenDoses);
}

/** 医薬品名の行の右端に添える、もう一方の量(1 回量の欄なら 1 日量、1 日量の欄なら 1 回量)。 */
function OtherDose({ rp, line, basis }: { rp: RpValues; line: MedicineLineValues; basis: DoseBasis | undefined }) {
  const kind = doseFieldKind(rp, line, basis);
  const amounts = lineDoseAmounts(rp, line, basis);
  const unit = line.medicine?.unit_name ?? "";
  const text =
    kind === "single" && amounts?.daily !== undefined
      ? `1日 ${amounts.daily}${unit}`
      : kind === "daily" && amounts?.single !== undefined
        ? `1回 ${amounts.single}${unit}`
        : "";
  return text ? <span className="rp-card__dose-other">{text}</span> : null;
}

/** 必須チェックで弾いた項目の鍵。ラベルの印(FieldAlert)の宛先になる。RP・医薬品ごとの項目は添字付き。 */
type PrescriptionField =
  | "startDate"
  | "setting"
  | "category"
  | "rps"
  | `usage:${number}`
  | `doseDays:${number}`
  | `doseCount:${number}`
  | `supplement:${number}`
  | `medicines:${number}`
  | `medicine:${number}:${number}`
  | `uneven:${number}:${number}`
  | `dose:${number}:${number}`;

/** 一般名処方を受けるか(外来の院外処方だけ)。 */
function allowsGeneric(values: PrescriptionFormValues): boolean {
  return values.setting === "outpatient" && values.category === "external";
}

/**
 * 登録前の入力検証。落ちた項目を順に返す(先頭が登録時に出す文言)。
 * 共通項目はそれぞれ、RP は 1 つにつき最初の失敗だけを集める。登録時に弾くのと、
 * 弾いた項目が直されたかを表示側で見るのとで同じ規則を使う。
 */
function validationFailures(
  values: PrescriptionFormValues,
  setMode: boolean,
): ValidationFailure<PrescriptionField>[] {
  const failures: ValidationFailure<PrescriptionField>[] = [];
  // セットの内容としての入力では投与開始日を持たない(適用時に入れる)。
  if (!setMode && !values.startDate) {
    failures.push({ field: "startDate", message: "投与開始日は必須です。" });
  }
  if (!values.setting) failures.push({ field: "setting", message: "入外区分は必須です。" });
  if (!values.category) failures.push({ field: "category", message: "処方区分は必須です。" });
  if (values.rps.length === 0) failures.push({ field: "rps", message: "RPを1件以上登録してください。" });

  const allowGeneric = allowsGeneric(values);
  for (let i = 0; i < values.rps.length; i++) {
    const failure = rpValidationFailure(values.rps[i], i, allowGeneric);
    if (failure) failures.push(failure);
  }
  return failures;
}

function rpValidationFailure(
  rp: PrescriptionFormValues["rps"][number],
  i: number,
  allowGeneric: boolean,
): ValidationFailure<PrescriptionField> | null {
  const rpLabel = `RP${i + 1}`;
  if (!rp.usage) return { field: `usage:${i}`, message: `${rpLabel}: 用法を選択してください。` };
  if (hasDoseDays(rp.usage.usage_code, rp.usage.basic_usage_category)) {
    if (!rp.doseDays || Number(rp.doseDays) < 1) {
      return { field: `doseDays:${i}`, message: `${rpLabel}: 投与日数を入力してください。` };
    }
  }
  if (hasDoseCount(rp.usage.usage_code, rp.usage.basic_usage_category)) {
    if (!rp.doseCount || Number(rp.doseCount) < 1) {
      return { field: `doseCount:${i}`, message: `${rpLabel}: 投与回数を入力してください。` };
    }
  }
  if (rp.supplement) {
    const error = supplementError(rp.supplement);
    if (error) return { field: `supplement:${i}`, message: `${rpLabel}: ${error}` };
  }
  if (rp.medicines.length === 0) {
    return { field: `medicines:${i}`, message: `${rpLabel}: 医薬品を1件以上登録してください。` };
  }
  for (let j = 0; j < rp.medicines.length; j++) {
    const med = rp.medicines[j];
    if (!med.medicine) {
      return { field: `medicine:${i}:${j}`, message: `${rpLabel}: 医薬品を選択してください。` };
    }
    // 入外区分・処方区分は医薬品を選んだ後でも変えられるので、送信前にもう一度見る。
    if (med.medicine.generic && !allowGeneric) {
      return {
        field: `medicine:${i}:${j}`,
        message: `${rpLabel}: 一般名(${med.medicine.name})は外来の院外処方でのみ使えます。`,
      };
    }
    if (med.unevenDoses && !med.unevenDoses.every(isValidUnevenDose)) {
      return {
        field: `uneven:${i}:${j}`,
        message: `${rpLabel}: 不均等投与の量は数字と小数点で6桁以内で入力してください。`,
      };
    }
    if (!med.dose || Number(med.dose) <= 0) {
      return { field: `dose:${i}:${j}`, message: `${rpLabel}: 用量を入力してください。` };
    }
  }
  return null;
}

/** 医薬品追加の前の検証。未選択の行があるうちは行を増やさない。 */
function findUnselectedMedicine(
  rp: PrescriptionFormValues["rps"][number],
  rpIndex: number,
): ValidationFailure<PrescriptionField> | null {
  const j = rp.medicines.findIndex((m) => !m.medicine);
  if (j < 0) return null;
  return {
    field: `medicine:${rpIndex}:${j}`,
    message: "医薬品が未選択のレコードがあります。選択してから追加してください。",
  };
}

function removeButton(onClick: () => void, label: string) {
  return (
    <button
      type="button"
      className="rp-card__icon-button"
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <TrashIcon />
    </button>
  );
}

export function PrescriptionForm({
  patientId,
  initialValues,
  onSubmit,
  submitting,
  submitError,
  submitLabel = "登録",
  bulkStartDate,
  setMode = false,
  hideSubmit = false,
  orderId,
  substituteUnavailable = false,
}: PrescriptionFormProps) {
  // 処方区分の初期値(施設設定。入外区分ごとに持つ)。区分が決まっていないフォーム
  // (新規・DO で入外区分が変わったとき)にだけ入れ、入力済み・保存済みの区分は動かさない。
  const categoryDefaults = usePrescriptionCategoryDefaults();
  const [values, setValues] = useState<PrescriptionFormValues>(() => {
    const initial = initialValues ?? emptyPrescriptionForm();
    // 用量の入力区分を持たないのは新規の空のフォームだけ(施設設定の初期値で開く)。
    const base = { ...initial, doseBasis: initial.doseBasis ?? categoryDefaults.doseBasis };
    if (base.category) return base;
    return {
      ...base,
      category: defaultPrescriptionCategory(categoryDefaults.defaults, base.setting),
    };
  });
  // 使えない薬の代替薬への置き換え。持参薬の継続は調剤しないので置き換えない。
  const substitution = useSubstituteOnOpen({
    enabled: substituteUnavailable && values.category !== BROUGHT_CATEGORY.code,
    values,
    setValues,
    startDate: values.startDate,
    internal: prescriptionDispensing(values.setting, values.category) === "internal",
    prepare: withPackageUnit,
  });
  const [validationError, setValidationError, validationErrorRef, invalidField] =
    useValidationError<PrescriptionField>();
  const [modal, setModal] = useState<ModalState>(null);
  // キーボードだけで続けて入力できるよう、モーダルを閉じたら次に触る欄へ移す。
  const formId = useId();
  const commentInputId = `${formId}-comment`;
  const doseInputId = (rpIndex: number, medIndex: number) => `${formId}-dose-${rpIndex}-${medIndex}`;
  const medicineButtonId = (rpIndex: number, medIndex: number) => `${formId}-medicine-${rpIndex}-${medIndex}`;
  const usageButtonId = (rpIndex: number) => `${formId}-usage-${rpIndex}`;
  const doseDaysInputId = (rpIndex: number) => `${formId}-dose-days-${rpIndex}`;
  const doseCountInputId = (rpIndex: number) => `${formId}-dose-count-${rpIndex}`;
  const usageCommentInputId = (rpIndex: number) => `${formId}-usage-comment-${rpIndex}`;
  const focusAfterRender = useFocusAfterRender();
  // コメント欄は常に入力する訳ではないため、既に値がある場合のみ初期表示し、
  // それ以外は処方共通のメニューから表示する。
  const [commentOpen, setCommentOpen] = useState(Boolean(initialValues?.comment));

  // 対象プロブレムの候補。POMR では「#1 糖尿病に対する処方」のように、オーダー 1 件を
  // 1 つのプロブレムに紐付ける(RP ごとに分けたいときはオーダーを分けて登録する)。
  const problemOptions = useProblemOptions(patientId);

  // 薬剤の安全性チェック(アレルギー・重複投与)。オーダーセットの内容入力では患者が
  // 決まらないので出さない(妊娠の注意と同じ)。
  // 持参薬から起こした処方は区分・入外区分を変えさせない(持参薬の継続からだけ作る区分)。
  const brought = values.category === BROUGHT_CATEGORY.code;
  const broughtIds = useMemo(
    () =>
      values.rps.flatMap((rp) =>
        rp.medicines.flatMap((m) => (m.broughtMedicationId ? [m.broughtMedicationId] : [])),
      ),
    [values.rps],
  );
  const checkedRps = useMemo(
    () => values.rps.map((rp) => prescriptionCheckRpOf(rp, values.doseBasis)),
    [values.rps, values.doseBasis],
  );
  const requester = useOrderContext();
  const categoryOption = useMemo(
    () => prescriptionCategoryOption(values.setting, values.category),
    [values.setting, values.category],
  );
  // 選んだ薬の警告と、医薬品を選ぶモーダルの候補の印は同じ条件で照合する。
  const medicationCheck = {
    patientId: setMode ? "" : patientId,
    startDate: values.startDate,
    endDate: checkEndDate(values.startDate, checkedRps),
    excludeOrderId: orderId,
    excludeBroughtIds: broughtIds,
    dispensing: prescriptionDispensing(values.setting, values.category),
    departmentId: requester.departmentId,
    category: categoryOption,
  };
  const medicationAdvisories = useMedicationAdvisories({ ...medicationCheck, rps: checkedRps });
  // 催奇形性・乳汁移行の判断に要るので、妊娠中・授乳中は入力欄の前に出す。
  const pregnancy = usePregnancyAdvisory(setMode ? "" : patientId);
  const orderItems = useMemo(() => advisoryOrderItemsOf(checkedRps), [checkedRps]);
  const ruleAdvisories = useAdvisoryRuleAdvisories(setMode ? "" : patientId, "prescription", orderItems);
  const advisoryInput = useMemo(
    () => [...medicationAdvisories, ...pregnancy, ...ruleAdvisories],
    [medicationAdvisories, pregnancy, ruleAdvisories],
  );
  const session = useAdvisorySession(advisoryInput, "prescription", !setMode);
  const masterReasons = useAdvisoryOverrideReasons();
  const feedback = useSendCdsFeedback();

  // 外部の判断支援(CDS Hooks の order-select / order-sign)。患者が決まらないオーダーセットの内容入力と、
  // 外から一括 submit する画面(確認モーダルを挟めない)では呼ばない。
  const cdsEnabled = !setMode && !hideSubmit;
  const draftOrders = useMemo(
    () => buildPrescriptionDraftOrders(values, patientId, requester),
    [values, patientId, requester],
  );
  /** 登録前の確認に出す警告と、そのうち外部の判断支援(order-sign)のカード。 */
  const [confirm, setConfirm] = useState<{ advisories: Advisory[]; cards: CdsCard[] } | null>(null);
  const [signing, setSigning] = useState(false);

  // 力価の換算行を持つ医薬品は、単位を薬価算定単位と力価の単位から選べる。
  const medicineCodes = useMemo(
    () => values.rps.flatMap((rp) => rp.medicines.flatMap((m) => (m.medicine ? [m.medicine.medicine_code] : []))),
    [values.rps],
  );
  const { data: doseUnits } = useMedicineDoseUnits(medicineCodes);

  // 一般名処方は保険上、外来の院外処方でだけ算定できる。
  const allowGeneric = allowsGeneric(values);
  // 今の入力で落ちる項目。登録時は先頭で弾き、弾いた項目が直されたら(同じ項目が
  // 落ちなくなったら)バナーと印を消す。
  const failures = useMemo(() => validationFailures(values, setMode), [values, setMode]);
  const liveFailure = failures.find((f) => f.field === invalidField) ?? failures[0] ?? null;
  const shownError = shownValidationError(validationError, invalidField, liveFailure);
  const fieldAlert = useFieldAlert<PrescriptionField>(invalidField, shownError);

  const update = makeFieldUpdater(setValues);

  // セット適用で投与開始日をまとめて入れる。
  useBulkStartDate(bulkStartDate, (date) => update("startDate", date));

  function updateRp(rpIndex: number, patch: Partial<RpValues>) {
    setValues((v) => ({
      ...v,
      rps: v.rps.map((rp, i) => (i === rpIndex ? { ...rp, ...patch } : rp)),
    }));
  }

  function updateMedicine(rpIndex: number, medIndex: number, patch: Partial<MedicineLineValues>) {
    setValues((v) => ({
      ...v,
      rps: v.rps.map((rp, i) =>
        i === rpIndex
          ? { ...rp, medicines: rp.medicines.map((m, j) => (j === medIndex ? { ...m, ...patch } : m)) }
          : rp,
      ),
    }));
  }

  // 入外区分を変えると処方区分の選択肢ごと変わるので、区分はその入外区分の初期値
  // (施設設定)に入れ替える。初期値が無ければ未選択に戻す。
  function handleSettingChange(setting: PrescriptionSetting) {
    setValues((v) => ({
      ...v,
      setting,
      category: defaultPrescriptionCategory(categoryDefaults.defaults, setting),
    }));
  }

  function addRp() {
    setValues((v) => ({
      ...v,
      rps: [...v.rps, { ...emptyRp, medicines: [{ ...emptyMedicineLine }] }],
    }));
    setModal({ kind: "medicine", rpIndex: values.rps.length, medIndex: 0 });
  }

  // 投与日数をまとめて変えられる RP。1 つなら RP の欄で足りるので、2 つ以上あるときだけ一括変更を押せる。
  const bulkDaysRps = values.rps.filter(acceptsBulkDoseDays);

  function applyBulkDoseDays(doseDays: string) {
    setValues((v) => ({
      ...v,
      rps: v.rps.map((rp) => (acceptsBulkDoseDays(rp) ? { ...rp, doseDays } : rp)),
    }));
    focusAfterRender(doseDaysInputId(values.rps.findIndex(acceptsBulkDoseDays)));
    setModal(null);
  }

  function removeRp(rpIndex: number) {
    setValues((v) => ({ ...v, rps: v.rps.filter((_, i) => i !== rpIndex) }));
  }

  function toggleDispenseInstruction(rpIndex: number, code: DispenseInstruction) {
    const current = values.rps[rpIndex].dispenseInstructions ?? [];
    updateRp(rpIndex, {
      dispenseInstructions: current.includes(code)
        ? current.filter((c) => c !== code)
        : [...current, code],
    });
  }


  // 入力区分を切り替えたら、用量欄を新しい区分の量に換算する。換算したまま戻したときは、丸めの誤差が
  // 出ないよう換算前の値に戻す。
  function handleDoseBasisChange(basis: DoseBasis) {
    setValues((v) => ({
      ...v,
      doseBasis: basis,
      rps: v.rps.map((rp) => ({
        ...rp,
        medicines: rp.medicines.map((med) => {
          if (med.promised) return convertPromisedLine(med, { rp, basis: v.doseBasis }, { rp, basis });
          if (med.doseBeforeSwitch && med.dose === med.doseBeforeSwitch.converted) {
            return { ...med, dose: med.doseBeforeSwitch.dose, doseBeforeSwitch: undefined };
          }
          const dose = convertDoseField({ rp, line: med, basis: v.doseBasis }, { rp, line: med, basis });
          return dose === med.dose ? med : { ...med, dose, doseBeforeSwitch: { dose: med.dose, converted: dose } };
        }),
      })),
    }));
  }

  // 不均等を付け外しすると用量欄の意味(不均等は 1 日量)が変わるので、量も換算する。
  function setUneven(rpIndex: number, medIndex: number, unevenDoses: string[] | null) {
    const rp = values.rps[rpIndex];
    const med = rp.medicines[medIndex];
    const dose = convertDoseField(
      { rp, line: med, basis: values.doseBasis },
      { rp, line: { ...med, unevenDoses }, basis: values.doseBasis },
    );
    updateMedicine(rpIndex, medIndex, { unevenDoses, dose });
  }

  function updateUnevenDoses(rpIndex: number, medIndex: number, unevenDoses: string[]) {
    updateMedicine(rpIndex, medIndex, { unevenDoses, dose: unevenDailyDose(unevenDoses) });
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

  // 用量欄の Enter で、次の医薬品の用量欄へ移る。最後の医薬品なら医薬品を追加する。用量が空のときと、
  // 医薬品を選んだ Enter の押しっぱなしでは進まない。
  function handleDoseKeyDown(e: KeyboardEvent<HTMLInputElement>, rpIndex: number, medIndex: number) {
    if (e.key !== "Enter" || e.repeat || e.nativeEvent.isComposing || !e.currentTarget.value) return;
    const { medicines } = values.rps[rpIndex];
    if (!medicines[medIndex].medicine) return;
    const next = medIndex + promisedSpan(medicines, medIndex);
    if (next < medicines.length) focusField(doseInputId(rpIndex, next));
    else addMedicine(rpIndex);
  }

  // 薬を選ばずに閉じたら、選ぶために足した行を残さず、続きの用法へ移る。
  function closeMedicineModal() {
    if (modal?.kind !== "medicine") return;
    if (modal.added) {
      removeMedicine(modal.rpIndex, modal.medIndex);
      focusAfterRender(usageButtonId(modal.rpIndex));
    } else {
      focusAfterRender(medicineButtonId(modal.rpIndex, modal.medIndex));
    }
    setModal(null);
  }

  function removeMedicine(rpIndex: number, medIndex: number) {
    setValues((v) => ({
      ...v,
      rps: v.rps.map((rp, i) =>
        i === rpIndex ? { ...rp, medicines: rp.medicines.filter((_, j) => j !== medIndex) } : rp,
      ),
    }));
  }

  function handleUsageSelect(usage: MedicineUsage) {
    if (modal?.kind !== "usage") return;
    // 不均等は服用回数が用法で決まるので、回数に合わせて詰め直す。不均等にできない
    // 用法に変えたら外す(1 日量はそのまま残す)。
    const labels = unevenTimingLabels(usage.usage_code);
    const rp = values.rps[modal.rpIndex];
    // 投与日数・投与回数は、選んだ用法でも使うものだけ残す。
    const byDays = hasDoseDays(usage.usage_code, usage.basic_usage_category);
    const byCount = hasDoseCount(usage.usage_code, usage.basic_usage_category);
    // 補足の要る用法では用法コメントの欄を開く。要らない用法に替えたら、そのために開いた空の欄は閉じる。
    const needsComment = usageCommentSubject(usage.usage_code) !== null;
    const openedForUsage = usageCommentSubject(rp.usage?.usage_code) !== null && !rp.usageComment;
    updateRp(modal.rpIndex, {
      usage,
      doseDays: byDays ? rp.doseDays : "",
      doseCount: byCount ? rp.doseCount : "",
      supplement: isAsNeededUsage(usage.usage_code) ? null : rp.supplement,
      showUsageComment: needsComment || (rp.showUsageComment && !openedForUsage),
      medicines: rp.medicines.map((med) => {
        if (med.promised) {
          return convertPromisedLine(med, { rp, basis: values.doseBasis }, { rp: { usage }, basis: values.doseBasis });
        }
        if (!med.unevenDoses && !med.dose && med.defaultDose) {
          const dose = waitingDefaultDose(med, usage, values.doseBasis);
          return dose ? { ...med, dose } : med;
        }
        if (!med.unevenDoses) {
          // 回数の分からない用法との行き来では用量欄の意味(1 回量 / 1 日量)が変わるので換算する。
          const dose = convertDoseField(
            { rp, line: med, basis: values.doseBasis },
            { rp: { usage }, line: med, basis: values.doseBasis },
          );
          return dose === med.dose ? med : { ...med, dose };
        }
        if (!labels) {
          const dose = convertDoseField(
            { rp, line: med, basis: values.doseBasis },
            { rp: { usage }, line: { ...med, unevenDoses: null }, basis: values.doseBasis },
          );
          return { ...med, unevenDoses: null, dose };
        }
        const unevenDoses = labels.map((_, i) => med.unevenDoses?.[i] ?? "");
        return { ...med, unevenDoses, dose: unevenDailyDose(unevenDoses) };
      }),
    });
    const nextFieldId = byDays
      ? doseDaysInputId
      : byCount
        ? doseCountInputId
        : needsComment
          ? usageCommentInputId
          : usageButtonId;
    focusAfterRender(nextFieldId(modal.rpIndex));
    setModal(null);
  }

  function closeUsageModal() {
    if (modal?.kind === "usage") focusAfterRender(usageButtonId(modal.rpIndex));
    setModal(null);
  }

  const pickedLine = modal?.kind === "medicine" ? values.rps[modal.rpIndex]?.medicines[modal.medIndex] : undefined;

  function handleMedicineSelect(medicine: Medicine) {
    if (modal?.kind !== "medicine") return;
    const { rpIndex, medIndex } = modal;
    const medicines = values.rps[rpIndex].medicines;
    if (medicines[medIndex]?.promised) {
      updateRp(rpIndex, {
        medicines: [
          ...medicines.slice(0, medIndex),
          { ...emptyMedicineLine, medicine: withPackageUnit(medicine) },
          ...medicines.slice(medIndex + promisedSpan(medicines, medIndex)),
        ],
      });
    } else {
      updateMedicine(rpIndex, medIndex, {
        medicine: withPackageUnit(medicine),
        potency: false,
        substitutedFrom: undefined,
        defaultDose: undefined,
      });
      // 初期値は入力の補助なので、読めなければ入れないだけにする。
      if (!medicine.generic) applyMedicineDefaults(rpIndex, medIndex, medicine.medicine_code).catch(() => {});
    }
    focusAfterRender(doseInputId(rpIndex, medIndex));
    setModal(null);
  }

  // 用法が決まるのを待っていた用量の初期値(薬価算定単位)を、行の単位と用法に合わせた用量欄の値にする。
  // 行の単位が分かるまで(換算行の読み込み中)と、不均等・入力済みの行は null(入れない)。
  function waitingDefaultDose(med: MedicineLineValues, usage: MedicineUsage | null, basis: DoseBasis | undefined) {
    if (med.unevenDoses || med.dose || !med.defaultDose || !med.medicine || !doseUnits) return null;
    const amount = fromPackUnit(med.defaultDose, med.medicine.unit_name, doseUnits.get(med.medicine.medicine_code));
    return amount ? defaultDoseField(amount, { usage }, basis) : null;
  }

  // 選んだ薬の用量・用法の初期値(薬剤付加情報)を入れる。用法は用法の決まっていない RP にだけ、
  // 用量は空の欄にだけ入れる(入力済みの値は動かさない)。読んでいる間に行が変わっていたら何もしない。
  // 用量の初期値は薬価算定単位での量なので、行の単位(包装単位など)に直して入れる。
  async function applyMedicineDefaults(rpIndex: number, medIndex: number, medicineCode: string) {
    const flags = (await lookupMedicineAttributes([medicineCode])).get(medicineCode);
    const defaultDose = flags?.default_dose ?? undefined;
    const usageCode = flags?.default_usage_code;
    if (!defaultDose && !usageCode) return;
    const units = defaultDose ? (await fetchMedicineDoseUnits([medicineCode])).get(medicineCode) : undefined;
    const defaultUsage = usageCode
      ? (await searchMedicineUsages({ usage_code: usageCode, per: 1 })).items[0]
      : undefined;
    setValues((current) => {
      const rp = current.rps[rpIndex];
      const line = rp?.medicines[medIndex];
      if (!rp || line?.medicine?.medicine_code !== medicineCode) return current;
      const usage = rp.usage ?? defaultUsage ?? null;
      const amount = !line.dose && defaultDose ? fromPackUnit(defaultDose, line.medicine.unit_name, units) : null;
      const dose = amount ? defaultDoseField(amount, { usage }, current.doseBasis) : null;
      return {
        ...current,
        rps: current.rps.map((r, i) =>
          i === rpIndex
            ? {
                ...r,
                usage,
                showUsageComment:
                  r.showUsageComment || (!r.usage && usageCommentSubject(usage?.usage_code) !== null),
                medicines: r.medicines.map((m, j) => {
                  if (j === medIndex) return { ...m, defaultDose, ...(dose ? { dose } : {}) };
                  // 用法の初期値で用法が決まったら、用法を待っていたほかの行にも用量の初期値を入れる。
                  const waiting = r.usage ? null : waitingDefaultDose(m, usage, current.doseBasis);
                  return waiting ? { ...m, dose: waiting } : m;
                }),
              }
            : r,
        ),
      };
    });
  }

  // 約束処方を選んだら、開いていた行(約束処方ならその構成薬すべて)を構成薬の行に置き換える。量は基準量から始める。
  function handlePromisedSelect(master: PromisedPrescription, medicines: Medicine[]) {
    if (modal?.kind !== "medicine") return;
    const { rpIndex, medIndex } = modal;
    const rp = values.rps[rpIndex];
    const byCode = new Map(medicines.map((medicine) => [medicine.medicine_code, medicine]));
    const lines = promisedLinesOf(master, nextPromisedGroup(rp.medicines)).flatMap((line) => {
      const medicine = byCode.get(line.medicineCode);
      if (!medicine) return [];
      return [
        {
          ...emptyMedicineLine,
          medicine: { ...medicine, unit_name: line.unit ?? medicine.unit_name },
          dose: line.dose,
          promised: line.promised,
        },
      ];
    });
    const instructions = rp.dispenseInstructions ?? [];
    updateRp(rpIndex, {
      medicines: [
        ...rp.medicines.slice(0, medIndex),
        ...lines,
        ...rp.medicines.slice(medIndex + promisedSpan(rp.medicines, medIndex)),
      ],
      ...(master.mix && !instructions.includes("MX") ? { dispenseInstructions: [...instructions, "MX"] } : {}),
    });
    focusAfterRender(doseInputId(rpIndex, medIndex));
    setModal(null);
  }

  function updatePromisedAmount(rpIndex: number, group: number, amount: string) {
    updateRp(rpIndex, { medicines: rescalePromised(values.rps[rpIndex].medicines, group, amount) });
  }

  function removePromised(rpIndex: number, group: number) {
    const rest = values.rps[rpIndex].medicines.filter((med) => med.promised?.group !== group);
    updateRp(rpIndex, { medicines: rest.length > 0 ? rest : [{ ...emptyMedicineLine }] });
  }

  async function handleSubmit(e: FormEvent) {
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
    let cards: CdsCard[] = [];
    if (cdsEnabled && (draftOrders.entry?.length ?? 0) > 0) {
      // 登録の直前に order-sign を呼ぶ。サービスの不調で登録は止めない。
      setSigning(true);
      try {
        cards = (await fetchCdsOrderHook("order-sign", { patient_id: patientId, draft_orders: draftOrders })).cards;
      } catch {
        // 判断支援に届かなくても登録はできる。
      } finally {
        setSigning(false);
      }
    }
    // 確認を要する警告と判断支援のカードがあれば確認を挟む。
    const advisories = [...session.pending, ...cdsCardAdvisories(cards)];
    if (advisories.length > 0) {
      setConfirm({ advisories, cards });
      return;
    }
    session.confirm([]);
    save();
  }

  function save() {
    // プロブレムの表示名は保存時点の最新にそろえる(病名を変えたあとに処方を編集保存
    // したとき、参照の display だけ古い名前で残らないように)。
    onSubmit({ ...values, problem: refreshProblemDisplay(values.problem, problemOptions) });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    // input 上での Enter による暗黙の form submit を抑止する。
    // 「登録」ボタン(BUTTON要素)や textarea 上の Enter には影響しない。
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
      {cdsEnabled && <PrescriptionOrderSelectCards patientId={patientId} draftOrders={draftOrders} />}

      <fieldset className="prescription-form__common">
        <legend>処方共通</legend>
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
            disabled={brought}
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
          {fieldAlert.label("category", "処方区分")}
          <select
            className="select--placeholder"
            value={values.category}
            disabled={brought}
            onChange={(e) => update("category", e.target.value)}
          >
            <option value="" disabled hidden>
              選択
            </option>
            {brought && <option value={BROUGHT_CATEGORY.code}>{BROUGHT_CATEGORY.display}</option>}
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
            {fieldAlert.label("startDate", "投与開始日")}
            <input
              type="date"
              value={values.startDate}
              onChange={(e) => update("startDate", e.target.value)}
            />
          </label>
        )}
        <div className="prescription-form__menu">
          <RowMenu label="処方共通の操作" icon={<SlidersIcon />} escapesClipping>
            {!commentOpen && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => {
                  setCommentOpen(true);
                  focusAfterRender(commentInputId);
                }}
              >
                処方箋コメント
              </button>
            )}
            <button
              type="button"
              className="row-menu__item"
              disabled={bulkDaysRps.length < 2}
              onClick={() => setModal({ kind: "doseDays" })}
            >
              日数一括変更
            </button>
          </RowMenu>
        </div>
        {commentOpen && (
          <div className="prescription-form__comment-field">
            <label>
              処方箋コメント
              <input
                type="text"
                id={commentInputId}
                value={values.comment}
                onChange={(e) => update("comment", e.target.value)}
              />
            </label>
            <button
              type="button"
              className="rp-card__icon-button"
              title="処方箋コメントを削除"
              aria-label="処方箋コメントを削除"
              onClick={() => {
                setCommentOpen(false);
                update("comment", "");
              }}
            >
              <TrashIcon />
            </button>
          </div>
        )}
      </fieldset>

      {values.rps.map((rp, rpIndex) => (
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
                <th>
                  {/* 用量の入力区分(処方全体で 1 つ)は、入力欄の真上のこの見出しで切り替える。 */}
                  {followsDoseBasis(rp) ? (
                    <select
                      className="rp-card__dose-basis-select"
                      aria-label="用量の入力"
                      value={values.doseBasis ?? "daily"}
                      onChange={(e) => handleDoseBasisChange(e.target.value as DoseBasis)}
                    >
                      {DOSE_BASIS_OPTIONS.map((o) => (
                        <option key={o.code} value={o.code}>
                          {o.display}
                        </option>
                      ))}
                    </select>
                  ) : (
                    rpDoseFieldLabel(rp, values.doseBasis)
                  )}
                </th>
                <th>単位</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rp.medicines.map((med, medIndex) => {
                const unevenLabels = unevenTimingLabels(rp.usage?.usage_code);
                // コメントは値があれば出す(オーダーセット・レジメンから来た値はフラグを持たない)。
                const showComment = Boolean(med.showComment || med.comment);
                const canComment = !showComment;
                const canUneven = !med.unevenDoses && unevenLabels !== null;
                // 入外区分や医薬品を選び直して付けられなくなった行では出さない(保存時にも落とす)。
                const substitutable = canBlockSubstitution(values.setting, med.medicine);
                const showSubstitution = substitutable && Boolean(med.substitutionBlock);
                const canSubstitution = substitutable && !med.substitutionBlock;
                if (med.promised) {
                  // 約束処方は罫線で区切らない 1 つのまとまりにし、名称と量の下に構成薬を読み取り専用の内訳として並べる。
                  const promised = med.promised;
                  if (rp.medicines[medIndex - 1]?.promised?.group === promised.group) return null;
                  const span = promisedSpan(rp.medicines, medIndex);
                  return (
                    <Fragment key={medIndex}>
                      <tr className="rp-card__promised-head">
                        <td>
                          <div className="rp-card__medicine-cell">
                            <button
                              type="button"
                              className="rp-card__icon-button"
                              title="医薬品を変更"
                              aria-label="医薬品を変更"
                              id={medicineButtonId(rpIndex, medIndex)}
                              onClick={() => setModal({ kind: "medicine", rpIndex, medIndex })}
                            >
                              <PillIcon />
                            </button>
                            <span className="rp-card__medicine-name">
                              {promised.name}
                              <span className="medicine-caution">約束</span>
                            </span>
                          </div>
                        </td>
                        <td>
                          <input
                            id={doseInputId(rpIndex, medIndex)}
                            type="number"
                            step="any"
                            min="0"
                            className="rp-card__dose-input"
                            aria-label={`${promised.name}の量`}
                            value={promised.amount}
                            onChange={(e) => updatePromisedAmount(rpIndex, promised.group, e.target.value)}
                            onKeyDown={(e) => handleDoseKeyDown(e, rpIndex, medIndex)}
                          />
                        </td>
                        <td className="rp-card__medicine-unit">{promised.unit}</td>
                        <td>
                          <div className="rp-card__row-actions">
                            {removeButton(() => removePromised(rpIndex, promised.group), "約束処方を削除")}
                          </div>
                        </td>
                      </tr>
                      {rp.medicines.slice(medIndex, medIndex + span).map((item, offset) => (
                        <tr
                          key={offset}
                          className={`rp-card__promised-item${offset === span - 1 ? " rp-card__promised-item--last" : ""}`}
                        >
                          <td>
                            <div className="rp-card__medicine-cell">
                              <span className="rp-card__medicine-name">
                                {item.medicine?.name}
                                {item.medicine && <MedicineCautionMarks medicine={item.medicine} />}
                              </span>
                              {fieldAlert.icon(`medicine:${rpIndex}:${medIndex + offset}`)}
                              {fieldAlert.icon(`dose:${rpIndex}:${medIndex + offset}`)}
                            </div>
                            <AdvisoryInlineMarks
                              advisories={advisoriesOfScope(session.advisories, rpIndex, medIndex + offset)}
                            />
                          </td>
                          <td className="rp-card__promised-dose">{item.dose}</td>
                          <td className="rp-card__medicine-unit">{item.medicine?.unit_name}</td>
                          <td></td>
                        </tr>
                      ))}
                    </Fragment>
                  );
                }
                return (
                  <tr key={medIndex}>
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
                        <OtherDose rp={rp} line={med} basis={values.doseBasis} />
                      </div>
                      {med.substitutedFrom && (
                        <span className="medicine-warning" role="note">
                          {substitutedFromLabel(med.substitutedFrom)}
                        </span>
                      )}
                      <AdvisoryInlineMarks advisories={advisoriesOfScope(session.advisories, rpIndex, medIndex)} />
                      {showSubstitution && (
                        <div className="rp-card__comment-field rp-card__comment-field--inline">
                          <label>
                            後発品変更不可
                            <select
                              value={med.substitutionBlock ?? ""}
                              onChange={(e) =>
                                updateMedicine(rpIndex, medIndex, {
                                  substitutionBlock: e.target.value as SubstitutionBlock,
                                })
                              }
                            >
                              {SUBSTITUTION_BLOCK_OPTIONS.map((o) => (
                                <option key={o.code} value={o.code}>
                                  {o.display}
                                </option>
                              ))}
                            </select>
                          </label>
                          {removeButton(
                            () => updateMedicine(rpIndex, medIndex, { substitutionBlock: null }),
                            "後発品変更不可を削除",
                          )}
                        </div>
                      )}
                      {med.unevenDoses && unevenLabels && (
                        <UnevenDoseEditor
                          labels={unevenLabels}
                          doses={med.unevenDoses}
                          onChange={(doses) => updateUnevenDoses(rpIndex, medIndex, doses)}
                          onRemove={() => setUneven(rpIndex, medIndex, null)}
                          removeButton={removeButton}
                          alert={fieldAlert.icon(`uneven:${rpIndex}:${medIndex}`)}
                        />
                      )}
                      {showComment && (
                        <div className="rp-card__comment-field rp-card__comment-field--inline">
                          <label>
                            薬剤コメント
                            <input
                              type="text"
                              value={med.comment}
                              onChange={(e) =>
                                updateMedicine(rpIndex, medIndex, { comment: e.target.value })
                              }
                            />
                          </label>
                          {removeButton(
                            () => updateMedicine(rpIndex, medIndex, { comment: "", showComment: false }),
                            "薬剤コメントを削除",
                          )}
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
                        readOnly={Boolean(med.unevenDoses)}
                        onChange={(e) => updateMedicine(rpIndex, medIndex, { dose: e.target.value })}
                        onKeyDown={(e) => handleDoseKeyDown(e, rpIndex, medIndex)}
                      />
                    </td>
                    <td className="rp-card__medicine-unit">
                      {/* 単位を切り替えたら、入力済みの用量(不均等の各回も)を換算マスタの係数で直す。 */}
                      <DoseUnitSelect
                        medicine={med.medicine}
                        doseUnits={doseUnits}
                        volume={false}
                        onChange={(unit, units) => updateMedicine(rpIndex, medIndex, switchDoseUnit(med, unit, units))}
                      />
                    </td>
                    <td>
                      <div className="rp-card__row-actions">
                        {(canComment || canUneven || canSubstitution) && (
                          <RowMenu label="この医薬品の操作" escapesClipping>
                            {canComment && (
                              <button
                                type="button"
                                className="row-menu__item"
                                onClick={() => updateMedicine(rpIndex, medIndex, { showComment: true })}
                              >
                                薬剤コメント
                              </button>
                            )}
                            {canUneven && (
                              <button
                                type="button"
                                className="row-menu__item"
                                onClick={() => setUneven(rpIndex, medIndex, unevenLabels?.map(() => "") ?? null)}
                              >
                                不均等投与
                              </button>
                            )}
                            {canSubstitution && (
                              <button
                                type="button"
                                className="row-menu__item"
                                onClick={() =>
                                  updateMedicine(rpIndex, medIndex, {
                                    substitutionBlock: SUBSTITUTION_BLOCK_OPTIONS[0].code,
                                  })
                                }
                              >
                                後発品変更不可
                              </button>
                            )}
                          </RowMenu>
                        )}
                        {rp.medicines.length > 1 &&
                          removeButton(() => removeMedicine(rpIndex, medIndex), "この医薬品を削除")}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="rp-card__actions">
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
          </div>

          <div className="rp-card__usage">
            <span className="rp-card__usage-label">
              用法
              {fieldAlert.icon(`usage:${rpIndex}`)}
            </span>
            <div className="rp-card__usage-row">
              <button
                type="button"
                className="rp-card__icon-button"
                title={rp.usage ? "用法を変更" : "用法を選択"}
                aria-label={rp.usage ? "用法を変更" : "用法を選択"}
                id={usageButtonId(rpIndex)}
                onClick={() => setModal({ kind: "usage", rpIndex })}
              >
                <ClockIcon />
              </button>
              {rp.usage ? (
                <span className="rp-card__usage-value">{rp.usage.usage_name}</span>
              ) : (
                <span className="rp-card__usage-value rp-card__usage-value--empty">未選択</span>
              )}
              {hasDoseDays(rp.usage?.usage_code, rp.usage?.basic_usage_category) && (
                <span className={fieldAlert.className(`doseDays:${rpIndex}`, "rp-card__dose-count")}>
                  <span className="rp-card__dose-count-label">
                    投与日数
                    {fieldAlert.icon(`doseDays:${rpIndex}`)}
                  </span>
                  <input
                    type="number"
                    min="1"
                    className="rp-card__dose-count-input"
                    id={doseDaysInputId(rpIndex)}
                    value={rp.doseDays}
                    onChange={(e) => updateRp(rpIndex, { doseDays: e.target.value })}
                  />
                  <span className="rp-card__dose-count-suffix">日分</span>
                </span>
              )}
              {hasDoseCount(rp.usage?.usage_code, rp.usage?.basic_usage_category) && (
                <span className={fieldAlert.className(`doseCount:${rpIndex}`, "rp-card__dose-count")}>
                  <span className="rp-card__dose-count-label">
                    投与回数
                    {fieldAlert.icon(`doseCount:${rpIndex}`)}
                  </span>
                  <input
                    type="number"
                    min="1"
                    className="rp-card__dose-count-input"
                    id={doseCountInputId(rpIndex)}
                    value={rp.doseCount}
                    onChange={(e) => updateRp(rpIndex, { doseCount: e.target.value })}
                  />
                  <span className="rp-card__dose-count-suffix">回分</span>
                </span>
              )}
              {rp.usage &&
                ((!rp.supplement && !isAsNeededUsage(rp.usage.usage_code)) ||
                  !(rp.showUsageComment || rp.usageComment) ||
                  (!rp.dispenseInstructions && !brought)) && (
                <RowMenu label="用法の操作" escapesClipping>
                  {!rp.supplement && !isAsNeededUsage(rp.usage.usage_code) && (
                    <button
                      type="button"
                      className="row-menu__item"
                      onClick={() => updateRp(rpIndex, { supplement: emptySupplement("interval") })}
                    >
                      補足用法
                    </button>
                  )}
                  {!(rp.showUsageComment || rp.usageComment) && (
                    <button
                      type="button"
                      className="row-menu__item"
                      onClick={() => updateRp(rpIndex, { showUsageComment: true })}
                    >
                      用法コメント
                    </button>
                  )}
                  {/* 持参の処方は調剤しないので出さない。 */}
                  {!rp.dispenseInstructions && !brought && (
                    <button
                      type="button"
                      className="row-menu__item"
                      onClick={() => updateRp(rpIndex, { dispenseInstructions: [] })}
                    >
                      調剤指示
                    </button>
                  )}
                </RowMenu>
              )}
            </div>
          </div>

          {rp.supplement && (
            <SupplementaryUsageEditor
              name={`rp-${rpIndex}-supplement`}
              value={rp.supplement}
              onChange={(supplement) => updateRp(rpIndex, { supplement })}
              onRemove={() => updateRp(rpIndex, { supplement: null })}
              removeButton={removeButton}
              alert={fieldAlert.icon(`supplement:${rpIndex}`)}
            />
          )}

          {(rp.showUsageComment || rp.usageComment) && (
            <div className="rp-card__comment-field">
              <label>
                用法コメント
                <input
                  type="text"
                  id={usageCommentInputId(rpIndex)}
                  value={rp.usageComment}
                  onChange={(e) => updateRp(rpIndex, { usageComment: e.target.value })}
                />
              </label>
              {removeButton(
                () => updateRp(rpIndex, { usageComment: "", showUsageComment: false }),
                "用法コメントを削除",
              )}
            </div>
          )}

          {rp.dispenseInstructions && !brought && (
            <div className="rp-card__supplement">
              <div className="rp-card__supplement-head">
                <span className="rp-card__usage-label">調剤指示</span>
                <div className="rp-card__supplement-kinds">
                  {DISPENSE_INSTRUCTION_OPTIONS.map((option) => (
                    <label key={option.code} className="rp-card__supplement-kind">
                      <input
                        type="checkbox"
                        checked={rp.dispenseInstructions?.includes(option.code) ?? false}
                        onChange={() => toggleDispenseInstruction(rpIndex, option.code)}
                      />
                      {option.display}
                    </label>
                  ))}
                </div>
                {removeButton(
                  () => updateRp(rpIndex, { dispenseInstructions: null }),
                  "調剤指示を削除",
                )}
              </div>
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
      ))}

      <div className="prescription-form__actions">
        <button type="button" onClick={addRp}>
          + RP追加
        </button>
        {fieldAlert.icon("rps")}
      </div>

      {!hideSubmit && (
        <div className="prescription-form__submit">
          <button type="submit" disabled={submitting || signing}>
            {submitting ? "送信中..." : signing ? "確認中..." : submitLabel}
          </button>
        </div>
      )}

      {modal?.kind === "usage" && (
        <UsageSearchModal
          onSelect={handleUsageSelect}
          onClose={closeUsageModal}
          initialFilters={presetUsageFilters(
            values.rps[modal.rpIndex].medicines.find((m) => m.medicine)?.medicine,
          )}
          order={{ medicines: values.rps[modal.rpIndex].medicines, patient: medicationCheck }}
        />
      )}
      {modal?.kind === "medicine" && (
        <MedicineSearchModal
          onSelect={handleMedicineSelect}
          onClose={closeMedicineModal}
          dosageFormSwitch
          allowGeneric={allowGeneric}
          formularyPick={{}}
          adoptedPick={prescriptionDispensing(values.setting, values.category) === "internal"}
          promisedPick={{ onSelect: handlePromisedSelect }}
          availableOn={values.startDate || today()}
          candidateCheck={medicationCheck}
          currentMedicine={pickedLine?.promised ? null : pickedLine?.medicine}
        />
      )}
      {modal?.kind === "doseDays" && (
        <DoseDaysBulkModal
          // 日数が揃っていればその日数から始める。
          initialDays={
            bulkDaysRps.every((rp) => rp.doseDays === bulkDaysRps[0].doseDays) ? bulkDaysRps[0].doseDays : ""
          }
          onApply={applyBulkDoseDays}
          onClose={() => setModal(null)}
        />
      )}
      {confirm && (
        <AdvisoryConfirmModal
          advisories={confirm.advisories}
          submitting={submitting}
          reasonOptions={(advisory) => {
            const card = cdsCardOfAdvisory(confirm.cards, advisory);
            return card
              ? overrideReasonsOf(card, masterReasons).map((r) => ({ code: r.code, display: r.display, system: r.system ?? undefined }))
              : undefined;
          }}
          renderExtra={(advisory) => {
            const card = cdsCardOfAdvisory(confirm.cards, advisory);
            return card ? <CdsCardLinks card={card} patientId={patientId} /> : null;
          }}
          onConfirm={(overrides) => {
            // 判断支援のカードの無視はサービスにも feedback で返す。
            for (const override of overrides) {
              const card = cdsCardOfAdvisory(confirm.cards, override.advisory);
              const reason = card && overrideReasonsOf(card, masterReasons).find((r) => r.code === override.reasonCode);
              if (card && reason) feedback.mutate(feedbackParams(card, reason));
            }
            session.confirm(overrides);
            setConfirm(null);
            save();
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </form>
  );
}
